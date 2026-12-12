"""
Internal Azure App Service / Function App management helpers.

These wrap the deployment's own ``Microsoft.Web/sites`` configuration using the
managed identity (which holds Contributor on the resource group). They are used
by notification detectors (to read state) and notification resolve handlers (to
remediate). There are no public routes here — all mutation happens behind a
notification's server-owned ``resolve`` handler.
"""

import os
import re
from contextlib import asynccontextmanager

import aiohttp
from azure.identity.aio import ManagedIdentityCredential
from azure.mgmt.web.aio import WebSiteManagementClient
from fastapi import HTTPException

from app.globals import globals
from app.logs.logs import ipam_logger as logger


def get_site_context():
    """Resolve the current App Service / Function site (subscription, resource group, name) from the platform environment."""

    site_name = os.environ.get("WEBSITE_SITE_NAME")
    resource_group = os.environ.get("WEBSITE_RESOURCE_GROUP")

    # WEBSITE_OWNER_NAME format: "{subscriptionId}+{resourceGroup}-{region}webspace..."
    owner_name = os.environ.get("WEBSITE_OWNER_NAME", "")
    subscription_id = owner_name.split("+")[0] if "+" in owner_name else None

    if not all((site_name, resource_group, subscription_id)):
        raise HTTPException(
            status_code=500,
            detail="Unable to resolve the App Service site context from the environment."
        )

    return subscription_id, resource_group, site_name


@asynccontextmanager
async def web_client(subscription_id):
    """
    A WebSite management client authenticated as the deployment's managed identity (which holds
    Contributor on the resource group). The credential and the client are both closed on exit,
    including when the caller is canceled, as the credential opens an HTTP session of its own.
    """

    azure_arm_url = f'https://{globals.AZURE_ARM_URL}'
    azure_arm_scope = f'{azure_arm_url}/.default'

    credential = ManagedIdentityCredential(
        client_id=globals.MANAGED_IDENTITY_ID
    )

    client = WebSiteManagementClient(
        credential=credential,
        subscription_id=subscription_id,
        base_url=azure_arm_url,
        credential_scopes=[azure_arm_scope],
        transport=globals.SHARED_TRANSPORT
    )

    async with credential, client:
        yield client


def is_container():
    """Return True if the deployment is container-based (vs. native code)."""

    return globals.DEPLOYMENT_STACK.endswith("Container")


def parse_image(linux_fx_version):
    """Parse the container registry and full image reference from a LinuxFxVersion value (e.g. 'DOCKER|registry.azureipam.com/ipam:latest')."""

    if not linux_fx_version or "|" not in linux_fx_version:
        return None, None

    prefix, image = linux_fx_version.split("|", 1)

    if prefix.upper() != "DOCKER":
        return None, None

    registry = image.split("/", 1)[0]

    return registry, image


def split_repository_tag(image):
    """Split a full image reference (registry/repository:tag) into (repository, tag)."""

    repo_and_tag = image.split("/", 1)[1] if "/" in image else image

    if ":" in repo_and_tag:
        repository, tag = repo_and_tag.rsplit(":", 1)
    else:
        repository, tag = repo_and_tag, "latest"

    return repository, tag


async def read_current_image():
    """
    Return the container registry host and full image reference the deployment currently
    pulls, or (None, None) for native/unknown deployments. Raises when the lookup fails,
    so the notification framework keeps the last known result rather than reporting
    that there is nothing to migrate.
    """

    if not is_container():
        return None, None

    subscription_id, resource_group, site_name = get_site_context()

    async with web_client(subscription_id) as client:
        config = await client.web_apps.get_configuration(resource_group, site_name)

    return parse_image(config.linux_fx_version)


async def _anonymous_pull_token(session, registry, repository):
    """An anonymous pull token for a repository, from the registry's Bearer challenge, or None if the registry won't issue one."""

    async with session.get(f"https://{registry}/v2/") as challenge_resp:
        challenge = challenge_resp.headers.get("WWW-Authenticate", "")

    match = re.search(r'realm="(?P<realm>[^"]+)",service="(?P<service>[^"]+)"', challenge)

    if not match:
        return None

    token_params = {
        "service": match.group("service"),
        "scope": f"repository:{repository}:pull"
    }

    async with session.get(match.group("realm"), params=token_params) as token_resp:
        if token_resp.status != 200:
            return None

        return (await token_resp.json()).get("access_token")


async def is_image_pullable(registry, repository, tag):
    """Validate that an image can be anonymously pulled from the registry by resolving an anonymous pull token and performing a manifest HEAD."""

    base_url = f"https://{registry}"
    timeout = aiohttp.ClientTimeout(total=15)

    try:
        async with aiohttp.ClientSession(timeout=timeout) as session:
            token = await _anonymous_pull_token(session, registry, repository)

            if not token:
                return False

            headers = {
                "Authorization": f"Bearer {token}",
                "Accept": "application/vnd.docker.distribution.manifest.v2+json, application/vnd.oci.image.index.v1+json"
            }

            async with session.head(f"{base_url}/v2/{repository}/manifests/{tag}", headers=headers) as manifest_resp:
                return manifest_resp.status == 200
    except Exception as e:
        logger.error(f"Image pull validation failed: {e}")
        return False


# Manifest types an image or a multi-platform image index can be returned as
MANIFEST_TYPES = ", ".join((
    "application/vnd.oci.image.index.v1+json",
    "application/vnd.oci.image.manifest.v1+json",
    "application/vnd.docker.distribution.manifest.list.v2+json",
    "application/vnd.docker.distribution.manifest.v2+json",
))

# The Dockerfiles' default IPAM_VERSION, stamped on an image built without one
UNSTAMPED_VERSION = "0.0.0"


async def get_image_version(registry, repository, tag):
    """
    Read an image's ``org.opencontainers.image.version`` label without pulling it, using the
    registry's anonymous pull token. For a multi-platform image, the linux/amd64 image is read.
    Returns the version, or None when the image has no version label or was built without
    one. Raises when the image can't be read.
    """

    base_url = f"https://{registry}"
    timeout = aiohttp.ClientTimeout(total=15)

    async with aiohttp.ClientSession(timeout=timeout) as session:
        token = await _anonymous_pull_token(session, registry, repository)

        if not token:
            raise RuntimeError(f"{registry} didn't issue an anonymous pull token for {repository}.")

        auth = {"Authorization": f"Bearer {token}"}

        async def get_json(path, accept=None):
            headers = auth | ({"Accept": accept} if accept else {})

            async with session.get(f"{base_url}/v2/{repository}/{path}", headers=headers) as resp:
                resp.raise_for_status()

                return await resp.json(content_type=None)

        manifest = await get_json(f"manifests/{tag}", MANIFEST_TYPES)

        if "manifests" in manifest:
            platforms = manifest["manifests"]
            image = next(
                (m for m in platforms if m.get("platform", {}).get("os") == "linux" and m.get("platform", {}).get("architecture") == "amd64"),
                platforms[0] if platforms else None,
            )

            if image is None:
                raise RuntimeError(f"The image index for {registry}/{repository}:{tag} lists no images.")

            manifest = await get_json(f"manifests/{image['digest']}", MANIFEST_TYPES)

        config = await get_json(f"blobs/{manifest['config']['digest']}")

    version = ((config.get("config") or {}).get("Labels") or {}).get("org.opencontainers.image.version")

    if not version or version.strip() == UNSTAMPED_VERSION:
        return None

    return version.strip()


async def apply_linux_fx_version(subscription_id, resource_group, site_name, linux_fx_version):
    """Background task: set the container image reference, which triggers a restart to pull from the new registry."""

    try:
        async with web_client(subscription_id) as client:
            config = await client.web_apps.get_configuration(resource_group, site_name)
            config.linux_fx_version = linux_fx_version
            await client.web_apps.update_configuration(resource_group, site_name, config)
    except Exception as e:
        logger.error(f"Failed to update container image reference: {e}")
