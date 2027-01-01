import { memo } from "react";
import { alpha, styled } from "@mui/material/styles";
import { visuallyHidden } from "@mui/utils";

import { Box } from "@mui/material";

import { int2ip } from "@/utils/ip";

import { allocationStyles, KIND_LABELS } from "../utils/allocationStyles";
import { rangeBox } from "../utils/ranges";
import AddressMapCursor from "./AddressMapCursor";
import { formatOffset } from "./utils/addressMap";
import { HEADER_HEIGHT, insetBox, LABEL_WIDTH, ROW_GAP } from "./utils/mapSizes";

// How wide, in px, an allocation has to be to show its name, and its CIDR beside it
const NAME_WIDTH = 46;
const CIDR_WIDTH = 190;

// How tall, in px, an allocation has to be to show its CIDR under its name
const STACKED_HEIGHT = 48;

// Allocations narrower than this get a deeper color, so they stand out from the free space around them
const SLIVER_WIDTH = 18;

const COLUMN_LABEL_WIDTH = 56;

// A Block can hold thousands of allocations, so each is a plain element styled from here rather than its own
// styled component
const MapRoot = styled("div")(({ theme }) => ({
  ...allocationStyles(theme),
  position: "relative",
  flexShrink: 0,
  "& ul": {
    margin: 0,
    padding: 0,
    listStyle: "none"
  },
  "& li": {
    position: "absolute",
    display: "flex",
    alignItems: "center",
    gap: theme.spacing(1),
    overflow: "hidden",
    whiteSpace: "nowrap",
    fontSize: 12.5,
    lineHeight: 1.3
  },
  "& li[data-named]": {
    padding: theme.spacing(0, 1.25)
  },
  "& li[data-stacked]": {
    flexDirection: "column",
    alignItems: "flex-start",
    justifyContent: "center",
    gap: 0
  },
  // Centered, the name could be behind the allocations that overlap this one
  "& li[data-top]": {
    alignItems: "flex-start",
    paddingTop: theme.spacing(0.5)
  },
  "& li[data-sliver]": {
    backgroundColor: `color-mix(in srgb, var(--tone) 62%, ${theme.palette.background.default})`
  },
  "& li[data-overlaps]": {
    // Half of the outline is a shadow, as a 2px border would make the narrowest ones wider than where they respond
    border: `1px solid ${theme.palette.error.main}`,
    boxShadow: `inset 0 0 0 1px ${theme.palette.error.main}`
  },
  "& li strong": {
    maxWidth: "100%",
    fontWeight: 500,
    overflow: "hidden",
    textOverflow: "ellipsis"
  },
  "& li span": {
    fontSize: 12,
    opacity: 0.85
  }
}));

const Allocations = memo(function Allocations({ geometry, allocations }) {
  return (
    <ul aria-label="Used address space">
      {allocations.map(({ key, kind, name, cidr, start, end, overlaps }) => {
        const box = rangeBox(geometry, { start, end });
        const named = box.width > NAME_WIDTH;
        const top = named && overlaps && box.height > geometry.rowHeight;
        const stacked = named && !top && box.height >= STACKED_HEIGHT;
        const showCidr = stacked || box.width > CIDR_WIDTH;

        return (
          <li
            key={key}
            data-kind={kind}
            data-named={named || undefined}
            data-stacked={stacked || undefined}
            data-top={top || undefined}
            data-sliver={box.width < SLIVER_WIDTH || undefined}
            data-overlaps={overlaps || undefined}
            style={insetBox(box)}
          >
            <strong style={named ? undefined : visuallyHidden}>{name}</strong>
            <span style={showCidr ? undefined : visuallyHidden}>{cidr}</span>
            <span style={visuallyHidden}>{KIND_LABELS[kind]}{overlaps ? ", overlaps another allocation" : ""}</span>
          </li>
        );
      })}
    </ul>
  );
});

/** Draws a Block as rows of address space, with a rectangle for each allocation. */
const AddressMapGrid = memo(function AddressMapGrid(props) {
  const { geometry, allocations, free, targetMask, canReserve, subscriptions, onReserve } = props;
  const { start, rows, rowSize, columns, rowHeight, rowMask, width, height } = geometry;

  const columnWidth = width / columns;

  let labelEvery = 1;

  while (labelEvery < columns && columnWidth * labelEvery < COLUMN_LABEL_WIDTH) {
    labelEvery *= 2;
  }

  const labelWidth = columnWidth * labelEvery;

  return (
    <Box sx={{ width: LABEL_WIDTH + width }}>
      <Box
        aria-hidden
        sx={{
          position: "sticky",
          top: 0,
          zIndex: 1,
          display: "flex",
          alignItems: "center",
          height: HEADER_HEIGHT,
          pl: `${LABEL_WIDTH}px`,
          backgroundColor: "background.default",
          color: "text.secondary",
          fontSize: 11,
          fontVariantNumeric: "tabular-nums"
        }}
      >
        {Array.from({ length: columns / labelEvery }, (_, i) => i * labelEvery).map((column) => (
          <Box key={column} sx={{ width: labelWidth, flexShrink: 0, pl: 0.5 }}>
            {formatOffset(column * rowSize / columns)}
          </Box>
        ))}
      </Box>
      <Box sx={{ display: "flex" }}>
        <Box
          aria-hidden
          sx={{
            width: LABEL_WIDTH,
            flexShrink: 0,
            fontSize: 12.5,
            fontVariantNumeric: "tabular-nums",
            "& > div": { height: rowHeight, display: "flex", alignItems: "center" },
            "& span": { color: "text.secondary" }
          }}
        >
          {Array.from({ length: rows }, (_, i) => start + i * rowSize).map((rowStart) => (
            <div key={rowStart}>{int2ip(rowStart)}<span>/{rowMask}</span></div>
          ))}
        </Box>
        <MapRoot
          sx={(theme) => ({
            backgroundColor: "action.hover",
            // The gaps between rows, over a hairline between columns
            backgroundImage: [
              `repeating-linear-gradient(180deg, ${theme.palette.background.default} 0 ${ROW_GAP}px, transparent ${ROW_GAP}px ${rowHeight - ROW_GAP}px, ${theme.palette.background.default} ${rowHeight - ROW_GAP}px ${rowHeight}px)`,
              `repeating-linear-gradient(90deg, transparent 0 ${labelWidth - 1}px, ${alpha(theme.palette.text.primary, 0.08)} ${labelWidth - 1}px ${labelWidth}px)`
            ].join(", ")
          })}
          style={{ width, height }}
        >
          <Allocations geometry={geometry} allocations={allocations} />
          <AddressMapCursor
            geometry={geometry}
            allocations={allocations}
            free={free}
            targetMask={targetMask}
            canReserve={canReserve}
            subscriptions={subscriptions}
            onReserve={onReserve}
          />
        </MapRoot>
      </Box>
    </Box>
  );
});

export default AddressMapGrid;
