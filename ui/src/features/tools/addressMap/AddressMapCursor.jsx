import { Fragment, useId, useLayoutEffect, useRef, useState } from "react";
import { alpha, styled } from "@mui/material/styles";
import { visuallyHidden } from "@mui/utils";

import { Box, Button, Tooltip } from "@mui/material";

import RangeCard, { RangeCardArea } from "../RangeCard";
import { KIND_LABELS, selectionStyles } from "../utils/allocationStyles";
import { FIXED_POPPER, TOOLTIP_WITHOUT_MARGIN } from "../utils/poppers";
import { gapAround, maskSize, rangeBox } from "../utils/ranges";
import FreeRangeDetails from "./FreeRangeDetails";
import { addressAt, allocationsDrawnAt, nextFit, previousFit, targetAt } from "./utils/addressMap";
import { HEADER_HEIGHT, insetBox, MIN_RANGE_WIDTH } from "./utils/mapSizes";

// How wide, in px, the preview has to be to show its CIDR
const PREVIEW_CIDR_WIDTH = 90;

// Defined once, as a popper is positioned from scratch whenever its modifiers are a new object
const TOOLTIP_MODIFIERS = [{ name: "offset", options: { offset: [12, 26] } }];

// How far, in px, the card starts to the left of where its range was selected
const CARD_SKID = 30;

const Outline = styled("div")(({ theme }) => ({
  position: "absolute",
  pointerEvents: "none",
  borderRadius: theme.shape.borderRadius,
  border: `2px solid ${theme.palette.text.primary}`,
  '&[data-type="blocked"]': {
    border: `2px dashed ${theme.palette.error.main}`,
    backgroundColor: alpha(theme.palette.error.main, 0.12)
  },
  '&[data-type="picked"]': selectionStyles(theme)
}));

// Ignores the pointer, as the map works out which range the pointer is over. A button all the same, so the
// keyboard and assistive technology can reach it.
const TargetButton = styled("button")(({ theme }) => ({
  position: "absolute",
  display: "flex",
  alignItems: "center",
  justifyContent: "center",
  padding: 0,
  overflow: "hidden",
  whiteSpace: "nowrap",
  font: "inherit",
  fontSize: 12,
  fontWeight: 500,
  color: theme.palette.text.primary,
  borderRadius: theme.shape.borderRadius,
  border: `2px solid ${theme.palette.success.main}`,
  backgroundColor: `color-mix(in srgb, ${theme.palette.success.main} 22%, ${theme.palette.background.default})`,
  outlineOffset: 1,
  pointerEvents: "none",
  scrollMarginTop: HEADER_HEIGHT,
  opacity: 0,
  "&[data-hovered], &:focus-visible": {
    opacity: 1
  }
}));

function AllocationDetails({ allocation, subscriptions }) {
  const { kind, name, cidr, start, end, source } = allocation;
  const subscription = subscriptions?.find((x) => x.subscriptionId === source.subscriptionId)?.name;

  return (
    <Box sx={{ "& + &": { mt: 1 } }}>
      <Box sx={{ fontSize: "0.8125rem", fontWeight: 500 }}>{name}</Box>
      <Box>{KIND_LABELS[kind]}</Box>
      <Box>{cidr} &middot; {(end - start).toLocaleString()} addresses</Box>
      {source.resourceGroup && <Box>Resource Group: {source.resourceGroup}</Box>}
      {subscription && <Box>Subscription: {subscription}</Box>}
      {kind === "reservation" && source.createdBy && <Box>Created By: {source.createdBy}</Box>}
    </Box>
  );
}

function TargetDetails({ target, targetMask, canReserve }) {
  if (targetMask === null) {
    return (
      <Fragment>
        <Box sx={{ fontSize: "0.8125rem", fontWeight: 500 }}>Free</Box>
        <Box>Too small to reserve. Azure doesn&apos;t support subnets smaller than /29.</Box>
      </Fragment>
    );
  }

  return (
    <Fragment>
      <Box sx={{ fontSize: "0.8125rem", fontWeight: 500 }}>{target.cidr}</Box>
      {target.fits ?
        <Box>{(target.end - target.start).toLocaleString()} free addresses{canReserve ? ". Select for details." : ""}</Box> :
        <Box>A /{targetMask} doesn&apos;t fit here. Choose a smaller Target Size.</Box>
      }
    </Fragment>
  );
}

/**
 * The layer over the Address Map that follows the pointer and the keyboard. It's separate from the map, so
 * moving over a Block with thousands of allocations only redraws this layer.
 *
 * Pointing at free space previews the range of the Target Size there, and selecting it opens a card about it, to
 * reserve it from. The preview is a button, so it can be reached with Tab, moved to any other free range with the
 * arrow keys, and selected with Enter or Space.
 */
export default function AddressMapCursor(props) {
  const { geometry, allocations, free, targetMask, canReserve, subscriptions, onReserve } = props;

  // The address under the pointer, and the one the keyboard is at. The ranges they're in are worked out while
  // rendering, so they stay correct when the data changes underneath them.
  const [pointed, setPointed] = useState(null);
  const [cursor, setCursor] = useState(0);
  const [focused, setFocused] = useState(false);
  const [dismissed, setDismissed] = useState(false);

  // The range the card is about, and how far along the row it was selected, from 0 to 1
  const [picked, setPicked] = useState(null);
  const [cardAnchor, setCardAnchor] = useState(null);

  const buttonRef = useRef(null);
  const pointerRef = useRef({ x: 0, y: 0 });
  const popperRef = useRef(null);
  const anchoredToButtonRef = useRef(false);

  // Kept for as long as the map is, for the same reason as TOOLTIP_MODIFIERS. It's also called once more as the
  // tooltip closes, when the button may already be gone.
  const [anchorEl] = useState(() => ({
    getBoundingClientRect: () => (
      (anchoredToButtonRef.current && buttonRef.current?.getBoundingClientRect()) ||
      new DOMRect(pointerRef.current.x, pointerRef.current.y, 0, 0)
    )
  }));

  const helpId = useId();

  const under = pointed === null ? [] : allocationsDrawnAt(geometry, allocations, pointed, MIN_RANGE_WIDTH);
  const pointedTarget = pointed !== null && !under.length && targetMask !== null ? targetAt(free, targetMask, pointed) : null;

  const cursorStart = targetMask !== null && canReserve ? (nextFit(free, targetMask, cursor) ?? previousFit(free, targetMask, cursor)) : null;
  const cursorTarget = cursorStart !== null ? targetAt(free, targetMask, cursorStart) : null;

  const hovering = Boolean(pointedTarget?.fits && canReserve);
  const buttonTarget = hovering ? pointedTarget : cursorTarget;

  const pickedTarget = picked && canReserve && picked.mask === targetMask ? targetAt(free, targetMask, picked.start) : null;

  // Closed for good, rather than hidden, or the card would come back if the range did
  if (picked && !pickedTarget?.fits) {
    setPicked(null);
  }

  // The pointer takes over from the keyboard while it's on the map
  const describedTarget = pointed === null ? (focused ? cursorTarget : null) : pointedTarget;
  const showTooltip = !dismissed && !picked && (pointed !== null || Boolean(describedTarget));

  useLayoutEffect(() => {
    anchoredToButtonRef.current = pointed === null && focused;
  }, [pointed, focused]);

  // Keeps the range the keyboard is at in view, including when a refresh or a resize moves it. Done before
  // the tooltip is positioned, so it opens beside the range.
  useLayoutEffect(() => {
    if (buttonRef.current && buttonRef.current === document.activeElement) {
      buttonRef.current.scrollIntoView({ block: "nearest" });
    }
  }, [cursorStart, geometry]);

  const eventAddress = (event) => {
    const { left, top } = event.currentTarget.getBoundingClientRect();

    return addressAt(geometry, event.clientX - left, event.clientY - top);
  };

  const closeCard = () => {
    setPicked(null);
  };

  // Selecting the same range again closes the card
  const pick = (start, along) => {
    setPicked(start === picked?.start ? null : { start, mask: targetMask, along });
    setCursor(start);
  };

  const handleMouseMove = (event) => {
    pointerRef.current = { x: event.clientX, y: event.clientY };

    setPointed(eventAddress(event));
    setDismissed(false);
    popperRef.current?.update();
  };

  const handleMouseLeave = () => {
    setPointed(null);
  };

  // Worked out from the click itself, as a tap has no hover before it
  const handleClick = (event) => {
    if (!canReserve || targetMask === null) {
      return;
    }

    const address = eventAddress(event);
    const target = targetAt(free, targetMask, address);

    if (target.fits && !allocationsDrawnAt(geometry, allocations, address, MIN_RANGE_WIDTH).length) {
      pick(target.start, (event.clientX - event.currentTarget.getBoundingClientRect().left) / geometry.width);
    } else {
      closeCard();
    }
  };

  const handleButtonClick = (event) => {
    const { left, width } = rangeBox(geometry, buttonTarget);

    event.stopPropagation();
    pick(buttonTarget.start, (left + width / 2) / geometry.width);
  };

  const handleKeyDown = (event) => {
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) {
      return;
    }

    const size = maskSize(targetMask);
    const step = Math.max(size, geometry.rowSize);
    const from = buttonTarget.start;

    const moves = {
      ArrowRight: () => nextFit(free, targetMask, from + size),
      ArrowLeft: () => previousFit(free, targetMask, from - size),
      ArrowDown: () => nextFit(free, targetMask, from + step),
      ArrowUp: () => previousFit(free, targetMask, from - step),
      PageDown: () => nextFit(free.filter((range) => range.start > from), targetMask, 0),
      PageUp: () => {
        const previous = free.findLast((range) => range.end <= from && nextFit([range], targetMask, 0) !== null);

        return previous ? nextFit([previous], targetMask, 0) : null;
      },
      Home: () => nextFit(free, targetMask, 0),
      End: () => previousFit(free, targetMask, Infinity)
    };

    if (Object.hasOwn(moves, event.key)) {
      event.preventDefault();
      setPointed(null);
      setDismissed(false);
      setCursor(moves[event.key]() ?? from);
    }
  };

  let details = null;

  if (showTooltip) {
    details = under.length ?
      under.map((allocation) => (
        <AllocationDetails key={allocation.key} allocation={allocation} subscriptions={subscriptions} />
      )) :
      <TargetDetails target={describedTarget} targetMask={targetMask} canReserve={canReserve} />;
  }

  const outlined = under.at(-1) ?? (pointedTarget && !pointedTarget.fits ? pointedTarget : null);

  return (
    <RangeCardArea open={Boolean(picked)} onClose={closeCard}>
      <Tooltip
        describeChild
        disableFocusListener
        disableHoverListener
        disableTouchListener
        open={showTooltip}
        // Only Escape gets here, as the listeners above are off
        onClose={() => setDismissed(true)}
        placement="bottom-start"
        title={details}
        slotProps={{
          // Closes at once, as there's nothing left to describe while it fades
          transition: { timeout: 0 },
          popper: {
            popperRef,
            sx: TOOLTIP_WITHOUT_MARGIN,
            anchorEl,
            modifiers: TOOLTIP_MODIFIERS,
            popperOptions: FIXED_POPPER
          }
        }}
      >
        <div
          onMouseMove={handleMouseMove}
          onMouseLeave={handleMouseLeave}
          onClick={handleClick}
          style={{ position: "absolute", inset: 0, cursor: hovering ? "pointer" : "default" }}
        >
          {outlined && (
            <Outline
              data-type={under.length ? "allocation" : "blocked"}
              style={insetBox(rangeBox(geometry, outlined))}
            />
          )}
          {buttonTarget && (
            <TargetButton
              ref={buttonRef}
              type="button"
              aria-label={`Details of ${buttonTarget.cidr}`}
              aria-haspopup="dialog"
              aria-describedby={helpId}
              data-hovered={hovering || undefined}
              style={insetBox(rangeBox(geometry, buttonTarget))}
              onClick={handleButtonClick}
              onKeyDown={handleKeyDown}
              onFocus={(event) => setFocused(event.currentTarget.matches(":focus-visible"))}
              onBlur={() => setFocused(false)}
            >
              {rangeBox(geometry, buttonTarget).width > PREVIEW_CIDR_WIDTH ? buttonTarget.cidr : null}
            </TargetButton>
          )}
          <span id={helpId} style={visuallyHidden}>
            Use the arrow keys to move to another free range, Page Up and Page Down to move between gaps, and Home
            and End to go to the first or last.
          </span>
          <span aria-live="polite" style={visuallyHidden}>
            {focused && buttonTarget ? buttonTarget.cidr : ""}
          </span>
        </div>
      </Tooltip>
      {pickedTarget?.fits && (
        <Fragment>
          <Outline data-type="picked" style={insetBox(rangeBox(geometry, pickedTarget))} />
          <div
            ref={setCardAnchor}
            style={{ ...insetBox(rangeBox(geometry, pickedTarget)), position: "absolute", left: picked.along * geometry.width - CARD_SKID, width: 0, pointerEvents: "none" }}
          />
          <RangeCard
            copyable
            cidr={pickedTarget.cidr}
            anchorEl={cardAnchor}
            returnFocusRef={buttonRef}
            actions={
              <Fragment>
                <Button size="small" onClick={closeCard}>Cancel</Button>
                <Button size="small" onClick={() => onReserve(pickedTarget.cidr)}>Create Reservation</Button>
              </Fragment>
            }
          >
            <FreeRangeDetails target={pickedTarget} gap={gapAround(free, allocations, pickedTarget)} />
          </RangeCard>
        </Fragment>
      )}
    </RangeCardArea>
  );
}
