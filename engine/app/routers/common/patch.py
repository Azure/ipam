"""
Validation of JSON Patch operations against a table of rules.

Each PATCH endpoint declares the operations it accepts as ``PatchRule`` entries.
``scrub_patch`` keeps the operations a rule allows and drops the rest. Every
value is validated against the type its model declares, and the validated value
replaces the one sent, so a patch can never store something the model would
then reject when the resource is read back.
"""

import re
from collections.abc import Awaitable, Callable
from dataclasses import dataclass, field
from typing import Any

from fastapi import HTTPException
from pydantic import TypeAdapter, ValidationError


@dataclass(frozen=True)
class PatchRule:
    """An operation a PATCH endpoint accepts, and how its value is validated."""

    ops: tuple[str, ...]
    # A pattern the whole path must match
    path: str
    # The 400 detail returned when the value is rejected
    error: str
    # The value's type, as the model declares it, or None for an operation that takes no value, such as remove
    type: Any = None
    # A further check on the validated value: a pattern it must match, or an async function called with the
    # value followed by the context passed to scrub_patch, returning whether the value is valid
    check: str | Callable[..., Awaitable[bool]] | None = None
    adapter: TypeAdapter | None = field(init=False, repr=False, compare=False)

    def __post_init__(self):
        # Built once per rule rather than per request
        object.__setattr__(self, "adapter", TypeAdapter(self.type) if self.type is not None else None)


async def _passes_check(rule, value, context):
    if rule.check is None:
        return True

    if isinstance(rule.check, str):
        # fullmatch, as $ in a pattern also matches before a trailing newline
        return re.fullmatch(rule.check, value, re.IGNORECASE) is not None

    return await rule.check(value, *context)


async def scrub_patch(patch, rules, *context):
    """
    Return the operations in ``patch`` that a rule allows, each with its value validated and normalized to the
    rule's type. Raises a 400 with the rule's error when a value is rejected. Operations no rule allows are dropped.
    """

    scrubbed = []

    for item in patch:
        rule = next((r for r in rules if item["op"] in r.ops and re.fullmatch(r.path, item["path"])), None)

        if rule is None:
            continue

        if rule.adapter is not None:
            try:
                value = rule.adapter.validate_python(item.get("value"))
            except ValidationError:
                raise HTTPException(status_code=400, detail=rule.error)

            if not await _passes_check(rule, value, context):
                raise HTTPException(status_code=400, detail=rule.error)

            item = {**item, "value": rule.adapter.dump_python(value, mode="json", exclude_unset=True)}

        scrubbed.append(item)

    return scrubbed
