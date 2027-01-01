"""
Access to the Cosmos DB container that holds every Azure IPAM document.

Documents are partitioned by tenant ID. Pass request values to ``cosmos_query()`` as
parameters, never in the query text. See "Querying Cosmos DB" in the Conventions
documentation.
"""

from collections.abc import Awaitable, Callable
from functools import cache, wraps
from typing import Any

from azure.core import MatchConditions
from azure.cosmos.aio import ContainerProxy, CosmosClient
from azure.cosmos.exceptions import CosmosAccessConditionFailedError
from azure.identity.aio import ManagedIdentityCredential
from fastapi import HTTPException

from app.globals import globals
from app.routers.common.legacy import normalize_space

# Set once this process finds it's older than the data (see ``app.service_mode``), and never cleared.
_writes_blocked = False


def block_writes() -> None:
    """Refuse every later write through these helpers, including from requests already in progress."""

    global _writes_blocked

    _writes_blocked = True


def _check_writes() -> None:
    # A request admitted before this process found it's older than the data, or a retry of one, must
    # not store data in a shape the newer build can no longer read.
    if _writes_blocked:
        raise HTTPException(
            status_code=503,
            detail="Azure IPAM is running code incompatible with the current database schema.",
        )


@cache
def get_cosmos_client() -> CosmosClient:
    """Return the engine's shared Cosmos DB client, creating it on first use."""

    # Created lazily so the shared aiohttp transport is built within a running event loop. Newer
    # aiohttp requires a running loop when its ClientSession/TCPConnector are created; building the
    # client (and thus accessing globals.SHARED_TRANSPORT) at import time raised "no running event
    # loop" and crash-looped the engine on startup.
    credential = globals.COSMOS_KEY or ManagedIdentityCredential(client_id=globals.MANAGED_IDENTITY_ID)

    return CosmosClient(
        url=globals.COSMOS_URL,
        credential=credential,
        transport=globals.SHARED_TRANSPORT
    )


def get_cosmos_container() -> ContainerProxy:
    """Return the Azure IPAM container."""

    database = get_cosmos_client().get_database_client(globals.DATABASE_NAME)

    return database.get_container_client(globals.CONTAINER_NAME)


async def cosmos_query(
    query: str,
    tenant_id: str,
    parameters: list[dict[str, Any]] | None = None
) -> list[Any]:
    """
    Run a Cosmos DB query within the tenant's partition and return all matching items. The
    Blocks of a Space stored as releases before v4 store them are returned in the current shape.

    Pass request values as ``parameters`` (``[{"name": "@space", "value": space}]``) and reference
    them by name in the query, never by building them into the query text. See the Conventions
    documentation, "Querying Cosmos DB".
    """

    items = [item async for item in get_cosmos_container().query_items(
        query=query,
        parameters=parameters,
        partition_key=tenant_id
    )]

    for item in items:
        # Only Spaces have Blocks. A query can also return other documents, or values rather than documents.
        if isinstance(item, dict) and 'blocks' in item:
            normalize_space(item)

    return items


async def cosmos_upsert(data: dict[str, Any]) -> dict[str, Any]:
    """Insert or replace a document in the Azure IPAM container."""

    _check_writes()

    return await get_cosmos_container().upsert_item(data)


async def cosmos_replace(old: dict[str, Any], new: dict[str, Any]) -> None:
    """Replace an existing document using optimistic concurrency (ETag match)."""

    _check_writes()

    await get_cosmos_container().replace_item(
        item=old,
        body=new,
        match_condition=MatchConditions.IfNotModified,
        etag=old['_etag']
    )


async def cosmos_delete(item: dict[str, Any] | str, tenant_id: str) -> None:
    """Delete a document, given as the document or its ID, from the tenant's partition."""

    _check_writes()

    await get_cosmos_container().delete_item(item=item, partition_key=tenant_id)


def cosmos_retry[**P, R](
    error_msg: str,
    max_retry: int = 5
) -> Callable[[Callable[P, Awaitable[R]]], Callable[P, Awaitable[R]]]:
    """Decorator that retries a Cosmos DB operation on optimistic-concurrency conflicts, raising HTTP 500 with ``error_msg`` once retries are exhausted."""

    def cosmos_retry_decorator(func: Callable[P, Awaitable[R]]) -> Callable[P, Awaitable[R]]:
        @wraps(func)
        async def func_with_retries(*args: P.args, **kwargs: P.kwargs) -> R:
            for _ in range(max_retry):
                try:
                    return await func(*args, **kwargs)
                except CosmosAccessConditionFailedError:
                    # Another request changed the document after it was read, so run the operation again
                    pass

            raise HTTPException(status_code=500, detail=error_msg)

        return func_with_retries

    return cosmos_retry_decorator
