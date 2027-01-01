/**
 * Address space calculations for the Address Map. Its ranges work as those in ranges.js do.
 *
 * Which space counts as used matches the Engine's used_block_space(), which finds the space for new
 * Reservations. Change one and the other has to match, or the map shows free space that can't be reserved.
 */

import { int2ip } from "@/utils/ip";

import { maskSize, toCidr, toRange } from "../../utils/ranges";

const VHUB_PATTERN = "/microsoft.network/virtualhubs/";

// The most rows a Block can be split into, as a power of two
const MAX_ROW_BITS = 8;

/**
 * Lists everything that takes up address space in a Block, in address order, with a larger range before any
 * smaller ones inside it.
 *
 * Only a network's prefixes that lie wholly inside the Block belong to it. Two CIDRs either don't touch or one
 * contains the other, so an allocation is marked as overlapping when it's inside another or holds another.
 *
 * @param {Object} block - Block with its External Networks and Reservations
 * @param {Object[]} networks - Networks associated with the Block, with their prefixes
 * @returns {Object[]} - Allocations, each with its `kind`, `name`, `cidr`, range and `overlaps`
 */
export function listAllocations(block, networks) {
  const limits = toRange(block.cidr);
  const allocations = [];

  const add = (allocation, range) => {
    if (range.start < limits.end && range.end > limits.start) {
      allocations.push({
        ...allocation,
        start: Math.max(range.start, limits.start),
        end: Math.min(range.end, limits.end),
        overlaps: false
      });
    }
  };

  // Data from before v4.0.0 can list a network more than once, which isn't an overlap
  const uniqueNetworks = new Map(networks.map((network) => [network.id.toLowerCase(), network]));

  for (const network of uniqueNetworks.values()) {
    const kind = network.id.toLowerCase().includes(VHUB_PATTERN) ? "vhub" : "vnet";

    for (const cidr of new Set(network.prefixes)) {
      const range = toRange(cidr);

      if (range.start >= limits.start && range.end <= limits.end) {
        add({ key: `${network.id}|${cidr}`, resource: network.id, kind, name: network.name, cidr, source: network }, range);
      }
    }
  }

  for (const external of block.externals) {
    const key = `external|${external.name}`;

    add({ key, resource: key, kind: "external", name: external.name, cidr: external.cidr, source: external }, toRange(external.cidr));
  }

  block.resv.forEach((reservation, index) => {
    if (!reservation.settledAt) {
      // Another user's Reservation has no ID or description
      const key = `reservation|${reservation.id ?? `${reservation.cidr}|${index}`}`;

      add({ key, resource: key, kind: "reservation", name: reservation.desc || "Reservation", cidr: reservation.cidr, source: reservation }, toRange(reservation.cidr));
    }
  });

  allocations.sort((a, b) => a.start - b.start || b.end - a.end);

  // The allocations that hold the current one, outermost first
  const holders = [];

  for (const allocation of allocations) {
    while (holders.length && holders.at(-1).end <= allocation.start) {
      holders.pop();
    }

    if (holders.length) {
      holders.at(-1).overlaps = true;
      allocation.overlaps = true;
    }

    holders.push(allocation);
  }

  return allocations;
}

/** Counts the CIDRs of a mask that fit in the free ranges. */
export function countFits(free, mask) {
  const size = maskSize(mask);

  return free.reduce((count, { start, end }) => (
    count + Math.max(0, Math.floor(end / size) - Math.ceil(start / size))
  ), 0);
}

/** Finds where the first free CIDR of a mask at or after an address starts, or null. */
export function nextFit(free, mask, from) {
  const size = maskSize(mask);

  for (const { start, end } of free) {
    const candidate = Math.ceil(Math.max(start, from) / size) * size;

    if (candidate + size <= end) {
      return candidate;
    }
  }

  return null;
}

/** Finds where the last free CIDR of a mask that starts at or before an address starts, or null. */
export function previousFit(free, mask, from) {
  const size = maskSize(mask);

  for (const { start, end } of free.toReversed()) {
    const candidate = Math.min(Math.floor(end / size) - 1, Math.floor(from / size)) * size;

    if (candidate >= start) {
      return candidate;
    }
  }

  return null;
}

/** Finds the largest free CIDR, or the first of them if several are the same size, or null. */
export function largestFreeCidr(free, blockMask) {
  for (let mask = blockMask; mask <= 32; mask++) {
    const start = nextFit(free, mask, 0);

    if (start !== null) {
      return toCidr(start, mask);
    }
  }

  return null;
}

/**
 * Describes the CIDR of a mask that contains an address, and whether all of it is free.
 *
 * @returns {{start: number, end: number, cidr: string, fits: boolean}}
 */
export function targetAt(free, mask, address) {
  const size = maskSize(mask);
  const start = Math.floor(address / size) * size;
  const end = start + size;

  return {
    start,
    end,
    cidr: toCidr(start, mask),
    fits: free.some((range) => range.start <= start && range.end >= end)
  };
}

/** Lists the allocations that contain an address, largest first. */
export function allocationsAt(allocations, address) {
  return allocations.filter(({ start, end }) => start <= address && address < end);
}

/**
 * Lists the allocations drawn at an address, largest first.
 *
 * One narrower than the least width it can be drawn at also covers the start of the free space after it. There,
 * the allocation is what the user sees and is pointing at.
 */
export function allocationsDrawnAt(geometry, allocations, address, minWidth) {
  const exact = allocationsAt(allocations, address);

  if (exact.length) {
    return exact;
  }

  const { rowSize, width } = geometry;
  const reach = minWidth / width * rowSize;
  const rowOf = (position) => Math.floor((position - geometry.start) / rowSize);

  return allocations.filter(({ start }) => (
    start <= address && address < start + reach && rowOf(start) === rowOf(address)
  ));
}

/** Lists the masks a row of the map can have, from a quarter of the Block down to 1/256th of it. */
export function rowMasks(blockMask) {
  const first = Math.min(32, blockMask + 2);
  const last = Math.min(32, blockMask + MAX_ROW_BITS);

  return Array.from({ length: last - first + 1 }, (_, i) => first + i);
}

/** Picks the smallest rows that fit the height, as they leave each network the most width for its name. */
export function autoRowMask(blockMask, height, minRowHeight) {
  const masks = rowMasks(blockMask);

  return masks.findLast((mask) => 2 ** (mask - blockMask) * minRowHeight <= height) ?? masks[0];
}

/** Finds the address at a point on the map. A point past an edge gives the nearest address. */
export function addressAt(geometry, x, y) {
  const { start, rowSize, rows, rowHeight, width } = geometry;
  const row = Math.min(rows - 1, Math.max(0, Math.floor(y / rowHeight)));
  const offset = Math.min(rowSize - 1, Math.max(0, Math.floor(x / width * rowSize)));

  return start + row * rowSize + offset;
}

/** Formats what a column adds to the start of its row, such as "+4.0" or "+1.128". */
export function formatOffset(offset) {
  const octets = int2ip(offset).split(".");

  return `+${octets.slice(offset >= 2 ** 24 ? 0 : offset >= 2 ** 16 ? 1 : 2).join(".")}`;
}

/** Formats the used share of a Block, without calling it empty or full when it's only close. */
export function formatShare(used, total) {
  const percent = Math.round(used / total * 100);

  if (percent === 0 && used > 0) {
    return "<1%";
  }

  if (percent === 100 && used < total) {
    return ">99%";
  }

  return `${percent}%`;
}
