"""
Credentials for the Engine app registration, and the scope an Azure query runs with.

Create every credential for the Engine app registration here, so each sign-in is classified
and recorded by ``app.engine_access``. See "Engine Credentials" in the Conventions documentation.
"""

from enum import Enum

from azure.core.credentials import AccessToken
from azure.core.credentials_async import AsyncTokenCredential

from app import engine_access
from app.globals import globals
from app.routers.common.claims import get_tenant_from_jwt


class AzureScope(Enum):
    """Whose view of Azure a query uses. Always passed by keyword, and never derived from a bare flag."""

    # Azure IPAM's own work, such as overlap checks, allocation and settlement. Computed from everything,
    # whoever is asking, and used only to compute an answer. Never chosen from the caller.
    SYSTEM = "system"
    # A caller entitled to Azure IPAM's full view.
    TENANT = "tenant"
    # A caller limited to their own Azure access, through the on-behalf-of flow.
    CALLER = "caller"


async def get_client_credentials() -> engine_access.EngineClientSecretCredential:
    """Return a client-secret credential for the IPAM service principal (app-only auth)."""

    engine_access.check_secret()

    return engine_access.EngineClientSecretCredential(
        tenant_id=globals.TENANT_ID,
        client_id=globals.CLIENT_ID,
        client_secret=globals.CLIENT_SECRET,
        authority=globals.AUTHORITY_HOST
    )


async def get_obo_credentials(assertion: str) -> engine_access.EngineOnBehalfOfCredential:
    """Return an on-behalf-of credential built from the given user assertion (delegated auth)."""

    engine_access.check_secret()

    return engine_access.EngineOnBehalfOfCredential(
        tenant_id=globals.TENANT_ID,
        client_id=globals.CLIENT_ID,
        client_secret=globals.CLIENT_SECRET,
        user_assertion=assertion,
        authority=globals.AUTHORITY_HOST
    )


async def get_obo_token(assertion: str) -> AccessToken:
    """Exchange a user assertion for an on-behalf-of access token scoped to Azure Resource Manager."""

    async with await get_obo_credentials(assertion) as credential:
        return await credential.get_token(f'https://{globals.AZURE_ARM_URL}/user_impersonation')


async def get_scope_credentials(scope: AzureScope, token: str) -> tuple[AsyncTokenCredential, str]:
    """Return the credential and tenant to query Azure with for the given scope. The caller must close the credential."""

    if not isinstance(scope, AzureScope):
        raise TypeError(f"scope must be an AzureScope, got {scope!r}")

    if scope is AzureScope.CALLER:
        return await get_obo_credentials(token), get_tenant_from_jwt(token)

    return await get_client_credentials(), globals.TENANT_ID
