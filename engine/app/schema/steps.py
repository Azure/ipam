"""
Ordered registry of convergence steps.

A *convergence* step brings the data from one schema version to the next. Steps
run **only on the production slot** (see ``app.schema.convergence``), after a
swap, so they never mutate the shared database while the previous version is
still live in production. Staging never converges.

Each step declares whether it is **breaking**:

* ``breaking = False`` (additive) — only adds fields/documents. Older code (e.g.
  the previous release still in the other slot, or after a swap-back) keeps
  working, so ``minReadable`` is NOT raised. That holds both ways round: the
  older release can keep running, and writing, after the step, so newer code
  must accept a document without the new field (read it with ``.get(...)`` and
  a default, as External Subnets' ``pool`` is), and older code must accept one
  with it. A field newer code can't do without isn't additive.
* ``breaking = True`` — removes/reshapes data such that older code can no longer
  read it. ``minReadable`` is raised to this step's version before it applies,
  which makes the compatibility check refuse to run any code older than this
  step: an instance that's already running stops serving at its next check, and
  one that starts later doesn't serve at all. Rolling back to such a release
  isn't possible afterwards, even if the step fails part way, as the data may
  already be partly converted. Recover by deploying the newer release again.

Raising ``minReadable`` first narrows, but can't close, the window in which an
older instance writes the old shape after the step has converted a document: until
its next compatibility check, it can still accept and complete requests. So remove
or reshape data in two releases (expand-contract). The first reads both shapes,
writes the new one or both, and can backfill additively. The second, once every
instance runs a release that reads the new shape, removes the old one in a
breaking step.

Version 1 is the **baseline**: it brings an unversioned (pre-v4) database up to
the v4 shape, folding in every fixup that historically lived in ``upgrade_db()``.
Pre-v4 builds are not slot-aware, so this one is allowed to be destructive. It's
marked breaking, as releases before v4 can't read the result, but they never read
the schema control document, so ``minReadable`` doesn't stop them: they're
retired during the upgrade to v4 instead. One that's still running can store a
Reservation with the times it used afterwards, which reconciliation converts (see
``app.routers.common.reservations``). A step that reshapes Reservation times again
must update or remove that conversion with it.

Every step's ``apply`` MUST be idempotent (guard with ``NOT IS_DEFINED(...)`` /
read-before-write) so a re-run is a harmless no-op.
"""

import copy
import json
import uuid
from collections.abc import Awaitable, Callable
from dataclasses import dataclass

from azure.cosmos.exceptions import (
    CosmosResourceExistsError,
    CosmosResourceNotFoundError,
)
from fastapi.encoders import jsonable_encoder
from netaddr import IPAddress, IPNetwork

from app.globals import globals
from app.logs.logs import ipam_logger as logger
from app.models import ViewSettings
from app.routers.common.addresses import assignable_addresses
from app.routers.common.cosmos import (
    cosmos_query,
    cosmos_replace,
    get_cosmos_container,
)
from app.routers.common.reservations import convert_legacy_times, stored_time


@dataclass(frozen=True)
class ConvergenceStep:
    version: int
    name: str
    breaking: bool
    apply: Callable[[], Awaitable[None]]


# Never change this: a re-run must derive the same document IDs as the run before it.
_BASELINE_ID_NAMESPACE = uuid.UUID("bca90291-8a1b-44bb-9645-9002103c9e7d")


def _baseline_id(kind, entry=None, key=None):
    """
    Derive a stable document ID for an entry converted from a legacy singleton, from its
    type and its own identifier, or its whole content when it has none. Every type shares
    the tenant's partition, so the type keeps IDs from colliding across types.
    """

    if entry is None:
        name = kind
    elif entry.get(key):
        name = f"{kind}:{entry[key]}"
    else:
        name = f"{kind}:{json.dumps(entry, sort_keys=True, default=str)}"

    return str(uuid.uuid5(_BASELINE_ID_NAMESPACE, name))


async def _create_converted(container, document):
    """
    Create a document converted from a legacy singleton, unless an earlier or concurrent
    run already created it. That copy is left as it is, as the engine may have changed it.
    Returns whether this call created it.
    """

    try:
        await container.create_item(jsonable_encoder(document))
    except CosmosResourceExistsError:
        return False

    return True


async def _finish_conversion(container, legacy_id, existing):
    """Delete a legacy singleton once its entries are copied, which a concurrent run may already have done."""

    if existing:
        logger.info("Kept {} converted {} document(s) an earlier run already created.", existing, legacy_id)

    try:
        await container.delete_item(legacy_id, partition_key=legacy_id)
    except CosmosResourceNotFoundError:
        pass


async def _baseline_v4():
    """
    Pre-v4 -> v4 catch-up. Consolidates every historical ``upgrade_db()`` fixup
    so that a customer jumping from a very old version lands on the current shape
    in one shot. All operations are guarded/idempotent, so this is also a no-op
    against a brand-new (empty) database.

    A legacy singleton is deleted only after all its entries are copied, so a run that
    stops partway, or another instance running at the same time, repeats the copy. Each
    copy gets a stable ID and is created only if missing, so a repeat never duplicates it.

    The deletion needn't check whether the singleton changed after it was read: only
    pre-release code from before June 2022 wrote these singletons. Every release since,
    through v3.6.0, stores each entry as its own document, and converts and deletes any
    singleton when it starts, so an older instance still serving alongside this one never
    changes a singleton between its read and its deletion.
    """

    container = get_cosmos_container()
    tenant_id = globals.TENANT_ID

    # Legacy "spaces" singleton -> individual space documents.
    try:
        spaces_query = await container.read_item("spaces", partition_key="spaces")
        existing = 0

        for space in spaces_query['spaces']:
            if 'vnets' in space:
                del space['vnets']

            new_space = {
                "id": _baseline_id("space", space, "name"),
                "type": "space",
                "tenant_id": tenant_id,
                **space
            }

            existing += not await _create_converted(container, new_space)

        await _finish_conversion(container, "spaces", existing)

        logger.warning('Spaces database conversion complete!')
    except CosmosResourceNotFoundError:
        logger.info('No existing spaces to convert...')

    # Legacy "users" singleton -> individual user documents.
    try:
        users_query = await container.read_item("users", partition_key="users")
        existing = 0

        for user in users_query['users']:
            new_user = {
                "id": _baseline_id("user", user, "id"),
                "type": "user",
                "tenant_id": tenant_id,
                "data": user
            }

            existing += not await _create_converted(container, new_user)

        await _finish_conversion(container, "users", existing)

        logger.warning('Users database conversion complete!')
    except CosmosResourceNotFoundError:
        logger.info('No existing users to convert...')

    # Legacy "admins" singleton -> single admin document with exclusions.
    try:
        admins_query = await container.read_item("admins", partition_key="admins")

        admin_data = {
            "id": _baseline_id("admin"),
            "type": "admin",
            "tenant_id": tenant_id,
            "admins": admins_query['admins'],
            "exclusions": []
        }

        existing = int(not await _create_converted(container, admin_data))

        await _finish_conversion(container, "admins", existing)

        logger.warning('Admins database conversion complete!')
    except CosmosResourceNotFoundError:
        logger.info('No existing admins to convert...')

    # Backfill user objects missing 'darkMode' / 'views'.
    user_fixup_query = await cosmos_query("SELECT * FROM c WHERE (c.type = 'user' AND (NOT IS_DEFINED(c['data']['darkMode']) OR NOT IS_DEFINED(c['data']['views'])))", tenant_id)

    if user_fixup_query:
        for user in user_fixup_query:
            user_data = copy.deepcopy(user)

            user_data['data'] = {
                "id": user['data']['id'],
                "darkMode": user['data'].get('darkMode', False),
                "apiRefresh": user['data']['apiRefresh'],
                "views": user['data'].get('views', {})
            }

            await cosmos_replace(user, user_data)

        logger.warning('User object patching complete!')
    else:
        logger.info("No existing user objects to patch...")

    # Remove saved views a table can't apply: those in the pre-v4 Inovua React Data Grid format,
    # and any without a column section of AG Grid's grid state, which is how tables save layouts.
    view_query = await cosmos_query("SELECT * FROM c WHERE (c.type = 'user' AND IS_DEFINED(c['data']['views']))", tenant_id)

    view_cleaned = 0

    for user in view_query:
        views = user['data']['views']
        usable = {key: view for key, view in views.items() if ViewSettings.is_layout(view)}

        if len(usable) != len(views):
            user_data = copy.deepcopy(user)
            user_data['data']['views'] = usable

            await cosmos_replace(user, user_data)

            view_cleaned += 1

    if view_cleaned:
        logger.warning('Legacy saved view cleanup complete!')
    else:
        logger.info("No legacy saved views to clean up...")

    # Backfill admin entries missing a 'type' discriminator.
    admin_fixup_query = await cosmos_query("SELECT DISTINCT VALUE c FROM c JOIN admin IN c.admins WHERE (c.type = 'admin' AND NOT IS_DEFINED(admin.type))", tenant_id)

    if admin_fixup_query:
        admin_data = copy.deepcopy(admin_fixup_query[0])

        for i, admin in enumerate(admin_data['admins']):
            if 'type' not in admin:
                admin_data['admins'][i] = {
                    "type": "User",
                    "name": admin['name'],
                    "email": admin['email'],
                    "id": admin['id']
                }

        await cosmos_replace(admin_fixup_query[0], admin_data)

        logger.warning('Admin object patching complete!')
    else:
        logger.info("No existing admin objects to patch...")

    # Backfill reservations missing the settled-on/by fields, which predate them. Reservations converted
    # to settledAt below have no settledOn either, so both are checked.
    resv_fixup_query = await cosmos_query("SELECT DISTINCT VALUE c FROM c JOIN block IN c.blocks JOIN resv in block.resv WHERE (c.type = 'space' AND NOT IS_DEFINED(resv.settledOn) AND NOT IS_DEFINED(resv.settledAt))", tenant_id)

    if resv_fixup_query:
        for space in resv_fixup_query:
            space_data = copy.deepcopy(space)

            for block in space_data['blocks']:
                for i, resv in enumerate(block['resv']):
                    if 'settledOn' not in resv and 'settledAt' not in resv:
                        block['resv'][i] = {
                            "id": resv['id'],
                            "cidr": resv['cidr'],
                            "desc": resv['desc'] if 'desc' in resv else None,
                            "createdAt": stored_time(resv['createdOn'], space, resv),
                            "createdBy": resv['userId'],
                            "settledAt": None,
                            "settledBy": None,
                            "status": resv['status']
                        }

            await cosmos_replace(space, space_data)

        logger.warning('Reservation patching complete!')
    else:
        logger.info("No existing reservations to patch...")

    # Store Reservation times as RFC 3339 timestamps, as the API returns them, rather than as the Unix
    # times in createdOn and settledOn that releases before v4 stored.
    resv_time_query = await cosmos_query("SELECT DISTINCT VALUE c FROM c JOIN block IN c.blocks JOIN resv IN block.resv WHERE (c.type = 'space' AND (IS_DEFINED(resv.createdOn) OR IS_DEFINED(resv.settledOn)))", tenant_id)

    converted = 0

    for space in resv_time_query:
        space_data = copy.deepcopy(space)

        converted += convert_legacy_times(space_data)

        await cosmos_replace(space, space_data)

    if converted:
        logger.warning("Converted the times of {} Reservation(s) to RFC 3339 timestamps.", converted)
    else:
        logger.info("No Reservation times to convert...")

    # Backfill blocks missing the 'externals' array.
    external_fixup_query = await cosmos_query("SELECT DISTINCT VALUE c FROM c JOIN block IN c.blocks WHERE (c.type = 'space' AND NOT IS_DEFINED(block.externals))", tenant_id)

    if external_fixup_query:
        for space in external_fixup_query:
            space_data = copy.deepcopy(space)

            new_blocks = []

            for block in space_data['blocks']:
                if 'externals' in block:
                    new_blocks.append(block)
                    continue

                new_block = {
                    "name": block['name'],
                    "cidr": block['cidr'],
                    "vnets": block['vnets'],
                    "externals": [],
                    "resv": block['resv']
                }

                new_blocks.append(new_block)

            space_data['blocks'] = new_blocks

            await cosmos_replace(space, space_data)

        logger.warning('External networks patching complete!')
    else:
        logger.info("No existing external networks to patch...")

    # Backfill externals missing the 'subnets' array.
    subnet_fixup_query = await cosmos_query("SELECT DISTINCT VALUE c FROM c JOIN block IN c.blocks JOIN ext in block.externals WHERE (c.type = 'space' AND NOT IS_DEFINED(ext.subnets))", tenant_id)

    if subnet_fixup_query:
        for space in subnet_fixup_query:
            space_data = copy.deepcopy(space)

            for block in space_data['blocks']:
                new_externals = []

                for external in block['externals']:
                    if 'subnets' in external:
                        new_externals.append(external)
                        continue

                    new_external = {
                        "name": external['name'],
                        "desc": external['desc'],
                        "cidr": external['cidr'],
                        "subnets": []
                    }

                    new_externals.append(new_external)

                block['externals'] = new_externals

            await cosmos_replace(space, space_data)

        logger.warning('External subnet patching complete!')
    else:
        logger.info("No existing external subnets to patch...")

    # Collapse duplicate vNet associations left by pre-v4 Reservation auto-fulfillment,
    # which appended the network once per Reservation fulfilled against it.
    dedupe_query = await cosmos_query("SELECT * FROM c WHERE c.type = 'space'", tenant_id)

    deduped = 0

    for space in dedupe_query:
        space_data = copy.deepcopy(space)
        changed = False

        for block in space_data['blocks']:
            unique_nets = {}

            for net in block['vnets']:
                key = net['id'].lower()

                if key in unique_nets:
                    unique_nets[key]['active'] = unique_nets[key].get('active') or net.get('active')
                    changed = True
                else:
                    unique_nets[key] = net

            block['vnets'] = list(unique_nets.values())

        if changed:
            await cosmos_replace(space, space_data)

            deduped += 1

    if deduped:
        logger.warning('Duplicate network association cleanup complete!')
    else:
        logger.info("No duplicate network associations to clean up...")

    # Rename the "cancelledByUser" Reservation status to "canceledByUser", the US spelling
    # the API uses from v4.
    resv_query = await cosmos_query("SELECT DISTINCT VALUE c FROM c JOIN block IN c.blocks JOIN resv IN block.resv WHERE (c.type = 'space' AND resv.status = 'cancelledByUser')", tenant_id)

    for space in resv_query:
        space_data = copy.deepcopy(space)

        for block in space_data['blocks']:
            for resv in block['resv']:
                if resv.get('status') == 'cancelledByUser':
                    resv['status'] = 'canceledByUser'

        await cosmos_replace(space, space_data)

    if resv_query:
        logger.warning('Canceled Reservation status rename complete!')
    else:
        logger.info("No canceled Reservation statuses to rename...")

    # Give every External Subnet the "pool" setting. A subnet with an endpoint on its network or
    # broadcast address becomes a pool, since only a pool can use those addresses, and every other
    # subnet doesn't, so every endpoint stays valid.
    pool_query = await cosmos_query("SELECT DISTINCT VALUE c FROM c JOIN block IN c.blocks JOIN ext IN block.externals JOIN subnet IN ext.subnets WHERE (c.type = 'space' AND NOT IS_DEFINED(subnet.pool))", tenant_id)

    updated = 0
    pools = 0

    for space in pool_query:
        space_data = copy.deepcopy(space)

        for block in space_data['blocks']:
            for external in block['externals']:
                for index, subnet in enumerate(external['subnets']):
                    if 'pool' in subnet:
                        continue

                    assignable = assignable_addresses(IPNetwork(subnet['cidr']))
                    pool = any(IPAddress(endpoint['ip']) not in assignable for endpoint in subnet['endpoints'])

                    external['subnets'][index] = {
                        "name": subnet['name'],
                        "desc": subnet['desc'],
                        "cidr": subnet['cidr'],
                        "pool": pool,
                        "endpoints": subnet['endpoints']
                    }

                    updated += 1

                    if pool:
                        pools += 1

        await cosmos_replace(space, space_data)

    if updated:
        logger.warning("Added the pool setting to {} External Subnet(s), making {} of them a pool for an endpoint on its network or broadcast address.", updated, pools)
    else:
        logger.info("No External Subnets need the pool setting...")


# Ordered list of convergence steps. Append new steps with the next version
# number; never renumber or mutate an already-released step. Keep the highest
# version here in sync with "schema" in version.json.
STEPS = [
    ConvergenceStep(version=1, name="v4-baseline", breaking=True, apply=_baseline_v4),
]
