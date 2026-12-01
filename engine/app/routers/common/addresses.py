"""Host addresses in an External Subnet, for assigning addresses to its endpoints."""

from collections.abc import Iterator

from netaddr import IPAddress, IPNetwork, IPSet


def host_addresses(network: IPNetwork) -> IPSet:
    """
    Return the addresses in ``network`` that can be assigned to a host, without listing them.

    The first address (the network address) and the last (the broadcast address) are reserved
    by RFC 1122 and RFC 1812, except in a /31, where RFC 3021 makes both of them host addresses,
    and a /32, which is a single host. This matches ``IPNetwork.iter_hosts()``.
    """

    hosts = IPSet([network.cidr])

    if network.prefixlen < 31:
        hosts.remove(network.network)
        hosts.remove(network.broadcast)

    return hosts


def iter_free_hosts(network: IPNetwork, used: IPSet) -> Iterator[IPAddress]:
    """
    Yield the host addresses in ``network`` that aren't in ``used``, lowest first.

    Addresses are only produced as they're needed, so taking the first few costs the same
    whatever the size of the network.
    """

    # IPSet is unordered, so sort its ranges by first address. Each range yields its addresses
    # lazily and in order.
    free_ranges = sorted((host_addresses(network) - used).iter_cidrs(), key=lambda free_range: free_range.first)

    for free_range in free_ranges:
        yield from free_range
