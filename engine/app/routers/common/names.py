"""
Finding Spaces, Blocks, External Networks, External Subnets and endpoints by name.

Names are matched ignoring case. Earlier releases let the API create names that differ only in case, and Blocks
with the same name, so a name can match more than one item. The item a request deletes must be the only match. Any
other must be the only match or the only one spelled exactly as requested, except that a request that only renames
an item may rename the first of several spelled exactly the same, as nothing else tells them apart. Renaming one of
them resolves it.
"""

from fastapi import HTTPException


def _ambiguous(kind, name):
    return HTTPException(
        status_code=400,
        detail=f"More than one {kind} is named '{name}' when case is ignored. Rename one of them, then try again."
    )


def _matches(items, name):
    lowered = name.lower()

    return [i for i, item in enumerate(items) if item['name'].lower() == lowered]


def single_index(matches, name, kind):
    """The one index in ``matches``, the items found for ``name``: None if there are none, and a 400 if there's more than one."""

    if len(matches) > 1:
        raise _ambiguous(kind, name)

    return matches[0] if matches else None


def named_index(items, name, kind):
    """The index of the item called ``name`` for a request that deletes it, or None if there's none."""

    return single_index(_matches(items, name), name, kind)


def named_item(items, name, kind, invalid):
    """The item called ``name``, as ``named_index`` finds it, raising a 400 with ``invalid`` when there's none."""

    index = named_index(items, name, kind)

    if index is None:
        raise HTTPException(status_code=400, detail=invalid)

    return items[index]


def target_index(items, name, kind, *, rename=False):
    """
    The index of the item called ``name`` for a request that doesn't delete it, or None if there's none. When names
    differing only in case match, the one spelled exactly as ``name`` is used, and a 400 is raised if there's no such
    one. Several spelled exactly the same raise a 400 too, unless the request only renames the item: the first is then
    renamed, as nothing else tells them apart. Neither choice is retry-safe for a delete, which uses ``named_index``.
    """

    matches = _matches(items, name)

    if len(matches) > 1:
        exact = [i for i in matches if items[i]['name'] == name]

        if len(exact) == 1 or (exact and rename):
            return exact[0]

        raise _ambiguous(kind, name)

    return matches[0] if matches else None


def target_item(items, name, kind, invalid, *, rename=False):
    """The item called ``name``, as ``target_index`` finds it, raising a 400 with ``invalid`` when there's none."""

    index = target_index(items, name, kind, rename=rename)

    if index is None:
        raise HTTPException(status_code=400, detail=invalid)

    return items[index]


def target_items(items, names, kind):
    """
    The items called ``names``, each found as ``target_index`` finds it, in the order requested and without repeats.
    Raises a 400 listing the names that match none.
    """

    # Dictionaries keep the order requested and drop repeats
    indexes = {}
    missing = {}

    for name in names:
        index = target_index(items, name, kind)

        if index is None:
            missing[name] = None
        else:
            indexes[index] = None

    if missing:
        raise HTTPException(status_code=400, detail=f"Invalid {kind}(s) in {kind} list: {list(missing)}.")

    return [items[i] for i in indexes]


def other_names(items, index):
    """The lowercased names of every item but the one at ``index``, for checking a new name is unique among them."""

    return {item['name'].lower() for i, item in enumerate(items) if i != index}


def renames_only(updates):
    """Whether a JSON patch has operations and every one replaces ``/name``."""

    return bool(updates) and all(update.op == "replace" and update.path == "/name" for update in updates)
