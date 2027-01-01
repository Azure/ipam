"""
Address ranges in an IPSet, the addresses in an External Subnet that can be assigned to its endpoints, and the free
space a new range can be allocated from.
"""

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


def prefixes_in_block(prefixes: list[str], cidr: str | IPNetwork) -> list[str]:
    """
    Return the ``prefixes`` that lie wholly inside the Block CIDR ``cidr``.

    A network's address spaces can sit in different Blocks, and only those inside a Block belong to it.
    """

    block_cidr = IPNetwork(cidr)

    return [prefix for prefix in prefixes if IPNetwork(prefix) in block_cidr]


def associated_prefixes(block: dict, net_list: list[dict]) -> list[str]:
    """
    Return the prefixes inside ``block`` of the networks associated with it.

    ``net_list`` holds the prefixes of every network, so that space used by a network the caller can't see is still
    counted. A network missing from it, such as one deleted in Azure, has none.
    """

    prefixes = []

    for vnet in block['vnets']:
        # Azure reports resource IDs with inconsistent casing, and stored IDs keep the caller's.
        net = next((x for x in net_list if x['id'].lower() == vnet['id'].lower()), None)

        if net:
            prefixes += prefixes_in_block(net['prefixes'], block['cidr'])

    return prefixes


def used_block_space(block: dict, net_list: list[dict]) -> IPSet:
    """Return the address space in ``block`` used by its associated networks, unsettled Reservations and External Networks."""

    used = associated_prefixes(block, net_list)
    used += [resv['cidr'] for resv in block['resv'] if not resv['settledAt']]
    used += [external['cidr'] for external in block['externals']]

    return IPSet(used)


def free_block_space(block: dict, net_list: list[dict]) -> IPSet:
    """Return the address space in ``block`` that ``used_block_space`` doesn't count as used."""

    return IPSet([block['cidr']]) - used_block_space(block, net_list)


def next_available_cidr(free_cidrs: list[IPNetwork], size: int, *, reverse: bool = False, smallest: bool = False) -> IPNetwork | None:
    """
    Return the first range of ``size`` bits in ``free_cidrs``, the free ranges in order, or the last when ``reverse``.

    With ``smallest``, it's taken from the smallest free range it fits in, so larger ones are kept whole. Returns None
    when no free range is large enough. The range is calculated rather than found by listing every range of that size,
    which for a small range in a large one would be millions.
    """

    candidates = [cidr for cidr in (reversed(free_cidrs) if reverse else free_cidrs) if cidr.prefixlen <= size]

    if smallest and candidates:
        longest = max(cidr.prefixlen for cidr in candidates)
        candidates = [cidr for cidr in candidates if cidr.prefixlen == longest]

    if not candidates:
        return None

    chosen = candidates[0]
    # The generator validates the size, and yields its first range without listing the rest
    first = next(chosen.subnet(size))

    if not reverse:
        return first

    return IPNetwork(f"{IPAddress(chosen.last - first.size + 1, chosen.version)}/{size}")


def next_available_in_blocks(blocks: list[dict], net_list: list[dict], size: int, *, reverse: bool = False, smallest: bool = False) -> tuple[dict, IPNetwork] | tuple[None, None]:
    """
    Return the first of ``blocks``, in order, with a free range of ``size`` bits, and that range, as
    ``next_available_cidr`` chooses it. Returns ``(None, None)`` when none has one.
    """

    for block in blocks:
        cidr = next_available_cidr(sorted_cidrs(free_block_space(block, net_list)), size, reverse=reverse, smallest=smallest)

        if cidr:
            return block, cidr

    return None, None