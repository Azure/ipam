import { createContext, Fragment, memo, use, useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { useSelector, useDispatch } from "react-redux";
import { styled } from "@mui/material/styles";

import { omit, isEqual, cloneDeep } from "lodash-es";

import { useSnackbar } from "notistack";

import { AgGridReact } from "ag-grid-react";
import { SpinnerDotted } from 'spinners-react';

import "@/components/grids/agGridSetup";
import DraggablePaper from "@/components/DraggablePaper";

import { useTheme } from "@mui/material/styles";

import md5 from "md5";

import {
  Box,
  Button,
  Dialog,
  DialogTitle,
  DialogActions,
  DialogContent,
  DialogContentText,
  IconButton,
  CircularProgress,
  Menu,
  MenuItem,
  ListItemIcon,
  OutlinedInput,
  Tooltip,
  Autocomplete,
  TextField,
  Typography
} from "@mui/material";

import {
  Refresh,
  ExpandCircleDownOutlined,
  FileDownloadOutlined,
  FileUploadOutlined,
  ReplayOutlined,
  TaskAltOutlined,
  CancelOutlined,
  PlaylistAddOutlined,
  PlaylistAddCheckOutlined,
  PlaylistRemoveOutlined,
  InfoOutlined
} from "@mui/icons-material";



import {
  replaceBlockExtSubnetEndpointsAsync,
  getAdminStatus
} from "@/app/slices/ipamSlice";

import { ACTIONS_COLUMN_FIELD, gridTheme, keepGridFilled, useSavedView } from "@/components/grids";

import {
  findFreeAddresses
} from "@/utils/ip";

import {
  EXTENDPOINT_NAME_REGEX,
  EXTENDPOINT_DESC_REGEX
} from "@/utils/validation";

import { ExternalContext } from "../../externalContext";

const EndpointContext = createContext({});

// The address picker searches the subnet as the user types and shows at most this many matches
const ADDRESS_OPTION_LIMIT = 128;
const AUTO_ADDRESS = "<auto>";
const MORE_ADDRESSES = "__more__";
const NO_ADDRESSES = "__none__";

const Spotlight = styled("span")(({ theme }) => ({
  fontWeight: 'bold',
  color: theme.palette.spotlight
}));

const Update = styled("span")(({ theme }) => ({
  fontWeight: 'bold',
  color: theme.palette.error.light,
  textShadow: '-1px 0 white, 0 1px white, 1px 0 white, 0 -1px white'
}));

// ============================================================================
// Combined Overlay Component (AG Grid v35+)
// ============================================================================

// Context for passing reactive overlay config to CombinedOverlay.
const OverlayContext = createContext(null);

const CombinedOverlay = memo(({ overlayType }) => {
  const overlayConfig = use(OverlayContext);
  const loadingMessage = overlayConfig?.loadingMessage;
  const noRowsContent = overlayConfig?.noRowsOverlay;
  const theme = useTheme();

  if (overlayType === 'loading') {
    return (
      <Box
        sx={{
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          justifyContent: 'center',
          height: '100%',
          gap: 2,
        }}
      >
        <SpinnerDotted
          size={40}
          thickness={100}
          speed={100}
          color={theme.palette.primary.main}
        />
        <Box
          component="span"
          sx={{
            fontSize: '0.875rem',
            color: 'text.secondary',
            fontWeight: 500,
          }}
        >
          {loadingMessage || 'Loading data...'}
        </Box>
      </Box>
    );
  }

  // noRows / noMatchingRows
  if (noRowsContent) {
    return noRowsContent;
  }

  return (
    <Box
      sx={{
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        justifyContent: 'center',
        height: '100%',
        padding: 2,
      }}
    >
      <Typography
        variant="overline"
        sx={{
          display: "block",
          mt: 1
        }}>
        No endpoints found
      </Typography>
    </Box>
  );
});

CombinedOverlay.displayName = 'CombinedOverlay';

function DeleteCellRenderer(props) {
  const { data } = props;
  const { setChanges, selectedRow } = use(EndpointContext);

  const flexCenter = {
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
    height: "100%"
  };

  const isSelected = selectedRow && selectedRow.id === data.id;

  // The tooltip wraps the button directly, as MUI's Tooltip names the element inside it for screen readers.
  return (
    <span style={{...flexCenter}}>
      <Tooltip title="Delete">
        <IconButton
          color="error"
          sx={{
            padding: 0,
            display: isSelected ? "flex" : "none"
          }}
          disableFocusRipple
          disableTouchRipple
          disableRipple
          onClick={() => {
            var endpointDetails = cloneDeep(data);
            endpointDetails['op'] = "delete";
            setChanges(prev => [...prev, endpointDetails]);
          }}
        >
          <PlaylistRemoveOutlined />
        </IconButton>
      </Tooltip>
    </span>
  );
}

function HeaderMenu() {
  const { saving, sendResults, hasSavedView, saveConfig, loadConfig, resetConfig } = use(EndpointContext);

  const [menuOpen, setMenuOpen] = useState(false);
  const menuId = useId();

  const menuRef = useRef(null);

  const onClick = () => {
    setMenuOpen(prev => !prev);
  };

  const onSave = () => {
    saveConfig();
    setMenuOpen(false);
  };

  const onLoad = () => {
    loadConfig();
    setMenuOpen(false);
  };

  const onReset = () => {
    resetConfig();
    setMenuOpen(false);
  };

  return (
    <Box
      ref={menuRef}
      sx={{
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        height: "100%",
        width: "100%"
      }}
    >
      {
        saving ?
        <Fragment>
          <CircularProgress size={24} />
        </Fragment> :
        (sendResults !== null) ?
        <Fragment>
          {
            sendResults ?
            <TaskAltOutlined color="success"/> :
            <CancelOutlined color="error"/>
          }
        </Fragment> :
        <Fragment>
          <IconButton
            aria-label="Actions"
            aria-haspopup="menu"
            aria-expanded={menuOpen ? 'true' : 'false'}
            aria-controls={menuId}
            onClick={onClick}
          >
            <ExpandCircleDownOutlined />
          </IconButton>
          <Menu
            id={menuId}
            // eslint-disable-next-line react-hooks/refs
            anchorEl={menuRef.current}
            open={menuOpen}
            onClose={onClick}
            anchorOrigin={{
              vertical: 'bottom',
              horizontal: 'center',
            }}
            transformOrigin={{
              vertical: 'top',
              horizontal: 'right',
            }}
            slotProps={{
              paper: {
                elevation: 0,
                style: {
                  width: 215,
                  transform: 'translateX(35px)',
                },
                sx: {
                  overflow: 'visible',
                  filter: 'drop-shadow(0px 2px 8px rgba(0,0,0,0.32))',
                  mt: 1.5,
                  '& .MuiAvatar-root': {
                    width: 32,
                    height: 32,
                    ml: -0.5,
                    mr: 1,
                  },
                  '&:before': {
                    content: '""',
                    display: 'block',
                    position: 'absolute',
                    top: 0,
                    right: 29,
                    width: 10,
                    height: 10,
                    bgcolor: 'background.paper',
                    transform: 'translateY(-50%) rotate(45deg)',
                    zIndex: 0,
                  },
                },
              },
            }}
          >
            <MenuItem
              onClick={onLoad}
              disabled={ !hasSavedView }
            >
              <ListItemIcon>
                <FileDownloadOutlined fontSize="small" />
              </ListItemIcon>
              Load Saved View
            </MenuItem>
            <MenuItem onClick={onSave}>
              <ListItemIcon>
                <FileUploadOutlined fontSize="small" />
              </ListItemIcon>
              Save Current View
            </MenuItem>
            <MenuItem onClick={onReset}>
              <ListItemIcon>
                <ReplayOutlined fontSize="small" />
              </ListItemIcon>
              Reset Default View
            </MenuItem>
          </Menu>
        </Fragment>
      }
    </Box>
  );
}

export default function ManageEndpoints(props) {
  const {
    open,
    handleClose,
    space,
    block,
    external,
    subnet
  } = props;
  const { refreshing, refresh } = use(ExternalContext);

  const { enqueueSnackbar } = useSnackbar();

  const [endpoints, setEndpoints] = useState(null);
  const [usedAddresses, setUsedAddresses] = useState(null);
  const [changes, setChanges] = useState([]);

  const [sending, setSending] = useState(false);
  const [selectedRow, setSelectedRow] = useState(null);

  const [endName, setEndName] = useState({ value: "", error: true });
  const [endDesc, setEndDesc] = useState({ value: "", error: true });

  const [endAddrInput, setEndAddrInput] = useState("");
  const [endAddr, setEndAddr] = useState(null);

  const isAdmin = useSelector(getAdminStatus);

  const dispatch = useDispatch();
  const gridRef = useRef(null);

  const theme = useTheme();

  const unchanged = (subnet && endpoints) ? isEqual(subnet['endpoints'], endpoints.map(({id, ...rest}) => rest)) : false;

  // AG Grid column definitions
  const columns = useMemo(() => [
    { field: "name", headerName: "Name", flex: 10 },
    { field: "desc", headerName: "Description", flex: 20 },
    { field: "ip", headerName: "IP Address", flex: 6 },
    {
      field: ACTIONS_COLUMN_FIELD,
      headerName: "",
      headerComponent: () => <HeaderMenu />,
      width: 50,
      resizable: false,
      sortable: false,
      lockPosition: 'right',
      cellRenderer: DeleteCellRenderer
    }
  ], []);

  // Overlay context value for CombinedOverlay
  const overlayContextValue = useMemo(() => ({
    loadingMessage: sending ? 'Updating...' : 'Loading data...',
  }), [sending]);

  // Default column definitions
  const defaultColDef = useMemo(() => ({
    resizable: true,
    sortable: true,
    filter: true,
    suppressHeaderMenuButton: true,
  }), []);

  // Handle row selection
  const onRowClicked = useCallback((event) => {
    if (!isAdmin) return;

    const data = event.data;
    const node = event.node;

    if (selectedRow && selectedRow.id === data.id) {
      // Deselect
      node.setSelected(false);
      setSelectedRow(null);
      setEndName({ value: "", error: true });
      setEndDesc({ value: "", error: true });
      setEndAddrInput("");
      setEndAddr(null);

      const endpointAddresses = endpoints.map(e => e.ip);
      setUsedAddresses(new Set(endpointAddresses));
    } else {
      // Select
      node.setSelected(true);
      setSelectedRow(data);
      setEndName({ value: data.name, error: false });
      setEndDesc({ value: data.desc, error: false });
      setEndAddrInput(data.ip);
      setEndAddr(data.ip);

      const endpointAddresses = endpoints.map(e => {
        if (data.ip !== e.ip) {
          return e.ip;
        }
      });
      setUsedAddresses(new Set(endpointAddresses));
    }
  }, [isAdmin, selectedRow, endpoints]);

  // Handle cell double click for copy
  const onCellDoubleClicked = useCallback((event) => {
    const value = event.value;
    if (value !== undefined && value !== null) {
      navigator.clipboard.writeText(value);
      enqueueSnackbar("Cell value copied to clipboard", { variant: "success" });
    }
  }, [enqueueSnackbar]);

  const {
    hasSavedView,
    saving,
    sendResults,
    saveConfig,
    loadConfig,
    resetConfig,
    initialState,
    onGridReady,
    onGridPreDestroyed,
  } = useSavedView({ gridRef, viewSettingKey: 'externalEndpoints', columnDefs: columns });

  // Whether the subnet still has a free address for every <auto> endpoint in the list, as the Engine
  // assigns them when the list is saved
  function hasRoomForAuto(list) {
    const autoCount = list.filter(e => e.ip === AUTO_ADDRESS).length;

    if (autoCount === 0) return true;

    const used = list.filter(e => e.ip !== AUTO_ADDRESS).map(e => e.ip);
    const { addresses } = findFreeAddresses(subnet.cidr, { used, pool: subnet.pool, limit: autoCount });

    return addresses.length === autoCount;
  }

  function onAddExternal() {
    if(!hasError) {
      var endpointDetails =         {
        name: endName.value,
        desc: endDesc.value,
        ip: endAddr
      };

      endpointDetails['id'] = md5(JSON.stringify(endpointDetails));

      const updated = selectedRow
        ? endpoints.map(e => e.name === selectedRow.name ? endpointDetails : e)
        : [...endpoints, endpointDetails];

      if (!hasRoomForAuto(updated)) {
        enqueueSnackbar("External Subnet doesn't have a free address for every <auto> endpoint", { variant: "error" });
        return;
      }

      if (selectedRow) {
        const updates = {
          op: "update",
          old: selectedRow,
          new: endpointDetails
        };

        setChanges(prev => [
          ...prev,
          updates
        ]);
      } else {
        endpointDetails['op'] = "add";

        setChanges(prev => [
          ...prev,
          endpointDetails
        ]);
      }

      setEndName({ value: "", error: true });
      setEndDesc({ value: "", error: true });
      setEndAddrInput("");
      setEndAddr(null);
    }
  }

  function onSubmit() {
    (async () => {
      try {
        setSending(true);

        const bodyData = endpoints.reduce((acc, curr) => {
          const newEndpoint = {
            name: curr.name,
            desc: curr.desc,
            ip: curr.ip === AUTO_ADDRESS ? null : curr.ip
          };

          acc.push(newEndpoint);

          return acc;
        }, []);

        await dispatch(replaceBlockExtSubnetEndpointsAsync({ space: space, block: block, external: external, subnet: subnet.name, body: bodyData }));
        onCancel();
        enqueueSnackbar("Successfully updated External Subnet Endpoints", { variant: "success" });
        // refresh();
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

  const onCancel = useCallback(() => {
    if (open) {
      handleClose();

      setSelectedRow(null);
      setChanges([]);

      setEndName({ value: "", error: true });
      setEndDesc({ value: "", error: true });
      setEndAddrInput("");
      setEndAddr(null);
    }
  }, [open, handleClose]);

  function onNameChange(event) {
    const newName = event.target.value;

    if(endpoints) {
      const regex = new RegExp(
        EXTENDPOINT_NAME_REGEX
      );

      const nameError = newName ? !regex.test(newName) : false;
      const nameExists = endpoints?.reduce((acc, curr) => {
        if(selectedRow) {
          if (curr['name'].toLowerCase() !== selectedRow.name.toLowerCase()) {
            acc.push(curr['name'].toLowerCase());
          }
        } else {
          acc.push(curr['name'].toLowerCase());
        }

        return acc;
      }, []).includes(newName.toLowerCase());

      setEndName({
          value: newName,
          error: (nameError || nameExists)
      });
    }
  }

  function onDescChange(event) {
    const newDesc = event.target.value;

    const regex = new RegExp(
      EXTENDPOINT_DESC_REGEX
    );

    setEndDesc({
      value: newDesc,
      error: (newDesc ? !regex.test(newDesc) : false)
    });
  }

  // Manual memo retained; compiler bails on broader component (large stateful form)
  // eslint-disable-next-line react-hooks/preserve-manual-memoization
  const hasError = useMemo(() => {
    const errorCheck = (endName.error || endDesc.error);
    const emptyCheck = (endName.value.length === 0 || endDesc.value.length === 0 || endAddr === null);

    return (errorCheck || emptyCheck);
  }, [endName, endDesc, endAddr]);

  // Options for the address picker: <auto>, then the free addresses that start with the typed text,
  // then a row explaining when there are none or more. Until the user types, an address already in the
  // field starts the list instead, followed by the free addresses after it.
  const addressChoices = useMemo(() => {
    if (!subnet || !usedAddresses) return [];

    const showingPicked = endAddr !== null && endAddr !== AUTO_ADDRESS && endAddrInput === endAddr;
    const search = (showingPicked || endAddrInput === AUTO_ADDRESS) ? "" : endAddrInput;
    const from = showingPicked ? endAddr : undefined;
    const { addresses, more } = findFreeAddresses(subnet.cidr, { search, from, used: usedAddresses, pool: subnet.pool, limit: ADDRESS_OPTION_LIMIT });

    return [
      AUTO_ADDRESS,
      ...addresses,
      ...(addresses.length === 0 ? [NO_ADDRESSES] : []),
      ...(more ? [MORE_ADDRESSES] : [])
    ];
  }, [subnet, usedAddresses, endAddrInput, endAddr]);

  // MUI warns when the selected value isn't one of the options, so keep it there even when the search hides it
  const addressOptions = (endAddr !== null && !addressChoices.includes(endAddr)) ? [...addressChoices, endAddr] : addressChoices;

  useEffect(() => {
    if(subnet) {
      var newEndpoints = cloneDeep(subnet['endpoints']);

      var newData = newEndpoints.reduce((acc, curr) => {
        // curr['id'] = `${subnet}@${curr.name}}`;
        curr['id'] = md5(JSON.stringify(curr));

        acc.push(curr);

        return acc;
      }, []);

      changes.forEach(change => {
        switch(change.op) {
          case "add": {
            newData.push(omit(change, 'op'));

            break;
          }
          case "update": {
            const index = newData.findIndex(e => e.name === change.old.name);

            if (index !== -1) {
              newData[index] = change.new;
            }

            break;
          }
          case "delete": {
            newData = newData.filter(e => e.name !== change.name);

            break;
          }
          default:
            break;
        }
      });

      const endpointAddresses = newData.map(e => e.ip);

      setEndpoints(newData);
      setUsedAddresses(new Set(endpointAddresses));
    } else {
      onCancel();
    }
  }, [subnet, changes, onCancel]);

  return (
    <EndpointContext value={{ endpoints, setChanges, selectedRow, saving, sendResults, hasSavedView, saveConfig, loadConfig, resetConfig }}>
      <Dialog
        open={open}
        onClose={onCancel}
        PaperComponent={DraggablePaper}
        maxWidth="lg"
        fullWidth
        slotProps={{
          paper: {
            style: {
              overflowY: "unset"
            },
          }
        }}
      >
        <DialogTitle style={{ cursor: 'move' }}>
          <Box sx={{ display: "flex", flexDirection: "row" }}>
            <Box>
              Manage External Subnet Endpoints
            </Box>
            <Box sx={{ ml: "auto" }}>
              <IconButton
                color="primary"
                size="small"
                onClick={refresh}
                disabled={refreshing || sending}
              >
                <Refresh />
              </IconButton>
            </Box>
          </Box>
        </DialogTitle>
        <DialogContent
          sx={{ overflowY: "unset" }}
        >
          <DialogContentText>
            Define the Endpoints below which should be associated with the Subnet <Spotlight>{`'${subnet && subnet.name}'`}</Spotlight>
          </DialogContentText>
          { isAdmin &&
          <Fragment>
          <Box
            sx={{
              mt: 4,
              display: 'flex',
              flexDirection: 'row',
              alignItems: 'center',
              justifyContent: 'center',
              height: '25px',
              borderWidth: '1px 1px 1px 1px',
              borderStyle: 'solid',
              borderColor: 'border.grid',
              backgroundColor: theme.palette.mode === 'dark' ? 'rgb(80, 80, 80)' : 'rgb(240, 240, 240)'

            }}
          >
            <span
              style={{
                fontSize: '14px',
                fontWeight: 700,
                color: theme.palette.mode === 'dark' ? '#9ba7b4' : '#555e68'
              }}
            >
              {
                selectedRow ?
                "Edit Existing Endpoint" :
                "Add New Endpoint"
              }
            </span>
          </Box>
          <Box
            sx={{
              display: 'flex',
              flexDirection: 'row',
              alignItems: 'center',
              height: '40px',
              borderWidth: '0px 1px 1px 1px',
              borderStyle: 'solid',
              borderColor: 'border.grid'
            }}
          >
            <Box
              sx={{
                pl: 1,
                height: '100%',
                display: 'flex',
                flex: '1 1 auto',
                alignItems: 'center',
                width: 'calc(((100% - 50px) / 1.80) * 0.5)',
                borderRight: 1,
                borderColor: 'border.grid'
              }}
              style={
                theme.palette.mode === 'dark'
                ? (endName.error && endName.value.length > 0)
                  ? { backgroundColor: 'rgba(255, 0, 0, 0.5)' }
                  : { backgroundColor: 'rgb(49, 57, 67)' }
                : (endName.error && endName.value.length > 0)
                  ? { backgroundColor: 'rgba(255, 0, 0, 0.1)' }
                  : { backgroundColor: 'unset' }
              }
            >
              <OutlinedInput
                fullWidth
                placeholder="Name"
                value={endName.value}
                onChange={onNameChange}
                inputProps={{
                  spellCheck: false,
                  style: {
                    fontSize: '14px',
                    fontFamily: 'Roboto, Helvetica, Arial, sans-serif',
                    padding: '4px 0px 5px'
                  }
                }}
                endAdornment={
                  <Tooltip
                    arrow
                    placement="top"
                    title={
                      <>
                        - Endpoint name must be unique
                        <br />- Max of 64 characters
                        <br />- Can contain alphanumerics
                        <br />- Can contain underscore, hyphen and period
                        <br />- Cannot start/end with underscore, hyphen or period
                      </>
                    }
                  >
                    <InfoOutlined
                      fontSize="small"
                      sx={{
                        pl: 0.5,
                        color: 'lightgray',
                        cursor: 'default'
                      }}
                    />
                  </Tooltip>
                }
                sx={{
                  "& fieldset": { border: 'none' },
                }}
              />
            </Box>
            <Box
              sx={{
                pl: 1,
                height: '100%',
                display: 'flex',
                flex: '1 1 auto',
                alignItems: 'center',
                width: 'calc(((100% - 50px) / 1.80) * 1)',
                borderRight: 1,
                borderColor: 'border.grid'
              }}
              style={
                theme.palette.mode === 'dark'
                ? (endDesc.error && endDesc.value.length > 0)
                  ? { backgroundColor: 'rgba(255, 0, 0, 0.5)' }
                  : { backgroundColor: 'rgb(49, 57, 67)' }
                : (endDesc.error && endDesc.value.length > 0)
                  ? { backgroundColor: 'rgba(255, 0, 0, 0.1)' }
                  : { backgroundColor: 'unset' }
              }
            >
              <OutlinedInput
                fullWidth
                placeholder="Description"
                value={endDesc.value}
                onChange={onDescChange}
                inputProps={{
                  spellCheck: false,
                  style: {
                    fontSize: '14px',
                    fontFamily: 'Roboto, Helvetica, Arial, sans-serif',
                    padding: '4px 0px 5px'
                  }
                }}
                endAdornment={
                  <Tooltip
                    arrow
                    placement="top"
                    title={
                      <>
                        - Max of 128 characters
                        <br />- Can contain alphanumerics
                        <br />- Can contain spaces
                        <br />- Can contain underscore, hyphen, slash and period
                        <br />- Cannot start/end with underscore, hyphen, slash or period
                      </>
                    }
                  >
                    <InfoOutlined
                      fontSize="small"
                      sx={{
                        pl: 0.5,
                        color: 'lightgray',
                        cursor: 'default'
                      }}
                    />
                  </Tooltip>
                }
                sx={{
                  "& fieldset": { border: 'none' },
                }}
              />
            </Box>
            <Box
              sx={{
                pl: 1,
                height: '100%',
                display: 'flex',
                flex: '1 1 auto',
                alignItems: 'center',
                width: 'calc(((100% - 50px) / 1.80) * 0.3)',
              }}
              style={
                theme.palette.mode === 'dark'
                ? { backgroundColor: 'rgb(49, 57, 67)' }
                : { backgroundColor: 'unset' }
              }
            >
              <Autocomplete
                disabled={false}
                openOnFocus={true}
                forcePopupIcon={false}
                size="small"
                options={addressOptions}
                filterOptions={() => addressChoices}
                getOptionDisabled={(option) => option === MORE_ADDRESSES || option === NO_ADDRESSES}
                renderOption={(optionProps, option) => {
                  const { key, ...otherProps } = optionProps;

                  switch (option) {
                    case AUTO_ADDRESS:
                      return <Box component="li" key={key} {...otherProps} sx={{ borderBottom: 1, borderColor: 'divider' }}>{option}</Box>;
                    case MORE_ADDRESSES:
                      return (
                        <Box component="li" key={key} {...otherProps} sx={{ fontStyle: 'italic', fontSize: '0.8rem', whiteSpace: 'normal' }}>
                          More than {ADDRESS_OPTION_LIMIT} matches. Keep typing to narrow.
                        </Box>
                      );
                    case NO_ADDRESSES:
                      return (
                        <Box component="li" key={key} {...otherProps} sx={{ fontStyle: 'italic', fontSize: '0.8rem' }}>
                          {(endAddrInput && endAddrInput !== AUTO_ADDRESS) ? "No free addresses match" : "No free addresses left"}
                        </Box>
                      );
                    default:
                      return <li key={key} {...otherProps}>{option}</li>;
                  }
                }}
                // getOptionLabel={(option) => option.name}
                inputValue={endAddrInput}
                onInputChange={(event, newInputValue) => setEndAddrInput(newInputValue)}
                value={endAddr}
                onChange={(event, newValue) => setEndAddr(newValue)}
                isOptionEqualToValue={(option, value) => isEqual(option, value)}
                sx={{ width: 300 }}
                renderInput={(params) => (
                  <TextField
                    {...params}
                    variant="standard"
                    // label="IP Address"
                    placeholder="IP Address"
                    slotProps={{
                      ...params.slotProps,

                      input: {
                        ...params.slotProps.input,
                        disableUnderline: true,
                        spellCheck: false,
                        style: {
                          fontSize: '14px',
                          fontFamily: 'Roboto, Helvetica, Arial, sans-serif',
                          padding: '4px 0px 5px'
                        }
                      }
                    }}
                  />
                )}
                slotProps={{
                  listbox: { style: { maxHeight: 375 } }
                }}
              />
            </Box>
            <Box
              sx={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                width: '40px',
                minWidth: '40px',
                height: '100%',
                borderLeft: 1,
                borderColor: 'border.grid',
                backgroundColor: theme.palette.mode === 'dark' ? 'rgb(49, 57, 67)' : 'unset'
              }}
            >
              <Tooltip
                arrow
                placement="top"
                title={ selectedRow ? "Update Endpoint" : "Add Endpoint" }
              >
                <span>
                  <IconButton
                    aria-label={ selectedRow ? "Update Endpoint" : "Add Endpoint" }
                    disableRipple
                    disabled={(hasError || sending || refreshing)}
                    onClick={onAddExternal}
                  >
                    {
                      selectedRow ?
                      <PlaylistAddCheckOutlined
                        style={
                          theme.palette.mode === 'dark'
                          ? (hasError || sending || refreshing)
                            ? { color: "lightgray", opacity: 0.25 }
                            : { color: "forestgreen", opacity: 1 }
                          : (hasError || sending || refreshing)
                            ? { color: "black", opacity: 0.25 }
                            : { color: "limegreen", opacity: 1 }
                        }
                      /> :
                      <PlaylistAddOutlined
                        style={
                          theme.palette.mode === 'dark'
                          ? (hasError || sending || refreshing)
                            ? { color: "lightgray", opacity: 0.25 }
                            : { color: "forestgreen", opacity: 1 }
                          : (hasError || sending || refreshing)
                            ? { color: "black", opacity: 0.25 }
                            : { color: "limegreen", opacity: 1 }
                        }
                      />
                    }
                  </IconButton>
                </span>
              </Tooltip>
            </Box>
          </Box>
          </Fragment>
          }
          <Box
            sx={{
              mt: 4,
              display: 'flex',
              flexDirection: 'row',
              alignItems: 'center',
              justifyContent: 'center',
              height: '25px',
              borderWidth: '1px 1px 0px 1px',
              borderStyle: 'solid',
              borderColor: 'border.grid',
              backgroundColor: theme.palette.mode === 'dark' ? 'rgb(80, 80, 80)' : 'rgb(240, 240, 240)'

            }}
          >
            <span
              style={{
                fontSize: '14px',
                fontWeight: 700,
                color: theme.palette.mode === 'dark' ? '#9ba7b4' : '#555e68'
              }}
            >
              Existing Endpoints
            </span>
          </Box>
          <Box
            sx={{
              // mt: 4,
              height: "335px"
            }}
          >
            <Box
              sx={{ height: '100%', width: '100%' }}
            >
              <OverlayContext value={overlayContextValue}>
              <AgGridReact
                ref={gridRef}
                theme={gridTheme}
                rowData={endpoints}
                columnDefs={columns}
                defaultColDef={defaultColDef}
                getRowId={(params) => params.data.id}
                accentedSort={true}
                rowSelection={{ mode: 'singleRow', checkboxes: false, enableClickSelection: false }}
                suppressCellFocus={true}
                onRowClicked={onRowClicked}
                onCellDoubleClicked={onCellDoubleClicked}
                initialState={initialState}
                onGridReady={onGridReady}
                onGridPreDestroyed={onGridPreDestroyed}
                onColumnResized={keepGridFilled}
                onDisplayedColumnsChanged={keepGridFilled}
                onDragStarted={keepGridFilled}
                loading={sending || !endpoints || refreshing}
                overlayComponent={CombinedOverlay}
              />
              </OverlayContext>
            </Box>
          </Box>
        </DialogContent>
        <DialogActions>
          <Button
            onClick={onCancel}
            sx={{ position: "unset" }}
          >
            Cancel
          </Button>
          <Button
            onClick={onSubmit}
            loading={sending}
            disabled={unchanged || sending || refreshing}
          >
            Apply
          </Button>
        </DialogActions>
      </Dialog>
    </EndpointContext>
  );
}
