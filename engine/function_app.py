import os
import sys

if os.environ.get('WEBSITE_RUN_FROM_PACKAGE') == '1':
    package_path = os.path.abspath(os.path.join(os.path.dirname(__file__), 'packages'))
    sys.path.append(package_path)

import logging
import traceback
from datetime import UTC, datetime

import azure.functions as func

from app.logs.logs import ipam_logger as logger
from app.main import SERVICE_MODE_PRODUCTION, start_engine
from app.main import app as ipam
from app.routers.azure import match_resv_to_vnets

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
        # startup checks and only reconciles once they've put the engine in production mode.
        await start_engine(ipam)

        if ipam.state.service_mode != SERVICE_MODE_PRODUCTION:
            logger.info("Skipping reservation reconciliation in '{}' mode.", ipam.state.service_mode)
            return

        await match_resv_to_vnets()
    except Exception as e:
        logger.error('Error running network check loop!')
        tb = traceback.format_exc()
        logger.debug(tb)
        raise e

app.register_blueprint(timer_blueprint)
