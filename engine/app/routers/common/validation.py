"""
Rules for the names and descriptions of Azure IPAM resources.

Every name and description the API accepts is checked here, so each resource type gets the same rule,
the same error message and the same matching. The patterns mirror ui/src/utils/validation.js, which
checks them as the user types. When you change one, change the other to match.

Every resource type uses the same two rules today. Each type still has its own pattern, so one type
can change without affecting the others. If you change a type's pattern, change its message to match.
"""

import re
from dataclasses import dataclass, field

from fastapi import HTTPException

# 1 to 64 letters, numbers, periods, underscores and hyphens, not starting or ending with a period,
# underscore or hyphen
NAME_REGEX = r"^(?![._-])([a-zA-Z0-9._-]){1,64}(?<![._-])$"
NAME_RULES = "can be a maximum of 64 characters and may contain alphanumerics, underscores, hyphens and periods"

# 1 to 128 letters, numbers, spaces, slashes, periods, underscores and hyphens, not starting or ending
# with a space, slash, period, underscore or hyphen
DESC_REGEX = r"^(?![ /._-])([a-zA-Z0-9 /._-]){1,128}(?<![ /._-])$"
DESC_RULES = "can be a maximum of 128 characters and may contain alphanumerics, spaces, underscores, hyphens, slashes and periods"

SPACE_NAME_REGEX = NAME_REGEX
SPACE_DESC_REGEX = DESC_REGEX

BLOCK_NAME_REGEX = NAME_REGEX

EXTERNAL_NAME_REGEX = NAME_REGEX
EXTERNAL_DESC_REGEX = DESC_REGEX

EXTSUBNET_NAME_REGEX = NAME_REGEX
EXTSUBNET_DESC_REGEX = DESC_REGEX

EXTENDPOINT_NAME_REGEX = NAME_REGEX
EXTENDPOINT_DESC_REGEX = DESC_REGEX

RESERVATION_DESC_REGEX = DESC_REGEX


@dataclass(frozen=True)
class TextRule:
    """
    The pattern a resource's name or description must match, and the 400 detail when it doesn't.

    A value must match the whole pattern: ``fullmatch`` rather than ``match``, as ``$`` also matches
    before a trailing newline. There's no ``IGNORECASE``: the patterns list both cases, and with it
    ``[a-zA-Z]`` also matches a few non-ASCII letters, such as the Kelvin sign, that the interface
    rejects.
    """

    pattern: str
    error: str
    regex: re.Pattern[str] = field(init=False, repr=False, compare=False)

    def __post_init__(self):
        # Compiled once per rule rather than looked up on every check
        object.__setattr__(self, "regex", re.compile(self.pattern))

    def is_valid(self, value: object) -> bool:
        return isinstance(value, str) and self.regex.fullmatch(value) is not None

    def validate(self, value: object, *, required: bool = True) -> None:
        """Raise a 400 unless ``value`` matches. With ``required=False``, a missing value (``None``) is allowed."""

        if value is None and not required:
            return

        if not self.is_valid(value):
            raise HTTPException(status_code=400, detail=self.error)


SPACE_NAME = TextRule(SPACE_NAME_REGEX, f"Space name {NAME_RULES}.")
SPACE_DESC = TextRule(SPACE_DESC_REGEX, f"Space description {DESC_RULES}.")

BLOCK_NAME = TextRule(BLOCK_NAME_REGEX, f"Block name {NAME_RULES}.")

EXTERNAL_NAME = TextRule(EXTERNAL_NAME_REGEX, f"External Network name {NAME_RULES}.")
EXTERNAL_DESC = TextRule(EXTERNAL_DESC_REGEX, f"External Network description {DESC_RULES}.")

EXTSUBNET_NAME = TextRule(EXTSUBNET_NAME_REGEX, f"External Subnet name {NAME_RULES}.")
EXTSUBNET_DESC = TextRule(EXTSUBNET_DESC_REGEX, f"External Subnet description {DESC_RULES}.")

EXTENDPOINT_NAME = TextRule(EXTENDPOINT_NAME_REGEX, f"External Endpoint name {NAME_RULES}.")
EXTENDPOINT_DESC = TextRule(EXTENDPOINT_DESC_REGEX, f"External Endpoint description {DESC_RULES}.")

RESERVATION_DESC = TextRule(RESERVATION_DESC_REGEX, f"Reservation description {DESC_RULES}.")
