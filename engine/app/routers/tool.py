import copy

import regex
from fastapi import APIRouter, Depends, HTTPException
from netaddr import IPNetwork, IPSet

from app.dependencies import (
    UNAUTHORIZED,
    api_auth_checks,
    get_tenant_id,
    get_token_auth_header,
)
from app.models import (
    CIDRCheckReq,
    CIDRCheckRes,
    NewSubnetCIDR,
    NewVNetCIDR,
    SubnetCIDRReq,
    VNetCIDRReq,
)
from app.permissions import Grants, Permission, get_azure_scope, get_grants
from app.routers.azure import fetch_network_prefixes
from app.routers.common.addresses import sorted_cidrs
from app.routers.common.claims import is_app_only_token
from app.routers.common.cosmos import cosmos_query, cosmos_retry
from app.routers.common.credentials import AzureScope
from app.routers.common.networks import associated_network_ids, vnet_fixup
from app.routers.common.resource_graph import arg_query

from . import argquery

router = APIRouter(
    prefix="/tools",
    tags=["tools"],
    dependencies=[Depends(api_auth_checks)],
    responses=UNAUTHORIZED
)

@router.post(
    "/nextAvailableSubnet",
    summary = "Get Next Available Subnet in a Virtual Network",
    response_model = NewSubnetCIDR,
    status_code = 200
)
@cosmos_retry(
    max_retry = 5,
    error_msg = "Error fetching next available subnet, please try again."
)
async def next_available_subnet(
    req: SubnetCIDRReq,
    token: str = Depends(get_token_auth_header),
    tenant_id: str = Depends(get_tenant_id),
    scope: AzureScope = Depends(get_azure_scope)
):
    """
    Get the next available Subnet CIDR in a Virtual Network with the following information:

    - **vnetId**: Virtual Network Resource ID
    - **size**: Network mask bits
    - **reverseSearch**:
        - **true**: New subnets will be located as close to the <u>end</u> of the Virtual Network CIDR as possible
        - **false (default)**: New subnets will be located as close to the <u>beginning</u> of the Virtual Network CIDR as possible
    - **smallestCidr**:
        - **true**: New subnets will be created using the smallest possible available CIDR (e.g. it will not break up large CIDR blocks when possible)
        - **false (default)**: New subnets will be created using the first available CIDR, regardless of size

    `vnet_id`, `reverse_search` and `smallest_cidr` are also accepted, but are deprecated and will be removed in v5.0.0.

    Non-admin callers can target any Virtual Network associated with a Block, plus any other Virtual Network they can read in Azure. Service principals that aren't administrators can only target Virtual Networks associated with a Block.
    """

    vnet_pattern = regex.compile(r'(?i)^\/subscriptions\/[0-9A-F]{8}-[0-9A-F]{4}-4[0-9A-F]{3}-[89AB][0-9A-F]{3}-[0-9A-F]{12}\/resourceGroups\/(?=.{1,90})([a-zA-Z0-9-_\.\p{L}\p{N}]*)(?<!\.)\/providers\/Microsoft.Network\/virtualNetworks\/(?=.{2,64})([a-zA-Z0-9-_\.]*)(?<=[a-zA-Z0-9_])$')

    valid_vnet = vnet_pattern.fullmatch(req.vnetId)

    if not valid_vnet:
        raise HTTPException(status_code=400, detail="Invalid Virtual Network ID.")

    # Networks associated with a Block are Azure IPAM data, so anyone may target them with the full
    # view. Any other network is looked up as the caller sees it in Azure.
    if scope is AzureScope.CALLER:
        spaces = await cosmos_query("SELECT * FROM c WHERE c.type = 'space'", tenant_id)

        if req.vnetId.lower() in associated_network_ids(spaces):
            scope = AzureScope.TENANT

    if scope is AzureScope.CALLER and is_app_only_token(token):
        # On-behalf-of only works for users, so a service principal has no Azure view of its own.
        vnet_list = []
    else:
        vnet_list = await arg_query(token, argquery.VNET, scope=scope)

    vnet_list = vnet_fixup(vnet_list)

    vnet_all_cidrs = []

    target = next((x for x in vnet_list if x['id'].lower() == req.vnetId.lower()), None)

    # Deliberately identical whether the network doesn't exist or the caller can't see it.
    if not target:
        raise HTTPException(status_code=400, detail="Virtual Network not found.")

    for subnet in target['subnets']:
        vnet_all_cidrs.append(subnet['prefix'])

    # vnet_set = IPSet(target['prefixes'])
    vnet_set = [IPNetwork(x) for x in target['prefixes']]
    # reserved_set = IPSet(vnet_all_cidrs)
    reserved_set = IPSet(vnet_all_cidrs)
    # available_set = vnet_set ^ reserved_set
    available_set = [item for sublist in [sorted_cidrs(x) for x in list(filter(None, [(IPSet(x) - reserved_set) for x in vnet_set]))] for item in sublist]

    available_slicer = slice(None, None, -1) if req.reverseSearch else slice(None)
    next_selector = -1 if req.reverseSearch else 0

    if req.smallestCidr:
        # cidr_list = list(filter(lambda x: x.prefixlen <= req.size, available_set.iter_cidrs()[available_slicer]))
        cidr_list = list(filter(lambda x: x.prefixlen <= req.size, available_set[available_slicer]))
        min_mask = max(map(lambda x: x.prefixlen, cidr_list), default = None)
        available_block = next((net for net in list(filter(lambda network: network.prefixlen == min_mask, cidr_list))), None)
    else:
        # available_block = next((net for net in list(available_set.iter_cidrs())[available_slicer] if net.prefixlen <= req.size), None)
        available_block = next((net for net in available_set[available_slicer] if net.prefixlen <= req.size), None)

    if not available_block:
        raise HTTPException(status_code=409, detail="Subnet of requested size unavailable in target virtual network.")

    next_cidr = list(available_block.subnet(req.size))[next_selector]

    new_cidr = {
        "vnetName": target['name'],
        "resourceGroup": target['resourceGroup'],
        "subscriptionId": target['subscriptionId'],
        "cidr": str(next_cidr)
    }

    return new_cidr

@router.post(
    "/nextAvailableVnet",
    summary = "Get Next Available Virtual Network from a List of Blocks",
    response_model = NewVNetCIDR,
    status_code = 200
)
# Deprecated path, remove in v5.0.0. It's left out of the OpenAPI document, as two paths differing only in
# case make the document unreadable to case-insensitive parsers such as PowerShell's ConvertFrom-Json.
@router.post(
    "/nextAvailableVNet",
    response_model = NewVNetCIDR,
    status_code = 200,
    include_in_schema = False
)
@cosmos_retry(
    max_retry = 5,
    error_msg = "Error fetching next available virtual network, please try again."
)
async def next_available_vnet(
    req: VNetCIDRReq,
    token: str = Depends(get_token_auth_header),
    tenant_id: str = Depends(get_tenant_id)
):
    """
    Get the next available Virtual Network CIDR in a list of Blocks with the following information:

    - **space**: Space name
    - **blocks**: Array of Block names (*Evaluated in the order provided*)
    - **size**: Network mask bits
    - **reverseSearch**:
        - **true**: New networks will be created as close to the <u>end</u> of the block as possible
        - **false (default)**: New networks will be created as close to the <u>beginning</u> of the block as possible
    - **smallestCidr**:
        - **true**: New networks will be created using the smallest possible available block (e.g. it will not break up large CIDR blocks when possible)
        - **false (default)**: New networks will be created using the first available block, regardless of size

    `reverse_search` and `smallest_cidr` are also accepted, but are deprecated and will be removed in v5.0.0.
    """

    space_query = await cosmos_query("SELECT * FROM c WHERE c.type = 'space' AND LOWER(c.name) = LOWER(@space)", tenant_id, [{"name": "@space", "value": req.space}])

    try:
        target_space = copy.deepcopy(space_query[0])
    except Exception:
        raise HTTPException(status_code=400, detail="Invalid space name.")

    request_blocks = set(req.blocks)
    space_blocks = set([x['name'] for x in target_space['blocks']])
    invalid_blocks = (request_blocks - space_blocks)

    if invalid_blocks:
        raise HTTPException(status_code=400, detail=f"Invalid Block(s) in Block list: {list(invalid_blocks)}.")

    # Allocation: the next available CIDR must not overlap any existing network, including ones the
    # caller cannot see, so this deliberately asks for every network.
    net_list = await fetch_network_prefixes(token, scope=AzureScope.SYSTEM)

    available_slicer = slice(None, None, -1) if req.reverseSearch else slice(None)
    next_selector = -1 if req.reverseSearch else 0

    available_block = None
    available_block_name = None

    for block in req.blocks:
        if not available_block:
            target_block = next((x for x in target_space['blocks'] if x['name'].lower() == block.lower()), None)

            block_all_cidrs = []

            for v in target_block['vnets']:
                target = next((x for x in net_list if x['id'].lower() == v['id'].lower()), None)
                prefixes = list(filter(lambda x: IPNetwork(x) in IPNetwork(target_block['cidr']), target['prefixes'])) if target else []
                block_all_cidrs += prefixes

            for r in (r for r in target_block['resv'] if not r['settledAt']):
                block_all_cidrs.append(r['cidr'])

            for e in (e for e in target_block['externals']):
                block_all_cidrs.append(e['cidr'])

            block_set = IPSet([target_block['cidr']])
            reserved_set = IPSet(block_all_cidrs)
            available_set = block_set - reserved_set

            if req.smallestCidr:
                cidr_list = list(filter(lambda x: x.prefixlen <= req.size, sorted_cidrs(available_set)[available_slicer]))
                min_mask = max(map(lambda x: x.prefixlen, cidr_list), default = None)
                available_block = next((net for net in list(filter(lambda network: network.prefixlen == min_mask, cidr_list))), None)
            else:
                available_block = next((net for net in sorted_cidrs(available_set)[available_slicer] if net.prefixlen <= req.size), None)

            available_block_name = block if available_block else None

    if not available_block:
        raise HTTPException(status_code=409, detail="Network of requested size unavailable in target block(s).")

    next_cidr = list(available_block.subnet(req.size))[next_selector]

    new_cidr = {
        "space": target_space['name'],
        "block": available_block_name,
        "cidr": str(next_cidr)
    }

    return new_cidr

@router.post(
    "/cidrCheck",
    summary = "Find Virtual Networks that Overlap a Given CIDR Range",
    response_model = list[CIDRCheckRes],
    status_code = 200
)
@cosmos_retry(
    max_retry = 5,
    error_msg = "Error fetching overlapping virtual networks, please try again."
)
async def cidr_check(
    req: CIDRCheckReq,
    token: str = Depends(get_token_auth_header),
    tenant_id: str = Depends(get_tenant_id),
    grants: Grants = Depends(get_grants)
):
    """
    Get a list of Virtual Networks which overlap a given CIDR range with the following information:

    - **cidr**: CIDR range

    For non-admin callers, overlapping networks that aren't associated with a Block are returned without their name, ID, resource group, subscription or tenant.
    """

    if IPNetwork(req.cidr).ip != IPNetwork(req.cidr).network:
        raise HTTPException(status_code=400, detail="Invalid CIDR range.")

    spaces = await cosmos_query("SELECT * FROM c WHERE c.type = 'space'", tenant_id)

    # Overlap is Azure IPAM's own work, so it considers every network. What each caller may see of the
    # overlapping networks is decided below.
    nets = await arg_query(token, argquery.NET_BASIC, scope=AzureScope.SYSTEM)

    nets = vnet_fixup(nets)

    overlap = [net for net in nets if IPSet([req.cidr]) & IPSet(net['prefixes'])]

    for item in overlap:
        new_prefixes = []

        for prefix in item['prefixes']:
            if IPSet([req.cidr]) & IPSet([prefix]):
                new_prefixes.append(prefix)

        item['prefixes'] = new_prefixes

        item['containers'] = []

        for space in spaces:
            for block in space['blocks']:
                for vnet in block['vnets']:
                    # Azure reports resource IDs with inconsistent casing, and stored IDs keep the caller's.
                    if vnet['id'].lower() == item['id'].lower():
                        container = {
                            "space": space['name'],
                            "block": block['name']
                        }

                        # container = "/spaces/{}/blocks/{}".format(space['name'], block['name'])

                        item['containers'].append(container)

        # Overlap is always computed from every network, but a network that isn't associated with a
        # Block belongs to Azure, so a non-admin learns the space is in use without learning what uses it.
        if not grants.can(Permission.AZURE_READ_ALL) and not item['containers']:
            for field in ('name', 'id', 'resourceGroup', 'subscriptionId', 'tenantId'):
                item[field] = None

    return overlap

# Use below for new/experimental APIs:
# <font color='red'>**EXPERIMENTAL**: This API is currently in testing and may change in future releases!</font>
