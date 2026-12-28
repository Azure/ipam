/** Sizes shared by the Address Map and the page around it, in px */

// The column of row addresses, and the row of column offsets above the map
export const LABEL_WIDTH = 128;
export const HEADER_HEIGHT = 26;

// Rows fill the height available between these limits, and scroll past it
export const MIN_ROW_HEIGHT = 26;
export const MAX_ROW_HEIGHT = 40;

// In a narrower window than this leaves room for, the map scrolls sideways
export const MIN_MAP_WIDTH = 480;

// The space above and below each row, which shows as twice this between rows
export const ROW_GAP = 2;

// A range narrower than this is drawn at this width, so it can be seen
export const MIN_RANGE_WIDTH = 2;

/** Leaves a gap around a range's rectangle, except between ranges too narrow to spare the room. */
export function insetBox({ left, top, width, height }) {
  const inset = width > 8 ? 1 : 0;

  return {
    left: left + inset,
    top: top + ROW_GAP,
    width: Math.max(MIN_RANGE_WIDTH, width - 2 * inset),
    height: height - 2 * ROW_GAP
  };
}
