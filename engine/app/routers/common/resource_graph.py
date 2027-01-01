"""
Azure Resource Graph queries.

Run every query through ``arg_query()`` or ``arg_query_helper()``, so a failure is classified and
recorded by ``app.engine_access``. See "Engine Credentials" in the Conventions documentation.
"""

from typing import Any

from azure.core.credentials_async import AsyncTokenCredential
from azure.core.exceptions import (
    ClientAuthenticationError,
    HttpResponseError,
    ServiceRequestError,
    ServiceResponseError,
)
from azure.core.pipeline.policies import AsyncRetryPolicy
from azure.mgmt.resourcegraph.aio import ResourceGraphClient
from azure.mgmt.resourcegraph.models import (
    QueryRequest,
    QueryRequestOptions,
    ResultFormat,
    ResultTruncated,
)
from fastapi import HTTPException

from app import engine_access
from app.globals import globals
from app.logs.logs import ipam_logger as logger
from app.routers.common.cosmos import cosmos_query
from app.routers.common.credentials import (
    AzureScope,
    get_client_credentials,
    get_obo_credentials,
    get_scope_credentials,
)


def arg_header_value(headers, name: str) -> str | None:
    """Look up a header case-insensitively, since header casing varies by transport."""

    for key, value in (headers or {}).items():
        if str(key).lower() == name:
            return value

    return None


def arg_error_headers(error: Exception):
    """Response headers carried by an Azure SDK error, if any."""

    return getattr(getattr(error, 'response', None), 'headers', None)


def arg_retry_after(headers) -> float | None:
    """Seconds Azure Resource Graph asked us to wait, or None if it didn't say."""

    retry_after = arg_header_value(headers, 'retry-after')

    if retry_after:
        try:
            return float(retry_after)
        except ValueError:
            pass

    # ARG reports its remaining quota window as hh:mm:ss.
    quota_reset = arg_header_value(headers, 'x-ms-user-quota-resets-after')

    if quota_reset:
        try:
            hours, minutes, seconds = quota_reset.split(':')

            return (int(hours) * 3600) + (int(minutes) * 60) + float(seconds)
        except ValueError:
            pass

    return None


def arg_quota_remaining(headers) -> int | None:
    """Queries left in the caller's Azure Resource Graph quota window, or None if not reported."""

    remaining = arg_header_value(headers, 'x-ms-user-quota-remaining')

    if remaining is not None:
        try:
            return int(remaining)
        except (TypeError, ValueError):
            pass

    return None


def arg_capture_headers(pipeline_response, deserialized, _):
    """SDK ``cls`` hook that keeps the raw response headers alongside the deserialized page."""

    return deserialized, pipeline_response.http_response.headers


class ArgRetryPolicy(AsyncRetryPolicy):
    """Teach the SDK's retry policy how Azure Resource Graph reports throttling.

    ARG throttles a POST and states the wait as ``x-ms-user-quota-resets-after`` rather than
    ``Retry-After``. Stock azure-core therefore never retries it: POST sits outside the method
    allowlist, and the ``Retry-After`` short circuit that would override that never fires. Supplying
    the header on both counts restores the SDK's own retry behavior and lets it wait exactly as
    long as ARG asked instead of backing off blindly.
    """

    def __init__(self, **kwargs):
        # ARG quota is shared by every caller using the same credentials and resets about every five
        # seconds, so the stock three attempts give up while a burst of requests is still draining.
        kwargs.setdefault('retry_status', 6)

        super().__init__(**kwargs)

    def get_retry_after(self, response):
        retry_after = super().get_retry_after(response)

        if retry_after is not None:
            return retry_after

        return arg_retry_after(getattr(response.http_response, 'headers', None))

    def is_retry(self, settings, response):
        if response.http_response.status_code == 429 and self.get_retry_after(response) is not None:
            return True

        return super().is_retry(settings, response)


# Tries at a consistent result: one, then once more if Azure's inventory changed while the pages were read.
ARG_QUERY_ATTEMPTS = 2

async def _excluded_subscriptions(tenant_id: str) -> str:
    """Return the tenant's excluded subscription IDs as a KQL list, for a query's ``{}`` placeholder."""

    results = await cosmos_query("SELECT VALUE c.exclusions FROM c WHERE c.type = 'admin'", tenant_id)
    exclusions = results[0] if results else None

    if not exclusions:
        return "('')"

    # Each exclusion is checked against the tenant's subscriptions when it's saved, so only
    # subscription IDs reach the query text. Resource Graph doesn't accept query parameters.
    return "(" + ", ".join(f"'{subscription}'" for subscription in exclusions) + ")"


async def arg_query(token: str, query: str, *, scope: AzureScope) -> list[dict[str, Any]]:
    """Run an Azure Resource Graph query with the given scope's credentials, injecting the tenant's subscription exclusions."""

    creds, tenant_id = await get_scope_credentials(scope, token)

    async with creds:
        exclusions = await _excluded_subscriptions(tenant_id)

        return await arg_query_helper(creds, query.format(exclusions), app_only=scope is not AzureScope.CALLER)


async def arg_query_client(query: str) -> list[dict[str, Any]]:
    """Run an Azure Resource Graph query using app-only (client secret) credentials."""

    async with await get_client_credentials() as creds:
        return await arg_query_helper(creds, query, app_only=True)


async def arg_query_obo(token: str, query: str) -> list[dict[str, Any]]:
    """Run an Azure Resource Graph query on-behalf-of the caller using their bearer token."""

    async with await get_obo_credentials(token) as creds:
        return await arg_query_helper(creds, query, app_only=False)


async def arg_query_helper(
    credentials: AsyncTokenCredential,
    query: str,
    app_only: bool = False
) -> list[dict[str, Any]]:
    """Execute an Azure Resource Graph query with the given credentials, paging through all results via skip tokens.

    Set ``app_only`` when ``credentials`` belong to the IPAM service principal rather than the caller,
    so an authentication failure is reported as a server fault instead of blaming the caller's token.
    """

    azure_arm_url = f'https://{globals.AZURE_ARM_URL}'
    azure_arm_scope = f'{azure_arm_url}/.default'

    try:
        async with ResourceGraphClient(
            credential=credentials,
            base_url=azure_arm_url,
            credential_scopes=[azure_arm_scope],
            transport=globals.SHARED_TRANSPORT,
            retry_policy=ArgRetryPolicy()
        ) as resource_graph_client:
            complete = False

            for attempt in range(1, ARG_QUERY_ATTEMPTS + 1):
                results = []
                totals = set()
                skip_token = None

                while True:
                    query_request = QueryRequest(
                        query=query,
                        # management_groups=[globals.TENANT_ID],
                        options=QueryRequestOptions(
                            result_format=ResultFormat.object_array,
                            skip_token=skip_token
                        )
                    )

                    page, response_headers = await resource_graph_client.resources(query_request, cls=arg_capture_headers)
                    results.extend(page.data)
                    totals.add(page.total_records)

                    if not page.skip_token:
                        break

                    # Only worth reporting when another page is due, since that is the request that throttles.
                    if arg_quota_remaining(response_headers) == 0:
                        logger.warning(
                            "Azure Resource Graph quota exhausted with more pages to fetch, resets in {}s ({} of {} records collected)",
                            arg_retry_after(response_headers), len(results), page.total_records
                        )

                    skip_token = page.skip_token

                # ARG withholds the continuation token when it truncates, so the missing rows are unreachable.
                if page.result_truncated == ResultTruncated.TRUE:
                    logger.error(
                        "Azure Resource Graph truncated the result set: {} of {} records returned with no continuation token",
                        len(results), page.total_records
                    )

                    raise HTTPException(status_code=500, detail="Azure Resource Graph returned an incomplete result set.")

                # Resources added or removed while the pages were read shift the pages after them, so a row can be
                # skipped or repeated, and a skipped network would look like free address space. That shows as a
                # total that changed between pages, or that doesn't match the rows returned.
                complete = len(totals) == 1 and len(results) == page.total_records

                if complete:
                    break

                logger.warning(
                    "Azure Resource Graph returned {} records but reported {} total, resources likely changed while paging (attempt {} of {})",
                    len(results), sorted(totals), attempt, ARG_QUERY_ATTEMPTS
                )

        if not complete:
            logger.error("Azure Resource Graph results stayed inconsistent after {} attempts", ARG_QUERY_ATTEMPTS)

            raise HTTPException(
                status_code=500,
                detail="Azure Resource Graph returned an inconsistent result set, please retry.",
            )
    except (ServiceRequestError, ServiceResponseError) as e:
        logger.error("Error communicating with Azure: {}", e)

        # A failure to reach Microsoft Entra ID while signing in arrives already classified.
        problem = engine_access.problem_of(e)

        if problem is None:
            problem = engine_access.arm_unreachable()
            engine_access.record_access_problem(problem)

        raise HTTPException(status_code=problem.status, detail=problem.message) from e
    # Must precede HttpResponseError: ClientAuthenticationError is a subclass of it.
    except ClientAuthenticationError as e:
        logger.error("Azure authentication failed (app_only={}): {}", app_only, e)

        problem = engine_access.problem_of(e)

        if problem is not None:
            raise HTTPException(status_code=problem.status, detail=problem.message) from e

        if app_only:
            raise HTTPException(status_code=500, detail="Azure IPAM could not authenticate to Azure, its service principal credentials may be expired or invalid.") from e

        raise HTTPException(status_code=401, detail="Azure authentication failed, your credentials may be expired or invalid.") from e
    except HttpResponseError as e:
        logger.error("Azure Resource Graph query failed: {}", e)

        if e.status_code == 429:
            retry_after = arg_retry_after(arg_error_headers(e))

            raise HTTPException(
                status_code=429,
                detail="Azure Resource Graph is throttling requests, please retry shortly.",
                headers={"Retry-After": str(max(1, int(retry_after)))} if retry_after else None
            ) from e

        if e.status_code and e.status_code >= 500:
            raise HTTPException(status_code=502, detail="Azure Resource Graph is unavailable, please retry shortly.") from e

        # The SDK maps an ARG 401 to ClientAuthenticationError, so only 403 reaches here.
        if e.status_code == 403:
            # Azure IPAM's own role is missing, which is a fault of the deployment rather than the caller.
            if app_only:
                problem = engine_access.no_azure_access()
                engine_access.record_access_problem(problem)

                raise HTTPException(status_code=problem.status, detail=problem.message) from e

            raise HTTPException(status_code=403, detail="Access denied.") from e

        # Any other upstream status reflects an ARG-side or query fault rather than a caller error,
        # so the real status is logged instead of being relayed and blamed on the caller.
        raise HTTPException(status_code=502, detail="Azure Resource Graph query failed.") from e

    # A query as the caller shows Azure is reachable, but says nothing about Azure IPAM's own role.
    engine_access.record_access_success(engine_identity=app_only)

    return results
