"""
Registry detector.

A deployment pulls from exactly one registry, so this single detector inspects
the current registry and emits the appropriate notification:

* Legacy public registry (``azureipam.azurecr.io``) -> **critical**: the public
  registry has moved and the deployment must migrate to keep receiving updates.
* Development registry (``azureipamdev.azurecr.io``) -> **warning**: a reminder,
  as it's easily forgotten once testing is over, that the deployment should be
  moved back to the official registry.

The deployment's own configuration says which registry it uses, so the notification
is always raised. Whether it can also be switched for the user depends on the official
image, so that's read separately, and a failure there only leaves out the switch.

Both switch the same way (repoint to the official registry via the existing
admin-gated service endpoint, which restarts the app to pull the new image), by
these rules:

* The official image must be able to read this deployment's database. A development
  build can bring its database to a schema that no official release reads yet, and
  switching then would leave Azure IPAM unable to run.
* From the legacy registry, whose images the official registry also has, the deployment
  keeps its tag or digest, and is never moved to an older version.
* From the development registry, whose tags the official registry never has, it moves to
  the latest release. That's usually older than a development build, so the user is asked
  to confirm it rather than left on the development registry.

Native deployments, the official registry, and private customer ACRs produce no
notification.
"""

import asyncio
from dataclasses import dataclass

import aiohttp
from fastapi import HTTPException

from app.globals import globals
from app.logs.logs import ipam_logger as logger
from app.notifications.appservice import (
    ImageNotFoundError,
    apply_linux_fx_version,
    get_image_labels,
    get_site_context,
    parse_image,
    read_current_image,
    split_repository_reference,
    web_client,
)
from app.notifications.models import (
    Notification,
    NotificationAction,
    NotificationActionResult,
)
from app.notifications.versions import parse_version
from app.schema.control import read_schema_item

# Official Azure IPAM public registry (migration target).
OFFICIAL_REGISTRY = "registry.azureipam.com"

# Legacy public registry customers must migrate off of.
LEGACY_REGISTRY = "azureipam.azurecr.io"

# Development/testing registry customers should switch back off of.
DEV_REGISTRY = "azureipamdev.azurecr.io"

DOCS_URL = "https://azure.github.io/ipam/#/update/README"

# Image labels set by the Dockerfiles, and their values for an image built without them. The schema is the
# one in engine/app/version.json, which says what data the image can read. Every image that runs the engine has both from v4.0.0.
VERSION_LABEL = "org.opencontainers.image.version"
SCHEMA_LABEL = "com.azureipam.schema"
UNSTAMPED = ("0.0.0", "0", "")

# Seconds from the start of a check to stop waiting for the official image's details. Within the framework's
# time limit, so a registry the deployment can't reach leaves out the switch rather than hiding the notification.
OFFICIAL_IMAGE_DEADLINE = 8

# Why the official image couldn't be read, as last logged, so each reason is logged once.
_unreadable = None


@dataclass(frozen=True)
class OfficialImage:
    """What the switch depends on about an image in the official registry."""

    version: str | None
    # Whether it's a release that can read this deployment's database
    compatible: bool
    # Whether it's older than the version running, or the two can't be compared
    older: bool

    @property
    def described(self):
        return f"version {self.version}" if self.version else "a release from before v4.0.0"


def _reason(error):
    """Why a lookup failed, for the log. A registry's error isn't logged whole, as it holds the pull token or a signed link."""

    if isinstance(error, aiohttp.ClientResponseError):
        return f"the registry returned HTTP {error.status}"

    return f"{type(error).__name__}: {error}" if str(error) else type(error).__name__


def _official_reference(registry, image):
    """The image in the official registry that a deployment running ``image`` switches to."""

    if registry == DEV_REGISTRY:
        repository = "ipamfunc" if globals.DEPLOYMENT_STACK.startswith("Function") else "ipam"

        return f"{OFFICIAL_REGISTRY}/{repository}:latest"

    return f"{OFFICIAL_REGISTRY}/{image.split('/', 1)[1]}"


async def _read_official_image(reference):
    """Read an ``OfficialImage`` from the official registry and compare it with this deployment. Raises when either can't be read."""

    labels = await get_image_labels(OFFICIAL_REGISTRY, *split_repository_reference(reference))
    version, schema = (labels.get(label, "").strip() for label in (VERSION_LABEL, SCHEMA_LABEL))

    # An image without the label is from before v4.0.0, and can't read a database v4 has brought up to date
    schema = 0 if schema in UNSTAMPED else int(schema)
    version = None if version in UNSTAMPED else version

    # Data this build has yet to bring up to date is about to be in its own schema
    doc = await read_schema_item()
    required = doc["minReadable"] if doc else globals.SCHEMA_VERSION

    official, running = parse_version(version), parse_version(globals.IPAM_VERSION)

    return OfficialImage(
        version=version,
        compatible=version is not None and schema > 0 and schema >= required,
        older=official is None or running is None or official < running
    )


def _blocked(registry, official):
    """Why a deployment can't be switched to ``official`` from ``registry``, or None if it can."""

    if not official.compatible:
        return f"The official registry ({OFFICIAL_REGISTRY}) currently offers {official.described}, which can't read this deployment's database now that version {globals.IPAM_VERSION} has updated it."

    if official.older and registry != DEV_REGISTRY:
        return f"The official registry ({OFFICIAL_REGISTRY}) currently offers {official.described}, which is older than the version this deployment runs ({globals.IPAM_VERSION}), so switching now would downgrade it."

    return None


async def _switch_options(registry, image, deadline):
    """
    The advice to give a deployment running ``image`` from ``registry``, the official image if it could be
    read by ``deadline``, and whether it can be switched to it.
    """

    global _unreadable

    target_image = _official_reference(registry, image)

    try:
        async with asyncio.timeout_at(deadline):
            official = await _read_official_image(target_image)
    except ImageNotFoundError:
        _unreadable = None

        return f"The official registry ({OFFICIAL_REGISTRY}) doesn't have the image this deployment would switch to ({target_image.split('/', 1)[1]}). Follow the update guide to move it to the current official image.", None, False
    except Exception as e:
        if _reason(e) != _unreadable:
            _unreadable = _reason(e)
            logger.warning(f"The official image couldn't be checked, so the registry notification doesn't offer to switch to it: {_unreadable}")

        return f"Azure IPAM couldn't check the official registry ({OFFICIAL_REGISTRY}), so it can't make the switch for you at the moment. Follow the update guide to move this deployment to it.", None, False

    _unreadable = None
    blocked = _blocked(registry, official)

    if blocked:
        return f"{blocked} The switch will be offered here once a later release supports it.", official, False

    if registry == LEGACY_REGISTRY:
        return f"Migrate to the current official registry ({OFFICIAL_REGISTRY}) to keep receiving Azure IPAM updates.", official, True

    return f"Switch to the official registry ({OFFICIAL_REGISTRY}), which currently offers {official.described}, to return to supported releases.", official, True


def _actions(notification_id, official):
    """The shared remediation: a server-owned resolve, when there's an official image to switch to, plus a doc link."""

    learn = NotificationAction(
        id="learn",
        label="Learn more",
        kind="link",
        href=DOCS_URL,
    )

    if official is None:
        return [learn]

    switch = NotificationAction(
        id="migrate",
        label="Switch",
        kind="resolve",
        method="POST",
        href=f"/api/notifications/{notification_id}/resolve",
        causesRestart=True,
        requiresAdmin=True,
    )

    if official.older:
        switch.confirm = f"This moves the deployment from version {globals.IPAM_VERSION} to {official.version}, which is older. Features and fixes added since {official.version} won't be available until a later release includes them. Your data is kept."
        switch.confirmLabel = f"Switch to {official.version}"

    return [switch, learn]


async def detect():
    deadline = asyncio.get_running_loop().time() + OFFICIAL_IMAGE_DEADLINE
    registry, image = await read_current_image()

    if registry not in (LEGACY_REGISTRY, DEV_REGISTRY):
        return []

    advice, official, can_switch = await _switch_options(registry, image, deadline)

    data = {
        "currentRegistry": registry,
        "targetRegistry": OFFICIAL_REGISTRY,
        "runningVersion": globals.IPAM_VERSION,
        "officialVersion": official.version if official else None,
    }

    if registry == LEGACY_REGISTRY:
        return [
            Notification(
                id="registry-migration",
                severity="critical",
                audience="all",
                category="Deployment",
                title="Azure IPAM container registry has moved",
                message=f"""
                    This deployment still pulls container images from the legacy registry ({registry}). {advice}
                """,
                dismissible=False,
                data=data,
                actions=_actions("registry-migration", official if can_switch else None),
            )
        ]

    return [
        Notification(
            id="registry-dev",
            severity="warning",
            audience="all",
            category="Deployment",
            title="This deployment is using a development registry",
            message=f"""
                This deployment is pulling container images from the Azure IPAM development registry ({registry}).
                Its images are pre-release builds for testing, and aren't meant for continued use.

                {advice}
            """,
            dismissible=True,
            data=data,
            actions=_actions("registry-dev", official if can_switch else None),
        )
    ]


async def resolve():
    """
    Repoint the deployment at the official registry and restart to pull the image.

    The endpoint has already confirmed this notification is active, but the image may have changed
    since, and the detector may have raised the notification without offering the switch, so
    everything the switch depends on is checked again here. Reading the official image also shows
    it can be pulled, so a bad target can't leave the app unable to start. Returns once Azure has
    stored the new image reference; the restart follows.
    """

    subscription_id, resource_group, site_name = get_site_context()

    try:
        async with web_client(subscription_id) as client:
            config = await client.web_apps.get_configuration(resource_group, site_name)
    except Exception as e:
        logger.error(f"Failed to read service configuration: {e}")
        raise HTTPException(status_code=500, detail="Failed to read the service configuration.") from e

    registry, image = parse_image(config.linux_fx_version)

    if registry not in (LEGACY_REGISTRY, DEV_REGISTRY):
        raise HTTPException(
            status_code=409,
            detail="This deployment no longer uses the legacy or development registry; no changes were made."
        )

    target_image = _official_reference(registry, image)

    try:
        official = await _read_official_image(target_image)
    except Exception as e:
        logger.error(f"The image {target_image} couldn't be checked: {_reason(e)}")
        raise HTTPException(
            status_code=502,
            detail=f"The image '{target_image}' could not be checked in the official registry; no changes were made."
        ) from e

    blocked = _blocked(registry, official)

    if blocked:
        raise HTTPException(status_code=409, detail=f"{blocked} No changes were made.")

    # Made before responding, so a change that fails is reported
    unconfirmed = "The registry switch couldn't be confirmed. Check the Azure IPAM logs for details."
    new_linux_fx_version = f"DOCKER|{target_image}"

    try:
        applied = await apply_linux_fx_version(subscription_id, resource_group, site_name, new_linux_fx_version)
    except Exception as e:
        logger.error(f"Failed to update the container image reference: {e}")
        raise HTTPException(status_code=500, detail=unconfirmed) from e

    if applied != new_linux_fx_version:
        logger.error(f"Azure stored the container image reference '{applied}' rather than '{new_linux_fx_version}'.")
        raise HTTPException(status_code=500, detail=unconfirmed)

    return NotificationActionResult(
        status="accepted",
        detail=f"Registry migration accepted. The service will restart to pull images from '{OFFICIAL_REGISTRY}'.",
        previousVersion=globals.IPAM_VERSION if official.version != globals.IPAM_VERSION else None
    )


# Notification ids this module can remediate live -> the resolve handler.
RESOLVERS = {
    "registry-migration": resolve,
    "registry-dev": resolve,
}
