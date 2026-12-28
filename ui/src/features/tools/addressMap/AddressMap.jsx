import { Fragment, useCallback, useMemo, useState } from "react";
import { useSelector } from "react-redux";
import { styled } from "@mui/material/styles";

import { sortBy } from "lodash-es";

import {
  Alert,
  Autocomplete,
  Box,
  Button,
  CircularProgress,
  FormControl,
  IconButton,
  InputLabel,
  LinearProgress,
  MenuItem,
  Select,
  TextField,
  Tooltip,
  Typography
} from "@mui/material";

import { InfoOutlined } from "@mui/icons-material";

import AutocompleteWidePopper from "@/components/AutocompleteWidePopper";

import {
  selectSpaces,
  selectSubscriptions
} from "@/app/slices/ipamSlice";

import { cidrMasks } from "@/utils/ip";

import useReserve from "../useReserve";
import AddressMapGrid from "./AddressMapGrid";
import useBlockData from "./useBlockData";
import {
  autoRowMask,
  countFits,
  formatShare,
  largestFreeCidr,
  listAllocations,
  listFreeRanges,
  mapGeometry,
  rowMasks,
  toRange
} from "./utils/addressMap";
import { ALLOCATION_KINDS, allocationStyles } from "./utils/allocationStyles";
import { HEADER_HEIGHT, LABEL_WIDTH, MAX_ROW_HEIGHT, MIN_MAP_WIDTH, MIN_ROW_HEIGHT } from "./utils/mapSizes";

// The smallest IPv4 subnet Azure supports:
// https://learn.microsoft.com/azure/virtual-network/virtual-networks-faq#how-small-and-how-large-can-virtual-networks-and-subnets-be
const SMALLEST_TARGET = 29;

const DEFAULT_TARGET = 24;

const Key = styled("div")(({ theme }) => ({
  ...allocationStyles(theme),
  display: "flex",
  flexWrap: "wrap",
  gap: theme.spacing(0.5, 2),
  marginLeft: "auto",
  paddingTop: theme.spacing(1.5),
  fontSize: 12.5,
  color: theme.palette.text.secondary,
  "& > div": {
    display: "flex",
    alignItems: "center",
    gap: theme.spacing(0.75)
  },
  "& i": {
    width: 14,
    height: 14,
    boxSizing: "border-box"
  },
  "& [data-empty] i": {
    opacity: 0.4
  }
}));

function Total({ label, value, info }) {
  return (
    <div>
      <Box sx={{ display: "flex", alignItems: "center", gap: 0.5, height: 20 }}>
        <Typography variant="caption" sx={{ color: "text.secondary" }}>{label}</Typography>
        {info && (
          <Tooltip title={info}>
            <IconButton size="small" aria-label={`About ${label}`} sx={{ p: 0 }}>
              <InfoOutlined sx={{ fontSize: 14 }} />
            </IconButton>
          </Tooltip>
        )}
      </Box>
      <Typography sx={{ fontSize: "1.125rem", fontWeight: 500, fontVariantNumeric: "tabular-nums" }}>{value}</Typography>
    </div>
  );
}

// Data from before v4.0.0 can have several Blocks with the same name in a Space, which their IDs are made from
const blockKey = (block) => `${block.id}|${block.cidr}`;
const byName = (option) => option.name;

const AddressMap = () => {
  const { kept, reserve } = useReserve();

  // Only the user's choices are state, and everything else is derived from them and the data
  const [spaceName, setSpaceName] = useState(kept?.space ?? null);
  const [chosenBlock, setChosenBlock] = useState(kept?.block ?? null);
  const [chosenRow, setChosenRow] = useState(kept?.row ?? "auto");
  const [chosenTarget, setChosenTarget] = useState(kept?.target ?? DEFAULT_TARGET);

  const [size, setSize] = useState(null);

  const spaces = useSelector(selectSpaces);
  const subscriptions = useSelector(selectSubscriptions);

  const spaceOptions = useMemo(() => sortBy(spaces, "name"), [spaces]);

  const space = spaces?.find((x) => x.name === spaceName) ?? null;
  const blockOptions = useMemo(() => sortBy(space?.blocks, "name"), [space]);
  const namedBlocks = space?.blocks.filter((x) => x.id === chosenBlock?.id) ?? [];
  // Falls back to the name alone, as the Block may have been resized since it was chosen
  const block = namedBlocks.find((x) => x.cidr === chosenBlock.cidr) ?? namedBlocks[0] ?? null;
  const { block: loadedBlock, networks, loading, error, retry } = useBlockData(block);

  const allocations = useMemo(() => (
    loadedBlock ? listAllocations(loadedBlock, networks) : []
  ), [loadedBlock, networks]);

  const free = useMemo(() => (
    loadedBlock ? listFreeRanges(loadedBlock, allocations) : []
  ), [loadedBlock, allocations]);

  const { mask: blockMask } = block ? toRange((loadedBlock ?? block).cidr) : { mask: 0 };

  const rowOptions = rowMasks(blockMask);
  const row = rowOptions.includes(chosenRow) ? chosenRow : "auto";
  const autoRow = size ? autoRowMask(blockMask, size.height - HEADER_HEIGHT, MIN_ROW_HEIGHT) : null;

  const targetOptions = cidrMasks.filter((opt) => opt.value >= blockMask && opt.value <= SMALLEST_TARGET);
  const target = targetOptions.some((opt) => opt.value === chosenTarget) ? chosenTarget : (targetOptions[0]?.value ?? null);

  const geometry = useMemo(() => (
    loadedBlock && size ?
      mapGeometry(
        loadedBlock,
        row === "auto" ? autoRow : row,
        Math.max(MIN_MAP_WIDTH, size.width - LABEL_WIDTH),
        size.height - HEADER_HEIGHT,
        MIN_ROW_HEIGHT,
        MAX_ROW_HEIGHT
      ) :
      null
  ), [loadedBlock, size, row, autoRow]);

  const totals = useMemo(() => {
    if (!loadedBlock) {
      return null;
    }

    const { start, end, mask } = toRange(loadedBlock.cidr);
    const freeAddresses = free.reduce((sum, range) => sum + range.end - range.start, 0);

    // A network with several prefixes in the Block is still one network
    const resources = new Map(ALLOCATION_KINDS.map(({ kind }) => [kind, new Set()]));

    allocations.forEach(({ kind, resource }) => resources.get(kind).add(resource));

    return {
      share: (end - start - freeAddresses) / (end - start) * 100,
      allocated: formatShare(end - start - freeAddresses, end - start),
      freeAddresses: freeAddresses.toLocaleString(),
      largest: largestFreeCidr(free, mask) ?? "None",
      gaps: free.length.toLocaleString(),
      counts: ALLOCATION_KINDS.map(({ kind, label }) => ({ kind, label, count: resources.get(kind).size })),
      overlaps: allocations.filter((allocation) => allocation.overlaps).length
    };
  }, [loadedBlock, allocations, free]);

  const fits = target !== null ? countFits(free, target) : 0;

  const measure = useCallback((node) => {
    const observer = new ResizeObserver(([entry]) => {
      const { width, height } = entry.contentRect;

      setSize({ width: Math.floor(width), height: Math.floor(height) });
    });

    observer.observe(node);

    return () => {
      observer.disconnect();
    };
  }, []);

  const handleSpaceChange = (event, newName) => {
    setSpaceName(newName);
    setChosenBlock(null);
    setChosenRow("auto");
  };

  const handleBlockChange = (event, newKey) => {
    const option = blockOptions.find((x) => blockKey(x) === newKey);

    setChosenBlock(option ? { id: option.id, cidr: option.cidr } : null);
    setChosenRow("auto");
  };

  const handleReserve = useCallback((cidr) => {
    reserve(block, cidr, { space: spaceName, block: chosenBlock, row: chosenRow, target: chosenTarget });
  }, [reserve, block, spaceName, chosenBlock, chosenRow, chosenTarget]);
  return (
    <Box sx={{ display: "flex", flexDirection: "column", height: "100%", width: "100%" }}>
      <Box sx={{ display: "flex", flexDirection: "row", flexWrap: "wrap", gap: "8px", pt: 2, pb: 2, pr: 3, pl: 3, alignItems: "center", borderBottom: 1, borderColor: "divider" }}>
        <Box sx={{ display: "flex", flexDirection: "row", flexWrap: "wrap", gap: "8px" }}>
          <Autocomplete
            forcePopupIcon={false}
            size="small"
            options={spaceOptions}
            getOptionLabel={byName}
            getOptionKey={byName}
            getOptionValue={byName}
            value={space ? spaceName : null}
            onChange={handleSpaceChange}
            noOptionsText={!spaces ? "Loading..." : "No Spaces"}
            sx={{ width: 300 }}
            renderInput={(params) => (
              <TextField
                {...params}
                label="Space"
                placeholder="Please Select Space..."
                slotProps={{
                  ...params.slotProps,

                  input: {
                    ...params.slotProps.input,
                    endAdornment: (
                      <Fragment>
                        {!spaces ? <CircularProgress color="inherit" size={20} /> : null}
                        {params.slotProps.input.endAdornment}
                      </Fragment>
                    ),
                  }
                }}
              />
            )}
            slots={{
              popper: AutocompleteWidePopper
            }}
          />
          <Autocomplete
            disabled={!space}
            forcePopupIcon={false}
            size="small"
            options={blockOptions}
            getOptionLabel={(option) => `${option.name} (${option.cidr})`}
            getOptionKey={blockKey}
            getOptionValue={blockKey}
            value={block ? blockKey(block) : null}
            onChange={handleBlockChange}
            noOptionsText="No Blocks"
            sx={{ width: 300 }}
            renderInput={(params) => (
              <TextField
                {...params}
                label="Block"
                placeholder="Please Select Block..."
              />
            )}
            slots={{
              popper: AutocompleteWidePopper
            }}
          />
          <FormControl size="small" disabled={!block}>
            <InputLabel id="address-map-row-label">Each Row</InputLabel>
            <Select
              labelId="address-map-row-label"
              label="Each Row"
              value={block ? row : ""}
              onChange={(event) => setChosenRow(event.target.value)}
              sx={{ width: 124 }}
            >
              <MenuItem value="auto">{autoRow !== null && row === "auto" ? `Auto (/${autoRow})` : "Auto"}</MenuItem>
              {rowOptions.map((mask) => (
                <MenuItem key={mask} value={mask}>/{mask}</MenuItem>
              ))}
            </Select>
          </FormControl>
          <FormControl size="small" disabled={!block || target === null}>
            <InputLabel id="address-map-target-label">Target Size</InputLabel>
            <Select
              labelId="address-map-target-label"
              label="Target Size"
              value={block && target !== null ? target : ""}
              onChange={(event) => setChosenTarget(event.target.value)}
              sx={{ width: 104 }}
              MenuProps={{
                slotProps: {
                  paper: {
                    style: {
                      maxHeight: 36 * 10,
                    }
                  },
                },
              }}
            >
              {targetOptions.map((opt) => (
                <MenuItem key={opt.value} value={opt.value}>{opt.name}</MenuItem>
              ))}
            </Select>
          </FormControl>
        </Box>
        {loadedBlock && target !== null && (
          <Typography variant="body2" sx={{ ml: 4, color: "text.secondary", whiteSpace: "nowrap" }}>
            {fits ?
              <Fragment>
                <Box component="span" sx={{ fontWeight: 700, color: "success.main" }}>{fits.toLocaleString()}</Box>
                {` free /${target} ${fits === 1 ? "range" : "ranges"}`}
              </Fragment> :
              `No free /${target} ranges`
            }
          </Typography>
        )}
      </Box>
      <Box sx={{ height: 4, flexShrink: 0 }}>
        {loading && loadedBlock && <LinearProgress aria-label="Updating the map" />}
      </Box>
      {error && (
        <Alert
          severity={loadedBlock ? "warning" : "error"}
          action={<Button color="inherit" size="small" loading={loading} onClick={retry}>Retry</Button>}
          sx={{ mx: 3, mt: 1.5 }}
        >
          {loadedBlock ?
            "This map may be out of date, so reserving a range is unavailable. " :
            "This Block couldn't be loaded. "
          }
          {error.message}
        </Alert>
      )}
      {!block && (
        <Box sx={{ flexGrow: 1, display: "flex", alignItems: "center", justifyContent: "center" }}>
          <Typography variant="overline">Please Select a Space & Block</Typography>
        </Box>
      )}
      {block && !loadedBlock && !error && (
        <Box sx={{ flexGrow: 1, display: "flex", alignItems: "center", justifyContent: "center" }}>
          <CircularProgress aria-label="Loading the map" />
        </Box>
      )}
      {loadedBlock && (
        <Fragment>
          <Box sx={{ display: "flex", flexWrap: "wrap", columnGap: 4, rowGap: 1, px: 3, pt: 1.5, pb: 1.5 }}>
            <Box sx={{ minWidth: 120 }}>
              <Total
                label="Allocated"
                value={totals.allocated}
                info="Address space that can't be reserved: associated networks, External Networks and pending Reservations. Utilization, shown elsewhere, doesn't include pending Reservations."
              />
              <LinearProgress
                aria-hidden
                variant="determinate"
                value={totals.share}
                sx={{ borderRadius: 1 }}
              />
            </Box>
            <Total label="Free Addresses" value={totals.freeAddresses} />
            <Total label="Largest Free Range" value={totals.largest} />
            <Total label="Separate Gaps" value={totals.gaps} />
            <Key>
              {totals.counts.map(({ kind, label, count }) => (
                <div key={kind} data-empty={count === 0 || undefined}>
                  <i data-kind={kind} />
                  {label}
                  <Box component="span" sx={count ? { color: "text.primary", fontWeight: 500 } : null}>{count.toLocaleString()}</Box>
                </div>
              ))}
              {totals.overlaps > 0 && (
                <div>
                  <Box component="i" sx={{ border: "2px solid", borderColor: "error.main", borderRadius: 1 }} />
                  Overlapping
                  <Box component="span" sx={{ color: "text.primary", fontWeight: 500 }}>{totals.overlaps.toLocaleString()}</Box>
                </div>
              )}
            </Key>
          </Box>
          <Box ref={measure} sx={{ flexGrow: 1, minHeight: 0, overflow: "auto", scrollbarGutter: "stable", pl: 3, pr: 1, mb: 1.5 }}>
            {geometry && (
              <AddressMapGrid
                key={block.id}
                geometry={geometry}
                allocations={allocations}
                free={free}
                targetMask={target}
                canReserve={!error}
                subscriptions={subscriptions}
                onReserve={handleReserve}
              />
            )}
          </Box>
        </Fragment>
      )}
    </Box>
  );
};

export default AddressMap;
