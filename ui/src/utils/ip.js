/**
 * IPv4 and CIDR helpers
 *
 * Every helper takes CIDRs as strings in x.x.x.x/n form, such as "10.0.0.0/16". The helpers don't
 * validate their input, so check it against CIDR_REGEX first. All data from the Engine is already valid.
 *
 * Host bits are ignored, so "10.1.2.3/24" is treated as "10.1.2.0/24". The Engine never stores a CIDR
 * with host bits, but CIDR_REGEX accepts one, so the helpers need to handle it.
 *
 * Internally, addresses are unsigned 32-bit integers, so ranges can be compared with < and > instead of
 * octet by octet.
 */

/**
 * Matches an IPv4 CIDR in x.x.x.x/n form, with octets from 0 to 255, a mask from 0 to 32 and no leading
 * zeros. It doesn't reject host bits: "10.1.2.3/24" matches. The Engine rejects those, and its error
 * message suggests the correct CIDR.
 *
 * It's a string rather than a RegExp, so pass it to new RegExp() before testing a value.
 */
export const CIDR_REGEX = "^(([0-9]|[1-9][0-9]|1[0-9]{2}|2[0-4][0-9]|25[0-5])\\.){3}([0-9]|[1-9][0-9]|1[0-9]{2}|2[0-4][0-9]|25[0-5])(/(3[0-2]|[1-2][0-9]|[0-9]))$";

/**
 * Options for the mask pickers, from /8 to /32. Each picker filters this list down to the masks that
 * make sense for it, such as those between the parent's mask and /29.
 */
export const cidrMasks = [
  { name: '/8', value: 8},
  { name: '/9', value: 9},
  { name: '/10', value: 10},
  { name: '/11', value: 11},
  { name: '/12', value: 12},
  { name: '/13', value: 13},
  { name: '/14', value: 14},
  { name: '/15', value: 15},
  { name: '/16', value: 16},
  { name: '/17', value: 17},
  { name: '/18', value: 18},
  { name: '/19', value: 19},
  { name: '/20', value: 20},
  { name: '/21', value: 21},
  { name: '/22', value: 22},
  { name: '/23', value: 23},
  { name: '/24', value: 24},
  { name: '/25', value: 25},
  { name: '/26', value: 26},
  { name: '/27', value: 27},
  { name: '/28', value: 28},
  { name: '/29', value: 29},
  { name: '/30', value: 30},
  { name: '/31', value: 31},
  { name: '/32', value: 32}
];

// Every value an octet can take, which findFreeAddresses filters against the typed text
const ALL_OCTETS = Array.from({ length: 256 }, (_, i) => i);

/**
 * Converts an unsigned 32-bit integer to a dotted-quad address.
 *
 * @param {number} ipInt - Address as an integer from 0 to 4294967295
 * @returns {string} - Address such as "10.0.0.1"
 */
function int2ip(ipInt) {
  return ((ipInt >>> 24) + '.' + ((ipInt >> 16) & 255) + '.' + ((ipInt >> 8) & 255) + '.' + (ipInt & 255));
}

/**
 * Converts a dotted-quad address to an unsigned 32-bit integer.
 *
 * JavaScript's bitwise operators return signed 32-bit integers, so any address from 128.0.0.0 up would
 * come out negative. The final >>> 0 turns the result back into an unsigned integer.
 *
 * @param {string} ip - Address such as "10.0.0.1"
 * @returns {number} - Address as an integer from 0 to 4294967295
 */
function ip2int(ip) {
  return ip.split('.').reduce((ipInt, octet) => (ipInt << 8) + parseInt(octet, 10), 0) >>> 0;
}

/**
 * Parses a CIDR into its mask length and the integer values of its first and last addresses. Every
 * other helper in this file works from this.
 *
 * @param {string} cidr - CIDR such as "10.0.0.0/16"
 * @returns {{prefix: number, network: number, broadcast: number}} - Mask length, first address and last address
 */
function parseCidr(cidr) {
  const [address, mask] = cidr.split('/');
  const prefix = parseInt(mask, 10);

  // JavaScript only uses the low five bits of a shift count, so a shift by 32 is a shift by 0
  const netmask = prefix === 0 ? 0 : (~0 << (32 - prefix)) >>> 0;

  // Clearing the host bits gives the first address, and setting them all gives the last
  const network = (ip2int(address) & netmask) >>> 0;
  const broadcast = (network | ~netmask) >>> 0;

  return { prefix, network, broadcast };
}

/**
 * Checks whether two ranges from parseCidr share at least one address. They overlap unless one ends
 * before the other starts.
 *
 * @param {{network: number, broadcast: number}} a - First range
 * @param {{network: number, broadcast: number}} b - Second range
 * @returns {boolean} - True if the ranges share an address
 */
function rangesOverlap(a, b) {
  return a.network <= b.broadcast && b.network <= a.broadcast;
}

/**
 * Returns the mask length of a CIDR.
 *
 * @param {string} cidr - CIDR such as "10.0.0.0/16"
 * @returns {number} - Mask length, such as 16
 */
export function getCidrMask(cidr) {
  return parseInt(cidr.split('/')[1], 10);
}

/**
 * Returns the first and last addresses of a CIDR.
 *
 * @example
 * getCidrRange("10.0.0.0/24") // { start: "10.0.0.0", end: "10.0.0.255" }
 *
 * @param {string} cidr - CIDR such as "10.0.0.0/24"
 * @returns {{start: string, end: string}} - First and last addresses
 */
export function getCidrRange(cidr) {
  const { network, broadcast } = parseCidr(cidr);

  return { start: int2ip(network), end: int2ip(broadcast) };
}

/**
 * Returns how many addresses a CIDR contains, including the first and last. A /24 contains 256.
 *
 * @param {string} cidr - CIDR such as "10.0.0.0/24"
 * @returns {number} - Number of addresses
 */
export function getSubnetSize(cidr) {
  return 2 ** (32 - getCidrMask(cidr));
}

/**
 * Returns how many addresses in a CIDR can be assigned to a host. The first address (the network
 * address) and the last (the broadcast address) are reserved, except in a /31, where both addresses
 * are usable point-to-point, and a /32, which is a single host. This matches netaddr's iter_hosts(),
 * which the Engine uses.
 *
 * @example
 * getHostCount("10.0.0.0/24") // 254
 * getHostCount("10.0.0.0/31") // 2
 *
 * @param {string} cidr - CIDR such as "10.0.0.0/24"
 * @returns {number} - Number of usable host addresses
 */
export function getHostCount(cidr) {
  const size = getSubnetSize(cidr);

  return getCidrMask(cidr) >= 31 ? size : size - 2;
}

/**
 * Checks whether a CIDR shares any addresses with at least one CIDR in a list, such as when a new
 * network must not clash with existing ones.
 *
 * @example
 * isSubnetOverlap("10.0.0.0/24", ["10.0.0.128/25"]) // true, the /25 is inside the /24
 * isSubnetOverlap("10.0.0.0/25", ["10.0.0.128/25"]) // false, they're next to each other
 *
 * @param {string} subnetCIDR - CIDR to check
 * @param {string[]} existingSubnetCIDR - CIDRs to check it against
 * @returns {boolean} - True if it overlaps any of them, and false for an empty list
 */
export function isSubnetOverlap(subnetCIDR, existingSubnetCIDR) {
  const subnet = parseCidr(subnetCIDR);

  return existingSubnetCIDR.some(existing => rangesOverlap(subnet, parseCidr(existing)));
}

/**
 * Lists every address in a CIDR, including the first and last.
 *
 * The list holds one string per address, so its size doubles with each bit removed from the mask. A /16
 * gives 65,536 addresses and a /8 gives 16,777,216, which takes seconds and gigabytes of memory. Only use
 * it on small CIDRs.
 *
 * @example
 * expandCIDR("192.168.1.4/30") // ["192.168.1.4", "192.168.1.5", "192.168.1.6", "192.168.1.7"]
 *
 * @param {string} cidr - CIDR such as "192.168.1.0/24"
 * @returns {string[]} - Every address, in order
 */
export function expandCIDR(cidr) {
  const { network, broadcast } = parseCidr(cidr);
  const ipList = [];

  for (let ipNum = network; ipNum <= broadcast; ipNum++) {
    ipList.push(int2ip(ipNum));
  }

  return ipList;
}

/**
 * Finds the first free host addresses in a CIDR that start with some typed text, for an address
 * picker that narrows its options as the user types.
 *
 * Only the addresses it returns are ever built, so the cost doesn't depend on the size of the CIDR.
 * It fills in the address one octet at a time, in numeric order, and skips any octet value that
 * doesn't match the text or would fall outside the CIDR's host addresses (see getHostCount).
 *
 * Text that no address can start with, such as "abc", "300" or "10.0.0.01", finds nothing.
 *
 * Pass `from` to start partway through the CIDR, such as at the address already picked, so the picker
 * can show that address and the free ones after it.
 *
 * @example
 * findFreeAddresses("10.0.0.0/16", { search: "10.0.3", used: ["10.0.3.1"], limit: 3 })
 * // { addresses: ["10.0.3.0", "10.0.3.2", "10.0.3.3"], more: true }
 *
 * findFreeAddresses("10.0.0.0/16", { from: "10.0.200.7", limit: 2 })
 * // { addresses: ["10.0.200.7", "10.0.200.8"], more: true }
 *
 * @param {string} cidr - CIDR to search, such as "10.0.0.0/16"
 * @param {Object} [options]
 * @param {string} [options.search=""] - Text each address must start with. Empty matches every address
 * @param {string} [options.from] - Lowest address to return. Omit it to start at the CIDR's first host address
 * @param {Iterable<string>} [options.used=[]] - Addresses that are already taken
 * @param {number} [options.limit=128] - Most addresses to return
 * @returns {{addresses: string[], more: boolean}} - Matching free addresses in numeric order, and whether more matched than the limit allowed
 */
export function findFreeAddresses(cidr, { search = '', from, used = [], limit = 128 } = {}) {
  const { prefix, network, broadcast } = parseCidr(cidr);
  const firstHost = prefix >= 31 ? network : network + 1;
  const first = from === undefined ? firstHost : Math.max(firstHost, ip2int(from));
  const last = prefix >= 31 ? broadcast : broadcast - 1;
  const usedSet = used instanceof Set ? used : new Set(used);

  // Every typed octet but the last must be complete, and the last may be partly typed
  const parts = search.split('.');

  if (parts.length > 4) {
    return { addresses: [], more: false };
  }

  const octetOptions = [0, 1, 2, 3].map(i => {
    if (i < parts.length - 1) return ALL_OCTETS.filter(v => String(v) === parts[i]);
    if (i === parts.length - 1) return ALL_OCTETS.filter(v => String(v).startsWith(parts[i]));
    return ALL_OCTETS;
  });

  const addresses = [];
  let more = false;

  // Returns true once the search is over, either because the limit was passed or because every
  // remaining address is past the end of the CIDR
  function walk(depth, value) {
    const span = 2 ** (8 * (3 - depth));

    for (const octet of octetOptions[depth]) {
      const low = (value * 256 + octet) * span;
      const high = low + span - 1;

      if (high < first) continue;
      if (low > last) return true;

      if (depth < 3) {
        if (walk(depth + 1, value * 256 + octet)) return true;
      } else {
        const address = int2ip(low);

        if (usedSet.has(address)) continue;

        if (addresses.length === limit) {
          more = true;
          return true;
        }

        addresses.push(address);
      }
    }

    return false;
  }

  walk(0, 0);

  return { addresses, more };
}

/**
 * Checks whether a CIDR lies entirely inside another. A CIDR counts as inside itself.
 *
 * @example
 * isSubnetOf("10.0.1.0/24", "10.0.0.0/16") // true
 * isSubnetOf("10.0.0.0/16", "10.0.0.0/16") // true
 * isSubnetOf("10.0.0.0/15", "10.0.0.0/16") // false, the /15 is larger
 *
 * @param {string} childCIDR - CIDR that should be inside the parent
 * @param {string} parentCIDR - CIDR that should contain the child
 * @returns {boolean} - True if every address in the child is also in the parent
 */
export function isSubnetOf(childCIDR, parentCIDR) {
  const parent = parseCidr(parentCIDR);
  const child = parseCidr(childCIDR);

  return parent.network <= child.network && parent.broadcast >= child.broadcast;
}

/**
 * Lists the target CIDR and every subnet of it at each mask down to the target mask, such as when the
 * Planner shows which parts of a virtual network prefix are free.
 *
 * Results are ordered by mask and then by address. A result is flagged when it overlaps an existing
 * subnet, including when it only partly contains one. The list doubles with each mask, so splitting a
 * /16 down to /26 gives 2,047 results.
 *
 * @example
 * availableSubnets("10.0.0.0/24", 25, ["10.0.0.64/26"])
 * // [
 * //   { cidr: "10.0.0.0/24", network: "10.0.0.0", mask: 24, overlap: true },
 * //   { cidr: "10.0.0.0/25", network: "10.0.0.0", mask: 25, overlap: true },
 * //   { cidr: "10.0.0.128/25", network: "10.0.0.128", mask: 25, overlap: false }
 * // ]
 *
 * @param {string} targetCidr - CIDR to split
 * @param {number} targetMask - Mask of the smallest subnets to list. A mask shorter than the target's gives an empty list
 * @param {string[]} existingSubnets - CIDRs already in use
 * @returns {{cidr: string, network: string, mask: number, overlap: boolean}[]} - Each subnet, its first address, its mask and whether it overlaps an existing subnet
 */
export function availableSubnets(targetCidr, targetMask, existingSubnets) {
  const { prefix, network } = parseCidr(targetCidr);
  const existing = existingSubnets.map(parseCidr);
  const subnets = [];

  for (let mask = prefix; mask <= targetMask; mask++) {
    const size = 2 ** (32 - mask);
    const count = 2 ** (mask - prefix);

    for (let i = 0; i < count; i++) {
      const start = network + (i * size);
      const candidate = { network: start, broadcast: start + size - 1 };
      const address = int2ip(start);

      subnets.push({
        cidr: `${address}/${mask}`,
        network: address,
        mask: mask,
        overlap: existing.some(e => rangesOverlap(candidate, e))
      });
    }
  }

  return subnets;
}