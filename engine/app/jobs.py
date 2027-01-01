"""
The engine's once-a-minute work on the production slot.

App Service and containers run it with APScheduler, registered in the FastAPI
lifespan (``app.main``). Function Apps run it from the timer function in
``function_app.py``, within the invocation, as Azure Functions expects work to
complete before an invocation returns.
"""

import asyncio
from functools import partial

from fastapi import FastAPI, HTTPException

from app.logs.logs import ipam_logger as logger
from app.routers import azure
from app.schema import run_upgrade
from app.service_mode import UPGRADE_MODES, refresh_mode, schema_confirmed


async def run_minute_job(app: FastAPI, run_limit=None):
    """
    Bring the database up to this build's schema if it isn't yet, then, once it's current,
    reconcile Reservations with Azure. Returns whether reconciliation ran. A Function App passes
    a ``run_limit`` for preparing the database, so its invocation ends inside the execution timeout.
    """

    if app.state.service_mode in UPGRADE_MODES:
        try:
            await run_upgrade(run_limit)
        except Exception as e:
            # Only reading the schema document or claiming the upgrade raises. The next run tries both again.
            logger.warning("Couldn't read the schema control document or claim the upgrade: {!r}", e)

        await refresh_mode(app, force=True)

    # Also checks the compatibility floor again when it's due, here and between Spaces as reconciliation
    # writes them, so a build a newer one has overtaken stops writing.
    if not await schema_confirmed(app):
        return False

    await azure.match_resv_to_vnets(proceed=partial(schema_confirmed, app))

    return True


async def scheduled_job(app: FastAPI, start_engine):
    """
    The once-a-minute job, as APScheduler runs it on App Service and in containers. Like a Function
    App's timer, it first starts the engine, which only does anything if the database couldn't be used.
    """

    try:
        await start_engine(app)
        await run_minute_job(app)
    except asyncio.CancelledError:
        # The scheduler can't wait for a run in progress when the engine shuts down, so it cancels it and
        # discards the task. Each Space is saved in a single conditional write and convergence keeps its
        # completed work, so the next run finishes the rest.
        logger.info("Scheduled work interrupted by shutdown, it will run again after startup")
    # Each failure is logged here rather than raised, which would have the scheduler report it again
    except HTTPException as e:
        # Classified where it was raised, such as an expired secret or throttling, with any Azure error logged there
        logger.error("Reservation check failed: {}", e)
    except Exception as e:
        logger.exception("Reservation check failed: {!r}", e)
