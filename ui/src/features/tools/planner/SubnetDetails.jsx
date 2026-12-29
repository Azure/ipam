import { useState } from "react";
import { styled } from "@mui/material/styles";

import { Box, Tooltip, Typography } from "@mui/material";

import { int2ip } from "@/utils/ip";

import { allocationStyles, selectionStyles } from "../utils/allocationStyles";
import { FIXED_POPPER, TOOLTIP_WITHOUT_MARGIN } from "../utils/poppers";
import {
  formatRange,
  gapAround,
  listFreeRanges,
  mapGeometry,
  rangeBox,
  SMALLEST_SUBNET_MASK,
  toRange
} from "../utils/ranges";

// Azure keeps the first four addresses and the last one of every subnet:
// https://learn.microsoft.com/azure/virtual-network/virtual-networks-faq#are-there-any-restrictions-on-using-ip-addresses-within-these-subnets
const RESERVED_ADDRESSES = 5;

// The height of a row of the map, in px, and the space above and below it
const ROW_HEIGHT = 20;
const ROW_GAP = 2;

// Defined once, as a popper is positioned from scratch whenever its modifiers are a new object
const TOOLTIP_MODIFIERS = [{ name: "offset", options: { offset: [0, 8] } }];

const MiniMap = styled("div")(({ theme }) => ({
  ...allocationStyles(theme),
  position: "relative",
  flexGrow: 1,
  backgroundImage: `repeating-linear-gradient(180deg, transparent 0 ${ROW_GAP}px, ${theme.palette.action.hover} ${ROW_GAP}px ${ROW_HEIGHT - ROW_GAP}px, transparent ${ROW_HEIGHT - ROW_GAP}px ${ROW_HEIGHT}px)`,
  "& > div": {
    position: "absolute",
    boxSizing: "border-box",
    minWidth: 3
  },
  "& > [data-cidr]:hover": {
    backgroundColor: `color-mix(in srgb, var(--tone) 62%, ${theme.palette.background.default})`
  },
  // Drawn around the range rather than over it, so a subnet still shows when it's only a few px wide
  "& > [data-selection]": {
    boxSizing: "content-box",
    margin: -2,
    borderRadius: theme.shape.borderRadius,
    pointerEvents: "none",
    border: `2px solid ${theme.palette.text.primary}`
  },
  '& > [data-selection="free"]': selectionStyles(theme)
}));

const countAddresses = (ranges) => ranges.reduce((sum, { start, end }) => sum + end - start, 0);

/**
 * Describes a range of a virtual network, with a map of the address space it's in: how much of the range can be
 * used if it's free, and what's using it if it isn't.
 *
 * @param {Object} props
 * @param {string} props.network - The name of the virtual network
 * @param {string} props.prefix - The address space the range is in
 * @param {string} props.cidr - The range
 * @param {{name: string, prefix: string}[]} props.subnets - The virtual network's IPv4 subnets
 */
export default function SubnetDetails({ network, prefix, cidr, subnets }) {
  // The subnet under the pointer, and its block on the map
  const [pointed, setPointed] = useState(null);

  const space = toRange(prefix);
  const range = toRange(cidr);
  const overlaps = (a, b) => a.start < b.end && b.start < a.end;

  const allocations = subnets
    .map((subnet) => ({ name: subnet.name, cidr: subnet.prefix, ...toRange(subnet.prefix) }))
    .filter((subnet) => overlaps(subnet, space))
    .sort((a, b) => a.start - b.start || b.end - a.end);

  const inRange = allocations.filter((subnet) => overlaps(subnet, range));
  const size = range.end - range.start;

  // A quarter of the address space in each row, and as a width of 100 makes the boxes' px percentages, they fit
  // whatever width the map has
  const geometry = mapGeometry({ cidr: prefix }, Math.min(32, space.mask + 2), 100, 0, ROW_HEIGHT, ROW_HEIGHT);

  const blockStyle = ({ start, end }) => {
    const { left, top, width, height } = rangeBox(geometry, {
      start: Math.max(start, space.start),
      end: Math.min(end, space.end)
    });

    return { left: `${left}%`, width: `${width}%`, top: top + ROW_GAP, height: height - 2 * ROW_GAP };
  };

  const pointedSubnet = pointed && allocations.find((subnet) => subnet.cidr === pointed.cidr);

  let summary = null;

  if (inRange.length) {
    summary = `${countAddresses(listFreeRanges({ cidr }, inRange)).toLocaleString()} free`;
  } else if (range.mask <= SMALLEST_SUBNET_MASK) {
    summary = `${(size - RESERVED_ADDRESSES).toLocaleString()} usable`;
  }

  const gap = inRange.length ? null : gapAround(listFreeRanges({ cidr: prefix }, allocations), allocations, range);

  const handleMapMouseOver = (event) => {
    const block = event.target.closest("[data-cidr]");

    setPointed(block && { cidr: block.dataset.cidr, block });
  };

  return (
    <Box sx={{ fontVariantNumeric: "tabular-nums" }}>
      <Typography variant="body2" sx={{ color: "text.secondary" }}>
        {formatRange(range)}
        <br />
        {size.toLocaleString()} {size === 1 ? "address" : "addresses"}
        {summary && <Box component="span" sx={{ color: "text.primary" }}>, {summary}</Box>}
      </Typography>
      {!inRange.length && range.mask > SMALLEST_SUBNET_MASK && (
        <Typography variant="caption" component="p" sx={{ color: "text.secondary" }}>
          Too small for an Azure subnet. The smallest is /{SMALLEST_SUBNET_MASK}.
        </Typography>
      )}
      <Typography variant="caption" component="p" noWrap title={network} sx={{ mt: 1.5, mb: 0.5, color: "text.secondary" }}>
        In {network} ({prefix})
      </Typography>
      <Box aria-hidden sx={{ display: "flex", gap: 1.25 }}>
        <Box sx={{ color: "text.secondary", fontSize: 11, "& > div": { height: ROW_HEIGHT, display: "flex", alignItems: "center" } }}>
          {Array.from({ length: geometry.rows }, (_, i) => space.start + i * geometry.rowSize).map((start) => (
            <div key={start}>{int2ip(start)}</div>
          ))}
        </Box>
        <Tooltip
          disableFocusListener
          disableHoverListener
          disableTouchListener
          open={Boolean(pointedSubnet)}
          title={pointedSubnet && (
            <>
              {pointedSubnet.name}
              <br />
              {pointedSubnet.cidr} &middot; {(pointedSubnet.end - pointedSubnet.start).toLocaleString()} addresses
            </>
          )}
          slotProps={{
            // Closes at once, as there's nothing left to describe while it fades
            transition: { timeout: 0 },
            popper: {
              sx: TOOLTIP_WITHOUT_MARGIN,
              anchorEl: pointed?.block,
              modifiers: TOOLTIP_MODIFIERS,
              popperOptions: FIXED_POPPER
            }
          }}
        >
          <MiniMap onMouseOver={handleMapMouseOver} onMouseLeave={() => setPointed(null)}>
            {allocations.map((subnet) => (
              <div
                key={subnet.cidr}
                // The Address Map's color for a virtual network, which is what the subnets are part of
                data-kind="vnet"
                data-cidr={subnet.cidr}
                style={blockStyle(subnet)}
              />
            ))}
            <div data-selection={inRange.length ? "used" : "free"} style={blockStyle(range)} />
          </MiniMap>
        </Tooltip>
      </Box>
      {gap && (
        <Typography variant="caption" component="p" sx={{ mt: 1, color: "text.secondary" }}>
          Free gap: {formatRange(gap)} ({(gap.end - gap.start).toLocaleString()})
        </Typography>
      )}
      {inRange.length > 0 && (
        <Typography variant="caption" component="p" sx={{ mt: 1, color: "text.secondary", display: "flex", justifyContent: "space-between", gap: 1.5 }}>
          {inRange.length === 1 ? (
            <>
              <Typography variant="inherit" component="strong" noWrap title={inRange[0].name} sx={{ fontWeight: 500, color: "text.primary" }}>
                {inRange[0].name}
              </Typography>
              <span>{inRange[0].cidr}</span>
            </>
          ) : (
            `${inRange.length.toLocaleString()} subnets use this range`
          )}
        </Typography>
      )}
    </Box>
  );
}
