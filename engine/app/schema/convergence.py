"""
Schema compatibility gate and production-slot convergence.

Two entry points, both called from the engine's startup (``start_engine`` in
``app.main``, run by the FastAPI lifespan and by the Functions timer):

* ``check_compatibility()`` runs on EVERY boot, in any slot. It compares this
  build's schema version (``globals.SCHEMA_VERSION``) against the database's
  compatibility floor and decides whether this code may serve at all. This is
  what makes an accidentally-old build fail gracefully instead of misreading a
  newer database.

* ``run_convergence()`` runs ONLY on the production slot, after a swap. It walks
  the data forward to this build's schema version and updates the schema control
  document. Staging never converges, so the shared database is never mutated
  while the previous version is still live in production.

Only one instance converges at a time. Several can start together (a scaled-out
App Service or Function App, or container replicas), so the first to write a
``claim`` into the schema control document runs the steps, and the rest wait for
it. Every write to that document is conditional on its ETag, so only one claim
can succeed. This follows the Leader Election pattern in the Azure Architecture
Center, with Cosmos DB's optimistic concurrency as the lock:

* The claim expires, so an owner that dies can't block convergence for good.
* The owner stops when its time budget runs out, which is shorter than its claim,
  so it never runs steps after another instance could have taken over.
* An instance waits a fixed time for the owner, then fails its start with a clear
  error. Nothing loops indefinitely, and the platform's restart tries again.
* Steps aren't retried. Each step is idempotent and its writes are kept, so the
  next owner resumes the work rather than repeating it. A document changed
  during a step stops convergence, as with a single owner nothing else should
  be writing.

This relies on:

* A Cosmos DB account with a single write region, as Azure IPAM deploys it.
  Conditional writes aren't checked across regions with multi-region writes.
* Instance clocks agreeing to within ``CLAIM_MARGIN_SECONDS``, as the claim's
  expiry is a wall-clock time.
* A converging instance answering within App Service's start time limit (230
  seconds by default), which ``WAIT_LIMIT_SECONDS`` keeps it inside.

The claim coordinates instances of builds that use it. An older build that's
still serving can change documents while a step runs; its changes are never
overwritten, but convergence stops and resumes on the next start.
"""

import asyncio
import os
import time
import uuid
from dataclasses import dataclass
from datetime import datetime, timedelta

from azure.cosmos.exceptions import (
    CosmosAccessConditionFailedError,
    CosmosResourceExistsError,
)

from app.globals import globals
from app.logs.logs import ipam_logger as logger
from app.models import rfc3339
from app.schema.control import (
    create_schema_item,
    now,
    read_schema_doc,
    read_schema_item,
    replace_schema_item,
    schema_body,
)
from app.schema.steps import STEPS

# The owner must finish converging within this, or it stops. Completed work is kept,
# so a budget that runs out costs another start, not the work already done.
CLAIM_BUDGET_SECONDS = 90

# A claim outlives its owner's budget by this, covering clock differences between
# instances and the owner's last write.
CLAIM_MARGIN_SECONDS = 30

# An instance won't take a claim with less time than this left to wait.
MIN_BUDGET_SECONDS = 30

# How long an instance waits for convergence before failing its start. It must exceed
# CLAIM_BUDGET_SECONDS + CLAIM_MARGIN_SECONDS + MIN_BUDGET_SECONDS (plus a second for
# rounding the expiry up), so an instance that starts alongside an owner that dies can
# still take over. With the engine's other startup work, it stays inside App Service's
# 230 second start time limit.
WAIT_LIMIT_SECONDS = 180

# How often a waiting instance reads the schema control document.
POLL_SECONDS = 5

_OWNER_ID = None


class ConvergenceError(Exception):
    """Convergence didn't complete. Completed work is kept, and the next start resumes it."""


def _owner_id():
    """Identify this process in claims and logs, unique even among processes on one host."""

    global _OWNER_ID

    if _OWNER_ID is None:
        host = (
            os.environ.get("WEBSITE_INSTANCE_ID", "")[:12]
            or os.environ.get("HOSTNAME")
            or os.environ.get("COMPUTERNAME")
            or "local"
        )

        _OWNER_ID = f"{host}:{os.getpid()}:{uuid.uuid4().hex[:8]}"

    return _OWNER_ID


@dataclass(frozen=True)
class CompatibilityResult:
    compatible: bool
    code_schema: int
    db_current: int
    db_min_readable: int
    detail: str


async def check_compatibility():
    """
    Compare this build's schema version to the database's compatibility floor.

    * code_schema >= db_current            -> up to date (or DB behind; will converge)
    * db_min_readable <= code < db_current -> DB is newer but only ADDITIVELY; safe
                                              (this preserves swap-back / rollback)
    * code_schema < db_min_readable        -> a breaking change happened that this
                                              build cannot read -> NOT compatible
    """

    doc = await read_schema_doc()
    current = doc["current"] if doc else 0
    min_readable = doc["minReadable"] if doc else 0
    code = globals.SCHEMA_VERSION

    compatible = code >= min_readable

    if compatible:
        detail = f"Code schema v{code} is compatible with database (current v{current}, minReadable v{min_readable})."
    else:
        detail = (
            f"Code schema v{code} is older than the database's minimum readable schema v{min_readable}. "
            "This build cannot safely read the current data. Deploy a newer build."
        )
        logger.error(detail)

    return CompatibilityResult(
        compatible=compatible,
        code_schema=code,
        db_current=current,
        db_min_readable=min_readable,
        detail=detail,
    )


async def run_convergence():
    """
    Bring the data up to this build's schema version. MUST only be called on the
    production slot. A no-op when already up to date; otherwise this instance either
    claims and runs the steps or waits for the instance that has. Raises
    ``ConvergenceError`` when convergence doesn't complete within the time limits.
    """

    target = globals.SCHEMA_VERSION
    owner = _owner_id()
    deadline = time.monotonic() + WAIT_LIMIT_SECONDS
    waiting_on = None

    while True:
        doc = await read_schema_item()
        current = int(doc.get("current", 0)) if doc else 0

        if current >= target:
            if waiting_on:
                logger.warning("Schema converged to v{} by {}.", current, waiting_on)
            else:
                logger.info("Database schema already at v{}; no convergence needed.", current)

            return

        claim = doc.get("claim") if doc else None

        if not isinstance(claim, dict):
            claim = None

        remaining = deadline - time.monotonic()

        if claim and claim.get("owner") != owner and not _claim_expired(claim):
            if waiting_on != claim.get("owner"):
                waiting_on = claim.get("owner")

                logger.warning(
                    "Waiting for {} to converge the schema to v{} (claim expires {}).",
                    waiting_on,
                    claim.get("target"),
                    claim.get("expiresAt"),
                )
        elif remaining >= MIN_BUDGET_SECONDS:
            if claim and claim.get("owner") != owner:
                logger.warning(
                    "Schema convergence claim by {} expired at {}; taking it over.",
                    claim.get("owner"),
                    claim.get("expiresAt"),
                )

            budget = min(CLAIM_BUDGET_SECONDS, remaining)
            claimed = await _claim(doc, owner, target, budget)

            if claimed is not None:
                await _converge(claimed, owner, target, budget)
                return

        if remaining <= 0:
            detail = (
                f"Schema convergence to v{target} didn't complete within {WAIT_LIMIT_SECONDS} seconds"
                f" (database at v{current}). "
                + (f"Instance {waiting_on} holds the claim. " if waiting_on else "")
                + "Completed work is kept, and the next start resumes it."
            )

            logger.error(detail)
            raise ConvergenceError(detail)

        await asyncio.sleep(min(POLL_SECONDS, remaining))


def _claim_expired(claim):
    try:
        return now() >= datetime.fromisoformat(claim["expiresAt"])
    except (KeyError, TypeError, ValueError):
        # A claim this build can't read can't be relied on, so treat it as lapsed.
        return True


async def _claim(doc, owner, target, budget):
    """Write this instance's claim, returning the claimed document or ``None`` if another instance won."""

    claimed_on = now()
    expires_on = claimed_on + timedelta(seconds=budget + CLAIM_MARGIN_SECONDS)

    # Times are stored to the whole second, so round the expiry up rather than lose part of the margin.
    if expires_on.microsecond:
        expires_on = expires_on.replace(microsecond=0) + timedelta(seconds=1)

    claim = {
        "owner": owner,
        "target": target,
        "claimedAt": rfc3339(claimed_on),
        "expiresAt": rfc3339(expires_on),
    }

    try:
        if doc is None:
            return await create_schema_item(schema_body(0, 0, claim))

        body = schema_body(doc.get("current", 0), doc.get("minReadable", 0), claim)

        return await replace_schema_item(doc, body)
    except (CosmosResourceExistsError, CosmosAccessConditionFailedError):
        return None


async def _converge(doc, owner, target, budget):
    """Run the outstanding steps as the claim's owner, then release the claim."""

    current = int(doc.get("current", 0))
    min_readable = int(doc.get("minReadable", 0))

    logger.warning(
        "Claimed schema convergence from v{} to v{} as {} ({} second budget).",
        current,
        target,
        owner,
        int(budget),
    )

    budget_scope = asyncio.timeout(budget)

    try:
        async with budget_scope:
            for step in STEPS:
                if step.version <= current:
                    continue

                if step.version > target:
                    break

                logger.warning(
                    "Converging schema to v{} ({}, {})...",
                    step.version,
                    step.name,
                    "breaking" if step.breaking else "additive",
                )

                try:
                    await step.apply()
                except CosmosAccessConditionFailedError as e:
                    detail = (
                        f"A document changed while converging the schema to v{step.version}, so convergence"
                        " stopped rather than overwrite it. Another writer, such as an older build that's still"
                        " serving, may be active. Completed work is kept, and the next start resumes it."
                    )

                    logger.error(detail)
                    raise ConvergenceError(detail) from e

                current = step.version

                if step.breaking:
                    min_readable = step.version

                doc = await _record_progress(doc, current, min_readable)

                logger.warning("Converged to schema v{}.", step.version)
    except TimeoutError:
        # A Cosmos DB request that times out raises TimeoutError too, which isn't the budget.
        if not budget_scope.expired():
            raise

        detail = (
            f"Schema convergence to v{target} didn't finish within its {int(budget)} second budget"
            f" (reached v{current}). Completed work is kept, and the next start resumes it."
        )

        logger.error(detail)
        raise ConvergenceError(detail) from None
    finally:
        await _release(doc, owner)


async def _record_progress(doc, current, min_readable):
    """Record a completed step, keeping the claim. Fails if the claim was lost."""

    try:
        return await replace_schema_item(doc, schema_body(current, min_readable, doc["claim"]))
    except CosmosAccessConditionFailedError as e:
        detail = (
            f"Lost the schema convergence claim after converging to v{current}, so convergence stopped."
            " Another instance may have taken over."
        )

        logger.error(detail)
        raise ConvergenceError(detail) from e


async def _release(doc, owner):
    """Remove this instance's claim. If that fails, the claim expires on its own."""

    if doc.get("claim", {}).get("owner") != owner:
        return

    try:
        await replace_schema_item(doc, schema_body(doc.get("current", 0), doc.get("minReadable", 0)))

        logger.info("Released the schema convergence claim.")
    except CosmosAccessConditionFailedError:
        logger.warning("The schema convergence claim had already changed, so it was left as it is.")
    except Exception as e:
        logger.warning("Couldn't release the schema convergence claim, so it will expire instead: {!r}", e)
