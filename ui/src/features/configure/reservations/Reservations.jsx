import { createContext, Fragment, use, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useSelector, useDispatch } from "react-redux";
import { useLocation, useNavigate } from "react-router";

import { isEmpty, isEqual, sortBy, pick } from "lodash-es";

import { useSnackbar } from "notistack";

import dayjs from "dayjs";
import localizedFormat from "dayjs/plugin/localizedFormat";

dayjs.extend(localizedFormat);

import { visuallyHidden } from "@mui/utils";

import { DataGrid } from "@/components/grids/DataGrid";
import AutocompleteWidePopper from "@/components/AutocompleteWidePopper";

import {
  Box,
  IconButton,
  TextField,
  Autocomplete,
  Typography,
  Tooltip,
  CircularProgress
} from "@mui/material";

import {
  Check,
  ContentCopy,
  Autorenew,
  CheckOutlined,
  WarningAmber,
  ErrorOutlined,
  BlockOutlined,
  TimerOffOutlined,
  VisibilityOutlined,
  VisibilityOffOutlined,
  PieChartOutlined,
  ClearOutlined,
  Refresh
} from "@mui/icons-material";

import {
  selectSpaces,
  selectBlocks,
  fetchSpacesAsync,
  deleteBlockResvsAsync
} from "@/app/slices/ipamSlice";

import AddReservation from "./dialogs/AddReservation";

// Python -> Javascript
// import time
// time.time() -> 1647638968.5812438

// const unixtime = 1647638968.5812438;
// const jstime = new Date(unixtime * 1000);

// Javascript -> Python
// (Date.now() / 1000); -> 1679618040.762

// from datetime import datetime

// unixtime = 1679618040.762
// pytime = datetime.fromtimestamp(unixtime)

const MESSAGE_MAP = {
  "wait": {
    msg: "Waiting for vNET association...",
    icon: Autorenew,
    color: "primary"
  },
  "fulfilled": {
    msg: "Reservation fulfilled.",
    icon: CheckOutlined,
    color: "success"
  },
  "warnCIDRMismatch": {
    msg: "Reservation ID assigned to vNET which does not have an address space that matches the reservation.",
    icon: WarningAmber,
    color: "warning"
  },
  "errCIDROverlap": {
    msg: "One of the virtual network's address ranges in this Block overlaps an existing network, External Network, or Reservation.",
    icon: ErrorOutlined,
    color: "error"
  },
  // Placeholder for a future exact-duplicate check; the engine currently reports all overlaps as errCIDROverlap.
  "errCIDRExists": {
    msg: "A virtual network with the reserved address range is already associated with this Block.",
    icon: ErrorOutlined,
    color: "error"
  },
  "canceledByUser": {
    msg: "Reservation canceled by user.",
    icon: BlockOutlined,
    color: "error"
  },
  // The spelling used before v4.0.0. Schema convergence renames stored values, but a staging slot
  // runs this build against data that hasn't been converged yet.
  "cancelledByUser": {
    msg: "Reservation canceled by user.",
    icon: BlockOutlined,
    color: "error"
  },
  // Placeholder for planned Reservation expiry; the engine doesn't set this status yet.
  "canceledByTimeout": {
    msg: "Reservation canceled due to expiration.",
    icon: TimerOffOutlined,
    color: "error"
  }
};

const ReservationContext = createContext({});

// MUI hides the icon from screen readers, so they get the message as hidden text instead.
// titleAccess would add the browser's own tooltip on top of this one.
function ReservationStatus({ value }) {
  const { msg, icon: StatusIcon, color } = MESSAGE_MAP[value];

  return (
    <>
      <Tooltip
        arrow
        placement="top"
        title={msg}
        slotProps={{ tooltip: { sx: { textAlign: 'center' } } }}
      >
        <StatusIcon color={color} sx={{ fontSize: '1.125rem' }} />
      </Tooltip>
      <Box component="span" sx={visuallyHidden}>{msg}</Box>
    </>
  );
}

function ReservationId(props) {
  const { value } = props;
  const { copied, setCopied } = use(ReservationContext);

  const contentCopied = (value.id !== null && copied === value.id);
  const hidden = (value.id === null);

  const onClick = (e) => {
    e.stopPropagation();
    navigator.clipboard.writeText(value.id);
    setCopied(value.id);
  };

  const flexCenter = {
    display: "flex",
    alignItems: "center",
    justifyContent: "center"
  }

  return (
    <Tooltip
      arrow
      disableFocusListener
      placement="right"
      title={
        hidden ?
        <div style={{ textAlign: "center" }}>
          Only the creator of this Reservation
          <br />and administrators can see its ID
        </div> :
        value.settledAt === null ?
        <div style={{ textAlign: "center" }}>
          Click to Copy
          <br />
          <br />{value.id}
        </div> :
        null
      }
    >
      <span style={{...flexCenter}}>
        { !contentCopied
          ?
            <IconButton
              // The tooltip can't name the button: its title isn't plain text, and the span it needs
              // to show over a disabled button sits in between.
              aria-label="Copy Reservation ID"
              disableRipple
              disableFocusRipple
              disableTouchRipple
              color="primary"
              size="small"
              sx={{
                padding: 0
              }}
              onClick={onClick}
              disabled={hidden || value.settledAt !== null}
            >
              <ContentCopy fontSize="inherit" />
            </IconButton>
          :
            <Check fontSize="small" color="success" />
        }
      </span>
    </Tooltip>
  );
}

// Reservations created by other users arrive without an ID, and can't be canceled by the caller.
// Only pending Reservations are hidden this way, and a Block can't hold two pending Reservations
// for overlapping CIDRs, so the CIDR identifies those rows.
const reservationKey = (resv) => resv.id ?? `pending:${resv.cidr}`;

// Settled Reservations can't be canceled, so only pending Reservations with a visible ID are selectable.
const isReservationSelectable = (node) => node.data?.id !== null && node.data?.settledAt === null;

// Dates are filtered by whole day. AG Grid would otherwise ask for a time too, and Firefox's date and time
// picker stays open once a day is selected and widens the filter panel past the edge of the grid.
const wholeDayFilterParams = {
  includeTime: false,
  inRangeInclusive: true,
  comparator: (filterDate, cellValue) => {
    if (!cellValue) return -1;
    const cellDate = dayjs(cellValue).startOf('day').toDate();
    const filterDateStart = dayjs(filterDate).startOf('day').toDate();
    if (cellDate < filterDateStart) return -1;
    if (cellDate > filterDateStart) return 1;
    return 0;
  }
};

const Reservations = () => {
  const { enqueueSnackbar } = useSnackbar();

  const location = useLocation();
  const navigate = useNavigate();

  const [spaceInput, setSpaceInput] = useState('');
  const [blockInput, setBlockInput] = useState('');

  const [selectedSpace, setSelectedSpace] = useState(location.state?.space || null);
  const [selectedBlock, setSelectedBlock] = useState(location.state?.block || null);

  const [refreshing, setRefreshing] = useState(false);
  const [filterActive, setFilterActive] = useState(true);
  const [reservations, setReservations] = useState([]);
  const [selectedRows, setSelectedRows] = useState([]);
  const [copied, setCopied] = useState("");
  const [sending, setSending] = useState(false);

  const [newResvOpen, setNewResvOpen] = useState(location.state?.cidr ? true : false);

  const spaces = useSelector(selectSpaces);
  const blocks = useSelector(selectBlocks);

  const msgTimerRef = useRef(null);

  const dispatch = useDispatch();

  const columns = useMemo(() => [
    { field: "cidr", headerName: "CIDR", flex: 10 },
    { field: "createdBy", headerName: "Created By", flex: 20 },
    { field: "desc", headerName: "Description", flex: 30 },
    {
      field: "createdAt",
      headerName: "Creation Date",
      flex: 15,
      valueFormatter: (params) => params.value ? dayjs(params.value).format('lll') : null,
      filter: 'agDateColumnFilter',
      filterParams: wholeDayFilterParams
    },
    {
      field: "settledAt",
      headerName: "Settled Date",
      flex: 15,
      hide: true,
      valueFormatter: (params) => params.value ? dayjs(params.value).format('lll') : null,
      filter: 'agDateColumnFilter',
      filterParams: wholeDayFilterParams
    },
    { field: "settledBy", headerName: "Settled By", flex: 20, hide: true },
    {
      field: "status",
      headerName: "Status",
      width: 90,
      minWidth: 90,
      maxWidth: 90,
      resizable: false,
      sortable: false,
      filter: false,
      cellStyle: { display: 'flex', alignItems: 'center', justifyContent: 'center' },
      cellRenderer: (params) => <ReservationStatus value={params.value} />
    }
  ], []);

  const actionsCellRenderer = useCallback((params) => {
    return <ReservationId value={params.data} />;
  }, []);

  const extraMenuItems = useMemo(() => [
    {
      icon: filterActive ? VisibilityOffOutlined : VisibilityOutlined,
      label: filterActive ? 'Showing Active' : 'Showing All',
      onClick: () => setFilterActive(prev => !prev)
    },
    {
      icon: PieChartOutlined,
      label: 'New Reservation',
      onClick: () => setNewResvOpen(true),
      disabled: !(selectedSpace && selectedBlock)
    }
  ], [filterActive, selectedSpace, selectedBlock]);

  const onRowSelectionChanged = useCallback((rows) => {
    setSelectedRows(rows);
  }, []);

  // The browser keeps this page's state in its history, so the CIDR another page asked for is dropped now the
  // dialog has it. Otherwise a reload, or Back and Forward, opens the dialog for it again.
  useEffect(() => {
    const { cidr, ...state } = location.state ?? {};

    if (cidr) {
      navigate(location.pathname, { replace: true, state });
    }
  }, [location, navigate]);

  // Derive filtered grid data synchronously to prevent a flash of
  // the no-rows overlay when reservations or filter state changes.
  const gridData = useMemo(() => {
    const visible = filterActive ? reservations.filter(x => x.settledAt === null) : reservations;

    return visible.map(x => ({ ...x, rowKey: reservationKey(x) }));
  }, [reservations, filterActive]);

  const settledCount = reservations.filter(x => x.settledAt !== null).length;
  const activeCount = reservations.length - settledCount;
  const countsPending = sending || refreshing;

  useEffect(() => {
    if(copied !== "") {
      clearTimeout(msgTimerRef.current);

      msgTimerRef.current = setTimeout(
        function() {
          setCopied("");
        }, 3000
      );
    }
  }, [msgTimerRef, copied]);

  useEffect(() => {
    if (spaces) {
      if (selectedSpace) {
        const spaceIndex = spaces.findIndex((x) => x.name === selectedSpace.name);

        if (spaceIndex > -1) {
          if (!isEqual(spaces[spaceIndex], selectedSpace)) {
            setSelectedSpace(spaces[spaceIndex]);
          }
        } else {
          setSelectedSpace(null);
          setSelectedBlock(null);
        }
      } else {
        setSelectedBlock(null);
      }
    } else {
      setSelectedSpace(null);
    }
  }, [spaces, selectedSpace]);

  useEffect(() => {
    if (blocks) {
      if (selectedBlock) {
        const blockIndex = blocks.findIndex((x) => x.id === selectedBlock.id);

        if (blockIndex > -1) {
          if (!isEqual(blocks[blockIndex], selectedBlock)) {
            setSelectedBlock(blocks[blockIndex]);
          }

          setReservations(blocks[blockIndex].resv || []);
        } else {
          setSelectedBlock(null);
          setReservations([]);
        }
      } else {
        setReservations([]);
      }
    } else {
      setSelectedBlock(null);
      setReservations([]);
    }
  }, [blocks, selectedBlock]);

  useEffect(() => {
    if (selectedSpace && selectedBlock) {
      if (selectedBlock.parentSpace !== selectedSpace.name) {
        setSelectedBlock(null);
      }
    }
  }, [selectedSpace, selectedBlock]);

  useEffect(() => {
    if (!isEmpty(reservations)) {
      setSelectedRows((prev) => {
        return prev.filter(row => reservations.find(x => x.id === row.id));
      });
    } else {
      setSelectedRows([]);
    }
  }, [reservations]);

  const refresh = useCallback(() => {
    (async() => {
      try {
        setRefreshing(true);
        await dispatch(fetchSpacesAsync());
      } catch (e) {
        console.log("ERROR");
        console.log("------------------");
        console.log(e);
        console.log("------------------");
        enqueueSnackbar(e.message, { variant: "error" });
      } finally {
        setRefreshing(false);
      }
    })();
  }, [dispatch, enqueueSnackbar]);

  function onSubmit() {
    (async () => {
      try {
        setSending(true);
        await dispatch(deleteBlockResvsAsync({ space: selectedBlock.parentSpace, block: selectedBlock.name, body: selectedRows.map(r => r.id) }));
        setSelectedRows([]);
        enqueueSnackbar("Successfully removed IP Block reservation(s)", { variant: "success" });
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

  const noRowsOverlay = useMemo(() => {
    return (
      <Fragment>
        { selectedBlock
          ? <Typography
              variant="overline"
              sx={{
                display: "block",
                mt: 1
              }}>
              {
                filterActive ?
                "No Active Reservations Found for Selected Block" :
                "No Reservations Found for Selected Block"
              }
            </Typography>
          : <Typography
              variant="overline"
              sx={{
                display: "block",
                mt: 1
              }}>
              Please Select a Space & Block
            </Typography>
        }
      </Fragment>
    );
  }, [selectedBlock, filterActive]);

  return (
    <ReservationContext value={{ copied, setCopied }}>
      <AddReservation
        open={newResvOpen}
        handleClose={() => setNewResvOpen(false)}
        selectedSpace={selectedSpace}
        selectedBlock={selectedBlock}
      />
      <Box sx={{ display: 'flex', flexDirection: 'column', height: '100%', width: '100%'}}>
        <Box sx={{ display: 'flex', flexDirection: 'row', gap: '8px', pt: 2, pb: 2, pr: 3, pl: 3, alignItems: 'center', borderBottom: 1, borderColor: 'divider' }}>
          <Box sx={{ display: 'flex', flexDirection: 'row', gap: '8px' }}>
            <Autocomplete
              forcePopupIcon={false}
              size="small"
              options={sortBy(spaces, 'name')}
              getOptionLabel={(option) => option.name}
              inputValue={spaceInput}
              onInputChange={(event, newInputValue) => setSpaceInput(newInputValue)}
              value={selectedSpace}
              onChange={(event, newValue) => setSelectedSpace(newValue)}
              isOptionEqualToValue={
                (option, value) => {
                  const newOption = pick(option, ['name']);
                  const newValue = pick(value, ['name']);

                  return isEqual(newOption, newValue);
                }
              }
              noOptionsText={ !spaces ? "Loading..." : "No Spaces" }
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
              renderOption={(props, option) => {
                // MUI passes a key built from the option's label, which would override our own once spread
                const { key, ...optionProps } = props;

                return (
                  <li key={option.name} {...optionProps}>
                    {option.name}
                  </li>
                );
              }}
              slots={{
                popper: AutocompleteWidePopper
              }}
            />
            <Autocomplete
              disabled={selectedSpace === null}
              forcePopupIcon={false}
              size="small"
              options={(blocks && selectedSpace) ? sortBy(blocks.filter((x) => x.parentSpace === selectedSpace.name), 'name') : []}
              getOptionLabel={(option) => option.name}
              inputValue={blockInput}
              onInputChange={(event, newInputValue) => setBlockInput(newInputValue)}
              value={(selectedBlock?.parentSpace === selectedSpace?.name) ? selectedBlock : null}
              onChange={(event, newValue) => setSelectedBlock(newValue)}
              isOptionEqualToValue={
                (option, value) => {
                  const newOption = pick(option, ['id', 'name']);
                  const newValue = pick(value, ['id', 'name']);

                  return isEqual(newOption, newValue);
                }
              }
              sx={{ width: 300 }}
              renderInput={(params) => (
                <TextField
                  {...params}
                  label="Block"
                  placeholder="Please Select Block..."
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
            <TextField
              disabled
              id="block-cidr-read-only"
              label="Network"
              size="small"
              value={ selectedBlock ? selectedBlock.cidr : "" }
              sx={{
                width: '11ch'
              }}
            />
          </Box>
          { selectedBlock &&
            <Box sx={{ display: 'flex', flexDirection: 'row', ml: 4, alignItems: 'center', gap: 2 }}>
              <Typography variant="body1" sx={{ fontStyle: 'italic', userSelect: 'none' }}>
                {`Active: ${countsPending ? '...' : activeCount}`}
              </Typography>
              { !countsPending && settledCount > 0 &&
                <Typography variant="body1" sx={{ fontStyle: 'italic', userSelect: 'none' }}>
                  {`Settled: ${settledCount}${filterActive ? ' (Hidden)' : ''}`}
                </Typography>
              }
            </Box>
          }
          <Box sx={{ display: 'flex', ml: 'auto' }}>
            <Tooltip
              title="Remove"
              placement="top"
              style={{
                visibility: (isEmpty(selectedRows) || refreshing) ? 'hidden' : 'visible'
              }}
            >
              <span>
                <IconButton
                  color="error"
                  aria-label="Remove"
                  component="span"
                  disabled={sending}
                  onClick={onSubmit}
                >
                  <ClearOutlined />
                </IconButton>
              </span>
            </Tooltip>
          </Box>
          <Box sx={{ display: 'flex' }}>
            <Tooltip title="Refresh" placement="top" >
              <span>
                <IconButton
                  aria-label="Refresh"
                  color="primary"
                  size="small"
                  onClick={refresh}
                  disabled={sending || refreshing || !selectedSpace || !selectedBlock }
                >
                  <Refresh />
                </IconButton>
              </span>
            </Tooltip>
          </Box>
        </Box>
        <Box sx={{ flexGrow: 1, pb: 3, pr: 3, pl: 3, overflowY: 'auto', overflowX: 'hidden' }}>
          <Box sx={{ pt: 4, height: "100%" }}>
            <DataGrid
              viewSettingKey="reservations"
              rowData={gridData}
              columnDefs={columns}
              onRowSelectionChanged={onRowSelectionChanged}
              multiSelect={true}
              checkboxSelect={true}
              idProperty="rowKey"
              isRowSelectable={isReservationSelectable}
              extraMenuItems={extraMenuItems}
              isLoading={sending || refreshing}
              noRowsOverlay={noRowsOverlay}
              actionsCellRenderer={actionsCellRenderer}
            />
          </Box>
        </Box>
      </Box>
    </ReservationContext>
  );
}

export default Reservations;