import { Fragment, memo, useMemo, useState } from "react";
import { useSelector } from "react-redux";
import { alpha, getOverlayAlpha, styled } from "@mui/material/styles";

import { orderBy } from "lodash-es";

import {
  Box,
  TextField,
  FormControl,
  InputLabel,
  Select,
  MenuItem,
  Tooltip,
  Autocomplete,
  ToggleButton,
  ToggleButtonGroup,
  Typography,
  CircularProgress
} from "@mui/material";

import {
  FilterList as FilterListIcon,
  FilterListOff as FilterListOffIcon
} from "@mui/icons-material";

import AutocompleteWidePopper from "@/components/AutocompleteWidePopper";

import {
  selectBlocks,
  selectUpdatedVNets
} from "@/app/slices/ipamSlice";

import {
  availableSubnets,
  isSubnetOf,
  cidrMasks,
  getCidrMask
} from "@/utils/ip";

// Wide enough to fit the longest possible CIDR (255.255.255.255/32) plus padding.
// Kept in px to stay in sync with the px-based font clamp on each tile, which does not
// scale with the browser's root font size.
const TILE_MIN_WIDTH = '160px';

// A split can show 2,047 tiles, so each is a plain div styled from here rather than its own
// styled Paper. The tiles keep the look of an elevation 1 Paper, including its dark mode overlay.
const TileGrid = styled(Box)(({ theme }) => ({
  display: 'grid',
  gridTemplateColumns: `repeat(auto-fill, minmax(min(100%, ${TILE_MIN_WIDTH}), 1fr))`,
  gap: theme.spacing(2),
  '& > div': {
    padding: theme.spacing(1, 1.5),
    textAlign: 'center',
    color: theme.palette.text.secondary,
    fontSize: 'clamp(12px, 0.9vw, 14px)',
    whiteSpace: 'nowrap',
    textOverflow: 'ellipsis',
    overflow: 'hidden',
    borderRadius: theme.shape.borderRadius,
    boxShadow: theme.shadows[1],
    backgroundColor: 'lawngreen',
    ...theme.applyStyles('dark', {
      backgroundColor: 'darkgreen',
      backgroundImage: `linear-gradient(${alpha('#fff', getOverlayAlpha(1))}, ${alpha('#fff', getOverlayAlpha(1))})`
    })
  },
  '& > div[data-overlap]': {
    backgroundColor: 'orangered',
    ...theme.applyStyles('dark', {
      backgroundColor: 'darkred'
    })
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

// Only re-renders when the subnets change, so typing in the fields above doesn't redraw every tile
const SubnetTiles = memo(function SubnetTiles({ subnets }) {
  const groups = new Map();

  for (const subnet of subnets) {
    if (!groups.has(subnet.mask)) {
      groups.set(subnet.mask, []);
    }

    groups.get(subnet.mask).push(subnet);
  }

  return [...groups].map(([mask, items]) => (
    <Fragment key={`fragment-${mask}`}>
      <Separator name={mask} total={items.length} used={items.filter((x) => x.overlap).length} />
      <TileGrid>
        {items.map((item) => (
          <div key={item.cidr} data-overlap={item.overlap || undefined}>
            {item.cidr}
          </div>
        ))}
      </TileGrid>
    </Fragment>
  ));
});

// Identifies a network in the list, which names alone can't, as they repeat across subscriptions. In the
// Space and Block view, a network associated with several Blocks is listed once for each, so the Space and
// Block are part of its key.
const vNetKey = (vNet) => `${vNet.id}|${vNet.parentSpace ?? ''}|${vNet.parentBlock ?? ''}`;

const maskValue = (mask) => mask.value;

// The masks worth offering for a CIDR, from one bit smaller down to ten
const masksBelow = (cidr) => {
  const mask = getCidrMask(cidr);

  return cidrMasks.filter((opt) => opt.value > mask && opt.value <= mask + 10);
};

const Planner = () => {
  const [showAll, setShowAll] = useState(false);

  // Only the user's choices are state. Everything else is derived from them and the data while rendering,
  // so it can never fall out of step. A prefix or mask that isn't (or is no longer) on offer falls back to
  // the first one, and undefined means the user hasn't chosen a mask, while null means they cleared it.
  const [selectedKey, setSelectedKey] = useState(null);
  const [selectedPrefix, setSelectedPrefix] = useState(null);
  const [selectedMask, setSelectedMask] = useState(undefined);

  const blocks = useSelector(selectBlocks);
  const vNets = useSelector(selectUpdatedVNets);

  // Every network, or in the Space and Block view, one entry for each Block a network is associated with,
  // holding only its address space in that Block
  const vNetData = useMemo(() => {
    if (!vNets) {
      return null;
    }

    if (showAll) {
      return vNets;
    }

    // Don't process if blocks haven't loaded yet
    if (!blocks) {
      return null;
    }

    return vNets.reduce((vAcc, vCurr) => {
      if (vCurr['parentContainers']?.length) {
        vCurr['parentContainers'].forEach((container) => {
          const block = blocks.find((block) => block.name === container.block && block['parentSpace'] === container.space);

          // Guard against block not being found
          if (!block) {
            console.warn(`Block not found: ${container.block} in space ${container.space} for VNet ${vCurr.name}`);
            return;
          }

          // As the engine does, only count address space that lies wholly inside the Block
          const blockPrefixes = vCurr.prefixes.reduce((bAcc, bCurr) => {
            if (isSubnetOf(bCurr, block.cidr)) {
              bAcc.push(bCurr);
            }

            return bAcc;
          }, []);

          // A vNet with no address space in the Block, such as one whose address space changed after it
          // was associated, has nothing to plan there
          if (!blockPrefixes.length) {
            return;
          }

          vAcc.push({
            ...vCurr,
            parentSpace: container.space,
            parentBlock: container.block,
            prefixes: blockPrefixes
          });
        });
      } else {
        vAcc.push({
          ...vCurr,
          parentSpace: null,
          parentBlock: null
        });
      }

      return vAcc;
    }, []);
  }, [blocks, vNets, showAll]);

  const vNetOptions = useMemo(() => {
    if (!vNetData) {
      return [];
    }

    return showAll
      ? orderBy(vNetData, ['subscriptionName', 'name'], ['asc', 'asc'])
      : orderBy(vNetData.filter(v => v.parentSpace !== null), ['parentSpace', 'parentBlock', 'name'], ['asc', 'asc', 'asc']);
  }, [showAll, vNetData]);

  // Kept by key, the selection follows the network through each refresh of the data, and clears if it's gone
  const selectedVNet = vNetOptions.find((v) => vNetKey(v) === selectedKey) ?? null;

  // A vNet without address space has no prefix or mask to offer, so it's treated as no selection
  const prefixOptions = selectedVNet?.prefixes?.length ? selectedVNet.prefixes : null;
  const prefix = prefixOptions?.includes(selectedPrefix) ? selectedPrefix : (prefixOptions?.[0] ?? '');

  const maskOptions = useMemo(() => (prefix ? masksBelow(prefix) : []), [prefix]);
  const mask = selectedMask === null
    ? null
    : (maskOptions.find((opt) => opt.value === selectedMask) ?? maskOptions[0] ?? null);

  const exclusions = useMemo(() => (
    prefixOptions ? selectedVNet.subnets.map((sub) => sub.prefix) : []
  ), [selectedVNet, prefixOptions]);

  const subnetData = useMemo(() => (
    (prefix && mask) ? availableSubnets(prefix, mask.value, exclusions) : null
  ), [prefix, mask, exclusions]);

  // Choosing a network, or a prefix, starts the choices that depend on it from their defaults
  const handleVNetChange = (event, newKey) => {
    setSelectedKey(newKey);
    setSelectedPrefix(null);
    setSelectedMask(undefined);
  };

  const handlePrefixChange = (event) => {
    setSelectedPrefix(event.target.value);
    setSelectedMask(undefined);
  };

  const handleMaskChange = (event, newMask) => {
    setSelectedMask(newMask);
  };

  const handleShowAll = (event, newFilter) => {
    if (newFilter !== null) {
      setShowAll(newFilter);
      handleVNetChange(event, null);
    }
  };

  return (
    <Box sx={{ display: 'flex', flexDirection: 'column', height: '100%', width: '100%'}}>
      <Box sx={{ display: 'flex', flexDirection: 'row', gap: '8px', pt: 2, pb: 2, pr: 3, pl: 3, alignItems: 'center', borderBottom: 1, borderColor: 'divider' }}>
        <Box sx={{ display: 'flex', flexDirection: 'row', gap: '8px' }}>
          <Autocomplete
            forcePopupIcon={false}
            size="small"
            options={vNetOptions}
            groupBy={(option) => showAll ? option.subscriptionName : `${option.parentSpace} ➜ ${option.parentBlock}`}
            getOptionLabel={(option) => option.name}
            getOptionKey={vNetKey}
            getOptionValue={vNetKey}
            value={selectedVNet ? selectedKey : null}
            onChange={handleVNetChange}
            sx={{ width: 300 }}
            renderInput={(params) => (
              <TextField
                {...params}
                label="Virtual Network"
                placeholder={showAll ? "By Subscription" : "By Space ➜ Block"}
                slotProps={{
                  ...params.slotProps,

                  input: {
                    ...params.slotProps.input,
                    endAdornment: (
                      <Fragment>
                        {!vNetData ? <CircularProgress color="inherit" size={20} /> : null}
                        {params.slotProps.input.endAdornment}
                      </Fragment>
                    ),
                  }
                }}
              />
            )}
            renderGroup={(params) => (
              <li key={params.group}>
                <Box sx={{ top: '-8px', padding: '4px 10px' }}>{params.group}</Box>
                <ul style={{ padding: 0 }}>{params.children}</ul>
              </li>
            )}
            slots={{
              popper: AutocompleteWidePopper
            }}
          />
          <FormControl size="small">
            <InputLabel
              disabled={!prefixOptions}
              id="prefix-select-label"
            >
              Address Space
            </InputLabel>
            <Select
              disabled={!prefixOptions}
              labelId="prefix-select-label"
              id="vnet-select"
              value={prefix}
              label="Address Space"
              onChange={handlePrefixChange}
              sx={{ width: '22ch' }}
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
              {prefixOptions ?
                prefixOptions.map((opt) => (
                  <MenuItem
                    key={opt}
                    value={opt}
                  >
                    {opt}
                  </MenuItem>
                )) : null
              }
            </Select>
          </FormControl>
          <Autocomplete
            forcePopupIcon={false}
            disabled={!prefix}
            id="cidr-mask-max"
            size="small"
            options={maskOptions}
            getOptionLabel={(option) => option.name}
            getOptionValue={maskValue}
            value={mask?.value ?? null}
            onChange={handleMaskChange}
            sx={{ width: '5ch' }}
            renderInput={(params) => (
              <TextField
                {...params}
                label="Mask"
                placeholder="Mask"
              />
            )}
          />
        </Box>
        <Box sx={{ display: 'flex', flexDirection: 'row', gap: '8px', marginLeft: 'auto' }}>
          <ToggleButtonGroup
            size="small"
            color="primary"
            value={showAll}
            exclusive
            onChange={handleShowAll}
          >
            <ToggleButton value={false} aria-label="list">
              <Tooltip title="Filter Networks">
                <FilterListIcon />
              </Tooltip>
            </ToggleButton>
            <ToggleButton value={true} aria-label="module">
              <Tooltip title="All Networks">
                <FilterListOffIcon />
              </Tooltip>
            </ToggleButton>
          </ToggleButtonGroup>
        </Box>
      </Box>
      <Box sx={{ flexGrow: 1, pb: 3, pr: 3, pl: 3, overflowY: 'auto', overflowX: 'hidden' }}>
        {subnetData && <SubnetTiles subnets={subnetData} />}
      </Box>
    </Box>
  );
}

export default Planner;
