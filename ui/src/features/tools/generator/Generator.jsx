import { Fragment, useId, useMemo, useState } from "react";
import { useSelector } from "react-redux";

import { useSnackbar } from "notistack";

import { sortBy } from "lodash-es";

import {
  Box,
  Button,
  TextField,
  Menu,
  MenuItem,
  ListItemText,
  ListItemIcon,
  Switch,
  IconButton,
  Tooltip,
  SvgIcon,
  Autocomplete,
  FormGroup,
  FormControlLabel,
  ToggleButton,
  ToggleButtonGroup,
  Typography,
  CircularProgress
} from "@mui/material";

import {
  MenuOpenOutlined,
  ContentCopyOutlined,
  PieChartOutlined
} from "@mui/icons-material";

import AutocompleteWidePopper from "@/components/AutocompleteWidePopper";

import {
  selectSubscriptions,
  selectSpaces,
  selectVNets
} from "@/app/slices/ipamSlice";

import {
  fetchNextAvailableVNet,
  fetchNextAvailableSubnet
} from "@/api/ipamAPI";

import VNet from "@/img/VNet";
import Subnet from "@/img/Subnet";

import {
  cidrMasks,
  getCidrMask
} from "@/utils/ip";

import useReserve from "../useReserve";

const optionId = (option) => option.id;
const optionName = (option) => option.name;
const optionValue = (option) => option.value;
const optionSubscriptionId = (option) => option.subscriptionId;

// Names can repeat across subscriptions, so each is listed with its ID
const renderSubscription = ({ key, ...props }, option) => (
  <li key={key} {...props}>{option.name} ({option.subscriptionId})</li>
);

const Generator = () => {
  const { enqueueSnackbar } = useSnackbar();

  const { kept, reserve } = useReserve();

  const subscriptions = useSelector(selectSubscriptions);
  const spaces = useSelector(selectSpaces);
  const vNets = useSelector(selectVNets);

  // Whether to find a subnet in a virtual network, rather than a virtual network in a Block
  const [showSubnets, setShowSubnets] = useState(false);

  // Only the user's choices are state, and everything else is derived from them and the data. The parent is a
  // Space or a subscription, and the target is a Block or a virtual network in it. For the mask, undefined means
  // the user hasn't chosen one, while null means they cleared it.
  const [parentKey, setParentKey] = useState(kept?.space ?? null);
  const [targetId, setTargetId] = useState(kept?.block ?? null);
  const [chosenMask, setChosenMask] = useState(kept?.mask);
  const [reverseSearch, setReverseSearch] = useState(kept?.reverseSearch ?? false);
  const [smallestCIDR, setSmallestCIDR] = useState(kept?.smallestCIDR ?? false);

  const [found, setFound] = useState(null);
  const [sending, setSending] = useState(false);
  const [anchorEl, setAnchorEl] = useState(null);

  const menuButtonId = useId();
  const menuId = useId();

  const parents = showSubnets ? subscriptions : spaces;
  const getParentKey = showSubnets ? optionSubscriptionId : optionName;
  const parentOptions = useMemo(() => sortBy(parents, 'name'), [parents]);
  const parent = parentOptions.find((x) => getParentKey(x) === parentKey) ?? null;

  const targetOptions = useMemo(() => {
    if (!parent) {
      return [];
    }

    return sortBy(showSubnets ? vNets?.filter((x) => x.subscriptionId === parent.subscriptionId) : parent.blocks, 'name');
  }, [showSubnets, parent, vNets]);
  const target = targetOptions.find((x) => x.id === targetId) ?? null;

  const cidrs = target ? (showSubnets ? target.prefixes : [target.cidr]) : [];

  // From the size of the Block, or of the network's largest prefix, down to the smallest subnet Azure supports
  const largest = Math.min(...cidrs.map((cidr) => getCidrMask(cidr)));
  const maskOptions = cidrMasks.filter((opt) => opt.value >= largest && opt.value <= 29);

  const mask = chosenMask === null
    ? null
    : (maskOptions.find((opt) => opt.value === chosenMask) ?? maskOptions[0])?.value ?? null;

  // Identifies what a range was found for, so it's never shown for anything else, even if it arrives late
  const search = JSON.stringify([target?.id, cidrs, mask, reverseSearch, smallestCIDR]);

  // Cleared, rather than hidden, or choosing the same options again would show a range that may since be taken
  if (found && found.search !== search) {
    setFound(null);
  }

  const nextAvailable = found?.search === search ? found.cidr : null;

  // Closed for good, rather than hidden, or the menu would come back with the next range
  if (anchorEl && !nextAvailable) {
    setAnchorEl(null);
  }

  const open = Boolean(anchorEl);

  // Each choice starts the ones that depend on it from their defaults
  const handleTargetChange = (event, newId) => {
    setTargetId(newId);
    setChosenMask(undefined);
  };

  const handleParentChange = (event, newKey) => {
    setParentKey(newKey);
    handleTargetChange(event, null);
  };

  const handleViewChange = (event, newView) => {
    // Null when the view that's already showing is selected
    if (newView !== null) {
      setShowSubnets(newView);
      handleParentChange(event, null);
      setReverseSearch(false);
      setSmallestCIDR(false);
    }
  };

  const handleReserve = () => {
    reserve(target, nextAvailable, {
      space: parentKey,
      block: targetId,
      mask: chosenMask,
      reverseSearch,
      smallestCIDR
    });
  };

  const handleClose = () => {
    setAnchorEl(null);
  };

  const handleCopy = async () => {
    handleClose();

    try {
      await navigator.clipboard.writeText(nextAvailable);
      enqueueSnackbar("Network copied to clipboard!", { variant: "success" });
    } catch (e) {
      console.log("ERROR COPYING RANGE");
      console.log(e);
      enqueueSnackbar("Unable to copy the range to the clipboard", { variant: "error" });
    }
  };

  const handleGenerate = async () => {
    setSending(true);
    setFound(null);

    const options = { size: mask, reverseSearch, smallestCidr: smallestCIDR };

    try {
      const { cidr } = showSubnets ?
        await fetchNextAvailableSubnet({ vnetId: target.id, ...options }) :
        await fetchNextAvailableVNet({ space: parent.name, blocks: [target.name], ...options });

      setFound({ search, cidr });
    } catch (e) {
      console.log("ERROR");
      console.log("------------------");
      console.log(e);
      console.log("------------------");
      enqueueSnackbar(e.message, { variant: "error" });
    } finally {
      setSending(false);
    }
  };

  return (
    <Box sx={{ display: 'flex', flexDirection: 'column', height: '100%', width: '100%'}}>
      <Box sx={{ display: 'flex', flexDirection: 'row', gap: '8px', pt: 2, pb: 2, pr: 3, pl: 3, alignItems: 'center', borderBottom: 1, borderColor: 'divider' }}>
        <Box sx={{ display: 'flex', flexDirection: 'row', gap: '8px' }}>
          <Autocomplete
            // Keyed by view, here and below, so text typed in one isn't left in the other
            key={showSubnets ? "subscription" : "space"}
            forcePopupIcon={false}
            size="small"
            options={parentOptions}
            getOptionLabel={optionName}
            getOptionKey={getParentKey}
            getOptionValue={getParentKey}
            value={parent ? parentKey : null}
            onChange={handleParentChange}
            noOptionsText={ !parents ? "Loading..." : (showSubnets ? "No Subscriptions" : "No Spaces") }
            sx={{ width: 300 }}
            renderInput={(params) => (
              <TextField
                {...params}
                label={ showSubnets ? "Subscription" : "Space" }
                placeholder={ `Please Select ${showSubnets ? "Subscription" : "Space"}...` }
                slotProps={{
                  ...params.slotProps,

                  input: {
                    ...params.slotProps.input,
                    endAdornment: (
                      <Fragment>
                        {!parents ? <CircularProgress color="inherit" size={20} /> : null}
                        {params.slotProps.input.endAdornment}
                      </Fragment>
                    ),
                  }
                }}
              />
            )}
            renderOption={showSubnets ? renderSubscription : undefined}
            slots={{
              popper: AutocompleteWidePopper
            }}
          />
          <Autocomplete
            key={showSubnets ? "network" : "block"}
            disabled={!parent}
            forcePopupIcon={false}
            size="small"
            options={targetOptions}
            getOptionLabel={optionName}
            getOptionKey={optionId}
            getOptionValue={optionId}
            value={target ? targetId : null}
            onChange={handleTargetChange}
            sx={{ width: 300 }}
            renderInput={(params) => (
              <TextField
                {...params}
                label={ showSubnets ? "Network" : "Block" }
                placeholder={ `Please Select ${showSubnets ? "Network" : "Block"}...` }
              />
            )}
            slots={{
              popper: AutocompleteWidePopper
            }}
          />
          <Tooltip title={cidrs.length ? cidrs.map((cidr) => <div key={cidr}>{cidr}</div>) : ""}>
            <TextField
              disabled
              size="small"
              id="block-cidr-read-only"
              label={ showSubnets ? "Prefix" : "Network" }
              value={cidrs.join(", ")}
              variant="outlined"
              sx={{
                width: '11ch',
                '& .MuiInputBase-input': {
                  overflow: 'hidden',
                  textOverflow: 'ellipsis'
                }
              }}
            />
          </Tooltip>
        </Box>
        <Box sx={{ display: 'flex', flexDirection: 'row', gap: '8px', marginLeft: 'auto' }}>
          <ToggleButtonGroup
            size="small"
            color="primary"
            value={showSubnets}
            exclusive
            onChange={handleViewChange}
          >
            <ToggleButton value={false} aria-label="Virtual Network">
              <Tooltip title="Virtual Network">
                <SvgIcon>
                  <VNet />
                </SvgIcon>
              </Tooltip>
            </ToggleButton>
            <ToggleButton value={true} aria-label="Subnet">
              <Tooltip title="Subnet">
                <SvgIcon>
                  <Subnet />
                </SvgIcon>
              </Tooltip>
            </ToggleButton>
          </ToggleButtonGroup>
        </Box>
      </Box>
      <Box
        sx={{
          display: 'flex',
          flexDirection: 'column',
          height: '100%',
          width: '100%',
          alignItems: 'center',
          justifyContent: 'center'
        }}
      >
        <Box
          sx={{
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            justifyContent: 'center',
            border: 1, borderColor: 'divider'
          }}
        >
          <Box
            sx={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              height: '100%',
              width: '100%',
              borderBottom: 1, borderColor: 'divider'
            }}
          >
            <Typography variant="h5" sx={{ p: 2 }}>
              Next Available { showSubnets ? "Subnet" : "Virtual Network" }
            </Typography>
          </Box>
          <Box
            sx={{
              p: 3,
              display: 'flex',
              flexDirection: 'row',
              gap: '24px',
            }}
          >
            <Box
              sx={{
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'center',
                justifyContent: 'center'
              }}
            >
              <Typography variant="button">
                Options
              </Typography>
              <Box
                sx={{
                  p: 2,
                  display: 'flex',
                  flexDirection: 'column',
                  alignItems: 'flex-start',
                  justifyContent: 'center',
                  height: '160px',
                  width: '250px',
                  gap: '16px',
                  border: 1, borderColor: 'divider'
                }}
              >
                <Autocomplete
                  forcePopupIcon={false}
                  disabled={!target}
                  id="cidr-mask-max"
                  size="small"
                  options={maskOptions}
                  getOptionLabel={optionName}
                  getOptionValue={optionValue}
                  value={mask}
                  onChange={(event, newMask) => setChosenMask(newMask)}
                  sx={{ width: '5ch' }}
                  renderInput={(params) => (
                    <TextField
                      {...params}
                      label="Mask"
                      placeholder="Mask"
                    />
                  )}
                  slotProps={{
                    listbox: {
                      style: {
                        maxHeight: "15rem"
                      }
                    }
                  }}
                />
                <Box
                  sx={{
                    display: 'flex',
                    flexDirection: 'column'
                  }}
                >
                  <FormGroup
                    sx={{
                      pl: 1
                    }}
                  >
                    <FormControlLabel
                      control={
                        <Switch
                          size='small'
                          checked={reverseSearch}
                          onChange={() => setReverseSearch(prev => !prev)}
                        />
                      }
                      label="Reverse Search"
                      sx={{ pb: 1 }}
                    />
                    <FormControlLabel
                      control={
                        <Switch
                          size='small'
                          checked={smallestCIDR}
                          onChange={() => setSmallestCIDR(prev => !prev)}
                        />
                      }
                      label="Smallest CIDR"
                    />
                  </FormGroup>
                </Box>
              </Box>
            </Box>
            <Box
              sx={{
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'center',
                justifyContent: 'center'
              }}
            >
              <Typography variant="button">
                Output
              </Typography>
              <Box
                sx={{
                  p: 2,
                  display: 'flex',
                  flexDirection: 'column',
                  alignItems: 'center',
                  justifyContent: 'center',
                  height: '160px',
                  width: '250px',
                  gap: '16px',
                  border: 1, borderColor: 'divider'
                }}
              >
                <Menu
                  anchorEl={anchorEl}
                  open={open}
                  onClose={handleClose}
                  anchorOrigin={{
                    vertical: 'bottom',
                    horizontal: 'center',
                  }}
                  transformOrigin={{
                    vertical: 'top',
                    horizontal: 'left',
                  }}
                  slotProps={{
                    list: {
                      id: menuId,
                      'aria-labelledby': menuButtonId,
                    }
                  }}
                >
                  <MenuItem onClick={handleCopy}>
                    <ListItemIcon>
                      <ContentCopyOutlined fontSize="small" />
                    </ListItemIcon>
                    <ListItemText>Copy</ListItemText>
                  </MenuItem>
                  {
                    !showSubnets &&
                    <MenuItem onClick={handleReserve}>
                      <ListItemIcon>
                        <PieChartOutlined fontSize="small" />
                      </ListItemIcon>
                      <ListItemText>Reservation</ListItemText>
                    </MenuItem>
                  }
                </Menu>
                <TextField
                  disabled={ !nextAvailable }
                  size="small"
                  id="next-available-vnet"
                  label="Next Available"
                  value={ nextAvailable || "" }
                  variant="outlined"
                  sx={{
                    width: '13ch',
                    '& .MuiOutlinedInput-root': {
                      paddingRight: 'unset',
                    }
                  }}
                  slotProps={{
                    input: {
                      endAdornment:
                        <IconButton
                          id={menuButtonId}
                          aria-label="Actions"
                          aria-haspopup="menu"
                          aria-expanded={open}
                          aria-controls={open ? menuId : undefined}
                          disabled={ !nextAvailable }
                          disableRipple
                          onClick={(event) => setAnchorEl(event.currentTarget)}
                        >
                          <MenuOpenOutlined />
                        </IconButton>
                    }
                  }}
                />
                <Button
                  disabled={!target || mask === null}
                  variant="contained"
                  loading={sending}
                  onClick={handleGenerate}
                >
                  Generate
                </Button>
              </Box>
            </Box>
          </Box>
        </Box>
      </Box>
    </Box>
  );
}

export default Generator;
