"""
Reservation times as releases before v4 stored them.

Releases before v4 stored a Reservation's times as Unix times in ``createdOn`` and
``settledOn``. The v4 baseline convergence step (``app.schema.steps``) replaces them
with RFC 3339 timestamps in ``createdAt`` and ``settledAt``, and reconciliation
(``app.routers.azure``) converts any that an instance of an earlier release, still
running during the upgrade, writes afterwards. Both use the conversion here.

A later convergence step that reshapes Reservation times again must update or remove
the conversion in reconciliation in the same change, or it would write this shape back.
Remove it with the deprecated ``createdOn`` and ``settledOn`` fields in v5.0.0.
"""

from datetime import UTC, datetime

from app.models import rfc3339


def stored_time(value, space, resv):
    """A Reservation time as stored before v4, a Unix time, as an RFC 3339 timestamp, or ``None``."""

    if value is None:
        return None

    if isinstance(value, int | float) and not isinstance(value, bool):
        try:
            return rfc3339(datetime.fromtimestamp(value, UTC))
        except (OverflowError, OSError, ValueError) as e:
            # Out of range, which the platform reports as any of these.
            raise ValueError(
                f"Reservation {resv.get('id')} in Space {space.get('name')} has a time out of range: {value!r}"
            ) from e

    raise ValueError(
        f"Reservation {resv.get('id')} in Space {space.get('name')} has a time that isn't a Unix time: {value!r}"
    )


def with_timestamps(resv, space):
    """
    A Reservation with createdOn and settledOn replaced, in place, by createdAt and settledAt. A
    timestamp already present is kept, unless it's empty and the Unix time it replaces isn't.
    """

    converted = {}

    for key, value in resv.items():
        if key == 'createdOn':
            converted['createdAt'] = resv.get('createdAt') or stored_time(value, space, resv)
        elif key == 'settledOn':
            converted['settledAt'] = resv.get('settledAt') or stored_time(value, space, resv)
        elif key not in converted:
            converted[key] = value

    return converted


def convert_legacy_times(space):
    """Convert, in place, every Reservation in a Space that stores its times as before v4. Returns how many."""

    converted = 0

    for block in space['blocks']:
        for i, resv in enumerate(block['resv']):
            if 'createdOn' in resv or 'settledOn' in resv:
                block['resv'][i] = with_timestamps(resv, space)

                converted += 1

    return converted


def normalize_times(space):
    """
    Convert, in place, every Reservation in a Space that stores its times as before v4, and check every
    Reservation then has a creation time and a settlement time, which may be empty. Returns how many it
    converted, or raises ``ValueError`` for a Reservation it can't convert, such as one in a shape older
    than any release still running writes.
    """

    converted = convert_legacy_times(space)

    for block in space['blocks']:
        for resv in block['resv']:
            if not resv.get('createdAt') or 'settledAt' not in resv:
                raise ValueError(
                    f"Reservation {resv.get('id')} in Space {space.get('name')} has no createdAt or settledAt"
                )

    return converted
