"""Address ranges in an IPSet, and the addresses in an External Subnet that can be assigned to its endpoints."""

from collections.abc import Iterator

from netaddr import IPAddress, IPNetwork, IPSet


def sorted_cidrs(ip_set: IPSet) -> list[IPNetwork]:
    """
    Return the CIDRs in ``ip_set`` as a list, lowest address first.

    IPSet is an unordered collection, and ``iter_cidrs()`` is only documented to return an
    iterator, so code that slices the CIDRs or relies on their order should use this instead.
    """

    return sorted(ip_set.iter_cidrs(), key=lambda cidr: cidr.first)


def assignable_addresses(network: IPNetwork, *, pool: bool = False) -> IPSet:
    """
    Return the addresses in ``network`` that can be assigned to an endpoint, without listing them.

    Normally these are the host addresses. The first address (the network address) and the last
    (the broadcast address) are reserved by RFC 1122 and RFC 1812, except in a /31, where RFC 3021
    makes both of them host addresses, and a /32, which is a single host. This matches
    ``IPNetwork.iter_hosts()``. In a pool, every address can be assigned.
    """

    addresses = IPSet([network.cidr])

    if not pool and network.prefixlen < 31:
        addresses.remove(network.network)
        addresses.remove(network.broadcast)

    return addresses


def iter_free_addresses(network: IPNetwork, used: IPSet, *, pool: bool = False) -> Iterator[IPAddress]:
    """
    Yield the assignable addresses in ``network`` that aren't in ``used``, lowest first.

    Addresses are only produced as they're needed, so taking the first few costs the same
    whatever the size of the network.
    """

    # Each range yields its addresses lazily and in order
    for free_range in sorted_cidrs(assignable_addresses(network, pool=pool) - used):
        yield from free_range