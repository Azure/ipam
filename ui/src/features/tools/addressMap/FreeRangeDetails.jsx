import { styled } from "@mui/material/styles";
import { visuallyHidden } from "@mui/utils";

import { Box, Typography } from "@mui/material";

import { formatRange } from "../utils/ranges";

// The narrowest, as a percentage of the gap, that the range is drawn
const MIN_SHARE = 1.5;

const Bar = styled("div")(({ theme }) => ({
  display: "flex",
  gap: 2,
  height: 22,
  // What's on either side of the gap, colored by the map this is inside. Without a kind, it's the Block's edge.
  "& > i": {
    flex: "none",
    width: 26
  },
  "& > i:not([data-kind])": {
    borderInline: `0 solid ${theme.palette.text.disabled}`
  },
  "& > i:not([data-kind]):first-of-type": {
    borderInlineStartWidth: 2
  },
  "& > i:not([data-kind]):last-of-type": {
    borderInlineEndWidth: 2
  },
  "& > div": {
    position: "relative",
    flexGrow: 1,
    borderRadius: theme.shape.borderRadius,
    backgroundColor: theme.palette.action.hover
  },
  "& > div > div": {
    position: "absolute",
    top: 0,
    bottom: 0,
    borderRadius: 2,
    backgroundColor: theme.palette.success.main
  }
}));

/** Describes a free range and where it sits in the gap around it, before the user leaves the map to reserve it. */
export default function FreeRangeDetails({ target, gap }) {
  const { start, end } = target;

  const gapSize = gap.end - gap.start;
  const width = Math.max(MIN_SHARE, (end - start) / gapSize * 100);
  const left = Math.min(100 - width, (start - gap.start) / gapSize * 100);

  const before = gap.before?.name ?? "Start of Block";
  const after = gap.after?.name ?? "End of Block";

  return (
    <>
      <Typography variant="body2" sx={{ color: "text.secondary", fontVariantNumeric: "tabular-nums" }}>
        {formatRange(target)} &middot; {(end - start).toLocaleString()} addresses
      </Typography>
      <Bar aria-hidden sx={{ mt: 2 }}>
        <i data-kind={gap.before?.kind} />
        <div><div style={{ left: `${left}%`, width: `${width}%` }} /></div>
        <i data-kind={gap.after?.kind} />
      </Bar>
      <Box sx={{ display: "flex", justifyContent: "space-between", gap: 2, mt: 0.5 }}>
        <Typography component="span" variant="caption" noWrap title={before}>
          <span style={visuallyHidden}>After </span>{before}
        </Typography>
        <Typography component="span" variant="caption" noWrap title={after}>
          <span style={visuallyHidden}>Before </span>{after}
        </Typography>
      </Box>
      <Typography variant="caption" component="p" sx={{ mt: 1, color: "text.secondary", fontVariantNumeric: "tabular-nums" }}>
        Free gap: {formatRange(gap)} ({gapSize.toLocaleString()})
      </Typography>
    </>
  );
}
