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

import jsonpatch
from fastapi import HTTPException
from pydantic import TypeAdapter, ValidationError

from app.routers.common.validation import TextRule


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
    # A further check on the validated value: a name or description rule it must match, or an async function
    # called with the value followed by the context passed to scrub_patch, returning whether the value is valid
    check: TextRule | Callable[..., Awaitable[bool]] | None = None
    adapter: TypeAdapter | None = field(init=False, repr=False, compare=False)

    def __post_init__(self):
        # Built once per rule rather than per request
        object.__setattr__(self, "adapter", TypeAdapter(self.type) if self.type is not None else None)


async def _passes_check(rule, value, context):
    if rule.check is None:
        return True

    if isinstance(rule.check, TextRule):
        return rule.check.is_valid(value)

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
                value = rule.adapter.validate_python(item["value"])
            except (KeyError, ValidationError):
                raise HTTPException(status_code=400, detail=rule.error)

            if not await _passes_check(rule, value, context):
                raise HTTPException(status_code=400, detail=rule.error)

            item = {**item, "value": rule.adapter.dump_python(value, mode="json", exclude_unset=True)}

        scrubbed.append(item)

    return scrubbed


def list_patch_rules(item_type, error):
    """Return the rules for patching a whole list, whose items are of ``item_type``."""

    return (
        PatchRule(ops=("add", "replace"), path="", type=list[item_type], error=error),
        PatchRule(ops=("add", "replace"), path="/[0-9]+", type=item_type, error=error),
        PatchRule(ops=("add",), path="/-", type=item_type, error=error),
        PatchRule(ops=("remove",), path="/[0-9]+", error=error),
        # Allowed on any path, as dropping a test would apply the rest of the patch without its check
        PatchRule(ops=("test",), path="(?s).*", type=Any, error="A test operation needs a value.")
    )


async def patch_list(current, updates, rules):
    """
    Return the list ``current`` with the JSON Patch ``updates`` applied. Pass it as the API returns it, as a test
    compares it with the list the caller read. Raises a 409 when a test fails, as the list has changed since.
    """

    try:
        patch = jsonpatch.JsonPatch([x.model_dump(exclude_unset=True) for x in updates])

        return jsonpatch.JsonPatch(await scrub_patch(patch, rules)).apply(current)
    except jsonpatch.JsonPatchTestFailed:
        raise HTTPException(status_code=409, detail="The list has changed since it was read, so nothing was saved. Please review and try again.")
    except (jsonpatch.JsonPatchException, jsonpatch.JsonPointerException, TypeError, ValueError):
        raise HTTPException(status_code=400, detail="Invalid JSON patch, please review and try again.")
