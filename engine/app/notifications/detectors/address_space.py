"""
Unsupported IPv6 address space detector.

Azure IPAM supports IPv4 address space only, but releases before v4.0.0 also
accepted IPv6 through the API. Response models that validate addresses as IPv4
fail on it, so Spaces holding it may fail to load. This reports it to everyone,
as anyone may find Spaces failing to load, and offers administrators a cleanup
that deletes it. Only values that parse as IPv6 are reported and deleted: a
value that's neither IPv4 nor IPv6 is left alone, as the engine can't tell what
it was meant to be.

A Block, External Network or External Subnet with an IPv6 CIDR is listed and
deleted with everything recorded within it. That can include settled IPv4
Reservations, which a Block keeps when its CIDR changes. Reservations are never
itemized, as their IDs and settled Reservations are only visible to their
creator and administrators.
"""

import copy

from azure.cosmos.exceptions import CosmosResourceNotFoundError

from app.globals import globals
from app.logs.logs import ipam_logger as logger
from app.notifications.models import (
    AffectedItem,
    Notification,
    NotificationAction,
    NotificationActionResult,
)
from app.routers.common.cosmos import (
    cosmos_query,
    cosmos_replace,
    cosmos_retry,
    get_cosmos_container,
)
from app.routers.common.networks import valid_ipv6

NOTIFICATION_ID = "unsupported-address-space"

TROUBLESHOOTING_URL = "https://azure.github.io/ipam/#/troubleshooting/README?id=unsupported-ipv6-address-space-update"


def _unsupported(space):
    """The IPv6 address space in a Space, outermost first. Anything inside an item that's listed isn't listed again."""

    found = []

    for block in space["blocks"]:
        where = {"space": space["name"], "block": block["name"]}

        if valid_ipv6(block["cidr"]):
            found.append({"type": "block", **where, "address": block["cidr"]})
            continue

        for external in block["externals"]:
            if valid_ipv6(external["cidr"]):
                found.append({"type": "externalNetwork", **where, "externalNetwork": external["name"], "address": external["cidr"]})
                continue

            for subnet in external["subnets"]:
                if valid_ipv6(subnet["cidr"]):
                    found.append({"type": "externalSubnet", **where, "externalNetwork": external["name"], "externalSubnet": subnet["name"], "address": subnet["cidr"]})
                    continue

                for endpoint in subnet["endpoints"]:
                    if valid_ipv6(endpoint["ip"]):
                        found.append({"type": "endpoint", **where, "externalNetwork": external["name"], "externalSubnet": subnet["name"], "endpoint": endpoint["name"], "address": endpoint["ip"]})

        if any(valid_ipv6(resv["cidr"]) for resv in block["resv"]):
            found.append({"type": "reservations", **where})

    return found


def _remove_unsupported(space):
    """Delete what ``_unsupported`` finds from a Space, in place."""

    space["blocks"] = [block for block in space["blocks"] if not valid_ipv6(block["cidr"])]

    for block in space["blocks"]:
        block["externals"] = [external for external in block["externals"] if not valid_ipv6(external["cidr"])]
        block["resv"] = [resv for resv in block["resv"] if not valid_ipv6(resv["cidr"])]

        for external in block["externals"]:
            external["subnets"] = [subnet for subnet in external["subnets"] if not valid_ipv6(subnet["cidr"])]

            for subnet in external["subnets"]:
                subnet["endpoints"] = [endpoint for endpoint in subnet["endpoints"] if not valid_ipv6(endpoint["ip"])]


def _describe(item):
    """How the notification names an item."""

    where = f"Block '{item['block']}' of Space '{item['space']}'"

    match item["type"]:
        case "block":
            return f"Block '{item['block']}' ({item['address']}) in Space '{item['space']}'"
        case "externalNetwork":
            return f"External Network '{item['externalNetwork']}' ({item['address']}) in {where}"
        case "externalSubnet":
            return f"Subnet '{item['externalSubnet']}' ({item['address']}) of External Network '{item['externalNetwork']}' in {where}"
        case "endpoint":
            return f"Endpoint '{item['endpoint']}' ({item['address']}) in Subnet '{item['externalSubnet']}' of External Network '{item['externalNetwork']}' in {where}"
        case _:
            return f"Reservations in {where}"


async def detect():
    spaces = await cosmos_query("SELECT c.name, c.blocks FROM c WHERE c.type = 'space'", globals.TENANT_ID)

    found = [item for space in spaces for item in _unsupported(space)]

    if not found:
        return []

    return [
        Notification(
            id=NOTIFICATION_ID,
            severity="critical",
            audience="all",
            category="Address Space",
            title="Unsupported IPv6 address space detected",
            message="""
                Azure IPAM supports IPv4 address space only. The IPv6 address space found must be deleted, and until
                it is, Spaces containing it may fail to load. Contact an Azure IPAM administrator to delete it.
                Deletion is permanent and includes everything recorded within each affected item, including
                Reservations.
            """,
            dismissible=False,
            affectedItems=[AffectedItem(description=_describe(item), **item) for item in found],
            actions=[
                NotificationAction(
                    id="delete-ipv6",
                    label="Delete",
                    kind="resolve",
                    method="POST",
                    href=f"/api/notifications/{NOTIFICATION_ID}/resolve",
                    requiresAdmin=True,
                    confirm=(
                        "All IPv6 address space present when the deletion runs is permanently deleted, along with"
                        " everything recorded within it, including historical Reservations. This action can't be undone."
                    ),
                    confirmLabel="Delete permanently",
                ),
                NotificationAction(id="learn", label="Learn more", kind="link", href=TROUBLESHOOTING_URL),
            ],
        )
    ]


@cosmos_retry(error_msg="The deletion stopped because a Space was modified during it. Run the deletion again to complete it.")
async def _clean_space(space_id):
    """Delete the IPv6 address space from one Space, returning what was deleted."""

    try:
        space = await get_cosmos_container().read_item(space_id, partition_key=globals.TENANT_ID)
    except CosmosResourceNotFoundError:
        # Deleted since the Spaces were listed
        return []

    found = _unsupported(space)

    if found:
        cleaned = copy.deepcopy(space)
        _remove_unsupported(cleaned)

        await cosmos_replace(space, cleaned)

    return found


async def resolve():
    """
    Delete all IPv6 address space, one Space at a time. Each Space is read again as it's cleaned, so
    the deletion covers what's stored then. A failure leaves the Spaces already cleaned as they are, and
    running it again deletes the rest.
    """

    # Imported here, as the notification framework imports this module through the detector registry
    from app.notifications import recheck

    spaces = await cosmos_query("SELECT c.id FROM c WHERE c.type = 'space'", globals.TENANT_ID)
    deleted = []

    try:
        for space in spaces:
            found = await _clean_space(space["id"])

            for item in found:
                logger.warning(f"Deleted IPv6 address space: {_describe(item)}.")

            deleted += found
    finally:
        await recheck("address_space")

    return NotificationActionResult(
        status="completed",
        detail="All IPv6 address space was deleted." if deleted else "No IPv6 address space was found.",
    )


# Notification ids this module can remediate live -> the resolve handler.
RESOLVERS = {
    NOTIFICATION_ID: resolve,
}
