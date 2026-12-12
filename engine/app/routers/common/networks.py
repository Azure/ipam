"""Validation and shaping of the virtual networks and subnets returned by Azure."""

from typing import Any

from netaddr import AddrFormatError, IPNetwork

# What IPNetwork raises for a value that isn't a valid network of the requested version
_INVALID_NETWORK = (AddrFormatError, TypeError, ValueError)


def valid_ipv4(addr: str) -> bool:
    """Return whether ``addr`` is a valid IPv4 address or CIDR prefix."""

    try:
        IPNetwork(addr, version=4)
    except _INVALID_NETWORK:
        return False

    return True


def valid_ipv6(addr: str) -> bool:
    """Return whether ``addr`` is a valid IPv6 address or CIDR prefix."""

    try:
        IPNetwork(addr, version=6)
    except _INVALID_NETWORK:
        return False

    return True


def vnet_fixup(vnet_list: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """Reduce each virtual network, and its subnets, to their IPv4 prefixes. Updates the list in place and returns it."""

    for vnet in vnet_list:
        # Filter out IPv4 & IPv6 prefixes
        ipv4_prefixes = [prefix for prefix in vnet['prefixes'] if valid_ipv4(prefix)]
        # ipv6_prefixes = [prefix for prefix in vnet['prefixes'] if valid_ipv6(prefix)]

        vnet['prefixes'] = ipv4_prefixes
        # vnet['prefixes_v6'] = ipv6_prefixes

        if 'subnets' in vnet:
            subnet_fixup(vnet['subnets'])

    return vnet_list


def subnet_fixup(subnet_list: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """Reduce each subnet to its IPv4 prefix. Updates the list in place and returns it."""

    for subnet in subnet_list:
        prefixes = subnet['prefix']

        # Azure doesn't promise to list a dual-stack subnet's IPv4 prefix first. A subnet without
        # one keeps its first prefix, as before.
        ipv4_prefix = next((prefix for prefix in prefixes if valid_ipv4(prefix)), prefixes[0])
        # ipv6_prefix = next((prefix for prefix in prefixes if valid_ipv6(prefix)), None)

        subnet['prefix'] = ipv4_prefix
        # subnet['prefix_v6'] = ipv6_prefix

    return subnet_list


def associated_network_ids(spaces: list[dict[str, Any]]) -> set[str]:
    """Return the lowercased IDs of every network associated with a Block across the given Spaces."""

    # Azure reports resource IDs with inconsistent casing, and stored IDs keep the caller's.
    return {net['id'].lower() for space in spaces for block in space['blocks'] for net in block['vnets']}
