"""
Whether the engine can use its Cosmos DB database, checked as it starts.

``start_engine`` in ``app.main`` runs ``check_database()`` and, when it raises one of
``DATABASE_ERRORS``, starts in the ``databaseUnavailable`` service mode and logs the cause
with ``log_database_unavailable()``.
"""

import aiohttp
from azure.core.exceptions import AzureError
from azure.cosmos import PartitionKey
from azure.cosmos.aio import CosmosClient
from azure.identity.aio import ManagedIdentityCredential

from app.globals import globals
from app.logs.logs import ipam_logger as logger
from app.schema import compatibility, upgrade_status
from app.schema.control import SchemaDocumentError, read_schema_item

DATABASE_UNAVAILABLE_DOCS_URL = "https://azure.github.io/ipam/#/troubleshooting/README?id=database-unavailable"

# Failures reaching or using Cosmos DB, including signing in with the managed identity, and a schema
# control document that can't be relied on.
DATABASE_ERRORS = (AzureError, aiohttp.ClientError, OSError, SchemaDocumentError)


async def verify_database():
    """Create the database and container if they don't exist, which also proves Cosmos DB can be used."""

    managed_identity_credential = ManagedIdentityCredential(
        client_id = globals.MANAGED_IDENTITY_ID
    )

    cosmos_client = CosmosClient(
        globals.COSMOS_URL,
        credential=globals.COSMOS_KEY if globals.COSMOS_KEY else managed_identity_credential,
        transport=globals.SHARED_TRANSPORT
    )

    try:
        logger.info('Verifying Database Exists...')
        await cosmos_client.create_database_if_not_exists(
            id = globals.DATABASE_NAME
        )

        database = cosmos_client.get_database_client(globals.DATABASE_NAME)

        logger.info('Verifying Container Exists...')
        await database.create_container_if_not_exists(
            id = globals.CONTAINER_NAME,
            partition_key = PartitionKey(path = "/tenant_id")
        )
    finally:
        await cosmos_client.close()
        await managed_identity_credential.close()


async def check_database():
    """
    The database checks that start the engine. Returns the compatibility result and, on the
    production slot when this build is compatible, the upgrade status, otherwise ``None``.
    Raises one of ``DATABASE_ERRORS`` when the database can't be used.
    """

    # Also proves Azure IPAM can reach Cosmos DB and sign in to it.
    await verify_database()

    # Both come from one read, so they can't disagree about a document that changed in between.
    doc = await read_schema_item()
    compat = compatibility(doc)

    if not compat.compatible or not globals.IS_PRODUCTION_SLOT:
        return compat, None

    return compat, upgrade_status(doc)


def describe_database_error(e):
    """The first line of a database error, which states its cause without the SDK's diagnostics."""

    lines = [line.strip() for line in str(e).splitlines() if line.strip()]

    # Raised without a response, a Cosmos DB error puts its status code on a line of its own.
    if len(lines) > 1 and lines[0].startswith("Status code:"):
        lines[0] = f"{lines[0]}, {lines[1]}"

    return f"{type(e).__name__}: {lines[0]}" if lines else type(e).__name__


def log_database_unavailable(e):
    """Log why the database can't be used, in one line, with the full error at DEBUG."""

    logger.error(
        "Azure IPAM can't access its database, so its API is unavailable. It tries again every minute."
        " See {} for help. Cause: {}",
        DATABASE_UNAVAILABLE_DOCS_URL,
        describe_database_error(e),
    )
    logger.opt(exception=e).debug("Database error detail")
