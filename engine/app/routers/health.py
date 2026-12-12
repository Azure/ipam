import asyncio

from azure.cosmos.exceptions import CosmosHttpResponseError
from fastapi import APIRouter, Depends, HTTPException
from fastapi.responses import JSONResponse

from app.config_check import check_config
from app.dependencies import UNAUTHORIZED, validate_token
from app.engine_access import EngineAccessError
from app.globals import globals
from app.logs.logs import ipam_logger as logger
from app.routers.common.resource_graph import arg_query_client
from app.schema import UpgradeState, upgrade_status
from app.schema.control import read_schema_doc, read_schema_item

router = APIRouter(
    prefix="/health",
    tags=["health"]
)

# Bound each dependency probe so a hung dependency can't stall the whole report.
HEALTH_CHECK_TIMEOUT = 10


class CheckFailed(Exception):
    """A failed check whose message is safe to return to the caller."""


async def _check_config():
    """Verify required settings are present and every Key Vault reference resolved (no network)."""

    result = check_config()

    if not result.ok:
        raise CheckFailed(result.message)


def _cosmos_detail(e):
    """A safe description of a Cosmos DB failure. The full error is logged."""

    if isinstance(e, CosmosHttpResponseError) and e.status_code:
        return f"Unable to read from Cosmos DB (HTTP {e.status_code})."

    return "Unable to read from Cosmos DB."


async def _check_cosmos():
    """Point-read the schema document: proves reachability + identity + read access."""

    try:
        await read_schema_doc()
    except Exception as e:
        logger.error("Health check could not read from Cosmos DB: {}", e)

        raise CheckFailed(_cosmos_detail(e)) from e


async def _check_arm():
    """Minimal Resource Graph query: proves engine SP token + ARM reachability + RBAC."""

    await arg_query_client("Resources | project id | limit 1")


async def _run_check(check):
    """
    Run one dependency check, bounded by a timeout, and normalize the result.

    Any user who can sign in can call this endpoint, so only messages written for
    the purpose are returned. Raw errors, which can include resource names and
    identifiers, are logged instead.
    """

    try:
        await asyncio.wait_for(check(), timeout=HEALTH_CHECK_TIMEOUT)

        return {"ok": True}
    except TimeoutError:
        return {"ok": False, "detail": f"Timed out after {HEALTH_CHECK_TIMEOUT}s."}
    except HTTPException as e:
        return {"ok": False, "detail": str(e.detail)}
    except EngineAccessError as e:
        return {"ok": False, "detail": e.problem.message}
    except CheckFailed as e:
        return {"ok": False, "detail": str(e)}
    except Exception as e:
        logger.error("Health check '{}' failed: {}", check.__name__.strip("_"), e)

        return {"ok": False, "detail": "Unexpected error, see the Application Log for details."}


def _describe_upgrade(status, versions):
    """The production slot's schema check, describing where preparing the database stands."""

    if status.state == UpgradeState.CURRENT:
        return {"ok": True, "detail": versions}

    update = f"Database update to v{status.target}"

    if status.state == UpgradeState.IN_PROGRESS:
        claim = status.claim
        detail = f"{update} in progress since {claim.get('claimedAt')}, last renewed {claim.get('renewedAt')}"
    elif status.state == UpgradeState.RETRYING:
        retry = status.retry
        detail = (
            f"{update} retrying after a temporary error ({retry.get('error')}) at {retry.get('faultedAt')},"
            f" next attempt {retry.get('retryAt')}"
        )
    elif status.state == UpgradeState.FAILED:
        failure = status.failure
        detail = (
            f"{update} failed at {failure.get('failedAt')} in step {failure.get('step')} ({failure.get('error')})."
            " The Application Log contains the full error. Azure IPAM retries the update when it restarts"
        )
    else:
        detail = f"{update} required and not yet started"

    return {"ok": False, "detail": f"{detail} ({versions})."}


async def _evaluate_schema():
    """
    Report code-vs-data schema compatibility as its own check (distinct from
    ``cosmos`` so a version mismatch isn't misread as a connectivity failure).

    Mode-aware: data behind this build is a real problem in production, where it
    says how preparing the database is going, but is EXPECTED on a staging slot,
    which never converges until after the swap. Always carries the version numbers
    in ``detail``.
    """

    try:
        doc = await asyncio.wait_for(read_schema_item(), timeout=HEALTH_CHECK_TIMEOUT)
    except Exception as e:
        logger.error("Health check could not read the schema version: {}", e)

        return {"ok": False, "detail": f"Unable to read schema version. {_cosmos_detail(e)}"}

    current = int(doc.get("current", 0)) if doc else 0
    min_readable = int(doc.get("minReadable", 0)) if doc else 0
    code = globals.SCHEMA_VERSION

    versions = f"code v{code}, current v{current}, minReadable v{min_readable}"

    if code < min_readable:
        return {"ok": False, "detail": f"Incompatible — this build is older than the data ({versions})."}

    if current < code and not globals.IS_PRODUCTION_SLOT:
        return {"ok": True, "detail": f"Convergence pending, expected pre-swap in staging ({versions})."}

    return _describe_upgrade(upgrade_status(doc), versions)


@router.get(
    "",
    summary="Azure IPAM Dependency Health Check",
    dependencies=[Depends(validate_token)],
    responses=UNAUTHORIZED,
    status_code=200
)
async def get_health():
    """
    Live checklist of the engine's dependencies and internal state (config,
    Cosmos, ARM, schema compatibility).

    Always returns HTTP 200 when the request itself is authenticated and served;
    the ``ok`` flag and per-check results convey whether anything is wrong.
    Requires a valid token but not admin, and is intentionally Cosmos-independent
    to run (so it can still report a Cosmos outage).
    """

    dep_names = ("config", "cosmos", "arm")
    dep_checks = (_check_config, _check_cosmos, _check_arm)

    dep_results = await asyncio.gather(*(_run_check(check) for check in dep_checks))

    report = dict(zip(dep_names, dep_results))
    report["schema"] = await _evaluate_schema()

    overall = all(result["ok"] for result in report.values())

    return JSONResponse({"ok": overall, "checks": report}, status_code=200)
