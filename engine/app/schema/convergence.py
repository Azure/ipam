"""
Schema compatibility gate and production-slot convergence.

Three entry points, used by the engine's startup (``app.main``), its service mode
(``app.service_mode``) and its once-a-minute job (``app.jobs``):

* ``compatibility()`` compares this build's schema version (``globals.SCHEMA_VERSION``)
  against the database's compatibility floor and decides whether this code may serve
  at all. The engine checks it as it starts, in any slot, and again while serving on
  the production slot, at most every ``COMPAT_CHECK_SECONDS`` (``app.service_mode``),
  when a request or the once-a-minute job finds the check due. So a build a newer one
  has overtaken normally stops serving within about a minute, without waiting for a
  restart. This is what makes an accidentally-old build fail gracefully instead of
  misreading a newer database.

* ``upgrade_status()`` reports where the data stands against this build, read from
  the schema control document alone, so every instance gives the same answer whatever
  it's doing. It's derived from the same read as ``compatibility()``, and an
  incompatible build is never reported as current. The engine serves its API only
  once the data is current, so a partly converged database is never read.

* ``run_upgrade()`` runs ONLY on the production slot, from the once-a-minute job:
  APScheduler on App Service and in containers, the timer function on Function
  Apps, as Azure Functions expects work to complete within an invocation. It
  walks the data forward to this build's schema version and updates the schema
  control document. Staging never converges, so the shared database is never
  mutated while the previous version is still live in production. Requests never
  wait for it, so how long it takes doesn't affect the engine's start.

Only one instance converges at a time. Several can run the job together (a
scaled-out App Service or Function App, or container replicas), so the first to
write a ``claim`` into the schema control document runs the steps, and the rest
leave it to that instance. Every write to that document is conditional on its
ETag, so only one claim can succeed. This follows the Leader Election pattern in
the Azure Architecture Center, with Cosmos DB's optimistic concurrency as the lock:

* The owner renews its claim while it works, and a claim that isn't renewed
  expires, so an owner that dies can't block convergence for good.
* The owner stops once it hasn't renewed for ``HOLD_SECONDS``, before its claim
  could expire, so it never runs steps after another instance could have taken
  over. Every step write is also conditional on the document it changes, so a
  write from an owner that lost its claim can't overwrite another's.
* Each Cosmos DB request is bounded by the SDK's timeouts and retries, so a step
  can't stall indefinitely while its claim is renewed.
* On a Function App, a run stops after ``FUNCTION_RUN_LIMIT_SECONDS`` and the
  next one continues, so a run stays well inside the execution timeout. Elsewhere
  a run isn't limited.

Steps aren't retried within a run. Each step is idempotent and its writes are kept,
so the next run scans the data again but changes only what's left. A transient fault, such as
throttling or a document changed by another writer, is recorded and the work resumes
after a back-off. Any other fault, such as data a step can't convert, is recorded as a
failure, and the upgrade waits for the engine to restart or a new build to try again.

This relies on:

* A Cosmos DB account with a single write region, as Azure IPAM deploys it.
  Conditional writes aren't checked across regions with multi-region writes.
* Instance clocks agreeing to within ``CLOCK_MARGIN_SECONDS``, as the claim's
  expiry is a wall-clock time.

The claim coordinates instances of builds that use it. An older build that's
still serving can change documents while a step runs; its changes are never
overwritten, and the work resumes after a back-off. A breaking step raises
``minReadable`` before it changes anything, so an older build that can't read its
result stops serving at its next compatibility check. That narrows the window in
which an older build can write the old shape, but can't close it: until that
check, it can still accept and complete requests. So a step that removes or
reshapes data follows expand-contract (see ``app.schema.steps``), and releases
before v4, which never read the schema control document, are retired during the
upgrade to v4.
"""

import asyncio
import os
import time
import uuid
from dataclasses import dataclass
from datetime import datetime, timedelta
from enum import StrEnum

import aiohttp
from azure.core.exceptions import ServiceRequestError, ServiceResponseError
from azure.cosmos.exceptions import (
    CosmosAccessConditionFailedError,
    CosmosHttpResponseError,
    CosmosResourceExistsError,
)

from app.globals import globals
from app.logs.logs import ipam_logger as logger
from app.models import rfc3339
from app.schema.control import (
    create_schema_item,
    now,
    read_schema_item,
    replace_schema_item,
    schema_body,
)
from app.schema.steps import STEPS

# Read now, which also pins this process's schema version to the code it loaded. Convergence could
# never reach a version without a step, so a build whose version.json and steps disagree doesn't start.
if STEPS[-1].version != globals.SCHEMA_VERSION:
    raise RuntimeError(
        f"version.json gives schema v{globals.SCHEMA_VERSION}, but the last convergence step is v{STEPS[-1].version}."
    )

# A claim lasts this long unless its owner renews it.
CLAIM_SECONDS = 60

# How often the owner renews its claim, and how soon it tries again after a renewal fails.
RENEW_SECONDS = 15
RENEW_RETRY_SECONDS = 5

# The owner stops if it hasn't renewed for this long, leaving the rest of its claim to
# cover clock differences between instances.
CLOCK_MARGIN_SECONDS = 30
HOLD_SECONDS = CLAIM_SECONDS - CLOCK_MARGIN_SECONDS

# The Function App timer stops a run after this and its next run continues, so a run stays well inside
# the 30 minute execution timeout that Premium, Dedicated, Flex Consumption and Container Apps hosting
# default to. host.json doesn't set it, as the host rejects anything over 10 minutes wherever it takes
# itself for Linux Consumption. App Service and containers don't limit a run.
FUNCTION_RUN_LIMIT_SECONDS = 25 * 60

# After a transient fault, the work resumes after this, doubling with each consecutive fault.
RETRY_SECONDS = 60
MAX_RETRY_SECONDS = 300

# Cosmos DB status codes worth retrying, as Cosmos DB's own guidance classes them, plus 412:
# a document changed by another writer, such as an older build that's still serving.
TRANSIENT_STATUS_CODES = {408, 410, 412, 429, 449, 500, 502, 503, 504}

_OWNER_ID = None

# Whether this process has yet to claim the upgrade or find another instance's claim. Until then, a
# recorded failure is tried again, so restarting the engine retries it, even if the first read or
# claim after the restart fails.
_FIRST_RUN = True


class ClaimLost(Exception):
    """The claim changed or couldn't be renewed, so this instance stopped converging."""


class UpgradeState(StrEnum):
    CURRENT = "current"
    REQUIRED = "required"
    IN_PROGRESS = "inProgress"
    RETRYING = "retrying"
    FAILED = "failed"
    # This build is older than the data: a newer build has raised the compatibility floor past it.
    INCOMPATIBLE = "incompatible"


@dataclass(frozen=True)
class UpgradeStatus:
    """Where the data stands against this build, from the schema control document."""

    state: UpgradeState
    current: int
    target: int
    claim: dict | None = None
    retry: dict | None = None
    failure: dict | None = None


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


def compatibility(doc):
    """
    Compare this build's schema version to the database's compatibility floor, given the schema
    control document as stored, or ``None`` for an unversioned database.

    * code_schema >= db_current            -> up to date (or DB behind; will converge)
    * db_min_readable <= code < db_current -> DB is newer but only ADDITIVELY; safe
                                              (this preserves swap-back / rollback)
    * code_schema < db_min_readable        -> a breaking change happened that this
                                              build cannot read -> NOT compatible
    """

    current = int(doc.get("current", 0)) if doc else 0
    min_readable = int(doc.get("minReadable", 0)) if doc else 0
    code = globals.SCHEMA_VERSION

    compatible = code >= min_readable

    if compatible:
        detail = f"Code schema v{code} is compatible with database (current v{current}, minReadable v{min_readable})."
    else:
        detail = (
            f"Code schema v{code} is older than the database's minimum readable schema v{min_readable}. "
            "This build cannot safely read the current data. Deploy a newer build."
        )

    return CompatibilityResult(
        compatible=compatible,
        code_schema=code,
        db_current=current,
        db_min_readable=min_readable,
        detail=detail,
    )


def _record(doc, key, target):
    """A retry or failure record from the schema control document, if it applies to this target."""

    record = doc.get(key) if doc else None

    if not isinstance(record, dict) or record.get("target") != target:
        return None

    return record


def _failure(doc, target):
    """The recorded failure, if this build recorded it. A different build tries again."""

    failure = _record(doc, "failure", target)

    if failure is None or failure.get("appVersion") != globals.IPAM_VERSION:
        return None

    return failure


def _live_claim(doc):
    claim = doc.get("claim") if doc else None

    if isinstance(claim, dict) and not _claim_expired(claim):
        return claim

    return None


def upgrade_status(doc):
    """Where the data stands against this build, given the schema control document as stored."""

    target = globals.SCHEMA_VERSION
    current = int(doc.get("current", 0)) if doc else 0

    # Checked first: a newer build can raise the floor past this one while the data is at or past this
    # build's version, and this build mustn't take that for current data it can serve.
    if not compatibility(doc).compatible:
        return UpgradeStatus(UpgradeState.INCOMPATIBLE, current, target)

    if current >= target:
        return UpgradeStatus(UpgradeState.CURRENT, current, target)

    claim = _live_claim(doc)
    retry = _record(doc, "retry", target)
    failure = _failure(doc, target)

    if claim:
        state = UpgradeState.IN_PROGRESS
    elif failure:
        state = UpgradeState.FAILED
    elif retry:
        state = UpgradeState.RETRYING
    else:
        state = UpgradeState.REQUIRED

    return UpgradeStatus(state, current, target, claim=claim, retry=retry, failure=failure)


async def read_upgrade_status():
    """Read the schema control document and report where the data stands against this build."""

    return upgrade_status(await read_schema_item())


async def run_upgrade(run_limit=None):
    """
    Bring the data up to this build's schema version, if no other instance is. MUST only be
    called on the production slot. Returns once the data is current, another instance holds
    the claim, the work is waiting to resume after a fault or this run has used ``run_limit``
    seconds, if given. Only a failure to read the schema control document or claim the upgrade
    is raised.
    """

    global _FIRST_RUN

    target = globals.SCHEMA_VERSION
    doc = await read_schema_item()
    current = int(doc.get("current", 0)) if doc else 0

    # A build older than the data never converges it.
    if current >= target or not compatibility(doc).compatible:
        return

    owner = _owner_id()
    claim = doc.get("claim") if doc else None
    failure = _failure(doc, target)
    retry = _record(doc, "retry", target)

    if not isinstance(claim, dict):
        claim = None

    if claim and claim.get("owner") != owner and not _claim_expired(claim):
        # A claim drops any recorded failure, so the other instance is already trying again.
        _FIRST_RUN = False
        return

    # A restart, which starts a new process, is how a failure is tried again.
    if failure and not _FIRST_RUN:
        return

    if retry and not _FIRST_RUN and not _retry_due(retry):
        return

    if failure:
        logger.warning(
            "Trying the schema upgrade to v{} again after it failed at {} ({}).",
            target,
            failure.get("failedAt"),
            failure.get("error"),
        )

    if claim and claim.get("owner") != owner:
        logger.warning(
            "Schema convergence claim by {} expired at {}; taking it over.",
            claim.get("owner"),
            claim.get("expiresAt"),
        )

    lease = await _claim(doc, owner, target, retry)

    # Won or lost, the claim is decided, so a later failure waits for a restart.
    _FIRST_RUN = False

    if lease is not None:
        await _converge(lease, owner, target, retry, run_limit)


def _claim_expired(claim):
    try:
        return now() >= datetime.fromisoformat(claim["expiresAt"])
    except (KeyError, TypeError, ValueError):
        # A claim this build can't read can't be relied on, so treat it as lapsed.
        return True


def _retry_due(retry):
    try:
        return now() >= datetime.fromisoformat(retry["retryAt"])
    except (KeyError, TypeError, ValueError):
        return True


def _expiry(start):
    # Times are stored to the whole second, so round the expiry up rather than lose part of the claim.
    expires_on = start + timedelta(seconds=CLAIM_SECONDS)

    if expires_on.microsecond:
        expires_on = expires_on.replace(microsecond=0) + timedelta(seconds=1)

    return expires_on


async def _claim(doc, owner, target, retry):
    """Write this instance's claim, returning its lease or ``None`` if another instance won."""

    started = time.monotonic()
    claimed_on = now()

    claim = {
        "owner": owner,
        "target": target,
        "claimedAt": rfc3339(claimed_on),
        "renewedAt": rfc3339(claimed_on),
        "expiresAt": rfc3339(_expiry(claimed_on)),
    }

    try:
        if doc is None:
            claimed = await create_schema_item(schema_body(0, 0, claim))
        else:
            # A recorded failure is dropped, as this attempt replaces it.
            body = schema_body(doc.get("current", 0), doc.get("minReadable", 0), claim, retry=retry)

            claimed = await replace_schema_item(doc, body)
    except (CosmosResourceExistsError, CosmosAccessConditionFailedError):
        return None

    return _Lease(claimed, started)


class _Lease:
    """
    The owner's hold on its claim: the latest schema control document, written one change at
    a time, as renewals and recorded progress both replace it. ``renewed`` is when the write of the
    claim began, as its expiry is set, so a slow response doesn't extend the hold past it.
    """

    def __init__(self, doc, renewed):
        self.doc = doc
        self.claim = doc["claim"]
        self.lock = asyncio.Lock()
        self.renewed = renewed
        self.lost = False

        # Whether the owner stopped because it couldn't renew, rather than finding the claim taken.
        self.held_out = False

    async def write(self, current, min_readable, *, keep_claim=True, retry=None, failure=None):
        """Replace the document, renewing the claim or releasing it. Raises ``ClaimLost`` if it changed."""

        async with self.lock:
            started = time.monotonic()
            renewed_on = now()
            claim = None

            if keep_claim:
                claim = self.claim | {"renewedAt": rfc3339(renewed_on), "expiresAt": rfc3339(_expiry(renewed_on))}

            body = schema_body(current, min_readable, claim, retry=retry, failure=failure)

            try:
                self.doc = await replace_schema_item(self.doc, body)
            except CosmosAccessConditionFailedError as e:
                self.lost = True
                raise ClaimLost() from e

            if claim:
                self.claim = claim
                self.renewed = started


async def _keep_claim(lease, steps, progress, retry):
    """
    Renew the claim while the steps run. Every wait and renewal attempt ends by the time the claim
    has gone HOLD_SECONDS without a renewal, when the steps are stopped, so they always stop before
    the claim could expire for another instance.
    """

    renew_at = lease.renewed + RENEW_SECONDS

    while True:
        stop_at = lease.renewed + HOLD_SECONDS

        await asyncio.wait([steps], timeout=max(0.0, min(renew_at, stop_at) - time.monotonic()))

        if steps.done():
            return

        remaining = stop_at - time.monotonic()

        if remaining <= 0:
            logger.error(
                "Couldn't renew the schema convergence claim for {} seconds, so convergence stopped"
                " before another instance could take over.",
                HOLD_SECONDS,
            )
            lease.lost = True
            lease.held_out = True
            steps.cancel()
            return

        try:
            await asyncio.wait_for(
                lease.write(progress["current"], progress["minReadable"], retry=retry),
                timeout=remaining,
            )

            renew_at = lease.renewed + RENEW_SECONDS
        except ClaimLost:
            # Logged when the run finishes, as a step's own write can find the claim lost too.
            steps.cancel()
            return
        except Exception as e:
            logger.warning("Couldn't renew the schema convergence claim: {!r}", e)
            renew_at = time.monotonic() + RENEW_RETRY_SECONDS


async def _apply_steps(lease, progress, target):
    """Run the outstanding steps, recording each one as it completes."""

    for step in STEPS:
        if step.version <= progress["current"]:
            continue

        if step.version > target:
            break

        logger.warning(
            "Converging schema to v{} ({}, {})...",
            step.version,
            step.name,
            "breaking" if step.breaking else "additive",
        )

        progress["step"] = step.name

        # Raise the floor before a breaking step changes anything, so builds that can't read its result
        # stop serving as soon as they next check it (see ``app.service_mode``), rather than only once
        # the step has finished. Every later write carries the raised floor, which is never lowered.
        if step.breaking and progress["minReadable"] < step.version:
            progress["minReadable"] = step.version

            await lease.write(progress["current"], progress["minReadable"])

            logger.warning("Raised the minimum readable schema to v{} before step {}.", step.version, step.name)

        await step.apply()

        progress["current"] = step.version

        await lease.write(progress["current"], progress["minReadable"])

        logger.warning("Converged to schema v{}.", step.version)


def _is_transient(error):
    if isinstance(error, CosmosHttpResponseError):
        return error.status_code in TRANSIENT_STATUS_CODES

    return isinstance(error, ServiceRequestError | ServiceResponseError | aiohttp.ClientError | ConnectionError | TimeoutError)


def _describe(error):
    """A description of a fault that's safe to show any signed-in user. The full error is logged."""

    if isinstance(error, CosmosHttpResponseError) and error.status_code:
        return f"Cosmos DB returned HTTP {error.status_code}"

    return type(error).__name__


async def _converge(lease, owner, target, retry, run_limit):
    """Run the outstanding steps as the claim's owner, then release the claim and record the outcome."""

    doc = lease.doc

    # Checked before the steps are scheduled, as they would start before _keep_claim() could stop them
    if time.monotonic() >= lease.renewed + HOLD_SECONDS:
        logger.warning("Claiming schema convergence took over {} seconds, so it's left for a later run.", HOLD_SECONDS)
        return

    progress = {"current": int(doc.get("current", 0)), "minReadable": int(doc.get("minReadable", 0)), "step": None}

    logger.warning("Claimed schema convergence from v{} to v{} as {}.", progress["current"], target, owner)

    steps = asyncio.create_task(_apply_steps(lease, progress, target))
    keeper = asyncio.create_task(_keep_claim(lease, steps, progress, retry))
    outcome = None

    try:
        done, _ = await asyncio.wait([steps], timeout=run_limit)

        if not done:
            steps.cancel()
            outcome = "paused"

        try:
            await steps
        except asyncio.CancelledError:
            if lease.lost:
                outcome = "lost"
            elif outcome is None:
                raise
        except ClaimLost:
            outcome = "lost"
        except Exception as e:
            outcome = e
        else:
            outcome = "done"
    finally:
        keeper.cancel()
        steps.cancel()

        await asyncio.gather(keeper, steps, return_exceptions=True)

        await _finish(lease, progress, target, retry, outcome, run_limit)


async def _finish(lease, progress, target, retry, outcome, run_limit):
    """Release the claim, recording a fault for the next run, or leave it to expire if it was lost."""

    current, min_readable = progress["current"], progress["minReadable"]
    record = {}

    if outcome == "lost":
        if not lease.held_out:
            logger.error(
                "Lost the schema convergence claim (reached v{}), so convergence stopped. Another instance may"
                " have taken over, and completed work is kept.",
                current,
            )

        return

    if outcome == "done":
        logger.warning("Schema convergence to v{} complete.", target)
    elif outcome == "paused":
        logger.warning(
            "Schema convergence to v{} paused after {} seconds (reached v{}). The next run continues it.",
            target,
            run_limit,
            current,
        )
    elif isinstance(outcome, Exception) and _is_transient(outcome):
        attempts = int(retry.get("attempts", 0)) + 1 if retry else 1
        delay = min(RETRY_SECONDS * 2 ** (attempts - 1), MAX_RETRY_SECONDS)
        faulted_on = now()

        record["retry"] = {
            "target": target,
            "attempts": attempts,
            "error": _describe(outcome),
            "faultedAt": rfc3339(faulted_on),
            "retryAt": rfc3339(faulted_on + timedelta(seconds=delay)),
        }

        logger.warning(
            "Schema convergence to v{} stopped by a transient fault (attempt {}, reached v{}); it resumes in {}"
            " seconds. Completed work is kept: {!r}",
            target,
            attempts,
            current,
            delay,
            outcome,
        )
    elif isinstance(outcome, Exception):
        record["failure"] = {
            "target": target,
            "appVersion": globals.IPAM_VERSION,
            "step": progress["step"],
            "error": _describe(outcome),
            "failedAt": rfc3339(now()),
        }

        logger.opt(exception=outcome).error(
            "Schema convergence to v{} failed in step {} (reached v{}). Completed work is kept. The engine"
            " retries it when it restarts or a new build is deployed.",
            target,
            progress["step"],
            current,
        )
    else:
        # Canceled, such as when the engine shuts down. Release the claim so another instance can start sooner.
        logger.warning("Schema convergence to v{} interrupted (reached v{}).", target, current)
        record["retry"] = retry

    try:
        await lease.write(current, min_readable, keep_claim=False, **record)

        logger.info("Released the schema convergence claim.")
    except ClaimLost:
        logger.warning("The schema convergence claim had already changed, so it was left as it is.")
    except Exception as e:
        logger.warning("Couldn't release the schema convergence claim, so it will expire instead: {!r}", e)
