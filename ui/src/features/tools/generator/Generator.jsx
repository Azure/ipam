import { Fragment, useEffect, useState } from "react";
import { useSelector } from "react-redux";

import { useSnackbar } from "notistack";

import { isEqual, sortBy, pick } from "lodash-es";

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
  selectUpdatedVNets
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

const Generator = () => {
  const { enqueueSnackbar } = useSnackbar();

  const { kept, reserve } = useReserve();

  const subscriptions = useSelector(selectSubscriptions);
  const spaces = useSelector(selectSpaces);
  const vNets = useSelector(selectUpdatedVNets);

  const [networks, setNetworks] = useState(null);

  const [spaceInput, setSpaceInput] = useState('');
  const [blockInput, setBlockInput] = useState('');

  const [subscriptionInput, setSubscriptionInput] = useState('');
  const [networkInput, setNetworkInput] = useState('');

  const [maskInput, setMaskInput] = useState('');

  // Only the choice of Space, Block and mask is state, so they follow each refresh of the data. For the mask,
  // undefined means the user hasn't chosen one, while null means they cleared it.
  const [spaceName, setSpaceName] = useState(kept?.space ?? null);
  const [blockId, setBlockId] = useState(kept?.block ?? null);
  const [chosenMask, setChosenMask] = useState(kept?.mask);

  const [selectedSubscription, setSelectedSubscription] = useState(null);
  const [selectedNetwork, setSelectedNetwork] = useState(null);

  const [reverseSearch, setReverseSearch] = useState(kept?.reverseSearch ?? false);
  const [smallestCIDR, setSmallestCIDR] = useState(kept?.smallestCIDR ?? false);

  const [found, setFound] = useState(null);

  const [showSubnets, setShowSubnets] = useState(false);

  const [sending, setSending] = useState(false);

  const [anchorEl, setAnchorEl] = useState(null);

  const selectedSpace = spaces?.find((x) => x.name === spaceName) ?? null;
  const blocks = selectedSpace?.blocks ?? null;
  const selectedBlock = blocks?.find((x) => x.id === blockId) ?? null;

  // From the size of the Block, or of the network's largest prefix, down to the smallest subnet Azure supports
  const cidrs = (showSubnets ? selectedNetwork?.prefixes : (selectedBlock && [selectedBlock.cidr])) ?? [];
  const largest = Math.min(...cidrs.map((cidr) => getCidrMask(cidr)));
  const maskOptions = cidrMasks.filter((opt) => opt.value >= largest && opt.value <= 29);

  const selectedMask = chosenMask === null
    ? null
    : (maskOptions.find((opt) => opt.value === chosenMask) ?? maskOptions[0] ?? null);

  // Identifies what a range was found for, so it's never shown for anything else, even if it arrives late
  const search = JSON.stringify([
    showSubnets ? [selectedNetwork?.id, selectedNetwork?.prefixes] : [selectedBlock?.id, selectedBlock?.cidr],
    selectedMask?.value,
    reverseSearch,
    smallestCIDR
  ]);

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

  useEffect(() => {
    if (!subscriptions) {
      setSelectedSubscription(null);
    }
  }, [subscriptions]);

  useEffect(() => {
    if (subscriptions && selectedSubscription) {
      const subscriptionIndex = subscriptions.findIndex((x) => x.subscriptionId === selectedSubscription.subscriptionId);

      if (subscriptionIndex > -1) {
        if (!isEqual(subscriptions[subscriptionIndex], selectedSubscription)) {
          setSelectedSubscription(subscriptions[subscriptionIndex]);
        }
      } else {
        setSelectedSubscription(null);
      }
    } else if (!selectedSubscription) {
      setSelectedNetwork(null);
      setNetworks(null);
    }
  }, [subscriptions, selectedSubscription]);

  useEffect(() => {
    if (networks && selectedNetwork) {
      const networkIndex = networks.findIndex((x) => x.id === selectedNetwork.id);

      if (networkIndex > -1) {
        if (!isEqual(networks[networkIndex], selectedNetwork)) {
          setSelectedNetwork(networks[networkIndex]);
        }
      } else {
        setSelectedNetwork(null);
      }
    }
  }, [networks, selectedNetwork]);

  useEffect(() => {
    if (vNets && selectedSubscription) {
      setNetworks(vNets.filter((x) => x.subscriptionId === selectedSubscription.subscriptionId));
    }
  }, [selectedSubscription, vNets]);

  const handleViewChange = () => {
    setShowSubnets((prev) => !prev);
    setSpaceName(null);
    setBlockId(null);
    setSelectedSubscription(null);
    setChosenMask(undefined);
    setReverseSearch(false);
    setSmallestCIDR(false);
  };

  // Each choice starts the ones that depend on it from their defaults
  const handleParentChange = (event, newValue) => {
    if (showSubnets) {
      setSelectedSubscription(newValue);
    } else {
      setSpaceName(newValue?.name ?? null);
      setBlockId(null);
    }

    setChosenMask(undefined);
  };

  const handleTargetChange = (event, newValue) => {
    if (showSubnets) {
      setSelectedNetwork(newValue);
    } else {
      setBlockId(newValue?.id ?? null);
    }

    setChosenMask(undefined);
  };

  const handleReserve = () => {
    reserve(selectedBlock, nextAvailable, {
      space: spaceName,
      block: blockId,
      mask: chosenMask,
      reverseSearch,
      smallestCIDR
    });
  };

  const handleClick = (event) => {
    setAnchorEl(event.target);
  };

  const handleClose = () => {
    setAnchorEl(null);
  };

  const handleCopy = (e) => {
    e.stopPropagation();
    navigator.clipboard.writeText(nextAvailable);
    handleClose();
    enqueueSnackbar("Network copied to clipboard!", { variant: "success" });
  };

  function onSubmit() {
    (async () => {
      try {
        setSending(true);
        setFound(null);

        const nextAvailable = showSubnets ?
          {
            vnetId: selectedNetwork.id,
            size: selectedMask.value,
            reverseSearch: reverseSearch,
            smallestCidr: smallestCIDR
          } :
          {
            space: selectedSpace.name,
            blocks: [selectedBlock.name],
            size: selectedMask.value,
            reverseSearch: reverseSearch,
            smallestCidr: smallestCIDR
          }

        const data = showSubnets ? (await fetchNextAvailableSubnet(nextAvailable)) : (await fetchNextAvailableVNet(nextAvailable));
        setFound({ search, cidr: data.cidr });
      } catch (e) {
        console.log("ERROR");
        console.log("------------------");
        console.log(e);
        console.log("------------------");
        enqueueSnackbar(e.message, { variant: "error" });
      } finally {
        setSending(false);
      }
    })();
  }

  return (
    <Box sx={{ display: 'flex', flexDirection: 'column', height: '100%', width: '100%'}}>
      <Box sx={{ display: 'flex', flexDirection: 'row', gap: '8px', pt: 2, pb: 2, pr: 3, pl: 3, alignItems: 'center', borderBottom: 1, borderColor: 'divider' }}>
        <Box sx={{ display: 'flex', flexDirection: 'row', gap: '8px' }}>
          <Autocomplete
            forcePopupIcon={false}
            size="small"
            options={ showSubnets ? sortBy(subscriptions, 'name') : sortBy(spaces, 'name') }
            getOptionLabel={(option) => option.name}
            inputValue={ showSubnets ? subscriptionInput : spaceInput }
            onInputChange={ (event, newInputValue) => showSubnets ? setSubscriptionInput(newInputValue) : setSpaceInput(newInputValue) }
            value={ showSubnets ? selectedSubscription : selectedSpace }
            onChange={handleParentChange}
            isOptionEqualToValue={
              (option, value) => {
                const newOption = showSubnets ? pick(option, ['id']) : pick(option, ['name']);
                const newValue = showSubnets ? pick(value, ['id']) : pick(value, ['name']);

                return isEqual(newOption, newValue);
              }
            }
            noOptionsText={ showSubnets ? (!subscriptions ? "Loading..." : "No Subscriptions") : (!spaces ? "Loading..." : "No Spaces") }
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
                        {(showSubnets ? !subscriptions : !spaces) ? <CircularProgress color="inherit" size={20} /> : null}
                        {params.slotProps.input.endAdornment}
                      </Fragment>
                    ),
                  }
                }}
              />
            )}
            renderOption={(props, option) => {
              // MUI passes a key built from the option's label, which would override our own once spread
              const { key, ...optionProps } = props;

              return (
                <li key={ showSubnets ? option.id: option.name } {...optionProps}>
                  { showSubnets ? `${option.name} (${option.subscriptionId})` : option.name }
                </li>
              );
            }}
            slots={{
              popper: AutocompleteWidePopper
            }}
          />
          <Autocomplete
            disabled={ showSubnets ? (selectedSubscription === null) : (selectedSpace === null) }
            forcePopupIcon={false}
            size="small"
            options={ showSubnets ? (networks ? sortBy(networks, 'name') : []) : (blocks ? sortBy(blocks, 'name') : []) }
            getOptionLabel={(option) => option.name}
            inputValue={ showSubnets ? networkInput : blockInput }
            onInputChange={(event, newInputValue) => showSubnets ? setNetworkInput(newInputValue) : setBlockInput(newInputValue)}
            value={ showSubnets ? selectedNetwork : selectedBlock }
            onChange={handleTargetChange}
            isOptionEqualToValue={
              (option, value) => {
                const newOption = showSubnets ? pick(option, ['id']) : pick(option, ['id', 'name']);
                const newValue = showSubnets ? pick(value, ['id']) : pick(value, ['id', 'name']);

                return isEqual(newOption, newValue);
              }
            }
            sx={{ width: 300 }}
            renderInput={(params) => (
              <TextField
                {...params}
                label={ showSubnets ? "Network" : "Block" }
                placeholder={ `Please Select ${showSubnets ? "Network" : "Block"}...` }
                slotProps={{
                  ...params.slotProps,

                  input: {
                    ...params.slotProps.input
                  }
                }}
              />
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
          <Tooltip
            title={
              showSubnets ?
              (
                selectedNetwork ?
                <>
                  {
                    selectedNetwork.prefixes.map((prefix) => (
                      <Fragment key={prefix}>
                        {prefix}<br />
                      </Fragment>
                    ))
                  }
                </> :
                ""
              ) :
              ( selectedBlock ? selectedBlock.cidr : "" )
            }
          >
          <TextField
            disabled
            size="small"
            id="block-cidr-read-only"
            label={ showSubnets ? "Prefix" : "Network" }
            value={ showSubnets ? (selectedNetwork ? selectedNetwork.prefixes.join(", ") : "") : (selectedBlock ? selectedBlock.cidr : "") }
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
            <ToggleButton value={false} aria-label="list">
              <Tooltip title="Virtual Network">
                <SvgIcon>
                  <VNet />
                </SvgIcon>
              </Tooltip>
            </ToggleButton>
            <ToggleButton value={true} aria-label="module">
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
                  disabled={ showSubnets ? (selectedNetwork === null) : (selectedBlock === null) }
                  id="cidr-mask-max"
                  size="small"
                  options={maskOptions}
                  getOptionLabel={(option) => option.name}
                  inputValue={maskInput}
                  onInputChange={(event, newInputValue) => setMaskInput(newInputValue)}
                  value={selectedMask}
                  onChange={(event, newValue) => setChosenMask(newValue?.value ?? null)}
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
                      },
                      position: "bottom-start"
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
                  id="context-menu"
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
                      'aria-labelledby': 'basic-button',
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
                          disabled={ !nextAvailable }
                          disableRipple
                          onClick={handleClick}
                        >
                          <MenuOpenOutlined />
                        </IconButton>
                    }
                  }}
                />
                <Button
                  disabled={ showSubnets ? (!selectedSubscription || !selectedNetwork || !selectedMask) : (!selectedSpace || !selectedBlock || !selectedMask) }
                  variant="contained"
                  loading={sending}
                  onClick={onSubmit}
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
