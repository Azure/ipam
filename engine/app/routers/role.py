from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Path

from app.dependencies import UNAUTHORIZED, api_auth_checks
from app.models import Error, RoleDefinition
from app.permissions import ROLES, Permission, Role

router = APIRouter(
    prefix="/roles",
    tags=["roles"],
    dependencies=[Depends(api_auth_checks)],
    responses=UNAUTHORIZED
)

def _definition(role: Role) -> RoleDefinition:
    """A role as the API publishes it, with its permissions in the order `Permission` declares them."""

    return RoleDefinition(
        id = role.id,
        name = role.name,
        description = role.description,
        builtIn = True,
        permissions = [permission.value for permission in Permission if permission in role.permissions]
    )

@router.get(
    "",
    summary = "Get Roles",
    response_model = list[RoleDefinition],
    status_code = 200
)
async def get_roles():
    """
    Get the roles that can be held in Azure IPAM, and the permissions each one grants.

    A user's roles are listed by ID in `GET /users/me`. Role definitions describe what a role is for rather
    than who holds it, so every signed-in user can read them.
    """

    return [_definition(role) for role in ROLES.values()]

@router.get(
    "/{roleId}",
    summary = "Get Role",
    response_model = RoleDefinition,
    status_code = 200,
    responses = {404: {"model": Error, "description": "No role has this ID."}}
)
async def get_role(
    roleId: UUID = Path(..., description="ID of the role, as listed by `GET /roles`")
):
    """
    Get a single role, and the permissions it grants.
    """

    role = ROLES.get(roleId)

    if role is None:
        raise HTTPException(status_code=404, detail="Role not found.")

    return _definition(role)
