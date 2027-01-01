/**
 * Address ranges, and where they sit on a map, for the Address Map and the Planner
 *
 * Every range here is half-open, from `start` up to but not including `end`, with both as plain numbers.
 * The end of 255.255.255.255/32 is 4294967296, which doesn't fit in 32 bits, so ranges are only added,
 * compared and divided, never shifted or masked.
 */

import { int2ip, parseCidr } from "@/utils/ip";

// The smallest IPv4 subnet Azure supports:
// https://learn.microsoft.com/azure/virtual-network/virtual-networks-faq#how-small-and-how-large-can-virtual-networks-and-subnets-be
export const SMALLEST_SUBNET_MASK = 29;

const MAX_COLUMNS = 16;

/** Returns how many addresses a CIDR of the given mask holds. */
export function maskSize(mask) {
  return 2 ** (32 - mask);
}

/** Returns the range of addresses a CIDR covers. Any host bits are ignored. */
export function toRange(cidr) {
  const { prefix, network, broadcast } = parseCidr(cidr);

  return { start: network, end: broadcast + 1, mask: prefix };
}

/** Formats the CIDR that starts at an address. */
export function toCidr(start, mask) {
  return `${int2ip(start)}/${mask}`;
}

/** Formats a range as its first and last addresses. */
export function formatRange({ start, end }) {
  return `${int2ip(start)} \u2013 ${int2ip(end - 1)}`;
}

/**
 * Finds the free ranges of a Block, or of anything else with a `cidr`, in address order. The space between two
 * allocations is one range, however many CIDRs it would take to describe.
 */
export function listFreeRanges(block, allocations) {
  const limits = toRange(block.cidr);
  const free = [];

  let position = limits.start;

  for (const { start, end } of allocations) {
    if (start > position) {
      free.push({ start: position, end: start });
    }

    // An allocation inside a larger one ends before it does
    position = Math.max(position, end);
  }

  if (position < limits.end) {
    free.push({ start: position, end: limits.end });
  }

  return free;
}

/**
 * Finds the free range that holds a CIDR, and the allocations on either side of it. Without one, that side is
 * the edge of the Block.
 *
 * @returns {{start: number, end: number, before: Object|undefined, after: Object|undefined}}
 */
export function gapAround(free, allocations, target) {
  const { start, end } = free.find((range) => range.start <= target.start && range.end >= target.end);

  // The largest of any that overlap, as they're listed first
  return {
    start,
    end,
    before: allocations.find((allocation) => allocation.end === start),
    after: allocations.find((allocation) => allocation.start === end)
  };
}

/**
 * Works out the rows and columns of the map.
 *
 * @returns {{start: number, rowMask: number, rowSize: number, rows: number, columns: number, rowHeight: number, width: number, height: number}}
 */
export function mapGeometry(block, rowMask, width, height, minRowHeight, maxRowHeight) {
  const { start, mask } = toRange(block.cidr);
  const rowSize = maskSize(rowMask);
  const rows = 2 ** (rowMask - mask);
  const rowHeight = Math.min(maxRowHeight, Math.max(minRowHeight, Math.floor(height / rows)));

  return {
    start,
    rowMask,
    rowSize,
    rows,
    columns: Math.min(MAX_COLUMNS, rowSize),
    rowHeight,
    width,
    height: rows * rowHeight
  };
}

/**
 * Positions a range on the map. A CIDR starts at a multiple of its own size, as does a row, so it either sits
 * inside one row or fills whole rows. Either way, it's a single rectangle.
 */
export function rangeBox(geometry, { start, end }) {
  const { rowSize, rowHeight, width } = geometry;
  const offset = start - geometry.start;
  const row = Math.floor(offset / rowSize);

  if (end - start >= rowSize) {
    return { left: 0, top: row * rowHeight, width, height: (end - start) / rowSize * rowHeight };
  }

  return {
    left: (offset - row * rowSize) / rowSize * width,
    top: row * rowHeight,
    width: (end - start) / rowSize * width,
    height: rowHeight
  };
}
