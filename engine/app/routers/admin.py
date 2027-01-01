import copy
from uuid import UUID, uuid4

from fastapi import APIRouter, Depends, HTTPException, Path, Response, status
from fastapi.encoders import jsonable_encoder
from fastapi.responses import PlainTextResponse

from app.dependencies import (
    UNAUTHORIZED,
    api_auth_checks,
    get_tenant_id,
    get_token_auth_header,
)
from app.models import Admin, AdminsUpdate, ExclusionsUpdate, Subscription
from app.notifications import recheck
from app.permissions import Permission, requires
from app.routers.common.cosmos import (
    cosmos_query,
    cosmos_replace,
    cosmos_retry,
    cosmos_upsert,
)
from app.routers.common.credentials import AzureScope
from app.routers.common.patch import list_patch_rules, patch_list
from app.routers.common.resource_graph import arg_query

from . import argquery

router = APIRouter(
    prefix="/admin",
    tags=["admin"],
    dependencies=[Depends(api_auth_checks)],
    responses=UNAUTHORIZED
)

async def new_admin_db(admin_list, exclusion_list, tenant_id):
    admin_data = {
        "id": uuid4(),
        "type": "admin",
        "tenant_id": tenant_id,
        "admins": admin_list,
        "exclusions": exclusion_list
    }

    query_results = await cosmos_upsert(jsonable_encoder(admin_data))

    return query_results

def check_unique_admins(ids):
    """Refuse a list of administrators if anyone is on it more than once."""

    if len(set(ids)) != len(ids):
        raise HTTPException(status_code=400, detail="List contains one or more duplicate objectId's.")

async def check_subscriptions(subscriptions):
    """Refuse a list of subscription IDs if any of them doesn't exist."""

    if not subscriptions:
        return

    subscription_list = await arg_query(None, argquery.SUBSCRIPTION, scope=AzureScope.SYSTEM)
    invalid_subscriptions = [str(x) for x in subscriptions if str(x) not in [y['subscriptionId'] for y in subscription_list]]

    if invalid_subscriptions:
        raise HTTPException(status_code=400, detail="One or more invalid subscriptions id's provided.")

ADMINS_PATCH_RULES = list_patch_rules(Admin, "Invalid administrator in list.")

EXCLUSIONS_PATCH_RULES = list_patch_rules(Subscription, "Invalid subscription ID in list.")

@router.get(
    "/admins",
    summary = "Get All Admins",
    response_model = list[Admin],
    status_code = 200,
    dependencies = [Depends(requires(Permission.ADMINS_READ))]
)
async def get_admins(
    token: str = Depends(get_token_auth_header),
    tenant_id: str = Depends(get_tenant_id)
):
    """
    Get a list of all IPAM admins.
    """

    admin_query = await cosmos_query("SELECT * FROM c WHERE c.type = 'admin'", tenant_id)

    if admin_query:
        admin_data = copy.deepcopy(admin_query[0])

        return admin_data['admins']
    else:
        return []

@router.post(
    "/admins",
    summary = "Create IPAM Admin",
    status_code=201,
    dependencies = [Depends(requires(Permission.ADMINS_CREATE))]
)
@cosmos_retry(
    max_retry = 5,
    error_msg = "Error creating admin, please try again."
)
async def create_admin(
    admin: Admin,
    token: str = Depends(get_token_auth_header),
    tenant_id: str = Depends(get_tenant_id)
):
    """
    Create an new IPAM Administrator with the following details:

    - **type**: [ "User" | "Principal" ]
    - **name**: Full name of the Administrator or DisplayName of the Service Principal
    - **email**: Email address for the Administrator (not required for 'Principal' type)
    - **id**: Azure AD ObjectID for the Administrator user Service Principal
    """

    admin_query = await cosmos_query("SELECT * FROM c WHERE c.type = 'admin'", tenant_id)

    if not admin_query:
        await new_admin_db([admin], [], tenant_id)
    else:
        admin_data = copy.deepcopy(admin_query[0])

        target_admin = next((x for x in admin_data['admins'] if UUID(x['id']) == admin.id), None)

        if target_admin:
            raise HTTPException(status_code=400, detail="User is already an admin.")

        admin_data['admins'].append(jsonable_encoder(admin))

        await cosmos_replace(admin_query[0], admin_data)

    await recheck("setup")

    return Response(status_code=status.HTTP_201_CREATED)

@router.put(
    "/admins",
    summary = "Replace IPAM Admins",
    status_code=200,
    dependencies = [Depends(requires(Permission.ADMINS_UPDATE))]
)
@cosmos_retry(
    max_retry = 5,
    error_msg = "Error updating admins, please try again."
)
async def update_admins(
    admin_list: list[Admin],
    token: str = Depends(get_token_auth_header),
    tenant_id: str = Depends(get_tenant_id)
):
    """
    Replace the list of IPAM Administrators with the following details:

    - Array **[ ]** of:
        - **type**: [ "User" | "Principal" ]
        - **name**: Full name of the Administrator or DisplayName of the Service Principal
        - **email**: Email address for the Administrator (not required for 'Principal' type)
        - **id**: Azure AD ObjectID for the Administrator user Service Principal
    """

    check_unique_admins([x.id for x in admin_list])

    admin_query = await cosmos_query("SELECT * FROM c WHERE c.type = 'admin'", tenant_id)

    if not admin_query:
        await new_admin_db(admin_list, [], tenant_id)
    else:
        admin_data = copy.deepcopy(admin_query[0])

        admin_data['admins'] = jsonable_encoder(admin_list)

        await cosmos_replace(admin_query[0], admin_data)

    await recheck("setup")

    return PlainTextResponse(status_code=status.HTTP_200_OK)

@router.patch(
    "/admins",
    summary = "Update IPAM Admins",
    response_model = list[Admin],
    status_code = 200,
    dependencies = [Depends(requires(Permission.ADMINS_UPDATE))]
)
@cosmos_retry(
    max_retry = 5,
    error_msg = "Error updating admins, please try again."
)
async def patch_admins(
    updates: AdminsUpdate,
    token: str = Depends(get_token_auth_header),
    tenant_id: str = Depends(get_tenant_id)
):
    """
    Update the list of IPAM Administrators with a JSON patch.

    The patch applies to the list as **GET** returns it. Start with a **test** operation to change the list only if it's still the one you read. If it isn't, nothing is changed and the response is **409**.

    Allowed operations:
    - **add**
    - **remove**
    - **replace**
    - **test**

    Any other operation is ignored.
    """

    admin_query = await cosmos_query("SELECT * FROM c WHERE c.type = 'admin'", tenant_id)

    current = [Admin(**x).model_dump(mode='json') for x in admin_query[0]['admins']] if admin_query else []
    admins = await patch_list(current, updates, ADMINS_PATCH_RULES)

    check_unique_admins([x['id'] for x in admins])

    if not admin_query:
        await new_admin_db(admins, [], tenant_id)
    else:
        admin_data = copy.deepcopy(admin_query[0])

        admin_data['admins'] = admins

        await cosmos_replace(admin_query[0], admin_data)

    await recheck("setup")

    return admins

@router.get(
    "/admins/{objectId}",
    summary = "Get IPAM Admin",
    response_model = Admin,
    status_code = 200,
    dependencies = [Depends(requires(Permission.ADMINS_READ))]
)
async def get_admin_by_id(
    objectId: UUID = Path(..., description="Azure AD ObjectID for the target user"),
    token: str = Depends(get_token_auth_header),
    tenant_id: str = Depends(get_tenant_id)
):
    """
    Get a specific IPAM admin.
    """

    admin_query = await cosmos_query("SELECT * FROM c WHERE c.type = 'admin'", tenant_id)

    try:
        admins = copy.deepcopy(admin_query[0])
    except Exception:
        raise HTTPException(status_code=400, detail="No admins found in database.")

    target_admin = next((x for x in admins['admins'] if x['id'] == str(objectId)), None)

    if target_admin:
        return target_admin
    else:
        raise HTTPException(status_code=404, detail="Admin not found.")

@router.delete(
    "/admins/{objectId}",
    summary = "Delete IPAM Admin",
    status_code=200,
    dependencies = [Depends(requires(Permission.ADMINS_DELETE))]
)
@cosmos_retry(
    max_retry = 5,
    error_msg = "Error removing admin, please try again."
)
async def delete_admin(
    objectId: UUID = Path(..., description="Azure AD ObjectID for the target user"),
    token: str = Depends(get_token_auth_header),
    tenant_id: str = Depends(get_tenant_id)
):
    """
    Remove a specific IPAM Administrator
    """

    admin_query = await cosmos_query("SELECT * FROM c WHERE c.type = 'admin'", tenant_id)

    if admin_query is None:
        raise HTTPException(status_code=400, detail="Admin not found.")

    admin_data = copy.deepcopy(admin_query[0])

    admin_index = next((i for i, admin in enumerate(admin_data['admins']) if admin['id'] == str(objectId)), None)

    if admin_index is None:
        raise HTTPException(status_code=400, detail="Invalid admin objectId.")

    del admin_data['admins'][admin_index]

    await cosmos_replace(admin_query[0], admin_data)

    await recheck("setup")

    return Response(status_code=status.HTTP_200_OK)

@router.get(
    "/exclusions",
    summary = "Get Excluded Subscriptions",
    response_model = list[Subscription],
    status_code = 200,
    dependencies = [Depends(requires(Permission.EXCLUSIONS_READ))]
)
async def get_exclusions(
    token: str = Depends(get_token_auth_header),
    tenant_id: str = Depends(get_tenant_id)
):
    """
    Get a list of excluded subscriptions.
    """

    admin_query = await cosmos_query("SELECT * FROM c WHERE c.type = 'admin'", tenant_id)

    if admin_query:
        admin_data = copy.deepcopy(admin_query[0])

        return admin_data['exclusions']
    else:
        return []

@router.post(
    "/exclusions",
    summary = "Add Excluded Subscription(s)",
    status_code=200,
    dependencies = [Depends(requires(Permission.EXCLUSIONS_CREATE))]
)
@cosmos_retry(
    max_retry = 5,
    error_msg = "Error adding exclusion(s), please try again."
)
async def add_exclusions(
    exclusions: list[Subscription],
    token: str = Depends(get_token_auth_header),
    tenant_id: str = Depends(get_tenant_id)
):
    """
    Add a list of excluded Subscriptions:

    - **[&lt;UUID&gt;]**: Array of Subscription ID's
    """

    await check_subscriptions(exclusions)

    admin_query = await cosmos_query("SELECT * FROM c WHERE c.type = 'admin'", tenant_id)

    if not admin_query:
        await new_admin_db([], list(set(exclusions)), tenant_id)
    else:
        admin_data = copy.deepcopy(admin_query[0])

        admin_data['exclusions'] = jsonable_encoder(list(set(admin_data['exclusions'] + exclusions)))

        await cosmos_replace(admin_query[0], admin_data)

    return Response(status_code=status.HTTP_200_OK)

@router.put(
    "/exclusions",
    summary = "Replace Excluded Subscriptions",
    status_code=200,
    dependencies = [Depends(requires(Permission.EXCLUSIONS_UPDATE))]
)
@cosmos_retry(
    max_retry = 5,
    error_msg = "Error updating exclusions, please try again."
)
async def update_exclusions(
    exclusions: list[Subscription],
    token: str = Depends(get_token_auth_header),
    tenant_id: str = Depends(get_tenant_id)
):
    """
    Replace the list of excluded Subscriptions:

    - **[&lt;UUID&gt;]**: Array of Subscription ID's
    """

    await check_subscriptions(exclusions)

    admin_query = await cosmos_query("SELECT * FROM c WHERE c.type = 'admin'", tenant_id)

    if not admin_query:
        await new_admin_db([], list(set(exclusions)), tenant_id)
    else:
        admin_data = copy.deepcopy(admin_query[0])

        admin_data['exclusions'] = jsonable_encoder(list(set(exclusions)))

        await cosmos_replace(admin_query[0], admin_data)

    return Response(status_code=status.HTTP_200_OK)

@router.patch(
    "/exclusions",
    summary = "Update Excluded Subscriptions",
    response_model = list[Subscription],
    status_code = 200,
    dependencies = [Depends(requires(Permission.EXCLUSIONS_UPDATE))]
)
@cosmos_retry(
    max_retry = 5,
    error_msg = "Error updating exclusions, please try again."
)
async def patch_exclusions(
    updates: ExclusionsUpdate,
    token: str = Depends(get_token_auth_header),
    tenant_id: str = Depends(get_tenant_id)
):
    """
    Update the list of excluded Subscriptions with a JSON patch.

    The patch applies to the list as **GET** returns it. Start with a **test** operation to change the list only if it's still the one you read. If it isn't, nothing is changed and the response is **409**.

    Allowed operations:
    - **add**
    - **remove**
    - **replace**
    - **test**

    Any other operation is ignored.
    """

    admin_query = await cosmos_query("SELECT * FROM c WHERE c.type = 'admin'", tenant_id)

    current = [str(UUID(x)) for x in admin_query[0]['exclusions']] if admin_query else []
    exclusions = list(dict.fromkeys(await patch_list(current, updates, EXCLUSIONS_PATCH_RULES)))

    # Only the ones being added are checked, as a subscription can be deleted while it's excluded
    await check_subscriptions([x for x in exclusions if x not in current])

    if not admin_query:
        await new_admin_db([], exclusions, tenant_id)
    else:
        admin_data = copy.deepcopy(admin_query[0])

        admin_data['exclusions'] = exclusions

        await cosmos_replace(admin_query[0], admin_data)

    return exclusions

@router.delete(
    "/exclusions/{subscriptionId}",
    summary = "Remove Excluded Subscription",
    status_code=200,
    dependencies = [Depends(requires(Permission.EXCLUSIONS_DELETE))]
)
@cosmos_retry(
    max_retry = 5,
    error_msg = "Error removing exclusion, please try again."
)
async def remove_exclusion(
    subscriptionId: Subscription = Path(..., description="Azure Subscription ID"),
    token: str = Depends(get_token_auth_header),
    tenant_id: str = Depends(get_tenant_id)
):
    """
    Remove an excluded Subscription ID.
    """

    admin_query = await cosmos_query("SELECT * FROM c WHERE c.type = 'admin'", tenant_id)

    if not admin_query:
        raise HTTPException(status_code=400, detail="Subscription id not found.")

    admin_data = copy.deepcopy(admin_query[0])

    exclusion_index = next((i for i, exclusion in enumerate(admin_data['exclusions']) if exclusion == str(subscriptionId)), None)

    if exclusion_index is None:
        raise HTTPException(status_code=400, detail="Invalid subscription id.")

    del admin_data['exclusions'][exclusion_index]

    await cosmos_replace(admin_query[0], admin_data)

    return Response(status_code=status.HTTP_200_OK)
