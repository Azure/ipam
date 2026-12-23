import os
from datetime import UTC, datetime

from fastapi import APIRouter, Request
from fastapi.responses import JSONResponse

from app.globals import globals
from app.models import Status, rfc3339
from app.service_mode import reported_mode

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

    mode = reported_mode(request.app)
    compat = getattr(request.app.state, "compat", None)

    status_message = {
        "status": "OK",
        "version": globals.IPAM_VERSION,
        "stack": globals.DEPLOYMENT_STACK,
        "environment": globals.AZURE_ENV,
        "startTime": globals.START_TIME,
        # Lets a client judge any instance's startTime against a moment it recorded, such as just
        # before an action that restarts the service, rather than against another instance's startTime.
        "serverTime": rfc3339(datetime.now(UTC)),
        "mode": mode,
        # Kept when the database becomes unavailable, so an update can still rule out a release that can't read it
        "requiredSchema": compat.db_min_readable if compat else None
    }

    if (is_container):
        image = {
            "imageId": os.environ.get('VITE_CONTAINER_IMAGE_ID'),
            "imageVersion": os.environ.get('VITE_CONTAINER_IMAGE_VERSION'),
            "imageCodename": os.environ.get('VITE_CONTAINER_IMAGE_CODENAME'),
            "imagePrettyName": os.environ.get('VITE_CONTAINER_IMAGE_PRETTY_NAME')
        }

        # Deprecated names, remove in v5.0.0. This route returns its own response, so ImageDetails
        # doesn't add them here.
        image |= {
            "image_id": image["imageId"],
            "image_version": image["imageVersion"],
            "image_codename": image["imageCodename"],
            "image_pretty_name": image["imagePrettyName"]
        }

        status_message["container"] = image

    return JSONResponse(status_message)
