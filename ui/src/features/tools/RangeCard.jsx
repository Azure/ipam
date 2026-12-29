import { useEffect, useId, useRef, useState } from "react";
import { visuallyHidden } from "@mui/utils";

import { useSnackbar } from "notistack";

import { Box, ClickAwayListener, IconButton, Paper, Popper, Tooltip, Typography } from "@mui/material";

import { Check, ContentCopy } from "@mui/icons-material";

import { FIXED_POPPER } from "./utils/poppers";

// Keeps the card clear of the range, and inside the window rather than just the area it scrolls in. Defined once,
// as a popper is positioned from scratch whenever its modifiers are a new object.
const cardModifiers = (fallbackPlacements) => [
  { name: "offset", options: { offset: [0, 8] } },
  { name: "flip", options: { altBoundary: false, padding: 8, fallbackPlacements } },
  { name: "preventOverflow", options: { altBoundary: false, altAxis: true, tether: false, padding: 8 } }
];

const MODIFIERS = cardModifiers();
const MODIFIERS_WITH_SIDES = cardModifiers(["bottom-end", "top-start", "top-end", "right", "left"]);

function CopyButton({ cidr }) {
  const { enqueueSnackbar } = useSnackbar();

  const [copied, setCopied] = useState(false);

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
    <>
      <Tooltip title={copied ? "" : "Copy"}>
        <IconButton size="small" aria-label={`Copy ${cidr}`} onClick={handleCopy}>
          {copied ? <Check color="success" sx={{ fontSize: 18 }} /> : <ContentCopy sx={{ fontSize: 16 }} />}
        </IconButton>
      </Tooltip>
      <span role="status" style={visuallyHidden}>{copied ? "Copied" : ""}</span>
    </>
  );
}

/**
 * The card that opens beside a range selected on the Address Map or in the Planner. Render it inside a
 * RangeCardArea, and only while a range is selected.
 *
 * @param {Object} props
 * @param {string} props.cidr - The selected range
 * @param {boolean} props.copyable - Whether to offer to copy it
 * @param {Element|null} props.anchorEl - What to open beside
 * @param {boolean} [props.useSides] - Whether to open to the right or left when there's no room below or above
 * @param {React.RefObject} [props.returnFocusRef] - What gets focus back once the card is gone, if not `anchorEl`
 * @param {React.ReactNode} props.actions - The buttons along the bottom
 * @param {React.ReactNode} props.children - What the card says about the range
 */
export default function RangeCard({ cidr, copyable, anchorEl, useSides = false, returnFocusRef, actions, children }) {
  const cardRef = useRef(null);
  const titleId = useId();

  // Moves focus into the card, including when the range changes. Moves it back once the card has gone, unless it
  // has since moved elsewhere.
  useEffect(() => {
    if (!anchorEl) {
      return;
    }

    const returnFocusTo = returnFocusRef ? returnFocusRef.current : anchorEl;

    cardRef.current?.focus({ preventScroll: true });

    return () => {
      if (document.activeElement === document.body) {
        returnFocusTo?.focus({ preventScroll: true });
      }
    };
  }, [anchorEl, cidr, returnFocusRef]);

  // Keeps focus in the card if it was on the copy button when that went, but leaves it alone anywhere else
  useEffect(() => {
    if (!copyable && document.activeElement === document.body) {
      cardRef.current?.focus({ preventScroll: true });
    }
  }, [copyable]);

  return (
    <Popper
      // Next in the tab order after the range, rather than at the end of the page
      disablePortal
      open={Boolean(anchorEl)}
      ref={cardRef}
      role="dialog"
      aria-labelledby={titleId}
      tabIndex={-1}
      anchorEl={anchorEl}
      placement="bottom-start"
      modifiers={useSides ? MODIFIERS_WITH_SIDES : MODIFIERS}
      popperOptions={FIXED_POPPER}
      sx={{ zIndex: "modal", outline: "none" }}
    >
      <Paper elevation={8} sx={{ width: 372, maxWidth: "calc(100vw - 16px)", maxHeight: "calc(100vh - 16px)", overflow: "auto", p: 2, pb: 1 }}>
        <Box sx={{ display: "flex", alignItems: "center", gap: 0.5, minHeight: 30 }}>
          <Typography id={titleId} component="h2" sx={{ fontSize: "1.0625rem", fontWeight: 500, fontVariantNumeric: "tabular-nums" }}>{cidr}</Typography>
          {copyable && <CopyButton key={cidr} cidr={cidr} />}
        </Box>
        {children}
        <Box sx={{ display: "flex", justifyContent: "flex-end", gap: 1, mt: 1.5, mr: -1 }}>
          {actions}
        </Box>
      </Paper>
    </Popper>
  );
}

/**
 * Goes around a RangeCard and what its ranges are selected on, to close the card on Escape or a press elsewhere.
 */
export function RangeCardArea({ open, onClose, children }) {
  // Only the card closes, not anything else that listens for Escape
  const handleKeyDown = (event) => {
    if (open && event.key === "Escape") {
      event.stopPropagation();
      onClose();
    }
  };

  return (
    <ClickAwayListener mouseEvent="onMouseDown" onClickAway={onClose}>
      <div onKeyDown={handleKeyDown}>{children}</div>
    </ClickAwayListener>
  );
}
