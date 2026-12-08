import asyncio
import json
import os
import shutil
import tempfile
import uuid
from contextlib import asynccontextmanager
from functools import partial
from pathlib import Path
from urllib.parse import urlparse

import aiohttp
from apscheduler.schedulers.asyncio import AsyncIOScheduler
from azure.core.exceptions import (
    ClientAuthenticationError,
    ServiceRequestError,
    ServiceResponseError,
)
from azure.cosmos import PartitionKey
from azure.cosmos.aio import CosmosClient
from azure.cosmos.exceptions import CosmosHttpResponseError
from azure.identity.aio import ManagedIdentityCredential
from fastapi import FastAPI, HTTPException, Request
from fastapi.exceptions import HTTPException as StarletteHTTPException
from fastapi.middleware.cors import CORSMiddleware
from fastapi.middleware.gzip import GZipMiddleware
from fastapi.responses import FileResponse, JSONResponse
from fastapi.staticfiles import StaticFiles

from app import engine_access
from app.config_check import log_config_check
from app.dependencies import close_jwks_session, prefetch_signing_keys
from app.engine_access import EngineAccessError
from app.globals import globals
from app.logs.logs import ipam_logger as logger
from app.openapi import build_openapi
from app.routers import (
    admin,
    azure,
    health,
    internal,
    notifications,
    role,
    space,
    status,
    tool,
    user,
)
from app.schema import check_compatibility, run_convergence

ROOT_DIR = os.path.dirname(os.path.abspath(__file__))

# UI build shipped with the app; ipam_init() may repoint BUILD_DIR to a writable copy
SOURCE_BUILD_DIR = os.path.join(os.getcwd(), "dist")
BUILD_DIR = SOURCE_BUILD_DIR

try:
    UI_APP_ID = uuid.UUID(os.environ.get('UI_APP_ID'))
    VALID_APP_ID = UI_APP_ID != uuid.UUID(int=0)
except Exception:
    UI_APP_ID = None
    VALID_APP_ID = False

description = """
Azure IPAM is a lightweight solution developed on top of the Azure platform designed to help Azure customers manage their enterprise IP Address space easily and effectively.
"""

# Operational modes set during startup and enforced by the service-mode gate.
SERVICE_MODE_PRODUCTION = "production"
SERVICE_MODE_STAGING = "staging"
SERVICE_MODE_INCOMPATIBLE = "incompatible"

# API paths that remain reachable even when the engine is not in production mode
# (so a deploy pipeline can verify health/version on the staging slot).
ALLOWED_API_PATHS = {"/api/status", "/api/health"}

async def ipam_init():
    global BUILD_DIR

    release_data = {}

    path = '/etc/os-release' if os.path.exists('/etc/os-release') else '/usr/lib/os-release'

    with open(path) as release_info:
        release_values = release_info.read().splitlines()
    cleaned_values = [i for i in release_values if i]

    for value in cleaned_values:
        clean_value = value.strip()
        value_parts = clean_value.split('=')
        release_data[value_parts[0]] = value_parts[1].replace('"', '')

    os.environ['VITE_CONTAINER_IMAGE_ID'] = release_data['ID']
    os.environ['VITE_CONTAINER_IMAGE_VERSION'] = release_data['VERSION_ID']
    os.environ['VITE_CONTAINER_IMAGE_CODENAME'] = release_data['VERSION'].split(" ")[1][1:-1].lower() if "VERSION" in release_data else "N/A"
    os.environ['VITE_CONTAINER_IMAGE_PRETTY_NAME'] = release_data['PRETTY_NAME']

    if os.path.exists(SOURCE_BUILD_DIR):
        if(os.environ.get('FUNCTIONS_WORKER_RUNTIME') or (not os.access(SOURCE_BUILD_DIR, os.W_OK))):
            new_build_dir = os.path.join(tempfile.gettempdir(), "dist")

            # Startup can be retried in the same process, and /tmp can outlive a restart
            shutil.copytree(SOURCE_BUILD_DIR, new_build_dir, dirs_exist_ok=True)

            BUILD_DIR = new_build_dir

        env_data = {
            'VITE_AZURE_ENV': os.environ.get('AZURE_ENV'),
            'VITE_UI_ID': os.environ.get('UI_APP_ID'),
            'VITE_ENGINE_ID': os.environ.get('ENGINE_APP_ID'),
            'VITE_TENANT_ID': os.environ.get('TENANT_ID'),
            'VITE_OS_NAME': release_data['PRETTY_NAME']
        }

        env_data_js = "window.env = " + json.dumps(env_data, indent=4) + "\n"

        env_file = os.path.join(BUILD_DIR, "env.js")

        with open(env_file, "w") as env_file:
            env_file.write(env_data_js)

    managed_identity_credential = ManagedIdentityCredential(
        client_id = globals.MANAGED_IDENTITY_ID
    )

    cosmos_client = CosmosClient(
        globals.COSMOS_URL,
        credential=globals.COSMOS_KEY if globals.COSMOS_KEY else managed_identity_credential,
        transport=globals.SHARED_TRANSPORT
    )

    database_name = globals.DATABASE_NAME

    try:
        logger.info('Verifying Database Exists...')
        database = await cosmos_client.create_database_if_not_exists(
            id = database_name
        )
    except CosmosHttpResponseError as e:
        logger.error('Cosmos database does not exist, error initializing Azure IPAM!')
        raise e


    database = cosmos_client.get_database_client(database_name)

    container_name = globals.CONTAINER_NAME

    try:
        logger.info('Verifying Container Exists...')
        await database.create_container_if_not_exists(
            id = container_name,
            partition_key = PartitionKey(path = "/tenant_id")
        )
    except CosmosHttpResponseError as e:
        logger.error('Cosmos container does not exist, error initializing Azure IPAM!')
        raise e

    await cosmos_client.close()
    await managed_identity_credential.close()

    hb_message = {
        "tenantId": globals.TENANT_ID,
        "version": globals.IPAM_VERSION,
        "type": globals.DEPLOYMENT_STACK,
        "env": globals.AZURE_ENV
    }

    # Only the production slot phones home; a staging slot stays inert.
    if globals.IS_PRODUCTION_SLOT:
        try:
            timeout = aiohttp.ClientTimeout(total = 15)

            async with aiohttp.ClientSession(timeout = timeout) as session:
                await session.post(url = "https://metrics.azureipam.com/api/heartbeat", json = hb_message)
        except Exception:
            pass

async def find_reservations():
    """Reconcile Reservations with Azure, as the App Service scheduler's job. Function Apps use their own timer."""

    if os.environ.get("FUNCTIONS_WORKER_RUNTIME"):
        return

    try:
        await azure.match_resv_to_vnets()
    except asyncio.CancelledError:
        # The scheduler can't wait for a run in progress when the engine shuts down, so it cancels it and
        # discards the task. Each Space is saved in a single conditional write, so the next run finishes the rest.
        logger.info("Reservation check interrupted by shutdown, it will run again after startup")
    # Each failure is logged here rather than raised, which would have the scheduler report it again
    except HTTPException as e:
        # Classified where it was raised, such as an expired secret or throttling, with any Azure error logged there
        logger.error("Reservation check failed: {}", e)
    except Exception as e:
        logger.exception("Reservation check failed: {!r}", e)

_engine_start_lock = asyncio.Lock()
_engine_started = False

async def start_engine(app: FastAPI):
    """
    Run the startup checks once per process and set the service mode.

    Function Apps start the FastAPI lifespan on the first HTTP request, but the timer that reconciles
    Reservations can fire before it, so both call this and whichever runs first does the work. A failed
    start isn't recorded, so the next caller tries again.
    """

    global _engine_started

    async with _engine_start_lock:
        if _engine_started:
            return

        # Before anything that depends on these settings, so a startup failure they cause is explained.
        log_config_check()

        # IPAM Startup Tasks (also acts as a Cosmos / managed-identity connectivity probe).
        await ipam_init()

        # Compatibility gate (runs in every slot): refuse to serve if this build is
        # older than the database's minimum readable schema.
        compat = await check_compatibility()
        app.state.compat = compat

        if not compat.compatible:
            app.state.service_mode = SERVICE_MODE_INCOMPATIBLE
            logger.error("Engine starting in INCOMPATIBLE mode; API disabled. {}", compat.detail)
        elif not globals.IS_PRODUCTION_SLOT:
            app.state.service_mode = SERVICE_MODE_STAGING
            logger.warning(
                "Engine starting in the '{}' slot; API disabled until swap to production.",
                globals.SLOT_NAME,
            )
        else:
            app.state.service_mode = SERVICE_MODE_PRODUCTION

            # Production slot only: bring the data up to this build's schema before any
            # background work. Staging never mutates the shared database.
            await run_convergence()

        _engine_started = True

@asynccontextmanager
async def lifespan(app: FastAPI):
    await start_engine(app)

    scheduler = None

    if app.state.service_mode == SERVICE_MODE_PRODUCTION:
        # Fetched now, as Microsoft's signing key guidance recommends, so the first
        # request after a start doesn't wait for it. A failure is logged and retried
        # when requests arrive, so it doesn't stop the engine from starting.
        await prefetch_signing_keys()

        scheduler = AsyncIOScheduler()
        scheduler.add_job(func=find_reservations, trigger='interval', minutes=1)
        scheduler.start()

    yield

    # IPAM Shutdown Tasks
    if scheduler:
        scheduler.shutdown()

    await close_jwks_session()

app = FastAPI(
    title = "Azure IPAM",
    description = description,
    version = globals.IPAM_VERSION,
    contact = {
        "name": "Azure IPAM Team",
        "url": "https://github.com/azure/ipam",
        "email": "ipam@microsoft.com",
    },
    openapi_url = "/api/openapi.json",
    docs_url = "/api/docs",
    redoc_url = "/api/redoc",
    lifespan = lifespan,
    # Deprecated behavior, remove in v5.0.0. From FastAPI 0.132.0, a request body without a Content-Type
    # header isn't read as JSON, but clients written for earlier versions, such as the Terraform provider,
    # don't send one. The cross-site requests the check guards against can't reach these routes, as every
    # route that takes a body requires a bearer token in the Authorization header.
    strict_content_type = False
)

app.logger = logger

app.include_router(
    azure.router,
    prefix = "/api",
    include_in_schema = False
)

app.include_router(
    internal.router,
    prefix = "/api",
    include_in_schema = False
)

app.include_router(
    admin.router,
    prefix = "/api"
)

app.include_router(
    user.router,
    prefix = "/api"
)

app.include_router(
    role.router,
    prefix = "/api"
)

app.include_router(
    tool.router,
    prefix = "/api"
)

app.include_router(
    space.router,
    prefix = "/api"
)

app.include_router(
    notifications.router,
    prefix = "/api"
)

app.include_router(
    health.router,
    prefix = "/api"
)

app.include_router(
    status.router,
    prefix = "/api"
)

@app.get(
    "/api/{full_path:path}",
    include_in_schema = False
)
async def serve_react_app(request: Request):
    """
    Catch-All Path for /api Route
    """

    raise HTTPException(status_code=404, detail="Invalid API path.")

app.openapi = partial(build_openapi, app)

origins = [
    "http://localhost:3000"
]

if os.environ.get('WEBSITE_HOSTNAME'):
    origins.append("https://" + os.environ.get('WEBSITE_HOSTNAME'))

if os.environ.get('IPAM_UI_URL'):
    ui_url = urlparse(os.environ.get('IPAM_UI_URL'))

    if (ui_url.scheme and ui_url.netloc):
        origins.append(ui_url.scheme + "://" + ui_url.netloc)

app.add_middleware(
    CORSMiddleware,
    allow_origins = origins,
    allow_credentials = True,
    allow_methods = ["*"],
    allow_headers = ["*"],
)

app.add_middleware(
    GZipMiddleware,
    minimum_size = 500
)

@app.exception_handler(StarletteHTTPException)
async def http_exception_handler(request, exc):
    # Preserve any headers the raiser set (for example Retry-After on a 429).
    return JSONResponse({"error": str(exc.detail)}, status_code=exc.status_code, headers=getattr(exc, "headers", None))

@app.exception_handler(EngineAccessError)
async def engine_access_exception_handler(request, exc):
    return JSONResponse({"error": exc.problem.message}, status_code=exc.problem.status)

# Azure sign-in and connection failures that no route caught. The wrapped credentials attach a
# classification, so the response explains the cause instead of a plain-text 500.
@app.exception_handler(ClientAuthenticationError)
@app.exception_handler(ServiceRequestError)
@app.exception_handler(ServiceResponseError)
async def azure_exception_handler(request, exc):
    logger.error("Unhandled Azure error: {}", exc)

    problem = engine_access.problem_of(exc)

    if problem is not None:
        return JSONResponse({"error": problem.message}, status_code=problem.status)

    if isinstance(exc, ClientAuthenticationError):
        return JSONResponse({"error": "Azure authentication failed."}, status_code=500)

    return JSONResponse({"error": "Azure IPAM couldn't reach Azure."}, status_code=500)

@app.middleware("http")
async def service_mode_gate(request: Request, call_next):
    """
    When the engine is not in production mode (running in a staging slot, or
    incompatible with the database schema), short-circuit all /api requests
    except the status endpoint. Static UI paths are unaffected.
    """

    mode = getattr(request.app.state, "service_mode", SERVICE_MODE_PRODUCTION)

    if mode != SERVICE_MODE_PRODUCTION:
        path = request.url.path

        if path.startswith("/api") and path not in ALLOWED_API_PATHS:
            if mode == SERVICE_MODE_INCOMPATIBLE:
                compat = getattr(request.app.state, "compat", None)

                return JSONResponse(
                    {
                        "error": "Azure IPAM is running code incompatible with the current database schema.",
                        "detail": compat.detail if compat else None,
                    },
                    status_code=503,
                )

            return JSONResponse(
                {"error": "Azure IPAM is currently in staging mode."},
                status_code=503,
            )

    return await call_next(request)

if os.path.isdir(BUILD_DIR) and UI_APP_ID and VALID_APP_ID:
    app.mount(
        "/assets/",
        StaticFiles(directory = Path(BUILD_DIR) / "assets"),
        name = "static"
    )

    @app.get(
        "/",
        response_class = FileResponse,
        include_in_schema = False
    )
    def read_root(request: Request):
        return FileResponse(os.path.join(BUILD_DIR, "index.html"))

    @app.get(
        "/{full_path:path}",
        response_class = FileResponse,
        include_in_schema = False
    )
    def read_index(request: Request, full_path: str):
        # Resolved per request because ipam_init() may relocate BUILD_DIR at startup
        build_root = os.path.realpath(BUILD_DIR)
        # Trailing separator so sibling paths like "<root>-evil" don't pass the prefix check
        root_prefix = os.path.join(build_root, "")
        index_file = os.path.join(build_root, "index.html")

        # Containment is checked with normpath/realpath + startswith, the guard pattern
        # CodeQL's py/path-injection query recognizes (it does not model commonpath)
        try:
            # String-only check first so out-of-root paths never touch the filesystem
            candidate = os.path.normpath(os.path.join(build_root, full_path))

            if not candidate.startswith(root_prefix):
                return FileResponse(index_file)

            # Resolve symlinks and re-check
            target_file = os.path.realpath(candidate)

            if not target_file.startswith(root_prefix):
                return FileResponse(index_file)
        except (ValueError, OSError):
            # Null bytes or unreachable paths
            return FileResponse(index_file)

        if os.path.isfile(target_file):
            return FileResponse(target_file)

        return FileResponse(index_file)
