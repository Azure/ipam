import { useState } from "react";
import { styled } from "@mui/material/styles";
import { visuallyHidden } from "@mui/utils";

import { useSnackbar } from "notistack";

import { Box, Button, IconButton, Tooltip, Typography } from "@mui/material";

import { Check, ContentCopy } from "@mui/icons-material";

import { int2ip } from "@/utils/ip";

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

const formatRange = ({ start, end }) => `${int2ip(start)} \u2013 ${int2ip(end - 1)}`;

/**
 * Describes a free range and where it sits in the gap around it, before the user leaves the map to reserve it.
 */
export default function RangeCard({ target, gap, titleId, onCancel, onReserve }) {
  const { cidr, start, end } = target;

  const { enqueueSnackbar } = useSnackbar();

  const [copied, setCopied] = useState(false);

  const gapSize = gap.end - gap.start;
  const width = Math.max(MIN_SHARE, (end - start) / gapSize * 100);
  const left = Math.min(100 - width, (start - gap.start) / gapSize * 100);

  const before = gap.before?.name ?? "Start of Block";
  const after = gap.after?.name ?? "End of Block";

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(cidr);
      setCopied(true);
    } catch (e) {
      console.log("ERROR COPYING RANGE");
      console.log(e);
      enqueueSnackbar("Unable to copy the range to the clipboard", { variant: "error" });
    }
  };

  return (
    <Box sx={{ p: 2, pb: 1 }}>
      <Box sx={{ display: "flex", alignItems: "center", gap: 0.5, minHeight: 30 }}>
        <Typography id={titleId} component="h2" sx={{ fontSize: "1.0625rem", fontWeight: 500, fontVariantNumeric: "tabular-nums" }}>{cidr}</Typography>
        <Tooltip title={copied ? "" : "Copy"}>
          <IconButton size="small" aria-label={`Copy ${cidr}`} onClick={handleCopy}>
            {copied ? <Check color="success" sx={{ fontSize: 18 }} /> : <ContentCopy sx={{ fontSize: 16 }} />}
          </IconButton>
        </Tooltip>
        <span role="status" style={visuallyHidden}>{copied ? "Copied" : ""}</span>
      </Box>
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
      <Box sx={{ display: "flex", justifyContent: "flex-end", gap: 1, mt: 1.5, mr: -1 }}>
        <Button size="small" onClick={onCancel}>Cancel</Button>
        <Button size="small" onClick={() => onReserve(cidr)}>Create Reservation</Button>
      </Box>
    </Box>
  );
}
