import asyncio
import copy
import re
import time

from azure.core.exceptions import ClientAuthenticationError, HttpResponseError
from azure.mgmt.compute.aio import ComputeManagementClient
from azure.mgmt.datafactory.aio import DataFactoryManagementClient
from azure.mgmt.network.aio import NetworkManagementClient
from azure.mgmt.resource.subscriptions.aio import SubscriptionClient
from fastapi import APIRouter, Depends, HTTPException
from netaddr import IPNetwork, IPSet

from app import engine_access
from app.dependencies import (
    UNAUTHORIZED,
    api_auth_checks,
    get_tenant_id,
    get_token_auth_header,
)
from app.globals import globals
from app.logs.logs import ipam_logger as logger
from app.models import VWanHub
from app.permissions import get_azure_scope
from app.routers.common.cosmos import cosmos_query, cosmos_replace, cosmos_retry
from app.routers.common.credentials import AzureScope, get_scope_credentials
from app.routers.common.networks import subnet_fixup, vnet_fixup
from app.routers.common.resource_graph import arg_query

from . import argquery

router = APIRouter(
    prefix="/azure",
    tags=["azure"],
    dependencies=[Depends(api_auth_checks)],
    responses=UNAUTHORIZED
)

def str_to_list(input):
    # The Resource Graph query parses tags as JSON, so a value resembling JSON arrives as a list,
    # object or number rather than the text a reservation ID is written as.
    if not isinstance(input, str):
        return []

    scrubbed = re.sub(r"\s+", "", input, flags = re.UNICODE)

    return scrubbed.split(",")

async def get_subscriptions_sdk(credentials, *, tenant_id=None, include_excluded=True):
    """Return Azure subscriptions visible to the credentials, optionally excluding configured subscriptions."""

    QUOTA_MAP = {
        "EnterpriseAgreement": "Enterprise Agreement",
        "MSDNDevTest": "Dev/Test",
        "MSDN": "PAYGO",
        "Internal": "Microsoft Internal"
    }

    azure_arm_url = f'https://{globals.AZURE_ARM_URL}'
    azure_arm_scope = f'{azure_arm_url}/.default'

    excluded_subscription_ids = set()

    if not include_excluded:
        if tenant_id is None:
            raise ValueError("tenant_id is required when include_excluded is False")

        exclusions_query = await cosmos_query("SELECT * FROM c WHERE c.type = 'admin'", tenant_id)
        excluded_subscription_ids = {
            subscription_id.lower()
            for subscription_id in exclusions_query[0].get('exclusions', [])
        } if exclusions_query else set()

    subscription_client = SubscriptionClient(
        credential=credentials,
        base_url=azure_arm_url,
        credential_scopes=[azure_arm_scope],
        transport=globals.SHARED_TRANSPORT
    )

    subscriptions = []

    async for poll in subscription_client.subscriptions.list():
        if poll.subscription_id.lower() in excluded_subscription_ids:
            continue

        quota_id = poll.subscription_policies.quota_id
        quota_id_parts = quota_id.split("_")

        if quota_id_parts[0] in QUOTA_MAP:
            quota_type = QUOTA_MAP[quota_id_parts[0]]
        else:
            quota_type = "Unknown"

        sub = {
            "id": poll.id,
            "name": poll.display_name,
            "type": quota_type,
            "subscriptionId": poll.subscription_id,
            "tenantId": poll.tenant_id
        }

        subscriptions.append(sub)

    await subscription_client.close()

    return subscriptions

async def update_vhub_data(token, hubs, *, scope):
    """Populate each vWAN hub with its virtual network connection (peering) data using the given scope's credentials."""

    creds, _ = await get_scope_credentials(scope, token)

    azure_arm_url = f'https://{globals.AZURE_ARM_URL}'
    azure_arm_scope = f'{azure_arm_url}/.default'

    for hub in hubs:
        network_client = NetworkManagementClient(
            credential=creds,
            subscription_id=hub['subscriptionId'],
            base_url=azure_arm_url,
            credential_scopes=[azure_arm_scope],
            transport=globals.SHARED_TRANSPORT
        )

        hub['peerings'] = []

        try:
            async for poll in network_client.hub_virtual_network_connections.list(hub['resourceGroup'], hub['name']):
                connection_data = {
                    "name": poll.name,
                    "remoteNetwork": poll.remote_virtual_network.id,
                    "state": "Connected"
                }

                hub['peerings'].append(connection_data)
        except HttpResponseError:
            logger.error("Error fetching vWAN Hub connections on subscription {}".format(hub['subscriptionId']))
            pass

        await network_client.close()

    await creds.close()

    return hubs

async def get_vmss(token, *, scope):
    """Return the network interfaces of all Virtual Machine Scale Set instances across every accessible subscription."""

    creds, tenant_id = await get_scope_credentials(scope, token)

    try:
        subscriptions = await get_subscriptions_sdk(
            creds,
            tenant_id=tenant_id,
            include_excluded=False
        )
        vmss_list = await get_vmss_list_sdk(creds, subscriptions)
        vmss_vm_interfaces = await get_vmss_interfaces_sdk(creds, vmss_list)
    except ClientAuthenticationError as e:
        await creds.close()

        problem = engine_access.problem_of(e)

        if problem is not None:
            raise HTTPException(status_code=problem.status, detail=problem.message)

        raise HTTPException(status_code=401, detail="Access token expired.")

    await creds.close()

    return vmss_vm_interfaces

async def get_vmss_list_sdk(credentials, subscriptions):
    """Concurrently enumerate the Virtual Machine Scale Sets across the given subscriptions."""

    tasks = []
    vmss_list = []

    for subscription in subscriptions:
        tasks.append(asyncio.create_task(get_vmss_list_sdk_helper(credentials, subscription, vmss_list)))

    await asyncio.gather(*tasks)

    return vmss_list

async def get_vmss_list_sdk_helper(credentials, subscription, list):
    """Append the Virtual Machine Scale Sets found in a single subscription to the shared result list."""

    azure_arm_url = f'https://{globals.AZURE_ARM_URL}'
    azure_arm_scope = f'{azure_arm_url}/.default'

    compute_client = ComputeManagementClient(
        credential=credentials,
        subscription_id=subscription['subscriptionId'],
        base_url=azure_arm_url,
        credential_scopes=[azure_arm_scope],
        transport=globals.SHARED_TRANSPORT
    )

    try:
        async for poll in compute_client.virtual_machine_scale_sets.list_all():
            # ARM does not guarantee the casing of resource ID segments.
            rg_name_search = re.search(r"(?<=resourceGroups/).*(?=/providers)", poll.id, re.IGNORECASE)
            rg_name = rg_name_search.group(0)

            rg_id_search = re.search(r".*(?=/providers)", poll.id, re.IGNORECASE)
            rg_id = rg_id_search.group(0)

            vmss_data = {
                "name": poll.name,
                "id": poll.id,
                "size": poll.sku.name,
                "resourceGroupName": rg_name,
                "resourceGroupId": rg_id,
                "subscription": subscription
            }

            list.append(vmss_data)
    except HttpResponseError:
        logger.error("Error fetching VMSS on subscription {}".format(subscription['subscriptionId']))
        pass

    await compute_client.close()

async def get_vmss_interfaces_sdk(credentials, vmss_list):
    """Concurrently resolve the network interfaces for every Virtual Machine Scale Set in the list."""

    tasks = []
    vmss_interfaces = []

    for vmss in vmss_list:
        tasks.append(asyncio.create_task(get_vmss_interfaces_sdk_helper(credentials, vmss, vmss_interfaces)))

    await asyncio.gather(*tasks)

    return vmss_interfaces

async def get_vmss_interfaces_sdk_helper(credentials, vmss, list):
    """Append the per-instance network interface details for a single Virtual Machine Scale Set to the shared result list."""

    azure_arm_url = f'https://{globals.AZURE_ARM_URL}'
    azure_arm_scope = f'{azure_arm_url}/.default'

    network_client = NetworkManagementClient(
        credential=credentials,
        subscription_id=vmss['subscription']['subscriptionId'],
        base_url=azure_arm_url,
        credential_scopes=[azure_arm_scope],
        transport=globals.SHARED_TRANSPORT
    )

    try:
        async for poll in network_client.network_interfaces.list_virtual_machine_scale_set_network_interfaces(vmss['resourceGroupName'], vmss['name']):
            for ip_config in poll.ip_configurations:
                # ARM does not guarantee the casing of resource ID segments.
                vnet_name_search = re.search(r"(?<=virtualNetworks/).*(?=/subnets)", ip_config.subnet.id, re.IGNORECASE)
                vnet_name = vnet_name_search.group(0)

                vnet_id_search = re.search(r".*(?=/subnets)", ip_config.subnet.id, re.IGNORECASE)
                vnet_id = vnet_id_search.group(0)

                subnet_name_search = re.search(r"(?<=subnets/).*", ip_config.subnet.id, re.IGNORECASE)
                subnet_name = subnet_name_search.group(0)

                vmss_num_search = re.search(r"(?<=virtualMachines/).*", poll.virtual_machine.id, re.IGNORECASE)
                vmss_instance_id = vmss_num_search.group(0)

                vmss_data = {
                    "name": (vmss['name'] + '_' + vmss_instance_id),
                    "id": poll.virtual_machine.id,
                    "privateIp": ip_config.private_ip_address,
                    "resourceGroup": vmss['resourceGroupName'],
                    "subscriptionId": vmss['subscription']['subscriptionId'],
                    "tenantId": vmss['subscription']['tenantId'],
                    "vnetName": vnet_name,
                    "vnetId": vnet_id,
                    "subnetName": subnet_name,
                    "subnetId": ip_config.subnet.id,
                    "metadata": {
                        "size": vmss['size'],
                        "vmssName": vmss['name'],
                        "vmssInstanceId": vmss_instance_id,
                        "vmssId": vmss['id']
                    }
                }

                list.append(vmss_data)
    except Exception as e:
        logger.error("Error processing VMSS '{}'".format(vmss['name']))
        logger.error(vmss)
        logger.error(e.args)
        pass

    await network_client.close()

async def get_factory_endpoints_sdk(credentials, factories):
    factory_list = []
    factory_map = {}

    for factory in factories:
        factory_map.setdefault(factory['subscriptionId'], []).append(factory)

    azure_arm_url = f'https://{globals.AZURE_ARM_URL}'
    azure_arm_scope = f'{azure_arm_url}/.default'

    for subscription in factory_map.keys():
        data_factory_client = DataFactoryManagementClient(
            credential=credentials,
            subscription_id=subscription,
            base_url=azure_arm_url,
            credential_scopes=[azure_arm_scope],
            transport=globals.SHARED_TRANSPORT
        )

        for factory in factory_map[subscription]:
          async for poll in data_factory_client.          private_end_point_connections.list_by_factory(factory['resourceGroup'], factory['name']):
              factory_data = {
                  "name": factory['name'],
                  "id": factory['id'],
                            "privateEndpointId": poll.properties.private_endpoint.id,
              }

              factory_list.append(factory_data)

        await data_factory_client.close()

    return factory_list

@router.get(
    "/subscription",
    summary = "Get All Subscriptions"
)
async def subscription(
    token: str = Depends(get_token_auth_header),
    scope: AzureScope = Depends(get_azure_scope)
):
    """
    Get a list of Azure subscriptions.
    """

    subscription_list = await arg_query(token, argquery.SUBSCRIPTION, scope=scope)

    # if admin:
    #     creds = await get_client_credentials()
    # else:
    #    #     creds = await get_obo_credentials(token)

    # subscription_list = await get_subscriptions_sdk(creds)

    # await creds.close()

    return subscription_list

# IPAM distinguishes two questions: "is this address space occupied?" and "what occupies it?".
# The first must always be answered from every network in the tenant or IPAM will allocate over
# networks the caller cannot see; the second is legitimately scoped to the caller's Azure RBAC.
# `scope` selects between them: AzureScope.SYSTEM for the first, the caller's scope for the second. It
# is required and keyword-only, so every call site must decide deliberately.
async def fetch_vnets(token, tenant_id, *, scope):
    """Return Azure Virtual Networks: every one in the tenant, or only those the caller can read."""

    space_query = await cosmos_query("SELECT * FROM c WHERE c.type = 'space'", tenant_id)

    # Azure reports resource IDs with inconsistent casing, and stored IDs keep the caller's.
    ip_blocks = [
        {
            'space': space['name'],
            'block': block['name'],
            'vnetIds': {v['id'].lower() for v in block['vnets']}
        }
        for space in space_query for block in space['blocks']
    ]

    vnet_list = await arg_query(token, argquery.VNET, scope=scope)
    vnet_list = vnet_fixup(vnet_list)

    updated_vnet_list = []

    for vnet in vnet_list:
        total_size = 0
        total_used = 0

        for prefix in vnet['prefixes']:
            total_size += IPNetwork(prefix).size

        vnet['size'] = total_size

        for subnet in vnet['subnets']:
            subnet['size'] = IPNetwork(subnet['prefix']).size
            total_used += IPNetwork(subnet['prefix']).size

        vnet['used'] = total_used

        # A network can sit in Blocks across several Spaces, so each Block is paired with its own Space.
        vnet['parentContainers'] = [
            {'space': x['space'], 'block': x['block']}
            for x in ip_blocks if vnet['id'].lower() in x['vnetIds']
        ]

        updated_vnet_list.append(vnet)

    return updated_vnet_list

@router.get(
    "/vnet",
    summary = "Get All Virtual Networks"
)
async def get_vnet(
    token: str = Depends(get_token_auth_header),
    tenant_id: str = Depends(get_tenant_id),
    scope: AzureScope = Depends(get_azure_scope)
):
    """
    Get a list of Azure Virtual Networks.
    """

    return await fetch_vnets(token, tenant_id, scope=scope)

@router.get(
    "/subnet",
    summary = "Get All Subnets"
)
async def get_subnet(
    token: str = Depends(get_token_auth_header),
    scope: AzureScope = Depends(get_azure_scope)
):
    """
    Get a list of Azure Subnets.
    """

    # SUBNET_TYPE_MAP = [
    #     {
    #         "field": "name",
    #         "oper": "==",
    #         "value": "AzureFirewallSubnet",
    #         "type": "AFW"
    #     },
    #             {
    #         "field": "name",
    #         "oper": "==",
    #         "value": "GatewaySubnet",
    #         "type": "VGW"
    #     },
    #     {
    #         "field": "name",
    #         "oper": "==",
    #         "value": "AzureBastionSubnet",
    #         "type": "BAS"
    #     },
    #     {
    #         "field": "appgwConfig",
    #         "oper": "is not",
    #         "value": None,
    #         "type": "AGW"
    #     }
    # ]

    subnet_list = await arg_query(token, argquery.SUBNET, scope=scope)
    subnet_list = subnet_fixup(subnet_list)

    updated_subnet_list = []

    for subnet in subnet_list:
        subnet['size'] = IPNetwork(subnet['prefix']).size

        # subnet["type"] = None

        # for map_item in SUBNET_TYPE_MAP:
        #     eval_string = f"subnet[map_item['field']] {map_item['oper']} map_item['value']"
        #     check = eval(eval_string)

        #     if(check):
        #         subnet["type"] = map_item["type"]

        # del subnet['appgwConfig']

        updated_subnet_list.append(subnet)

    return updated_subnet_list

async def fetch_vhubs(token, tenant_id, *, scope):
    """Return Azure Virtual Hubs: every one in the tenant, or only those the caller can read."""

    space_query = await cosmos_query("SELECT * FROM c WHERE c.type = 'space'", tenant_id)

    # Azure reports resource IDs with inconsistent casing, and stored IDs keep the caller's.
    ip_blocks = [
        {
            'space': space['name'],
            'block': block['name'],
            'vnetIds': {v['id'].lower() for v in block['vnets']}
        }
        for space in space_query for block in space['blocks']
    ]

    vwan_hubs = await arg_query(token, argquery.VHUB, scope=scope)
    vwan_hubs_update = await update_vhub_data(token, vwan_hubs, scope=scope)

    updated_vhub_list = []

    for hub in vwan_hubs_update:
        hub['size'] = IPNetwork(hub['prefix']).size
        hub['used'] = None

        # A network can sit in Blocks across several Spaces, so each Block is paired with its own Space.
        hub['parentContainers'] = [
            {'space': x['space'], 'block': x['block']}
            for x in ip_blocks if hub['id'].lower() in x['vnetIds']
        ]

        updated_vhub_list.append(hub)

    return updated_vhub_list

@router.get(
    "/vhub",
    summary = "Get All Virtual Hubs",
    response_model = list[VWanHub]
)
async def get_vhub(
    token: str = Depends(get_token_auth_header),
    tenant_id: str = Depends(get_tenant_id),
    scope: AzureScope = Depends(get_azure_scope)
):
    """
    Get a list of Virtual Hubs.
    """

    return await fetch_vhubs(token, tenant_id, scope=scope)

async def fetch_networks(token, tenant_id, *, scope):
    """Return Azure Networks (vNets & vHubs): every one in the tenant, or only those the caller can read."""

    tasks = [
        asyncio.create_task(fetch_vnets(token, tenant_id, scope=scope)),
        asyncio.create_task(fetch_vhubs(token, tenant_id, scope=scope))
    ]

    networks = await asyncio.gather(*tasks)

    # networks[0] = vnet_fixup(networks[0])

    for vnet in networks[0]:
        vnet['type'] = 'vnet'

    for vwan in networks[1]:
        vwan['type'] = 'vhub'
        vwan['prefixes'] = [vwan['prefix']]
        # vHubs have no subnets, but the expanded response models require the key to be present.
        vwan['subnets'] = []

        del vwan['prefix']

        for peering in vwan['peerings']:
            # Hub peerings come from the ARM SDK while the networks come from Resource Graph, and the
            # two APIs do not agree on resource ID casing.
            target_vnet = next((x for x in networks[0] if x['id'].lower() == peering['remoteNetwork'].lower()), None)

            if target_vnet:
                # Hub names may contain periods, so the generated HV_<hub>_ transit network that Azure
                # peers the vNET to is matched as a substring rather than a pattern.
                peering_match = "virtualnetworks/hv_{}_".format(vwan['name'].lower())
                target_peering = next((x for x in target_vnet['peerings'] if peering_match in x['remoteNetwork'].lower()), None)

                if target_peering:
                    target_peering['remoteNetwork'] = vwan['id']

    results = [item for sublist in networks for item in sublist]

    return results

@router.get(
    "/network",
    summary = "Get All Azure Networks (vNets & vHubs)",
    # response_model = List[AzureNetwork]
)
async def get_network(
    token: str = Depends(get_token_auth_header),
    tenant_id: str = Depends(get_tenant_id),
    scope: AzureScope = Depends(get_azure_scope)
):
    """
    Get a list of Azure Networks (vNets & vHubs).
    """

    return await fetch_networks(token, tenant_id, scope=scope)

async def fetch_network_prefixes(token, *, scope):
    """Return Azure Networks (vNets & vHubs) carrying address prefixes only.

    Cheap counterpart to `fetch_networks` for overlap checks: one ARG query with no subnet expansion,
    no peering joins, no per-hub ARM calls and no Cosmos enrichment. Results are just as current, only
    smaller, so callers that read anything beyond `id` and `prefixes` must use `fetch_networks`.
    """

    net_list = await arg_query(token, argquery.NET_BASIC, scope=scope)

    return vnet_fixup(net_list)

@router.get(
    "/pe",
    summary = "Get All Private Endpoints"
)
async def pe(
    token: str = Depends(get_token_auth_header),
    scope: AzureScope = Depends(get_azure_scope)
):
    """
    Get a list of Azure Private Endpoints.
    """

    results = await arg_query(token, argquery.PRIVATE_ENDPOINT, scope=scope)

    return results

@router.get(
    "/df",
    summary = "Get All Data Factories"
)
async def df(
    token: str = Depends(get_token_auth_header),
    scope: AzureScope = Depends(get_azure_scope)
):
    """
    Get a list of Azure Data Factories.
    """

    factories = await arg_query(token, argquery.DATA_FACTORY, scope=scope)

    creds, _ = await get_scope_credentials(scope, token)

    data_factory_list = await get_factory_endpoints_sdk(creds, factories)

    await creds.close()

    return data_factory_list

@router.get(
    "/endpoint",
    summary = "Get All Azure Private Endpoints (PE's & Data Factories)"
)
async def endpoint(
    token: str = Depends(get_token_auth_header),
    tenant_id: str = Depends(get_tenant_id),
    scope: AzureScope = Depends(get_azure_scope)
):
    """
    Get a list of Azure Private Endpoints (PE's & Data Factories).
    """

    # Data Factory targets are read from each private endpoint's own connection, like any other service.
    return await pe(token=token, scope=scope)

@router.get(
    "/vm",
    summary = "Get All Virtual Machines"
)
async def vm(
    token: str = Depends(get_token_auth_header),
    scope: AzureScope = Depends(get_azure_scope)
):
    """
    Get a list of Azure Virtual Machines
    """

    results = await arg_query(token, argquery.VIRTUAL_MACHINE, scope=scope)

    return results

@router.get(
    "/vmss",
    summary = "Get All VM Scale Sets"
)
async def vmss(
    token: str = Depends(get_token_auth_header),
    scope: AzureScope = Depends(get_azure_scope)
):
    """
    Get a list of Azure VM Scale Sets.
    """

    if globals.AZURE_ENV == "AZURE_PUBLIC":
        vm_scale_sets = await arg_query(token, argquery.VM_SCALE_SET, scope=scope)
    else:
        vm_scale_sets = await get_vmss(token, scope=scope)

    results = []

    for scale_set in vm_scale_sets:
        if "privateIps" not in scale_set:
            if scale_set.get("privateIp"):
                results.append(scale_set)
            continue

        for private_ip in scale_set["privateIps"] or []:
            new_vmss = copy.deepcopy(scale_set)
            del new_vmss["privateIps"]
            new_vmss["privateIp"] = private_ip
            results.append(new_vmss)

    return results

@router.get(
    "/fwvnet",
    summary = "Get All vNet Firewalls"
)
async def fwvnet(
    token: str = Depends(get_token_auth_header),
    scope: AzureScope = Depends(get_azure_scope)
):
    """
    Get a list of vNet integrated Azure Firewalls.
    """

    results = await arg_query(token, argquery.FIREWALL_VNET, scope=scope)

    return results

# @router.get(
#     "/fwvhub",
#     summary = "Get all vWAN Hub Firewalls"
# )
# async def fwvhub(
#     token: str = Depends(get_token_auth_header),
#     admin: str = Depends(get_admin)
# ):
#     """
#     Get a list of all vWAN Hub integrated Azure Firewalls.
#     """

#     results = await arg_query(token, admin, argquery.FIREWALL_VHUB)

#     return results

@router.get(
    "/bastion",
    summary = "Get All Bastion Hosts"
)
async def bastion(
    token: str = Depends(get_token_auth_header),
    scope: AzureScope = Depends(get_azure_scope)
):
    """
    Get a list of all Azure Bastions hosts.
    """

    results = await arg_query(token, argquery.BASTION, scope=scope)

    return results

@router.get(
    "/vnetgw",
    summary = "Get All Virtual Network Gateways"
)
async def vnetgw(
    token: str = Depends(get_token_auth_header),
    scope: AzureScope = Depends(get_azure_scope)
):
    """
    Get a list of all Azure Virtual Network Gateways.
    """

    results = await arg_query(token, argquery.VNET_GATEWAY, scope=scope)

    return results

@router.get(
    "/appgw",
    summary = "Get All Application Gateways"
)
async def appgw(
    token: str = Depends(get_token_auth_header),
    scope: AzureScope = Depends(get_azure_scope)
):
    """
    Get a list of all Azure Application Gateways.
    """

    results = await arg_query(token, argquery.APP_GATEWAY, scope=scope)

    return results

@router.get(
    "/apim",
    summary = "Get All API Management Instances"
)
async def apim(
    token: str = Depends(get_token_auth_header),
    scope: AzureScope = Depends(get_azure_scope)
):
    """
    Get a list of all Azure API Management instances.
    """

    results = await arg_query(token, argquery.APIM, scope=scope)

    return results

@router.get(
    "/lb",
    summary = "Get All Load Balancers"
)
async def lb(
    token: str = Depends(get_token_auth_header),
    scope: AzureScope = Depends(get_azure_scope)
):
    """
    Get a list of all Azure Load Balancers.
    """

    results = await arg_query(token, argquery.LB, scope=scope)

    return results

@router.get(
    "/vhubEndpoint",
    summary = "Get All Virtual Hub Endpoints"
)
async def vhub_endpoint(
    token: str = Depends(get_token_auth_header),
    scope: AzureScope = Depends(get_azure_scope)
):
    """
    Get a list of all endpoints within a vWAN vHub
    """

    results = await arg_query(token, argquery.VHUB_ENDPOINT, scope=scope)

    return results

@router.get(
    "/nic",
    summary = "Get All Standalone Network Interfaces"
)
async def nic(
    token: str = Depends(get_token_auth_header),
    scope: AzureScope = Depends(get_azure_scope)
):
    """
    Get a list of standalone Azure Network Interfaces (not attached to a VM or Private Endpoint).
    """

    results = await arg_query(token, argquery.NETWORK_INTERFACE, scope=scope)

    return results

async def multi_helper(func, list, **kwargs):
    """Await the given coroutine function and append its result to the shared list (used to gather endpoint queries concurrently)."""

    # Keyword arguments only: the route handlers take injected parameters, and a positional call can
    # silently bind the admin flag to the wrong one.
    results = await func(**kwargs)
    list.append(results)

@router.get(
    "/multi",
    summary = "Get All Endpoints"
)
async def multi(
    token: str = Depends(get_token_auth_header),
    scope: AzureScope = Depends(get_azure_scope)
):
    """
    Get a consolidated list of all Azure endpoints.
    """

    tasks = []
    result_list = []

    tasks.append(asyncio.create_task(multi_helper(endpoint, result_list, token=token, scope=scope)))
    tasks.append(asyncio.create_task(multi_helper(vm, result_list, token=token, scope=scope)))
    tasks.append(asyncio.create_task(multi_helper(vmss, result_list, token=token, scope=scope)))
    tasks.append(asyncio.create_task(multi_helper(fwvnet, result_list, token=token, scope=scope)))
    tasks.append(asyncio.create_task(multi_helper(bastion, result_list, token=token, scope=scope)))
    tasks.append(asyncio.create_task(multi_helper(vnetgw, result_list, token=token, scope=scope)))
    tasks.append(asyncio.create_task(multi_helper(appgw, result_list, token=token, scope=scope)))
    tasks.append(asyncio.create_task(multi_helper(apim, result_list, token=token, scope=scope)))
    tasks.append(asyncio.create_task(multi_helper(lb, result_list, token=token, scope=scope)))
    tasks.append(asyncio.create_task(multi_helper(nic, result_list, token=token, scope=scope)))
    tasks.append(asyncio.create_task(multi_helper(vhub_endpoint, result_list, token=token, scope=scope)))

    await asyncio.gather(*tasks)

    return [item for sublist in result_list for item in sublist]

@cosmos_retry(
    max_retry = 5,
    error_msg = "Error updating reservation status!"
)
async def match_resv_to_vnets():
    # Reservation/vNet reconciliation writes to Cosmos, so it must only run on the
    # production slot. This single guard covers both entry points that call it:
    # the App Service scheduler and the Functions timer trigger ('sentinel').
    if not globals.IS_PRODUCTION_SLOT:
        logger.info("Skipping reservation reconciliation in non-production slot '{}'.", globals.SLOT_NAME)
        return

    # Reconciliation compares reservations against every network in the tenant.
    net_list = await fetch_networks(None, globals.TENANT_ID, scope=AzureScope.SYSTEM)

    for net in net_list:
        if net['resv'] is not None and not isinstance(net['resv'], str):
            logger.warning("Ignoring unreadable reservation tag on network {}: {}", net['id'], net['resv'])

    stale_resv = list(i for j in list(str_to_list(x['resv']) for x in net_list if x['resv'] is not None) for i in j)

    space_query = await cosmos_query("SELECT * FROM c WHERE c.type = 'space'", globals.TENANT_ID)

    for space in space_query:
        original_space = copy.deepcopy(space)

        for block in space['blocks']:
            for net in block['vnets']:
                # Azure reports resource IDs with inconsistent casing, and stored IDs keep the caller's.
                active = next((x for x in net_list if x['id'].lower() == net['id'].lower()), None)

                if active:
                    net_prefix_set = IPSet(active['prefixes'])
                    block_network = IPSet([block['cidr']])

                    if net_prefix_set & block_network:
                        net['active'] = True
                    else:
                        net['active'] = False
                else:
                    net['active'] = False

            # print("Beginning Reservation Matching...")
            for index, resv in enumerate(block['resv']):
                # print("Block {} has reservations...".format(block['name']))
                if resv['settledOn'] is None:
                    # print("Reservation {} is not settled...".format(resv['id']))
                    if resv['id'] in stale_resv:
                        net = next((x for x in net_list if resv['id'] in str_to_list(x['resv'])), None)

                        stale_resv.remove(resv['id'])
                        resv['status'] = "wait"

                        # Azure writes address prefixes as network addresses, but a Reservation saved before
                        # its CIDR was validated may not be one, so they're compared as networks.
                        cidr_match = IPNetwork(resv['cidr']).cidr in [IPNetwork(x).cidr for x in net['prefixes']]

                        if not cidr_match:
                            # print("Reservation ID assigned to vNET which does not have an address space that matches the reservation.")
                            # logging.info("Reservation ID assigned to vNET which does not have an address space that matches the reservation.")
                            resv['status'] = "warnCIDRMismatch"

                        # A mismatched range is the problem to report, so overlap is only evaluated for a match.
                        if resv['status'] == "wait":
                            block_network = IPNetwork(block['cidr'])
                            net_cidrs = [x for x in net['prefixes'] if IPNetwork(x) in block_network]

                            # Every range the network has in the Block must be clear, as when a network is
                            # associated directly. It can't conflict with itself, nor with the Reservations
                            # its tag says it fulfills.
                            net_resv_ids = str_to_list(net['resv'])

                            occupied_cidrs = [x['cidr'] for x in block['externals']]
                            occupied_cidrs += [x['cidr'] for x in block['resv'] if x['settledOn'] is None and x['id'] not in net_resv_ids]

                            for v in block['vnets']:
                                if v['id'].lower() == net['id'].lower():
                                    continue

                                target_net = next((x for x in net_list if x['id'].lower() == v['id'].lower()), None)

                                if target_net:
                                    occupied_cidrs += [x for x in target_net['prefixes'] if IPNetwork(x) in block_network]

                            if IPSet(net_cidrs) & IPSet(occupied_cidrs):
                                resv['status'] = "errCIDROverlap"

                        if resv['status'] == "wait":
                            # print("vNET is being added to IP Block...")
                            # logging.info("vNET is being added to IP Block...")
                            existing_vnet = next((x for x in block['vnets'] if x['id'].lower() == net['id'].lower()), None)

                            if existing_vnet:
                                existing_vnet['active'] = True
                            else:
                                block['vnets'].append(
                                    {
                                        "id": net['id'],
                                        "active": True
                                    }
                                )

                            # del block['resv'][index]

                            resv['status'] = "fulfilled"
                            resv['settledOn'] = time.time()
                            resv['settledBy'] = "AzureIPAM"
                    else:
                        # print("Resetting status to 'wait'.")
                        # logging.info("Resetting status to 'wait'.")
                        resv['status'] = "wait"

        await cosmos_replace(original_space, space)
