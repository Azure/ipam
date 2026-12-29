/** Popper settings shared by the Address Map and the Planner */

import { tooltipClasses } from "@mui/material";

// Out of the page's flow, so a tooltip or card that doesn't fit in the window can't make the page scroll
export const FIXED_POPPER = { strategy: "fixed" };

// Leaves the space beside a tooltip to its offset. The default margin is only added once the tooltip has a
// position, so near the edge of the window the tooltip would grow past it.
export const TOOLTIP_WITHOUT_MARGIN = {
  pointerEvents: "none",
  [`&.${tooltipClasses.popper} .${tooltipClasses.tooltip}, &.${tooltipClasses.popper}[data-popper-placement] .${tooltipClasses.tooltip}`]: {
    margin: 0
  }
};
