"""
Space documents as releases before v4 store them.

Releases before v4 store a Reservation's times as Unix times in ``createdOn`` and ``settledOn``,
rather than as RFC 3339 timestamps in ``createdAt`` and ``settledAt``, spell its canceled status
``cancelledByUser``, and store an External Subnet without its "pool" setting. Those before v3.2.0
store an External Network without its list of subnets.

``cosmos_query()`` returns every Space in the current shape, through ``normalize_space()``.
Reading never writes: the v4 baseline convergence step (``app.schema.steps``) finds the Spaces
stored the old way and writes them back. An instance of an earlier release that's still running
during the upgrade can store more after that, which reconciliation (``app.routers.azure``) writes
back in the same way, as does any change to a Space read with ``cosmos_query()``.

A later convergence step that reshapes the same fields must update or remove this in the same
change, or it would write this shape back. Keep it for as long as a database can be upgraded
straight from a release before v4, as the baseline depends on it.
"""

from datetime import UTC, datetime
from typing import Any

from netaddr import IPAddress, IPNetwork

from app.models import rfc3339
from app.routers.common.addresses import assignable_addresses


def _timestamp(value: float | None) -> str | None:
    """A Unix time as an RFC 3339 timestamp, or ``None`` for no time."""

    return None if value is None else rfc3339(datetime.fromtimestamp(value, UTC))


def _with_timestamps(resv: dict[str, Any]) -> dict[str, Any]:
    """
    A copy of a Reservation with createdAt and settledAt where it had createdOn and settledOn. A
    timestamp already present is kept, unless it's empty and the Unix time it replaces isn't.
    """

    converted = {}

    for key, value in resv.items():
        if key == 'createdOn':
            converted['createdAt'] = resv.get('createdAt') or _timestamp(value)
        elif key == 'settledOn':
            converted['settledAt'] = resv.get('settledAt') or _timestamp(value)
        elif key not in converted:
            converted[key] = value

    return converted


def _normalize_reservations(reservations: list[dict[str, Any]]) -> None:
    for index, resv in enumerate(reservations):
        if resv.get('status') == 'cancelledByUser':
            resv['status'] = 'canceledByUser'

        if 'createdOn' in resv or 'settledOn' in resv:
            try:
                reservations[index] = _with_timestamps(resv)
            except (TypeError, ValueError, OverflowError, OSError):
                # Not a time any release stores. Left as it is, so the rest can still be read, for
                # check_times() to report.
                pass


def _add_pool_settings(subnets: list[dict[str, Any]]) -> None:
    """
    Give every External Subnet without the "pool" setting one. A subnet with an endpoint on its
    network or broadcast address becomes a pool, since only a pool can use those addresses, and every
    other subnet doesn't, so every endpoint stays valid. A setting that's already there is kept.
    """

    for index, subnet in enumerate(subnets):
        if 'pool' in subnet:
            continue

        assignable = assignable_addresses(IPNetwork(subnet['cidr']))

        subnets[index] = {
            "name": subnet['name'],
            "desc": subnet['desc'],
            "cidr": subnet['cidr'],
            "pool": any(IPAddress(endpoint['ip']) not in assignable for endpoint in subnet['endpoints']),
            "endpoints": subnet['endpoints']
        }


def normalize_space(space: dict[str, Any]) -> None:
    """Bring a Space read from the database up to the current shape, in place."""

    for block in space['blocks']:
        _normalize_reservations(block['resv'])

        # Only missing until the baseline adds it, as every release since v3.0.0 stores it
        for external in block.get('externals', []):
            _add_pool_settings(external.setdefault('subnets', []))


def check_times(space: dict[str, Any]) -> None:
    """
    Raise ``ValueError`` unless every Reservation in a Space read with ``cosmos_query()`` has a
    creation time and a settlement time, which may be empty.
    """

    for block in space['blocks']:
        for resv in block['resv']:
            if not resv.get('createdAt') or 'settledAt' not in resv:
                raise ValueError(f"Reservation {resv.get('id')} in Space {space.get('name')} has a time that can't be read")
