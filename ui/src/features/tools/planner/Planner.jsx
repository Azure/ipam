import { Fragment, memo, useEffect, useMemo, useState } from "react";
import { useSelector } from "react-redux";
import { alpha, getOverlayAlpha, styled } from "@mui/material/styles";

import { find,isEqual, orderBy } from "lodash-es";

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
  isSubnetOverlap,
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

const Planner = () => {
  const [vNetData, setVNetData] = useState(null);

  const [vNetInput, setVNetInput] = useState('');
  const [maskInput, setMaskInput] = useState('');

  const [selectedVNet, setSelectedVNet] = useState(null);
  const [selectedPrefix, setSelectedPrefix] = useState('');
  const [selectedMask, setSelectedMask] = useState(null);
  const [exclusions, setExclusions] = useState([]);

  const [vNetOptions, setVNetOptions] = useState([]);
  const [prefixOptions, setPrefixOptions] = useState(null);
  const [maskOptions, setMaskOptions] = useState([]);

  const [showAll, setShowAll] = useState(false);

  const blocks = useSelector(selectBlocks);
  const vNets = useSelector(selectUpdatedVNets);

  useEffect(() => {
    if (vNets) {
      if (showAll) {
        setVNetData(vNets);
      } else {
        // Don't process if blocks haven't loaded yet
        if (!blocks) {
          setVNetData(null);
          return;
        }

        const data = vNets.reduce((vAcc, vCurr) => {
          if (vCurr['parentContainers']?.length) {
            vCurr['parentContainers'].forEach((container) => {
              const block = blocks.find((block) => block.name === container.block && block['parentSpace'] === container.space);

              // Guard against block not being found
              if (!block) {
                console.warn(`Block not found: ${container.block} in space ${container.space} for VNet ${vCurr.name}`);
                return;
              }

              const blockPrefixes = vCurr.prefixes.reduce((bAcc, bCurr) => {
                if (isSubnetOverlap(bCurr, [block.cidr])) {
                  bAcc.push(bCurr);
                }

                return bAcc;
              }, []);

              // A vNet with no address space in the Block, such as one whose address space changed after it
              // was associated, has nothing to plan there
              if (!blockPrefixes.length) {
                return;
              }

              const temp = {
                ...vCurr,
                parentSpace: container.space,
                parentBlock: container.block,
                prefixes: blockPrefixes
              };

              vAcc.push(temp)
            });
          } else {
            const temp = {
              ...vCurr,
              parentSpace: null,
              parentBlock: null
            }

            vAcc.push(temp)
          }

          return vAcc;
        }, []);

        setVNetData(data);
      }
    } else {
      setVNetData(null);
    }
  }, [blocks, vNets, showAll]);

  useEffect(() => {
    if(!find(vNetData, selectedVNet)) {
      setSelectedVNet(null);
      setVNetInput('');
    }
  }, [vNetData, selectedVNet]);

  useEffect(() => {
    setSelectedVNet(null);
    setVNetInput('');
  }, [showAll]);

  useEffect(() => {
    if(vNetData) {
      showAll
      ? setVNetOptions(orderBy(vNetData, ['subscriptionName', 'name'], ['asc', 'asc']))
      : setVNetOptions(orderBy(vNetData.filter(v => v.parentSpace !== null), ['parentSpace', 'parentBlock', 'name'], ['asc', 'asc', 'asc']));
    } else {
      setVNetOptions([]);
    }
  }, [showAll, vNetData]);

  useEffect(() => {
    // A vNet without address space has no prefix or mask to offer, so it's treated as no selection
    if (selectedVNet?.prefixes?.length) {
      let exclusions = selectedVNet.subnets.map((sub) => sub.prefix);
      let currentMask = getCidrMask(selectedVNet.prefixes[0]);
      let availableMasks = cidrMasks.filter((opt) => opt.value > currentMask && opt.value <= currentMask + 10);

      setExclusions(exclusions);
      setPrefixOptions(selectedVNet.prefixes);
      setSelectedPrefix(selectedVNet.prefixes[0]);
      setMaskOptions(availableMasks);
      setSelectedMask(availableMasks[0]);
    } else {
      setExclusions([]);
      setPrefixOptions(null);
      setSelectedPrefix("");
      setSelectedMask(null);
      setMaskInput("");
      setMaskOptions([]);
    }
  }, [selectedVNet]);

  useEffect(() => {
    if (selectedPrefix) {
      let currentMask = getCidrMask(selectedPrefix);
      let availableMasks = cidrMasks.filter((opt) => opt.value > currentMask && opt.value <= currentMask + 10);

      setMaskOptions(availableMasks);
      setSelectedMask(availableMasks[0]);
    } else {
      setSelectedMask(null);
      setMaskInput("");
      setMaskOptions([]);
    }
  }, [selectedPrefix]);

  const subnetData = useMemo(() => (
    (selectedVNet && selectedPrefix && selectedMask)
      ? availableSubnets(selectedPrefix, selectedMask.value, exclusions)
      : null
  ), [selectedVNet, selectedPrefix, selectedMask, exclusions]);

  const handleShowAll = (event, newFilter) => {
    if (newFilter !== null) {
      setShowAll(newFilter);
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
            inputValue={vNetInput}
            onInputChange={(event, newInputValue) => setVNetInput(newInputValue)}
            value={selectedVNet}
            onChange={(event, newValue) => setSelectedVNet(newValue)}
            isOptionEqualToValue={(option, value) => isEqual(option, value)}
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
                <Box sx={{ top: '-8px', padding: '4px 10px', whiteSpace: 'nowrap' }}>{params.group}</Box>
                <ul style={{ padding: 0 }}>{params.children}</ul>
              </li>
            )}
            renderOption={(props, option) => {
              // MUI passes a key built from the option's label, which would override our own once spread
              const { key, ...optionProps } = props;

              return (
                <li key={option.id} {...optionProps}>
                  {option.name}
                </li>
              );
            }}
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
              value={selectedPrefix}
              label="Address Space"
              onChange={(event) => setSelectedPrefix(event.target.value)}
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
            disabled={selectedPrefix === ''}
            id="cidr-mask-max"
            size="small"
            options={maskOptions}
            getOptionLabel={(option) => option.name}
            inputValue={maskInput}
            onInputChange={(event, newInputValue) => setMaskInput(newInputValue)}
            value={selectedMask}
            onChange={(event, newValue) => setSelectedMask(newValue)}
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
