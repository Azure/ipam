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

While serving, the instance reads the document again at most every ``COMPAT_CHECK_SECONDS``,
when an API request or the once-a-minute job finds the check due. A newer build raises the
document's ``minReadable`` before a step this build can't read the result of, so this build
then switches to ``incompatible`` for good and refuses every later write (``block_writes()``),
rather than serving until it restarts. A read is bounded by ``SCHEMA_READ_TIMEOUT_SECONDS``,
and only one runs at a time: other requests carry on with the mode as it stands. A read that
fails, or returns a document this build can't rely on, doesn't confirm the schema. If none
has for ``COMPAT_MAX_AGE_SECONDS``, API requests are refused, and ``/api/status`` reports
``databaseUnavailable``, until one does, as the instance can no longer tell whether it may
still write. Polling ``/api/status`` then also retries the read, so an instance that gets
no other requests recovers.

Outside ``production``, every API route except ``/api/status`` and ``/api/health``
returns ``503``, while the interface's files are still served.
"""

import asyncio
import time

from fastapi import FastAPI, Request
from fastapi.responses import JSONResponse

from app.logs.logs import ipam_logger as logger
from app.routers.common.cosmos import block_writes
from app.schema import UpgradeState, compatibility, upgrade_status
from app.schema.control import read_schema_item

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

# How often, at most, a serving instance checks the database's compatibility floor again.
COMPAT_CHECK_SECONDS = 30

# How long a read of the schema control document may take, so a request that triggers one isn't held up.
SCHEMA_READ_TIMEOUT_SECONDS = 2

# How long a serving instance goes on without confirming the schema before refusing API requests.
COMPAT_MAX_AGE_SECONDS = 300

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

    if status.state == UpgradeState.INCOMPATIBLE:
        return SERVICE_MODE_INCOMPATIBLE

    if status.state == UpgradeState.CURRENT:
        return SERVICE_MODE_PRODUCTION

    if status.state == UpgradeState.FAILED:
        return SERVICE_MODE_UPGRADE_FAILED

    return SERVICE_MODE_UPGRADING


def set_mode(app: FastAPI, mode, compat=None, confirmed=False):
    """
    Set the service mode, logging a change the database decided. ``compat`` is the compatibility
    result the mode was decided from, and ``confirmed`` that it was decided from a fresh read.
    """

    previous = getattr(app.state, "service_mode", None)

    # The floor is never lowered, so a build older than the data stays so for the life of the process,
    # whatever an earlier read that finishes later reports.
    if previous == SERVICE_MODE_INCOMPATIBLE and mode != SERVICE_MODE_INCOMPATIBLE:
        return

    app.state.service_mode = mode
    app.state.mode_checked_at = time.monotonic()

    if confirmed:
        app.state.schema_confirmed_at = app.state.mode_checked_at

    if compat is not None:
        app.state.compat = compat

    if mode == SERVICE_MODE_INCOMPATIBLE:
        block_writes()

    if previous is None or mode == previous:
        return

    if mode == SERVICE_MODE_INCOMPATIBLE:
        # Starting the engine logs this itself.
        if previous == SERVICE_MODE_PRODUCTION or previous in UPGRADE_MODES:
            logger.error(
                "A newer build has changed the database in a way this one can't read; API disabled. {}",
                compat.detail if compat else "",
            )
    elif previous == SERVICE_MODE_PRODUCTION:
        logger.warning("The database is no longer prepared for this build; API disabled until it is.")
    elif previous not in UPGRADE_MODES:
        return
    elif mode == SERVICE_MODE_PRODUCTION:
        logger.warning("The database is ready for this build; API enabled.")
    elif mode == SERVICE_MODE_UPGRADE_FAILED:
        logger.error("The database update failed; API remains disabled. /api/health reports the cause.")
    else:
        logger.warning("Retrying the failed database update; API remains disabled until it completes.")


def confirmation_expired(app: FastAPI):
    """Whether this instance has gone too long without confirming the schema to keep serving, or never has."""

    confirmed = getattr(app.state, "schema_confirmed_at", None)

    return confirmed is None or time.monotonic() - confirmed > COMPAT_MAX_AGE_SECONDS


def reported_mode(app: FastAPI):
    """
    The service mode as ``/api/status`` reports it. A serving instance that can't confirm the schema
    reports ``databaseUnavailable``, as it refuses API requests as it does when the database is.
    """

    mode = getattr(app.state, "service_mode", None)

    if mode == SERVICE_MODE_PRODUCTION and confirmation_expired(app):
        return SERVICE_MODE_DATABASE_UNAVAILABLE

    return mode


def _refresh_interval(mode):
    """How often the schema control document is read again in this mode, or ``None`` if it isn't."""

    if mode in UPGRADE_MODES:
        return MODE_REFRESH_SECONDS

    if mode == SERVICE_MODE_PRODUCTION:
        return COMPAT_CHECK_SECONDS

    return None


async def refresh_mode(app: FastAPI, force=False):
    """
    While the database decides the service mode, read it again: at most every
    MODE_REFRESH_SECONDS while upgrading, and every COMPAT_CHECK_SECONDS while serving,
    unless forced. A request that arrives while another is reading keeps the current
    mode rather than waiting, unless it can't be served without a fresh read.
    """

    mode = getattr(app.state, "service_mode", None)

    if _refresh_interval(mode) is None:
        return

    # A request waits for a read in progress only when it can't be served without one.
    if _refresh_lock.locked() and not force and reported_mode(app) != SERVICE_MODE_DATABASE_UNAVAILABLE:
        return

    async with _refresh_lock:
        # Another read may have changed the mode while this one waited.
        interval = _refresh_interval(getattr(app.state, "service_mode", None))

        if interval is None or (not force and time.monotonic() - app.state.mode_checked_at < interval):
            return

        try:
            doc = await asyncio.wait_for(read_schema_item(), timeout=SCHEMA_READ_TIMEOUT_SECONDS)

            # Compatibility and upgrade status both come from this one read.
            compat = compatibility(doc)
            status = upgrade_status(doc)
        except Exception as e:
            app.state.mode_checked_at = time.monotonic()
            logger.warning("Couldn't read the database schema version: {!r}", e)
            return

        set_mode(app, mode_for(status), compat=compat, confirmed=True)


async def schema_confirmed(app: FastAPI):
    """
    Whether this instance may still write as it serves, for work that isn't an API request,
    such as reconciliation. Reads the schema control document again first if the check is due.
    """

    await refresh_mode(app)

    return app.state.service_mode == SERVICE_MODE_PRODUCTION and not confirmation_expired(app)


def _database_unavailable_response():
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


async def blocked_response(request: Request):
    """
    The 503 for an API request the service mode doesn't allow, or ``None`` if it may
    proceed. Static interface paths, /api/status and /api/health are always allowed.
    """

    path = request.url.path

    if not path.startswith("/api"):
        return None

    if path in ALLOWED_API_PATHS:
        # The mode they report is kept current while upgrading, and while a serving instance can't
        # confirm the schema, so polling them recovers it. Otherwise they don't add reads of the database.
        if reported_mode(request.app) in UPGRADE_MODES | {SERVICE_MODE_DATABASE_UNAVAILABLE}:
            await refresh_mode(request.app)

        return None

    await refresh_mode(request.app)

    mode = getattr(request.app.state, "service_mode", SERVICE_MODE_PRODUCTION)

    if mode == SERVICE_MODE_PRODUCTION:
        return _database_unavailable_response() if confirmation_expired(request.app) else None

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
        return _database_unavailable_response()

    return JSONResponse(
        {"error": "Azure IPAM is currently in staging mode."},
        status_code=503,
    )
