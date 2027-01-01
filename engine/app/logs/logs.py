import json
import logging
import os
import sys
import tempfile
from pathlib import Path

from loguru import logger
from loguru._defaults import LOGURU_FORMAT

# sys.tracebacklimit = 2

# Opt-in, as a logged traceback then shows the value of every variable in each frame, such as a caller's access token
DIAGNOSTIC_LOGGING = os.environ.get('IPAM_DIAGNOSTIC_LOGGING', '').strip().lower() == 'true'

class InterceptHandler(logging.Handler):
    loglevel_mapping = {
        50: 'CRITICAL',
        40: 'ERROR',
        30: 'WARNING',
        20: 'INFO',
        10: 'DEBUG',
        0: 'NOTSET',
    }

    def emit(self, record):
        try:
            level = logger.level(record.levelname).name
        except AttributeError:
            level = self.loglevel_mapping[record.levelno]

        frame, depth = logging.currentframe(), 2
        while frame.f_code.co_filename == logging.__file__:
            frame = frame.f_back
            depth += 1

        log = logger.bind(request_id='app')
        log.opt(
            depth=depth,
            exception=record.exc_info
        ).log(level,record.getMessage())

class IPAMLogger:

    @classmethod
    def make_logger(cls,config_path: Path):

        config = cls.load_config(config_path)
        logging_config = config.get('logger')

        logger = cls.customize_logging(
            os.environ.get('IPAM_LOGFILE_LOCATION', os.path.join(tempfile.gettempdir(), "logs", "ipam.log")),
            level=logging_config.get('level'),
            retention=logging_config.get('retention'),
            rotation=logging_config.get('rotation'),
            # format=logging_config.get('format')
            format=LOGURU_FORMAT,
            diagnose=DIAGNOSTIC_LOGGING
        )

        if DIAGNOSTIC_LOGGING:
            logger.warning(
                "Diagnostic logging is on (IPAM_DIAGNOSTIC_LOGGING), so logged errors include the values of "
                "variables, which can contain sensitive data such as access tokens. Remove the setting once "
                "you've finished troubleshooting."
            )

        return logger

    @classmethod
    def customize_logging(cls,
        filepath: Path,
        level: str,
        rotation: str,
        retention: str,
        format: str,
        diagnose: bool
    ):
        logger.remove()
        logger.add(
            sys.stdout,
            enqueue=True,
            backtrace=False,
            diagnose=diagnose,
            colorize=(False if os.environ.get('WEBSITE_HOSTNAME') else True),
            level=level.upper(),
            format=format
        )
        logger.add(
            str(filepath),
            rotation=rotation,
            retention=retention,
            enqueue=True,
            backtrace=True,
            diagnose=diagnose,
            level='DEBUG',
            format=format
        )

        logging.basicConfig(handlers=[InterceptHandler()], level=40)
        logging.getLogger("uvicorn.access").handlers = [InterceptHandler()]

        for _log in ['uvicorn', 'fastapi', 'azure']:
            _logger = logging.getLogger(_log)
            _logger.handlers = [InterceptHandler()]

        return logger.bind(request_id=None, method=None)

    @classmethod
    def load_config(cls, config_path):
        config = None
        with open(config_path) as config_file:
            config = json.load(config_file)
        return config

config_path = Path(__file__).with_name("config.json")
ipam_logger = IPAMLogger.make_logger(config_path)
