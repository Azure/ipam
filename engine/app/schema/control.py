"""
Low-level plumbing for the schema model: access to the Cosmos container and the
single ``schema`` control document that records where the data currently sits.

The schema document is a compatibility *floor*, not just a version stamp:

    { "current": <int>, "minReadable": <int> }

* ``current``     — the schema version the data has been converged to.
* ``minReadable`` — the oldest code schema version that can still safely read the
                    data. Additive convergence leaves this untouched (so older
                    code, e.g. after a swap-back, keeps working); only a breaking
                    convergence raises it.

The document lives in the same container as everything else, partitioned by
``tenant_id``, with a dedicated ``type`` ("schema") so type-filtered queries
never pick it up.

While an instance converges the data, the document also carries its ``claim``, and
after a run that didn't finish, the transient fault (``retry``) or ``failure`` that
stopped it (see ``app.schema.convergence``). Every write here is conditional, so two
instances can never both act on the same version of the document.
"""

from datetime import UTC, datetime

from azure.core import MatchConditions
from azure.cosmos.exceptions import CosmosResourceNotFoundError

from app.globals import globals
from app.models import rfc3339
from app.routers.common.cosmos import get_cosmos_container

SCHEMA_DOC_ID = "schema"


def now():
    return datetime.now(UTC)


async def read_schema_doc():
    """
    Return ``{"current": int, "minReadable": int}`` or ``None`` when the database
    is unversioned (pre-v4, no schema document yet).
    """

    doc = await read_schema_item()

    if doc is None:
        return None

    return {
        "current": int(doc.get("current", 0)),
        "minReadable": int(doc.get("minReadable", 0)),
    }


async def read_schema_item():
    """Return the schema control document as stored, including its ETag, or ``None``."""

    try:
        return await get_cosmos_container().read_item(SCHEMA_DOC_ID, partition_key=globals.TENANT_ID)
    except CosmosResourceNotFoundError:
        return None


def schema_body(current, min_readable, claim=None, retry=None, failure=None):
    """
    Build the schema control document, with the convergence claim when one is held, and the
    transient fault or failure that stopped the last run, if any.
    """

    body = {
        "id": SCHEMA_DOC_ID,
        "type": "schema",
        "tenant_id": globals.TENANT_ID,
        "current": int(current),
        "minReadable": int(min_readable),
        "appVersion": globals.IPAM_VERSION,
        "updatedAt": rfc3339(now()),
    }

    if claim is not None:
        body["claim"] = claim

    if retry is not None:
        body["retry"] = retry

    if failure is not None:
        body["failure"] = failure

    return body


async def create_schema_item(body):
    """Create the schema control document, raising ``CosmosResourceExistsError`` if it exists."""

    return await get_cosmos_container().create_item(body)


async def replace_schema_item(previous, body):
    """
    Replace the schema control document only if it's unchanged since ``previous`` was
    read, raising ``CosmosAccessConditionFailedError`` otherwise.
    """

    return await get_cosmos_container().replace_item(
        item=SCHEMA_DOC_ID,
        body=body,
        match_condition=MatchConditions.IfNotModified,
        etag=previous["_etag"],
    )
