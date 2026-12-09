RESERVATION = r"""
resources
| where type =~ 'Microsoft.Network/virtualNetworks'
| extend resv = coalesce(tags['X-IPAM-RES-ID'], tags['ipam-res-id'])
| where isnotnull(resv)
| extend prefixes = properties.addressSpace.addressPrefixes
| project id, prefixes, resv = tostring(resv)
"""

# SUBSCRIPTION = r"""
# resourcecontainers
# | where type =~ 'microsoft.resources/subscriptions'
# | extend quotaId = properties.subscriptionPolicies.quotaId
# | extend type = case(
#     quotaId startswith "EnterpriseAgreement", "Enterprise Agreement",
#     quotaId startswith "MSDNDevTest", "Dev/Test",
#     quotaId startswith "MSDN_2014-09-0", "PAYGO",
#     quotaId startswith "Internal", "Microsoft Internal",
#     "Unknown"
# )
# | project name, id, type, subscriptionId, tenantId
# """

SUBSCRIPTION = r"""
resourcecontainers
| where type=~ 'microsoft.resources/subscriptions'
| extend mgParent = properties.managementGroupAncestorsChain
| extend mgName = tostring(mgParent[0].name)
| extend quotaId = properties.subscriptionPolicies.quotaId
| extend type = case(
    quotaId startswith "EnterpriseAgreement", "Enterprise Agreement",
    quotaId startswith "MSDNDevTest", "Dev/Test",
    quotaId startswith "MSDN_2014-09-0", "PAYGO",
    quotaId startswith "Internal", "Microsoft Internal",
    "Unknown"
)
| join kind=leftouter (
    resourcecontainers
    | where type =~ 'microsoft.management/managementgroups'
    | extend mgDisplayName = iff((tostring(name) == tostring(tenantId)), "Tenant Root Group", name)
    | project mgId = id, mgName = name, mgDisplayName
) on mgName
| project name, id, type, subscriptionId, managementGroupId = mgId, managementGroupName = mgDisplayName, tenantId
| order by subscriptionId asc
"""

SPACE = r"""
resources
| where type =~ 'Microsoft.Network/virtualNetworks'
| project name, id, resourceGroup, subscriptionId, tenantId, prefixes = properties.addressSpace.addressPrefixes
"""

BLOCK = r"""
resources
| where type =~ 'Microsoft.Network/virtualNetworks'
| project name, id, resourceGroup, subscriptionId, tenantId, prefixes = properties.addressSpace.addressPrefixes
"""

# This version gets both IPv4 and IPv6 vNET/Subnet address spaces
# VNET = r"""
# resources
# | where type =~ 'Microsoft.Network/virtualNetworks'
# | where subscriptionId !in~ {}
# | project name, id, resourceGroup, subscriptionId, tenantId, prefixes = properties.addressSpace.addressPrefixes, resv = tostring(coalesce(tags['X-IPAM-RES-ID'], tags['ipam-res-id']))
# | extend idLower = tolower(id)
# | join kind = leftouter(
#     resources
#     | where type =~ 'Microsoft.Network/virtualNetworks'
#     | mv-expand subnet = todynamic(properties.subnets)
#     | extend nameMap = dynamic({{'AzureFirewallSubnet': 'AFW', 'GatewaySubnet': 'VGW', 'AzureBastionSubnet': 'BAS'}})
#     | extend nameResult = nameMap[tostring(subnet.name)]
#     | extend appGwConfig = subnet.properties.applicationGatewayIPConfigurations
#     | extend appGwResult = iff(isnotnull(appGwConfig), "AGW", appGwConfig)
#     | extend subnetType = coalesce(nameResult, appGwResult)
#     | extend subnetDetails = pack("name", subnet.name, "prefix", tostring(subnet.properties.addressPrefix), "used", coalesce(array_length(subnet.properties.ipConfigurations), 0) + 5, "type", todynamic(subnetType))
#     | summarize subnetBag = make_bag(subnetDetails) by tostring(subnet.id), id
#     | extend idLower = tolower(id)
# ) on idLower
# | join kind = leftouter(
#     resources
#     | where type =~ 'Microsoft.Network/virtualNetworks'
#     | mv-expand peering = todynamic(properties.virtualNetworkPeerings)
#     | extend peeringDetails = pack("name", peering.name, "remoteNetwork", peering.properties.remoteVirtualNetwork.id, "state", peering.properties.peeringState)
#     | summarize peeringBag = make_bag(peeringDetails) by tostring(peering.id), id
#     | extend idLower = tolower(id)
# ) on idLower
# | summarize subnets = make_list(subnetBag) by id, tostring(peeringBag), name, tostring(prefixes), resourceGroup, subscriptionId, tenantId, resv
# | summarize peerings = make_list(todynamic(peeringBag)) by id, name, tostring(subnets), tostring(prefixes), resourceGroup, subscriptionId, tenantId, resv
# | project name, id, todynamic(prefixes), todynamic(subnets), peerings, resourceGroup, subscriptionId, tenantId, todynamic(resv)
# """

VNET = r"""
resources
| where type =~ 'Microsoft.Network/virtualNetworks'
| where subscriptionId !in~ {}
| project name, id, resourceGroup, subscriptionId, tenantId, prefixes = properties.addressSpace.addressPrefixes, resv = tostring(coalesce(tags['X-IPAM-RES-ID'], tags['ipam-res-id']))
| extend idLower = tolower(id)
| join kind = leftouter(
    resources
    | where type =~ 'Microsoft.Network/virtualNetworks'
    | extend subnet = todynamic(properties.subnets)
    | mv-expand subnet limit 1024
    | extend nameMap = dynamic({{'AzureFirewallSubnet': 'AFW', 'GatewaySubnet': 'VGW', 'AzureBastionSubnet': 'BAS'}})
    | extend nameResult = nameMap[tostring(subnet.name)]
    | extend appGwConfig = subnet.properties.applicationGatewayIPConfigurations
    | extend appGwResult = iff(isnotnull(appGwConfig), "AGW", appGwConfig)
    | extend subnetType = coalesce(nameResult, appGwResult)
    | extend subnetPrefix = todynamic(subnet.properties.addressPrefix)
    | extend subnetPrefixes = todynamic(subnet.properties.addressPrefixes)
    | extend subnetDetails = pack("name", subnet.name, "prefix", iff(isnotnull(subnetPrefixes), subnetPrefixes, pack_array(subnetPrefix)), "used", coalesce(array_length(subnet.properties.ipConfigurations), 0) + 5, "type", todynamic(subnetType))
    | summarize subnetBag = make_bag(subnetDetails) by tostring(subnet.id), id
    | extend idLower = tolower(id)
) on idLower
| join kind = leftouter(
    resources
    | where type =~ 'Microsoft.Network/virtualNetworks'
    | mv-expand peering = todynamic(properties.virtualNetworkPeerings)
    | extend peeringDetails = pack("name", peering.name, "remoteNetwork", peering.properties.remoteVirtualNetwork.id, "state", peering.properties.peeringState)
    | summarize peeringBag = make_bag(peeringDetails) by tostring(peering.id), id
    | extend idLower = tolower(id)
) on idLower
| summarize subnets = make_list(subnetBag) by id, tostring(peeringBag), name, tostring(prefixes), resourceGroup, subscriptionId, tenantId, resv
| summarize peerings = make_list(todynamic(peeringBag)) by id, name, tostring(subnets), tostring(prefixes), resourceGroup, subscriptionId, tenantId, resv
| project name, id, todynamic(prefixes), todynamic(subnets), peerings, resourceGroup, subscriptionId, tenantId, todynamic(resv)
| order by tolower(id) asc
"""

# This version gets both the IPv4 and IPv6 Subnet address space
# SUBNET = r"""
# resources
# | where type =~ 'Microsoft.Network/virtualNetworks'
# | where subscriptionId !in~ {}
# | mv-expand subnet = todynamic(properties.subnets)
# | extend subnetSize = array_length(subnet.properties.ipConfigurations)
# | extend nameMap = dynamic({{'AzureFirewallSubnet': 'AFW', 'GatewaySubnet': 'VGW', 'AzureBastionSubnet': 'BAS'}})
# | extend nameResult = nameMap[tostring(subnet.name)]
# | extend appGwConfig = subnet.properties.applicationGatewayIPConfigurations
# | extend appGwResult = iff(isnotnull(appGwConfig), "AGW", appGwConfig)
# | extend subnetType = coalesce(nameResult, appGwResult)
# | project name = subnet.name, id = subnet.id, prefix = subnet.properties.addressPrefix, resourceGroup, subscriptionId, tenantId,vnetName = name, vnetId = id, used = (iif(isnull(subnetSize), 0, subnetSize) + 5), type = todynamic(subnetType)
# """

SUBNET = r"""
resources
| where type =~ 'Microsoft.Network/virtualNetworks'
| where subscriptionId !in~ {}
| mv-expand subnet = todynamic(properties.subnets)
| extend subnetSize = array_length(subnet.properties.ipConfigurations)
| extend nameMap = dynamic({{'AzureFirewallSubnet': 'AFW', 'GatewaySubnet': 'VGW', 'AzureBastionSubnet': 'BAS'}})
| extend nameResult = nameMap[tostring(subnet.name)]
| extend appGwConfig = subnet.properties.applicationGatewayIPConfigurations
| extend appGwResult = iff(isnotnull(appGwConfig), "AGW", appGwConfig)
| extend subnetType = coalesce(nameResult, appGwResult)
| extend subnetPrefix = todynamic(subnet.properties.addressPrefix)
| extend subnetPrefixes = todynamic(subnet.properties.addressPrefixes)
| project name = subnet.name, id = subnet.id, prefix = iff(isnotnull(subnetPrefixes), subnetPrefixes, pack_array(subnetPrefix)), resourceGroup, subscriptionId, tenantId,vnetName = name, vnetId = id, used = (iif(isnull(subnetSize), 0, subnetSize) + 5), type = todynamic(subnetType)
| order by tolower(tostring(id)) asc
"""

# VWAN_HUBS = r"""
# resources
# | where type =~ 'microsoft.network/virtualhubs'
# | project name, resourceGroup, subscriptionId
# """

# VHUB = r"""
# resources
# | where type =~ 'microsoft.network/virtualhubs'
# | where subscriptionId !in~ {}
# | project name, id, prefix = properties.addressPrefix, resourceGroup, subscriptionId, tenantId, vwanId = tostring(properties.virtualWan.id)
# | extend vwanIdLower = tolower(vwanId)
# | join kind = leftouter (
#     resources
#     | where type =~ 'microsoft.Network/virtualWans'
#     | project vwanId = id, vwanName = name
#     | extend vwanIdLower = tolower(vwanId)
# ) on vwanIdLower
# | project name, id, prefix, resourceGroup, subscriptionId, tenantId, metadata = pack('vwanName', vwanName, 'vwanId', vwanId)
# """

VHUB = r"""
resources
| where type =~ 'microsoft.network/virtualhubs'
| where subscriptionId !in~ {}
| where isempty(kind)
| project name, id, prefix = properties.addressPrefix, resourceGroup, subscriptionId, tenantId, vwanId = tostring(properties.virtualWan.id), resv = tostring(coalesce(tags['X-IPAM-RES-ID'], tags['ipam-res-id']))
| extend vwanIdLower = tolower(vwanId)
| join kind = leftouter (
    resources
    | where type =~ 'microsoft.Network/virtualWans'
    | project vwanId = tostring(id), vwanName = name
    | extend vwanIdLower = tolower(vwanId)
) on vwanIdLower
| project name, id, prefix, vwanName, vwanId, resourceGroup, subscriptionId, tenantId, resv
| order by tolower(id) asc
"""

NET_BASIC = r"""
resources
| where type =~ 'Microsoft.Network/virtualNetworks'
| project name, id, resourceGroup, subscriptionId, tenantId, prefixes = properties.addressSpace.addressPrefixes, resv = todynamic(tostring(coalesce(tags['X-IPAM-RES-ID'], tags['ipam-res-id'])))
| union (
    resources
    | where type =~ 'microsoft.network/virtualhubs'
    | where isempty(kind)
    | project name, id, resourceGroup, subscriptionId, tenantId, prefixes = pack_array(properties.addressPrefix), resv = todynamic(tostring(coalesce(tags['X-IPAM-RES-ID'], tags['ipam-res-id'])))
)
| where subscriptionId !in~ {}
| project name, id, resourceGroup, subscriptionId, tenantId, prefixes, resv
| order by tolower(id) asc
"""

NETWORK_INTERFACE = r"""
resources
| where type =~ 'microsoft.network/networkinterfaces'
| where subscriptionId !in~ {}
| where isempty(properties.virtualMachine)
| where isempty(properties.privateEndpoint)
| mv-expand ipconfig = properties.ipConfigurations
| project name, id, resourceGroup, subscriptionId, tenantId, privateIp = ipconfig.properties.privateIPAddress, privateIpAllocationMethod = ipconfig.properties.privateIPAllocationMethod, subnetId = tostring(ipconfig.properties.subnet.id), publicIpId = tostring(ipconfig.properties.publicIPAddress.id)
| extend subnetIdLower = tolower(subnetId)
| extend publicIpIdLower = tolower(publicIpId)
| join kind = leftouter (
    resources
    | where type =~ 'microsoft.network/virtualnetworks'
    | extend subnets = array_length(properties.subnets)
    | mv-expand subnet = properties.subnets
    | project subnetId = tostring(subnet.id), subnetName = subnet.name, vnetId = id, vnetName = name
    | extend subnetIdLower = tolower(subnetId)
) on subnetIdLower
| join kind = leftouter (
    resources
    | where type =~ 'Microsoft.Network/PublicIpAddresses'
    | project publicIpId = tostring(id), publicIp = properties.ipAddress, publicIpAllocationMethod = properties.publicIPAllocationMethod
    | extend publicIpIdLower = tolower(publicIpId)
) on publicIpIdLower
| extend metadata = pack('kind', 'Network Interface', 'orphaned', true, 'publicIp', publicIp, 'publicIpId', publicIpId, 'privateIpAllocationMethod', privateIpAllocationMethod, 'publicIpAllocationMethod', publicIpAllocationMethod)
| project name, id, privateIp, resourceGroup, subscriptionId, tenantId, vnetName, vnetId, subnetName, subnetId, metadata
| order by tolower(id) asc, tolower(tostring(subnetId)) asc, tostring(privateIp) asc, tolower(tostring(metadata.publicIpId)) asc
"""

# The target and connection status are read from the private endpoint itself, so every caller who can
# read the endpoint gets the same row, whether or not they can read the target. An endpoint is orphaned
# when its connection is Disconnected. Only the first connection is used. Connections made by alias are
# resolved to the Private Link Service when the caller can read it, and otherwise fall back to the
# endpoint's own name. This query uses all three joins Resource Graph allows by default.
PRIVATE_ENDPOINT = r"""
resources
| where type =~ 'microsoft.network/networkinterfaces'
| where subscriptionId !in~ {}
| where isnotempty(properties.privateEndpoint)
| mv-expand ipconfig = properties.ipConfigurations
| project nicName = name, nicRg = resourceGroup, nicSid = subscriptionId, nicTid = tenantId, privateEndpointId = tostring(properties.privateEndpoint.id), subnetId = tostring(ipconfig.properties.subnet.id), groupId = ipconfig.properties.privateLinkConnectionProperties.groupId, privateIp = ipconfig.properties.privateIPAddress
| extend privateEndpointIdLower = tolower(privateEndpointId)
| extend subnetIdLower = tolower(subnetId)
| join kind = leftouter (
    resources
    | where type =~ 'microsoft.network/privateendpoints'
    | extend connection = coalesce(properties.privateLinkServiceConnections[0], properties.manualPrivateLinkServiceConnections[0])
    | project privateEndpointIdLower = tolower(id), privateEndpointName = name, targetId = tostring(connection.properties.privateLinkServiceId), connectionStatus = tostring(connection.properties.privateLinkServiceConnectionState.status)
) on privateEndpointIdLower
| join kind = leftouter (
    resources
    | where type =~ 'microsoft.network/virtualnetworks'
    | mv-expand subnet = properties.subnets limit 2000
    | project subnetId = tostring(subnet.id), subnetName = subnet.name, vnetId = id, vnetName = name
    | extend subnetIdLower = tolower(subnetId)
) on subnetIdLower
| extend aliasLower = iff(targetId startswith '/subscriptions/', '', tolower(targetId))
| join kind = leftouter (
    resources
    | where type =~ 'microsoft.network/privatelinkservices'
    | where isnotempty(properties.alias)
    | project aliasLower = tolower(tostring(properties.alias)), aliasServiceId = id
) on aliasLower
| extend resolvedId = case(targetId startswith '/subscriptions/', targetId, isnotempty(aliasServiceId), aliasServiceId, '')
| extend isResourceId = isnotempty(resolvedId)
| extend targetParts = split(resolvedId, '/')
| extend metadata = pack('kind', 'Private Endpoint', 'groupId', groupId, 'privateEndpointId', privateEndpointId, 'privateEndpointName', privateEndpointName, 'alias', iff(isnotempty(aliasLower), pack_array(targetId)[0], dynamic(null)), 'connectionStatus', connectionStatus, 'orphaned', iff(isempty(connectionStatus), bool(null), connectionStatus =~ 'Disconnected'))
| project name = iff(isResourceId, tostring(targetParts[-1]), coalesce(privateEndpointName, nicName)), id = iff(isResourceId, resolvedId, privateEndpointId), privateIp, resourceGroup = iff(isResourceId, tolower(tostring(targetParts[4])), nicRg), subscriptionId = iff(isResourceId, tostring(targetParts[2]), nicSid), tenantId = nicTid, vnetName, vnetId, subnetName, subnetId, metadata
| order by tolower(tostring(metadata.privateEndpointId)) asc, tolower(tostring(subnetId)) asc, tostring(privateIp) asc
"""

DATA_FACTORY = r"""
resources
| where type =~ 'Microsoft.DataFactory/factories'
| where subscriptionId !in~ {}
| project id, name, resourceGroup, subscriptionId, tenantId
| order by tolower(id) asc
"""

VIRTUAL_MACHINE = r"""
resources
| where type =~ 'microsoft.compute/virtualmachines'
| where subscriptionId !in~ {}
| extend nics = array_length(properties.networkProfile.networkInterfaces)
| mv-expand nic = properties.networkProfile.networkInterfaces
| project tenantId, id = id, name = name, size = properties.hardwareProfile.vmSize, resourceGroup, subscriptionId, networkInterfaceId = tostring(nic.id)
| extend networkInterfaceIdLower = tolower(networkInterfaceId)
| join kind = leftouter (
    resources
    | where type =~ 'microsoft.network/networkinterfaces'
    | extend ipConfigCount = array_length(properties.ipConfigurations)
    | mv-expand ipConfig = properties.ipConfigurations
    | project networkInterfaceId = tostring(id), publicIpId = tostring(ipConfig.properties.publicIPAddress.id), privateIp = ipConfig.properties.privateIPAddress, privateIpAllocationMethod = ipConfig.properties.privateIPAllocationMethod, subnetId = tostring(ipConfig.properties.subnet.id)
    | extend subnetIdLower = tolower(subnetId)
    | extend publicIpIdLower = tolower(publicIpId)
    | extend networkInterfaceIdLower = tolower(networkInterfaceId)
) on networkInterfaceIdLower
| join kind = leftouter (
    resources
    | where type =~ 'microsoft.network/virtualnetworks'
    | extend subnets = array_length(properties.subnets)
    | mv-expand subnet = properties.subnets
    | project subnetId = tostring(subnet.id), subnetName = subnet.name, vnetId = id, vnetName = name
    | extend subnetIdLower = tolower(tostring(subnetId))
) on subnetIdLower
| join kind = leftouter (
    resources
    | where type =~ 'Microsoft.Network/PublicIpAddresses'
    | project publicIpId = tostring(id), publicIp = properties.ipAddress, publicIpAllocationMethod = properties.publicIPAllocationMethod
    | extend publicIpIdLower = tolower(publicIpId)
) on publicIpIdLower
| extend metadata = pack('kind', 'Virtual Machine', 'size', size, 'publicIp', publicIp, 'networkInterfaceId', networkInterfaceId, 'publicIpId', publicIpId, 'privateIpAllocationMethod', privateIpAllocationMethod, 'publicIpAllocationMethod', publicIpAllocationMethod)
| project name, id, privateIp, resourceGroup, subscriptionId, tenantId, vnetName, vnetId, subnetName, subnetId, metadata
| order by tolower(id) asc, tolower(tostring(subnetId)) asc, tostring(privateIp) asc, tolower(tostring(metadata.publicIpId)) asc
"""

# VM_SCALE_SET = r"""
# ComputeResources
# | where type =~ "microsoft.compute/virtualmachinescalesets/virtualmachines"
# | where subscriptionId !in~ {}
# | project name, tostring(id), resourceGroup, subscriptionId, tenantId
# | extend idLower = tolower(id)
# | join kind = leftouter (
#     ComputeResources
#     | where type =~ "microsoft.compute/virtualmachinescalesets/virtualmachines/networkinterfaces"
#     | mv-expand ipConfig = properties.ipConfigurations
#     | project id = tostring(properties.virtualMachine.id), privateIp = ipConfig.properties.privateIPAddress, subnetId = tostring(ipConfig.properties.subnet.id)
#     | extend idLower = tolower(id)
#     | extend subnetIdLower = tolower(tostring(subnetId))
# ) on idLower
# | join kind = leftouter (
#     resources
#     | where type =~ 'microsoft.network/virtualnetworks'
#     | mv-expand subnet = properties.subnets
#     | project subnetId = tostring(subnet.id), subnetName = subnet.name, vnetId = id, vnetName = name
#     | extend subnetIdLower = tolower(tostring(subnetId))
# ) on subnetIdLower
# | extend vmssName = extract(@'virtualMachineScaleSets\/(.*)\/virtualMachines', 1, id)
# | extend vmssInstanceId = todynamic(replace(@'.*\/virtualMachines/', '', id))
# | extend vmssId = replace(@'/virtualMachines.*', '', id)
# | extend metadata = pack('kind', 'VM Scale Set', 'vmssName', vmssName, 'vmssInstanceId', vmssInstanceId, 'vmssId', vmssId)
# | project name = strcat(vmssName, '_', vmssInstanceId), id, privateIp, resourceGroup, subscriptionId, tenantId, vnetName, vnetId, subnetName, subnetId, metadata
# """

VM_SCALE_SET = r"""
ComputeResources
| where type =~ "microsoft.compute/virtualmachinescalesets/virtualmachines"
| where subscriptionId !in~ {}
| where properties.provisioningState == "Succeeded"
| project name, tostring(id), resourceGroup, subscriptionId, tenantId
| extend idLower = tolower(id)
| join kind = leftouter (
    ComputeResources
    | where type =~ "microsoft.compute/virtualmachinescalesets/virtualmachines/networkinterfaces"
    | mv-expand ipConfig = properties.ipConfigurations
    | extend id = tostring(properties.virtualMachine.id)
    | extend subnetId = tostring(ipConfig.properties.subnet.id)
    | extend idLower = tolower(id)
    | summarize privateIps = make_list(ipConfig.properties.privateIPAddress) by id, subnetId
    | extend idLower = tolower(id)
    | extend subnetIdLower = tolower(tostring(subnetId))
) on idLower
| join kind = leftouter (
    resources
    | where type =~ 'microsoft.network/virtualnetworks'
    | mv-expand subnet = properties.subnets
    | project subnetId = tostring(subnet.id), subnetName = subnet.name, vnetId = id, vnetName = name
    | extend subnetIdLower = tolower(tostring(subnetId))
) on subnetIdLower
| extend vmssName = extract(@'virtualMachineScaleSets\/(.*)\/virtualMachines', 1, id)
| extend vmssInstanceId = todynamic(replace(@'.*\/virtualMachines/', '', id))
| extend vmssId = replace(@'/virtualMachines.*', '', id)
| extend metadata = pack('kind', 'VM Scale Set', 'vmssName', vmssName, 'vmssInstanceId', vmssInstanceId, 'vmssId', vmssId)
| project name = strcat(vmssName, '_', vmssInstanceId), id, privateIps, resourceGroup, subscriptionId, tenantId, vnetName, vnetId, subnetName, subnetId, metadata
| order by tolower(id) asc, tolower(tostring(subnetId)) asc
"""

FIREWALL_VNET = r"""
resources
| where type =~ 'Microsoft.Network/azureFirewalls'
| where subscriptionId !in~ {}
| where properties.sku.name =~ 'AZFW_VNet'
| extend ipConfigs = array_length(properties.ipConfigurations)
| mv-expand ipConfig = properties.ipConfigurations
| project tenantId, id = id, name = name, size = properties.sku.tier, resourceGroup, subscriptionId, privateIp = ipConfig.properties.privateIPAddress, privateIpAllocationMethod = ipConfig.properties.privateIPAllocationMethod, subnetId = tostring(ipConfig.properties.subnet.id), publicIpId = tostring(ipConfig.properties.publicIPAddress.id)
| extend subnetIdLower = tolower(subnetId)
| extend publicIpIdLower = tolower(publicIpId)
| join kind = leftouter (
    resources
    | where type =~ 'Microsoft.Network/PublicIpAddresses'
    | project publicIpId = tostring(id), publicIp = properties.ipAddress, publicIpAllocationMethod = properties.publicIPAllocationMethod
    | extend publicIpIdLower = tolower(publicIpId)
) on publicIpIdLower
| join kind = leftouter (
    resources
    | where type =~ 'microsoft.network/virtualnetworks'
    | extend subnets = array_length(properties.subnets)
    | mv-expand subnet = properties.subnets
    | project subnetId = tostring(subnet.id), subnetName = subnet.name, vnetId = id, vnetName = name
    | extend subnetIdLower = tolower(subnetId)
) on subnetIdLower
| extend metadata = pack('kind', 'Firewall', 'size', size, 'publicIp', publicIp, 'publicIpId', publicIpId, 'privateIpAllocationMethod', privateIpAllocationMethod, 'publicIpAllocationMethod', publicIpAllocationMethod)
| project name, id, privateIp, resourceGroup, subscriptionId, tenantId, vnetName, vnetId, subnetName, subnetId, metadata
| order by tolower(id) asc, tolower(tostring(subnetId)) asc, tostring(privateIp) asc, tolower(tostring(metadata.publicIpId)) asc
"""

# FIREWALL_VHUB = r"""
# resources
# | where type =~ 'Microsoft.Network/azureFirewalls'
# | where subscriptionId !in~ {}
# | where properties.sku.name =~ 'AZFW_Hub'
# | project name = name, id = id, size = properties.sku.tier, resourceGroup, subscriptionId, privateIpAddress = properties.hubIPAddresses.privateIPAddress, virtualHubId = properties.virtualHub.id, tenantId
# | join kind = leftouter (
# resources
#     | where type =~ 'Microsoft.Network/azureFirewalls'
#     | where properties.sku.name =~ 'AZFW_Hub'
#     | mv-expand publicIps = properties.hubIPAddresses.publicIPAddresses
#     | summarize publicIpAddresses = make_list(publicIps.address), id = any(id)
# ) on id
# | project-away id1
# """

BASTION = r"""
resources
| where type =~ 'Microsoft.Network/bastionHosts'
| where subscriptionId !in~ {}
| extend ipConfigs = array_length(properties.ipConfigurations)
| mv-expand ipConfig = properties.ipConfigurations
| project tenantId, id = id, name = name, size = sku.name, resourceGroup, subscriptionId, privateIp = dynamic(null), privateIpAllocationMethod = ipConfig.properties.privateIPAllocationMethod, subnetId = tostring(ipConfig.properties.subnet.id), publicIpId = tostring(ipConfig.properties.publicIPAddress.id)
| extend subnetIdLower = tolower(subnetId)
| extend publicIpIdLower = tolower(publicIpId)
| join kind = leftouter (
    resources
    | where type =~ 'Microsoft.Network/PublicIpAddresses'
    | project publicIpId = tostring(id), publicIp = properties.ipAddress, publicIpAllocationMethod = properties.publicIPAllocationMethod
    | extend publicIpIdLower = tolower(publicIpId)
) on publicIpIdLower
| join kind = leftouter (
    resources
    | where type =~ 'microsoft.network/virtualnetworks'
    | extend subnets = array_length(properties.subnets)
    | mv-expand subnet = properties.subnets
    | project subnetId = tostring(subnet.id), subnetName = subnet.name, vnetId = id, vnetName = name
    | extend subnetIdLower = tolower(subnetId)
) on subnetIdLower
| extend metadata = pack('kind', 'Bastion', 'size', size, 'publicIp', publicIp, 'publicIpId', publicIpId, 'privateIpAllocationMethod', privateIpAllocationMethod, 'publicIpAllocationMethod', publicIpAllocationMethod)
| project name, id, privateIp, resourceGroup, subscriptionId, tenantId, vnetName, vnetId, subnetName, subnetId, metadata
| order by tolower(id) asc, tolower(tostring(subnetId)) asc, tostring(privateIp) asc, tolower(tostring(metadata.publicIpId)) asc
"""

VNET_GATEWAY = r"""
resources
| where type =~ 'microsoft.Network/virtualNetworkGateways'
| where subscriptionId !in~ {}
| mv-expand ipConfig = properties.ipConfigurations
| project name, id, resourceGroup, subscriptionId, tenantId, privateIpId = ipConfig.id, privateIpAllocationMethod = ipConfig.properties.privateIPAllocationMethod, publicIpId = tostring(ipConfig.properties.publicIPAddress.id), subnetId = tostring(ipConfig.properties.subnet.id), type = properties.gatewayType
| extend privateIpIdLower = tolower(privateIpId)
| extend publicIpIdLower = tolower(publicIpId)
| extend subnetIdLower = tolower(subnetId)
| join kind = leftouter (
    resources
    | where type =~ 'microsoft.Network/virtualNetworkGateways'
    | mv-expand bgpConfig = properties.bgpSettings.bgpPeeringAddresses
    | extend privateIpId = bgpConfig.ipconfigurationId
    | extend privateIpIdLower = tolower(privateIpId)
) on privateIpIdLower
| extend privateIp = bgpConfig.defaultBgpIpAddresses[0]
| join kind = leftouter (
    resources
    | where type =~ 'Microsoft.Network/PublicIpAddresses'
    | project publicIpId = tostring(id), publicIp = properties.ipAddress, publicIpAllocationMethod = properties.publicIPAllocationMethod
    | extend publicIpIdLower = tolower(publicIpId)
) on publicIpIdLower
| join kind = leftouter (
    resources
    | where type =~ 'microsoft.network/virtualnetworks'
    | extend subnets = array_length(properties.subnets)
    | mv-expand subnet = properties.subnets
    | project subnetId = tostring(subnet.id), subnetName = subnet.name, vnetId = id, vnetName = name
    | extend subnetIdLower = tolower(subnetId)
) on subnetIdLower
| extend metadataVpn = pack('kind', 'Virtual Network Gateway', 'type', type, 'publicIp', publicIp, 'publicIpId', publicIpId, 'privateIpAllocationMethod', privateIpAllocationMethod, 'publicIpAllocationMethod', publicIpAllocationMethod)
| extend metadataExr = pack('kind', 'Virtual Network Gateway', 'type', type, 'publicIp', publicIp, 'publicIpId', publicIpId, 'publicIpAllocationMethod', publicIpAllocationMethod)
| project name, id, privateIp, resourceGroup, subscriptionId, tenantId, vnetName, vnetId, subnetName, subnetId, metadata = iff(tolower(type) == 'vpn', metadataVpn, metadataExr)
| order by tolower(id) asc, tolower(tostring(subnetId)) asc, tostring(privateIp) asc, tolower(tostring(metadata.publicIpId)) asc
"""

APP_GATEWAY = r"""
resources
| where type =~ 'Microsoft.Network/applicationGateways'
| where subscriptionId !in~ {}
| mv-expand ipConfig = properties.frontendIPConfigurations
| where isnotempty(ipConfig.properties.privateIPAddress)
| project name, tenantId, id, size = properties.sku.tier, resourceGroup, subscriptionId, privateIp = ipConfig.properties.privateIPAddress, privateIpAllocationMethod = ipConfig.properties.privateIPAllocationMethod, subnetId = tostring(ipConfig.properties.subnet.id)
| extend idLower = tolower(id)
| extend subnetIdLower = tolower(subnetId)
| join kind = leftouter (
    resources
    | where type =~ 'Microsoft.Network/applicationGateways'
    | mv-expand ipConfig = properties.frontendIPConfigurations
    | where isnotempty(ipConfig.properties.publicIPAddress)
    | project idLower = tolower(id), publicIpId = tostring(ipConfig.properties.publicIPAddress.id)
    | extend publicIpIdLower = tolower(publicIpId)
) on idLower
| join kind = leftouter (
    resources
    | where type =~ 'Microsoft.Network/PublicIpAddresses'
    | project publicIpId = tostring(id), publicIp = properties.ipAddress, publicIpAllocationMethod = properties.publicIPAllocationMethod
    | extend publicIpIdLower = tolower(publicIpId)
) on publicIpIdLower
| join kind = leftouter (
    resources
    | where type =~ 'microsoft.network/virtualnetworks'
    | extend subnets = array_length(properties.subnets)
    | mv-expand subnet = properties.subnets
    | project subnetId = tostring(subnet.id), subnetName = subnet.name, vnetId = id, vnetName = name
    | extend subnetIdLower = tolower(subnetId)
) on subnetIdLower
| extend metadata = pack('kind', 'Application Gateway', 'size', size, 'publicIp', publicIp, 'publicIpId', publicIpId, 'privateIpAllocationMethod', privateIpAllocationMethod, 'publicIpAllocationMethod', publicIpAllocationMethod)
| project name, id, privateIp, resourceGroup, subscriptionId, tenantId, vnetName, vnetId, subnetName, subnetId, metadata
| order by tolower(id) asc, tolower(tostring(subnetId)) asc, tostring(privateIp) asc, tolower(tostring(metadata.publicIpId)) asc
"""

APIM = r"""
resources
| where type =~ 'Microsoft.ApiManagement/service'
| where subscriptionId !in~ {}
| where properties.provisioningState =~ 'Succeeded'
| where isnotnull(properties.virtualNetworkConfiguration)
| mv-expand privateIp = properties.privateIPAddresses, publicIp = properties.publicIPAddresses
| project name, id, resourceGroup, subscriptionId, privateIp, publicIp, subnetId = tostring(properties.virtualNetworkConfiguration.subnetResourceId), tenantId, vnetType = properties.virtualNetworkType
| extend subnetIdLower = tolower(subnetId)
| join kind = leftouter (
    resources
    | where type =~ 'microsoft.network/virtualnetworks'
    | extend subnets = array_length(properties.subnets)
    | mv-expand subnet = properties.subnets
    | project subnetId = tostring(subnet.id), subnetName = subnet.name, vnetId = id, vnetName = name
    | extend subnetIdLower = tolower(subnetId)
) on subnetIdLower
| extend metadata = pack('kind', 'API Management', 'vnetType', vnetType, 'publicIp', publicIp)
| project name, id, privateIp, resourceGroup, subscriptionId, tenantId, vnetName, vnetId, subnetName, subnetId, metadata
| order by tolower(id) asc, tostring(privateIp) asc, tostring(metadata.publicIp) asc
"""

LB = r"""
resources
| where type =~ 'microsoft.Network/LoadBalancers'
| where subscriptionId !in~ {}
| mv-expand ipConfig = properties.frontendIPConfigurations
| project name, id, resourceGroup, subscriptionId, tenantId, privateIp = ipConfig.properties.privateIPAddress, privateIpAllocationMethod = ipConfig.properties.privateIPAllocationMethod, publicIpId = tostring(ipConfig.properties.publicIPAddress.id), subnetId = tostring(ipConfig.properties.subnet.id)
| extend publicIpIdLower = tolower(publicIpId)
| extend subnetIdLower = tolower(subnetId)
| join kind = leftouter (
    resources
    | where type =~ 'Microsoft.Network/PublicIpAddresses'
    | project publicIpId = tostring(id), publicIp = properties.ipAddress, publicIpAllocationMethod = properties.publicIPAllocationMethod
    | extend publicIpIdLower = tolower(publicIpId)
) on publicIpIdLower
| join kind = leftouter (
    resources
    | where type =~ 'microsoft.network/virtualnetworks'
    | extend subnets = array_length(properties.subnets)
    | mv-expand subnet = properties.subnets
    | project subnetId = tostring(subnet.id), subnetName = subnet.name, vnetId = todynamic(id), vnetName = todynamic(name)
    | extend subnetIdLower = tolower(subnetId)
) on subnetIdLower
| extend type = iff(isnotnull(privateIp), 'Private', 'Public')
| extend metadata = pack('kind', 'Load Balancer', 'type', type, 'publicIp', publicIp, 'publicIpId', publicIpId, 'privateIpAllocationMethod', privateIpAllocationMethod, 'publicIpAllocationMethod', publicIpAllocationMethod)
| project name, id, privateIp, resourceGroup, subscriptionId, tenantId, vnetName, vnetId, subnetName, subnetId, metadata
| order by tolower(id) asc, tolower(tostring(subnetId)) asc, tostring(privateIp) asc, tolower(tostring(metadata.publicIpId)) asc
"""

VHUB_ENDPOINT = r"""
resources
| where subscriptionId !in~ {}
| where isnotnull(properties.virtualHub.id)
| extend type = extract(@'[^/]*Microsoft.Network[^/]*\/[^/]*', 0, id)
| extend vhubId = tostring(properties.virtualHub.id)
| extend vhubName = extract(@'virtualHubs\/(.*)', 1, vhubId)
| extend fwSku = tostring(properties.sku.name)
| mv-expand fwIps = properties.hubIPAddresses.publicIPs.addresses
| mv-expand vpnIps = properties.ipConfigurations
| extend fwPrivateIp = tostring(properties.hubIPAddresses.privateIPAddress)
| extend exrPrivateIp = tostring(dynamic(null))
| extend vpnPrivateIp = tostring(vpnIps.privateIpAddress)
| extend vpnPublicIp = tostring(vpnIps.publicIpAddress)
| summarize fwPublicIps = make_list(fwIps.address) by id, name, type, resourceGroup, subscriptionId, tenantId, vhubName, vhubId, fwPrivateIp, fwSku, exrPrivateIp, vpnPrivateIp, vpnPublicIp
| extend fwMetadata = iff(type =~ 'Microsoft.Network/azureFirewalls', pack('kind', 'vHub Firewall', 'sku', fwSku, 'publicIp', fwPublicIps), dynamic(null))
| extend exrMetadata = iff(type =~ 'Microsoft.Network/expressRouteGateways', pack('kind', 'vHub ExpressRoute Gateway'), dynamic(null))
| extend vpnMetadata = iff(type =~ 'Microsoft.Network/vpnGateways', pack('kind','vHub VPN Gateway', 'publicIp', vpnPublicIp), dynamic(null))
| extend privateIp = coalesce(vpnPrivateIp, exrPrivateIp, fwPrivateIp)
| extend metadata = coalesce(vpnMetadata, exrMetadata, fwMetadata)
| project name, id, todynamic(privateIp), resourceGroup, subscriptionId, tenantId, vnetName = vhubName, vnetId = vhubId, subnetName = dynamic(null), subnetId = dynamic(null), metadata
| order by tolower(id) asc, tostring(privateIp) asc, tostring(metadata.publicIp) asc
"""
