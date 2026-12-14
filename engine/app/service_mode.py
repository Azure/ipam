"""
The engine's service mode: whether it serves its API, and if not, why.

The mode is set as the engine starts (see ``start_engine`` in ``app.main``):

* ``production``: serving normally.
* ``staging``: running in a deployment slot that hasn't been swapped into production.
* ``incompatible``: this build is older than the data in the database.
* ``upgrading``: the database is being prepared for this build.
* ``upgradeFailed``: preparing the database stopped on a fault a retry can't fix.
* ``databaseUnavailable``: the engine can't reach or use its database. The engine tries
  to start again every minute, and the mode is then set as above.

On the production slot, the mode follows the database rather than this process: it's
``upgrading`` until any instance has converged the data to this build's schema, so
every instance gives the same answer, whichever one is doing the work. While in one
of those modes, an API request reads the schema control document again, at most every
``MODE_REFRESH_SECONDS``, so the instance starts serving as soon as the data is current.

Outside ``production``, every API route except ``/api/status`` and ``/api/health``
returns ``503``, while the interface's files are still served.
"""

import asyncio
import time

from fastapi import FastAPI, Request
from fastapi.responses import JSONResponse

from app.logs.logs import ipam_logger as logger
from app.schema import UpgradeState, read_upgrade_status

SERVICE_MODE_PRODUCTION = "production"
SERVICE_MODE_STAGING = "staging"
SERVICE_MODE_INCOMPATIBLE = "incompatible"
SERVICE_MODE_UPGRADING = "upgrading"
SERVICE_MODE_UPGRADE_FAILED = "upgradeFailed"
SERVICE_MODE_DATABASE_UNAVAILABLE = "databaseUnavailable"

# Modes the database decides, so they're checked again while the engine is in one.
UPGRADE_MODES = {SERVICE_MODE_UPGRADING, SERVICE_MODE_UPGRADE_FAILED}

# Modes the engine runs its once-a-minute job in. While the database is unavailable, the job retries starting the engine.
SCHEDULED_MODES = {SERVICE_MODE_PRODUCTION, SERVICE_MODE_DATABASE_UNAVAILABLE} | UPGRADE_MODES

# How often, at most, a request checks the database again while upgrading.
MODE_REFRESH_SECONDS = 5

# Sent with the 503 while upgrading, so clients know when to try again.
UPGRADING_RETRY_AFTER_SECONDS = 30

# Sent with the 503 while the database is unavailable, as often as the engine tries it again.
DATABASE_RETRY_AFTER_SECONDS = 60

# API paths that remain reachable even when the engine is not in production mode
# (so a deploy pipeline can verify health/version on the staging slot).
ALLOWED_API_PATHS = {"/api/status", "/api/health"}

_refresh_lock = asyncio.Lock()


def mode_for(status):
    """The service mode for the database's upgrade status, on the production slot."""

    if status.state == UpgradeState.CURRENT:
        return SERVICE_MODE_PRODUCTION

    if status.state == UpgradeState.FAILED:
        return SERVICE_MODE_UPGRADE_FAILED

    return SERVICE_MODE_UPGRADING


def set_mode(app: FastAPI, mode):
    """Set the service mode, logging a change the database decided."""

    previous = getattr(app.state, "service_mode", None)

    app.state.service_mode = mode
    app.state.mode_checked_at = time.monotonic()

    if previous not in UPGRADE_MODES or mode == previous:
        return

    if mode == SERVICE_MODE_PRODUCTION:
        logger.warning("The database is ready for this build; API enabled.")
    elif mode == SERVICE_MODE_UPGRADE_FAILED:
        logger.error("The database update failed; API remains disabled. /api/health reports the cause.")
    else:
        logger.warning("Retrying the failed database update; API remains disabled until it completes.")


async def refresh_mode(app: FastAPI, force=False):
    """
    While the database decides the service mode, read it again, at most every
    MODE_REFRESH_SECONDS unless forced. A request that arrives while another is
    reading keeps the current mode rather than waiting.
    """

    if getattr(app.state, "service_mode", None) not in UPGRADE_MODES:
        return

    if _refresh_lock.locked() and not force:
        return

    async with _refresh_lock:
        if not force and time.monotonic() - app.state.mode_checked_at < MODE_REFRESH_SECONDS:
            return

        try:
            status = await read_upgrade_status()
        except Exception as e:
            app.state.mode_checked_at = time.monotonic()
            logger.warning("Couldn't read the database schema version: {!r}", e)
            return

        set_mode(app, mode_for(status))


async def blocked_response(request: Request):
    """
    The 503 for an API request the service mode doesn't allow, or ``None`` if it may
    proceed. Static interface paths, /api/status and /api/health are always allowed.
    """

    path = request.url.path

    if not path.startswith("/api"):
        return None

    await refresh_mode(request.app)

    mode = getattr(request.app.state, "service_mode", SERVICE_MODE_PRODUCTION)

    if mode == SERVICE_MODE_PRODUCTION or path in ALLOWED_API_PATHS:
        return None

    if mode == SERVICE_MODE_INCOMPATIBLE:
        compat = getattr(request.app.state, "compat", None)

        return JSONResponse(
            {
                "error": "Azure IPAM is running code incompatible with the current database schema.",
                "detail": compat.detail if compat else None,
            },
            status_code=503,
        )

    if mode == SERVICE_MODE_UPGRADING:
        return JSONResponse(
            {"error": "Azure IPAM is preparing its database. Try again shortly."},
            status_code=503,
            headers={"Retry-After": str(UPGRADING_RETRY_AFTER_SECONDS)},
        )

    if mode == SERVICE_MODE_UPGRADE_FAILED:
        return JSONResponse(
            {
                "error": (
                    "Azure IPAM couldn't prepare its database. An administrator can identify the cause"
                    " in /api/health and the Application Log."
                )
            },
            status_code=503,
        )

    if mode == SERVICE_MODE_DATABASE_UNAVAILABLE:
        return JSONResponse(
            {
                "error": (
                    "Azure IPAM can't access its database. An administrator can identify the cause"
                    " in /api/health and the Application Log."
                )
            },
            status_code=503,
            headers={"Retry-After": str(DATABASE_RETRY_AFTER_SECONDS)},
        )

    return JSONResponse(
        {"error": "Azure IPAM is currently in staging mode."},
        status_code=503,
    )
