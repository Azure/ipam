"""
Registry detector.

A deployment pulls from exactly one registry, so this single detector inspects
the current registry and emits the appropriate notification:

* Legacy public registry (``azureipam.azurecr.io``) -> **critical**: the public
  registry has moved and the deployment must migrate to keep receiving updates.
* Development registry (``azureipamdev.azurecr.io``) -> **warning**: a reminder
  that the deployment is on a pre-release/testing registry and should be pointed
  back at the official one.

Both remediate the same way (repoint to the official registry via the existing
admin-gated service endpoint, which restarts the app to pull the new image),
but only when the official image isn't older than the release running, so the
switch can never downgrade the deployment. Native deployments, the official
registry, and private customer ACRs produce no notification.
"""

from fastapi import HTTPException

from app.globals import globals
from app.logs.logs import ipam_logger as logger
from app.notifications.appservice import (
    apply_linux_fx_version,
    get_image_version,
    get_site_context,
    is_image_pullable,
    parse_image,
    read_current_image,
    split_repository_tag,
    web_client,
)
from app.notifications.models import (
    Notification,
    NotificationAction,
    NotificationActionResult,
)
from app.notifications.versions import parse_version

# Official Azure IPAM public registry (migration target).
OFFICIAL_REGISTRY = "registry.azureipam.com"

# Legacy public registry customers must migrate off of.
LEGACY_REGISTRY = "azureipam.azurecr.io"

# Development/testing registry customers should switch back off of.
DEV_REGISTRY = "azureipamdev.azurecr.io"

DOCS_URL = "https://azure.github.io/ipam/#/update/README"


def _actions(notification_id, can_switch=True):
    """The shared remediation: a server-owned resolve, when the switch is safe, plus a doc link."""

    switch = NotificationAction(
        id="migrate",
        label="Switch",
        kind="resolve",
        method="POST",
        href=f"/api/notifications/{notification_id}/resolve",
        causesRestart=True,
        requiresAdmin=True,
    )

    learn = NotificationAction(
        id="learn",
        label="Learn more",
        kind="link",
        href=DOCS_URL,
    )

    return [switch, learn] if can_switch else [learn]


def _is_older(official_version):
    """
    Whether the official image, labeled with ``official_version``, is older than the release
    running. Releases from v4.0.0 label their images with their version, so an image without
    one predates v4.0.0 and is older than any v4 build, including a pre-release. A running
    version that can't be parsed can't be compared, so the switch is treated as unsafe.
    """

    running = parse_version(globals.IPAM_VERSION)

    if running is None:
        return True

    official = parse_version(official_version)

    if official is None:
        return running.major >= 4

    return official < running


def _describe(version):
    """How a notification names an official image's version."""

    return f"version {version}" if version else "a release from before v4.0.0"


async def detect():
    registry, image = await read_current_image()

    if registry not in (LEGACY_REGISTRY, DEV_REGISTRY):
        return []

    # Raises when the version can't be read, so the framework keeps the last result and tries again
    repository, tag = split_repository_tag(image)
    official_version = await get_image_version(OFFICIAL_REGISTRY, repository, tag)
    older = _is_older(official_version)
    running = globals.IPAM_VERSION

    # Inserted in place of the advice to switch when switching would downgrade the deployment
    held_back = f"The official registry ({OFFICIAL_REGISTRY}) currently offers {_describe(official_version)}, which is older than the version this deployment runs ({running}), so switching now would downgrade it. Switch once {running} or later is published there."

    data = {
        "currentRegistry": registry,
        "targetRegistry": OFFICIAL_REGISTRY,
        "runningVersion": running,
        "officialVersion": official_version,
    }

    if registry == LEGACY_REGISTRY:
        advice = held_back if older else f"Migrate to the current official registry ({OFFICIAL_REGISTRY}) to keep receiving Azure IPAM updates."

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
                actions=_actions("registry-migration", can_switch=not older),
            )
        ]

    advice = held_back if older else f"If you were testing a pre-release build, switch back to the official registry ({OFFICIAL_REGISTRY}) to stay on supported updates."

    return [
        Notification(
            id="registry-dev",
            severity="warning",
            audience="all",
            category="Deployment",
            title="This deployment is using a development registry",
            message=f"""
                This deployment is pulling container images from the Azure IPAM development registry ({registry}).
                {advice}
            """,
            dismissible=True,
            data=data,
            actions=_actions("registry-dev", can_switch=not older),
        )
    ]


async def resolve():
    """
    Repoint the deployment at the official registry and restart to pull the image.

    The endpoint has already confirmed this notification is active (so the
    deployment is on a remediable registry). Pre-validates the target image is
    pullable before applying, so a bad target can't leave the app unable to start,
    and refuses an image older than the release running, so it can't downgrade it.
    Returns once Azure has stored the new image reference; the restart follows.
    """

    subscription_id, resource_group, site_name = get_site_context()

    try:
        async with web_client(subscription_id) as client:
            config = await client.web_apps.get_configuration(resource_group, site_name)

        current_registry, current_image = parse_image(config.linux_fx_version)

        if not current_image:
            raise HTTPException(
                status_code=409,
                detail="Unable to determine the current container image reference."
            )

        new_linux_fx_version = config.linux_fx_version.replace(current_registry, OFFICIAL_REGISTRY, 1)
    except HTTPException:
        raise
    except Exception as e:
        logger.error(f"Failed to read service configuration: {e}")
        raise HTTPException(status_code=500, detail="Failed to read the service configuration.") from e

    # Pre-validate the target image is pullable BEFORE changing anything.
    repository, tag = split_repository_tag(current_image)
    target_image = f"{OFFICIAL_REGISTRY}/{repository}:{tag}"

    if not await is_image_pullable(OFFICIAL_REGISTRY, repository, tag):
        raise HTTPException(
            status_code=502,
            detail=f"The image '{target_image}' could not be validated for pull from the official registry; no changes were made."
        )

    # The detector decided whether to offer the switch from a result it may have reused, so the
    # image's version is checked again here.
    try:
        official_version = await get_image_version(OFFICIAL_REGISTRY, repository, tag)
    except Exception as e:
        logger.error(f"Couldn't read the version of {target_image}: {e}")
        raise HTTPException(
            status_code=502,
            detail=f"The version of the image '{target_image}' could not be read from the official registry; no changes were made."
        ) from e

    if _is_older(official_version):
        raise HTTPException(
            status_code=409,
            detail=(
                f"The image '{target_image}' is {_describe(official_version)}, which is older than the version this"
                f" deployment runs ({globals.IPAM_VERSION}); no changes were made."
            )
        )

    # Made before responding, so a change that fails is reported, and acceptedAt follows the stored change.
    unconfirmed = "The registry switch couldn't be confirmed. Check the Azure IPAM logs for details."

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
        detail=f"Registry migration accepted. The service will restart to pull images from '{OFFICIAL_REGISTRY}'."
    )


# Notification ids this module can remediate live -> the resolve handler.
RESOLVERS = {
    "registry-migration": resolve,
    "registry-dev": resolve,
}
