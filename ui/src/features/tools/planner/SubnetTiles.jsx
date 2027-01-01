import { Fragment, memo, useId, useState } from "react";
import { alpha, getOverlayAlpha, styled } from "@mui/material/styles";
import { visuallyHidden } from "@mui/utils";

import { Box, Typography } from "@mui/material";

// Wide enough to fit the longest possible CIDR (255.255.255.255/32) plus padding.
// Kept in px to stay in sync with the px-based font clamp on each tile, which does not
// scale with the browser's root font size.
const TILE_MIN_WIDTH = '160px';

// A split can show 2,047 tiles, so each is a plain button styled from here rather than its own
// styled Paper. The tiles keep the look of an elevation 1 Paper, including its dark mode overlay.
const TileGrid = styled(Box)(({ theme }) => ({
  display: 'grid',
  gridTemplateColumns: `repeat(auto-fill, minmax(min(100%, ${TILE_MIN_WIDTH}), 1fr))`,
  gap: theme.spacing(2),
  '& > button': {
    border: 0,
    padding: theme.spacing(1, 1.5),
    textAlign: 'center',
    color: theme.palette.text.secondary,
    font: 'inherit',
    fontSize: 'clamp(12px, 0.9vw, 14px)',
    letterSpacing: 'inherit',
    whiteSpace: 'nowrap',
    textOverflow: 'ellipsis',
    overflow: 'hidden',
    borderRadius: theme.shape.borderRadius,
    boxShadow: theme.shadows[1],
    cursor: 'pointer',
    outlineOffset: 2,
    backgroundColor: 'lawngreen',
    ...theme.applyStyles('dark', {
      backgroundColor: 'darkgreen',
      backgroundImage: `linear-gradient(${alpha('#fff', getOverlayAlpha(1))}, ${alpha('#fff', getOverlayAlpha(1))})`
    })
  },
  '& > button[data-overlap]': {
    backgroundColor: 'orangered',
    ...theme.applyStyles('dark', {
      backgroundColor: 'darkred'
    })
  },
  '& > button:hover': {
    filter: 'brightness(0.94)',
    ...theme.applyStyles('dark', {
      filter: 'brightness(1.18)'
    })
  },
  '& > button[aria-expanded="true"]': {
    outline: `3px solid ${theme.palette.text.primary}`
  }
}));

const Separator = (props) => {
  return (
    <Box sx={{ display: "flex", flexDirection: "row", pt: 2, pb: 2 }}>
      <div style={{ flexGrow: 0.1 }}>
        <hr />
      </div>
      <div style={{ display: 'flex', alignItems: 'center', margin: '0px 8px' }}>
        <Typography>
          MASK: {props.name} | ({props.used}/{props.total} Used)
        </Typography>
      </div>
      <div style={{ flexGrow: 2 }}>
        <hr />
      </div>
    </Box>
  );
};

// Only a tile that changes is drawn again when another is selected or focused
const Tile = memo(function Tile({ cidr, overlap, selected, tabStop, helpId }) {
  return (
    <button
      type="button"
      data-cidr={cidr}
      data-overlap={overlap || undefined}
      tabIndex={tabStop ? 0 : -1}
      aria-label={`${cidr}, ${overlap ? "used" : "free"}`}
      aria-haspopup="dialog"
      aria-expanded={selected}
      aria-describedby={helpId}
    >
      {cidr}
    </button>
  );
});

const MOVE_KEYS = new Set(["ArrowRight", "ArrowLeft", "ArrowDown", "ArrowUp", "Home", "End"]);

// Finds the tile a key moves to. The number of columns depends on the width of the page, so it's read from where
// the tiles are.
function tileTowards(tiles, index, key) {
  const { offsetLeft, offsetTop } = tiles[index];

  // The tile in the same column, or the last one in a row that stops short of it
  const inRowOf = (tile) => (
    tile && tiles.findLast((x) => x.offsetTop === tile.offsetTop && x.offsetLeft <= offsetLeft)
  );

  const moves = {
    ArrowRight: () => tiles[index + 1],
    ArrowLeft: () => tiles[index - 1],
    ArrowDown: () => inRowOf(tiles.find((x) => x.offsetTop > offsetTop)),
    ArrowUp: () => inRowOf(tiles.findLast((x) => x.offsetTop < offsetTop)),
    Home: () => tiles[0],
    End: () => tiles.at(-1)
  };

  return moves[key]();
}

/**
 * The tiles of the Planner, grouped by mask. There can be thousands, so together they're a single stop in the tab
 * order, and the arrow keys move between them.
 *
 * @param {Object} props
 * @param {{cidr: string, mask: number, overlap: boolean}[]} props.ranges - The ranges to show, in order of mask
 * @param {string|undefined} props.selected - The CIDR of the selected range
 * @param {function(Element|null): void} props.onSelect - Called with a tile, or null for a press between them
 */
export default function SubnetTiles({ ranges, selected, onSelect }) {
  const [focused, setFocused] = useState(null);

  const helpId = useId();

  const tabStop = ranges.some((range) => range.cidr === focused) ? focused : ranges[0]?.cidr;
  const groups = Map.groupBy(ranges, (range) => range.mask);

  const handleKeyDown = (event) => {
    if (!MOVE_KEYS.has(event.key) || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) {
      return;
    }

    const tiles = [...event.currentTarget.querySelectorAll("[data-cidr]")];
    const next = tileTowards(tiles, tiles.indexOf(event.target), event.key);

    if (next) {
      event.preventDefault();
      next.focus();
    }
  };

  return (
    <div
      onClick={(event) => onSelect(event.target.closest("[data-cidr]"))}
      onFocus={(event) => setFocused(event.target.dataset.cidr)}
      onKeyDown={handleKeyDown}
    >
      {[...groups].map(([mask, items]) => (
        <Fragment key={`fragment-${mask}`}>
          <Separator name={mask} total={items.length} used={items.filter((x) => x.overlap).length} />
          <TileGrid>
            {items.map(({ cidr, overlap }) => (
              <Tile
                key={cidr}
                cidr={cidr}
                overlap={overlap}
                selected={cidr === selected}
                tabStop={cidr === tabStop}
                helpId={helpId}
              />
            ))}
          </TileGrid>
        </Fragment>
      ))}
      <span id={helpId} hidden>
        Use the arrow keys to move to another range, and Home and End to go to the first or last.
      </span>
    </div>
  );
}
