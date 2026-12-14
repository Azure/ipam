import os
import sys

if os.environ.get('WEBSITE_RUN_FROM_PACKAGE') == '1':
    package_path = os.path.abspath(os.path.join(os.path.dirname(__file__), 'packages'))
    sys.path.append(package_path)

import logging
import traceback
from datetime import UTC, datetime

import azure.functions as func

from app.jobs import run_minute_job
from app.logs.logs import ipam_logger as logger
from app.main import app as ipam
from app.main import start_engine
from app.schema.convergence import FUNCTION_RUN_LIMIT_SECONDS
from app.service_mode import SERVICE_MODE_PRODUCTION, UPGRADE_MODES

azureLogger = logging.getLogger('azure')
azureLogger.setLevel(logging.ERROR)

app = func.AsgiFunctionApp(
    app=ipam,
    http_auth_level=func.AuthLevel.ANONYMOUS,
    function_name="ipam"
)

timer_blueprint = func.Blueprint()

@timer_blueprint.function_name("sentinel")
@timer_blueprint.timer_trigger(schedule="0 * * * * *", arg_name="mytimer", run_on_startup=False, use_monitor=False)
async def ipam_sentinel(mytimer: func.TimerRequest) -> None:
    utc_timestamp = datetime.now(UTC).isoformat()

    logger.info('Azure IPAM Sentinel function was triggered')

    if mytimer.past_due:
        logger.debug(f'The timer is past due ({utc_timestamp})!')

    try:
        # The timer can fire before the first HTTP request starts the engine, so it runs the same
        # startup checks, and retries them every minute while the database can't be used. On the
        # production slot it then runs the engine's once-a-minute work within this invocation, as
        # Azure Functions expects work to complete before an invocation returns: preparing the
        # database for this build if it isn't yet, then reconciling Reservations.
        await start_engine(ipam)

        mode = ipam.state.service_mode

        if mode != SERVICE_MODE_PRODUCTION and mode not in UPGRADE_MODES:
            logger.info("Skipping reservation reconciliation in '{}' mode.", mode)
            return

        if not await run_minute_job(ipam, run_limit=FUNCTION_RUN_LIMIT_SECONDS):
            logger.info("Skipping reservation reconciliation in '{}' mode.", ipam.state.service_mode)
    except Exception as e:
        logger.error('Error running network check loop!')
        tb = traceback.format_exc()
        logger.debug(tb)
        raise e

app.register_blueprint(timer_blueprint)
