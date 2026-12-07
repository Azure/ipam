import os
from datetime import UTC, datetime

from fastapi import APIRouter, Request
from fastapi.responses import JSONResponse

from app.globals import globals
from app.models import Status

router = APIRouter(
    prefix="/status",
    tags=["status"]
)

@router.get(
    "",
    summary="Get Azure IPAM Status",
    response_model=Status,
    status_code = 200
)
async def get_status(request: Request):
    is_container = (
        os.environ.get('WEBSITE_STACK') == 'DOCKER' or
        os.environ.get('KUBERNETES_SERVICE_HOST') or
        os.path.exists('/.dockerenv')
    )

    mode = getattr(request.app.state, "service_mode", None)

    status_message = {
        "status": "OK",
        "version": globals.IPAM_VERSION,
        "stack": globals.DEPLOYMENT_STACK,
        "environment": globals.AZURE_ENV,
        "start_time": globals.START_TIME,
        # Lets a client judge any instance's start_time against a moment it recorded, such as just
        # before an action that restarts the service, rather than against another instance's start_time.
        "server_time": datetime.now(UTC).isoformat(timespec='seconds').replace('+00:00', 'Z'),
        "mode": mode
    }

    if (is_container):
        status_message["container"] = {
            "image_id": os.environ.get('VITE_CONTAINER_IMAGE_ID'),
            "image_version": os.environ.get('VITE_CONTAINER_IMAGE_VERSION'),
            "image_codename": os.environ.get('VITE_CONTAINER_IMAGE_CODENAME'),
            "image_pretty_name": os.environ.get('VITE_CONTAINER_IMAGE_PRETTY_NAME')
        }

    return JSONResponse(status_message)
