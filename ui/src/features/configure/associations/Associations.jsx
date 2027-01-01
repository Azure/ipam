import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useSelector, useDispatch } from "react-redux";
import { useLocation } from "react-router";
import { useTheme } from "@mui/material/styles";

import { differenceBy, intersectionBy, isEmpty, isEqual, pick, sortBy, unionBy, xorBy } from "lodash-es";

import { useSnackbar } from "notistack";

import { DataGrid } from "@/components/grids";
import AutocompleteWidePopper from "@/components/AutocompleteWidePopper";

import {
  Box,
  CircularProgress,
  IconButton,
  TextField,
  Autocomplete,
  Typography,
  Tooltip,
} from "@mui/material";

import {
  Refresh,
  SaveAlt,
  VisibilityOffOutlined,
  VisibilityOutlined,
} from "@mui/icons-material";

import {
  fetchBlock,
  fetchBlockAvailable,
} from "@/api/ipamAPI";

import {
  selectSpaces,
  selectBlocks,
  selectSubscriptions,
  fetchSpacesAsync,
  updateBlockNetworksAsync,
  getAdminStatus
} from "@/app/slices/ipamSlice";

const vNetPattern = "/Microsoft.Network/virtualNetworks/";
const vHubPattern = "/Microsoft.Network/virtualHubs/";

// Azure reports resource IDs with inconsistent casing
const networkKey = ({ id }) => id.toLowerCase();

const sameNetworks = (a, b) => isEmpty(xorBy(a, b, networkKey));

// Applies what the user added to and removed from the loaded associations to the latest ones, which someone
// else may have changed since.
function applyChanges(latest, loaded, selected) {
  const added = differenceBy(selected, loaded, networkKey);
  const removed = differenceBy(loaded, selected, networkKey);

  return unionBy(differenceBy(latest, removed, networkKey), added, networkKey);
}

function LegendItem({ color, label }) {
  return (
    <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.75 }}>
      <Box
        sx={{
          width: 12,
          height: 12,
          flexShrink: 0,
          borderRadius: '2px',
          backgroundColor: color,
          border: '1px solid',
          borderColor: 'divider'
        }}
      />
      <Typography variant='body1' sx={{ fontStyle: 'italic', userSelect: 'none' }}>
        {label}
      </Typography>
    </Box>
  );
}

const Associations = () => {
  const { enqueueSnackbar } = useSnackbar();

  const location = useLocation();

  const [spaceInput, setSpaceInput] = useState('');
  const [blockInput, setBlockInput] = useState('');

  const [selectedSpace, setSelectedSpace] = useState(location.state?.space || null);
  const [selectedBlock, setSelectedBlock] = useState(location.state?.block || null);

  const [prevBlock, setPrevBlock] = useState({});
  const [vNets, setVNets] = useState(null);
  const [initialSelection, setInitialSelection] = useState([]);
  const [selectedRows, setSelectedRows] = useState([]);
  const [sending, setSending] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [filterBlocked, setFilterBlocked] = useState(true);

  // The saved associations the selection started from, or null until they've loaded
  const [loadedRows, setLoadedRows] = useState(null);

  const latestRequestRef = useRef(0);
  const selectionRef = useRef({});

  const isAdmin = useSelector(getAdminStatus);
  const spaces = useSelector(selectSpaces);
  const blocks = useSelector(selectBlocks);
  const subscriptions = useSelector(selectSubscriptions);

  const dispatch = useDispatch();
  const theme = useTheme();

  // Shared by the grid row styling and the toolbar legend so the two cannot drift apart.
  // Selected mirrors AG Grid's own accentMix(0.12) over the grid background, not the toolbar's.
  const rowColors = useMemo(() => ({
    selected: `color-mix(in srgb, #2196f3 12%, ${theme.palette.mode === 'dark' ? 'hsl(217, 0%, 17%)' : '#ffffff'})`,
    error: theme.palette.mode === 'dark' ? 'rgb(120, 40, 40)' : 'rgb(255, 210, 210)',
    blocked: theme.palette.mode === 'dark' ? 'rgb(120, 90, 30)' : 'rgb(255, 235, 200)'
  }), [theme]);

  // Attached to every column, so the reason is reachable wherever the pointer happens to land.
  const refusalTooltip = useCallback((params) => {
    if (params.data?.active === false) {
      return "Cannot be associated: this Network no longer exists in Azure, or no longer has address space within this Block";
    }

    const blockedBy = params.data?.blockedBy;

    if (!blockedBy?.length) return null;

    const reasons = blockedBy.map((x) => {
      if (x.type === 'external') return `${x.prefix} overlaps External Network '${x.name}' (${x.cidr})`;

      // Reservations created by other users are reported without their ID.
      return x.name
        ? `${x.prefix} overlaps Reservation '${x.name}' (${x.cidr})`
        : `${x.prefix} overlaps a Reservation (${x.cidr})`;
    });

    return `Cannot be associated:\n${reasons.join('\n')}`;
  }, []);

  // Column definitions for AG Grid
  const columns = useMemo(() => [
    { field: "name", headerName: "Name", flex: 20, tooltip: refusalTooltip },
    { field: "type", headerName: "Type", flex: 9, tooltip: refusalTooltip },
    { field: "resourceGroup", headerName: "Resource Group", flex: 20, tooltip: refusalTooltip },
    { field: "subscriptionName", headerName: "Subscription Name", flex: 20, tooltip: refusalTooltip },
    { field: "subscriptionId", headerName: "Subscription ID", flex: 20, hide: true, tooltip: refusalTooltip },
    {
      field: "prefixes",
      headerName: "Prefixes",
      flex: 15,
      tooltip: refusalTooltip,
      valueGetter: (params) => {
        const value = params.data?.prefixes;
        return Array.isArray(value) ? value.join(', ') : '';
      },
      filterValueGetter: (params) => {
        const value = params.data?.prefixes;
        return Array.isArray(value) ? value.join(' ') : '';
      }
    },
  ], [refusalTooltip]);

  // Row class rules for AG Grid (stale vs blocked vs normal rows)
  const rowClassRules = useMemo(() => ({
    'ipam-block-vnet-stale': (params) => !params.data?.active,
    'ipam-block-vnet-blocked': (params) => params.data?.blockedBy?.length > 0,
    'ipam-block-vnet-normal': (params) => params.data?.active,
  }), []);

  const associatedIds = useMemo(() => new Set((loadedRows || []).map(networkKey)), [loadedRows]);

  // A Network can become blocked after it was associated, if its prefixes change in Azure. AG Grid
  // deselects rows it treats as unselectable, which would drop the association on the next save. That's
  // also why this uses the loaded associations, as the Block's own can change before the rows reload.
  const isRowSelectable = useCallback((node) => (
    !node.data?.blockedBy?.length || associatedIds.has(node.data.id.toLowerCase())
  ), [associatedIds]);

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
        } else {
          setSelectedBlock(null);
        }
      } else {
        setSelectedRows([]);
      }
    } else {
      setSelectedBlock(null);
    }
  }, [blocks, selectedBlock]);

  useEffect(() => {
    if (selectedSpace && selectedBlock) {
      if (selectedBlock.parentSpace !== selectedSpace.name) {
        setSelectedBlock(null);
      }
    }
  }, [selectedSpace, selectedBlock]);

  // Lets a request that's already running see the selection as it is when the response arrives
  useEffect(() => {
    selectionRef.current = { loadedRows, selectedRows };
  }, [loadedRows, selectedRows]);

  const mockVNet = useCallback((id) => {
    const typeLookup = { virtualnetworks: 'vNET', virtualhubs: 'vHUB' };

    const segments = id.split('/').filter(Boolean);

    const subscriptionIndex = segments.findIndex(segment => segment.toLowerCase() === 'subscriptions');
    const resourceGroupIndex = segments.findIndex(segment => segment.toLowerCase() === 'resourcegroups');

    const subscription = subscriptionIndex > -1 ? segments[subscriptionIndex + 1] : null;
    const resourceGroup = resourceGroupIndex > -1 ? segments[resourceGroupIndex + 1] : null;

    const providerIndex = segments.findIndex(segment => segment.toLowerCase() === 'microsoft.network');
    const typeSegment = providerIndex > -1 ? segments[providerIndex + 1] : null;
    const nameSegment = providerIndex > -1 ? segments[providerIndex + 2] : null;

    const mockNet = {
      name: nameSegment || id,
      id: id,
      type: typeLookup[(typeSegment || '').toLowerCase()] || 'Unknown',
      prefixes: ["ErrNotFound"],
      subnets: [],
      resourceGroup: resourceGroup ? resourceGroup.toLowerCase() : 'Unknown',
      subscriptionName: subscription ? subscriptions.find(sub => sub.subscriptionId === subscription)?.name || 'Unknown' : 'Unknown',
      subscriptionId: subscription || 'Unknown',
      tenantId: null,
      active: false
    };

    return mockNet
  }, [subscriptions]);

  // The loaded associations and the selection are set together, as the user's changes are the difference between them
  const applySelection = useCallback((rows, saved, selected = saved) => {
    const selection = intersectionBy(rows, selected, networkKey);

    setLoadedRows(intersectionBy(rows, saved, networkKey));
    setInitialSelection(selection);
    setSelectedRows(selection);
  }, []);

  const refreshData = useCallback((silent = false) => {
    (async () => {
      if(selectedBlock) {
        const request = ++latestRequestRef.current;

        try {
          if (!silent) setRefreshing(true);

          // The Block is read again, as its associations may have changed since the last background refresh
          const [data, { vnets: blockVnets }] = await Promise.all([
            fetchBlockAvailable(selectedBlock.parentSpace, selectedBlock.name),
            fetchBlock(selectedBlock.parentSpace, selectedBlock.name)
          ]);

          // A newer request, or another Block, has taken over
          if (request !== latestRequestRef.current) return;

          data.forEach((item) => {
            item['type'] = item.id.includes(vNetPattern) ? "vNET" : item.id.includes(vHubPattern) ? "vHUB" : "Unknown";
            item['subscriptionName'] = subscriptions.find(sub => sub.subscriptionId === item.subscriptionId)?.name || 'Unknown';
            item['active'] = true;
          });

          const missingData = differenceBy(blockVnets, data, networkKey).map(({ id }) => mockVNet(id));

          // Stored IDs keep the casing they were associated with, which can differ from Azure's, so rows are
          // keyed without it. Otherwise the grid would lose a row's selection when its casing changes.
          const newVNetData = [...sortBy(missingData, 'name'), ...sortBy(data, 'name')]
            .map(vnet => ({ ...vnet, rowKey: networkKey(vnet) }));

          setVNets(newVNetData);

          const { loadedRows, selectedRows } = selectionRef.current;

          if (!silent || !loadedRows) {
            applySelection(newVNetData, blockVnets);
          } else if (!sameNetworks(loadedRows, blockVnets)) {
            applySelection(newVNetData, blockVnets, applyChanges(blockVnets, loadedRows, selectedRows));
          }
        } catch (e) {
          if (request !== latestRequestRef.current) return;

          console.log("ERROR");
          console.log("------------------");
          console.log(e);
          console.log("------------------");
          enqueueSnackbar("Error fetching available IP Block networks", { variant: "error" });
        } finally {
          // A silent request can take over from one that is showing the loading state
          if (request === latestRequestRef.current) setRefreshing(false);
        }
      }
    })();
  }, [selectedBlock, subscriptions, enqueueSnackbar, mockVNet, applySelection]);

  function onSubmit() {
    (async () => {
      try {
        setSending(true);

        const { vnets: latest } = await fetchBlock(selectedBlock.parentSpace, selectedBlock.name);
        const networks = applyChanges(latest, loadedRows, selectedRows).map(({ id }) => ({ id }));

        // The test refuses the save if the Block's networks have changed since they were read above
        const saved = await dispatch(updateBlockNetworksAsync({
          space: selectedBlock.parentSpace,
          block: selectedBlock.name,
          body: [
            { op: "test", path: "", value: latest },
            { op: "replace", path: "", value: networks }
          ]
        })).unwrap();

        applySelection(vNets, saved);
        enqueueSnackbar("Successfully updated IP Block vNets", { variant: "success" });
      } catch (e) {
        console.log("ERROR");
        console.log("------------------");
        console.log(e);
        console.log("------------------");
        enqueueSnackbar(e.message, { variant: "error" });
        // Someone else's change may be why the save was refused, so bring in the latest
        dispatch(fetchSpacesAsync()).catch(() => {});
      } finally {
        setSending(false);
      }
    })();
  }

  useEffect(() => {
    if(selectedBlock && subscriptions) {
      const newBlock = {
        identity: {
          id: selectedBlock.id,
          name: selectedBlock.name,
          cidr: selectedBlock.cidr
        },
        data: {
          vnets: selectedBlock.vnets,
          occupants: [...selectedBlock.externals, ...selectedBlock.resv.filter(({ settledAt }) => settledAt === null)]
            .map(({ id, name, cidr }) => ({ id, name, cidr }))
        }
      };

      if(isEqual(prevBlock.identity, newBlock.identity)) {
        if(!isEqual(prevBlock.data, newBlock.data)) {
          refreshData(true);
          setPrevBlock(newBlock);
        }
      } else {
        setLoadedRows(null);
        setInitialSelection([]);
        setSelectedRows([]);
        setVNets([]);
        setRefreshing(true);
        refreshData();
        setPrevBlock(newBlock);
      }
    }

    if(!selectedBlock && !isEmpty(prevBlock)) {
      latestRequestRef.current++;
      setLoadedRows(null);
      setRefreshing(false);
      setInitialSelection([]);
      setSelectedRows([]);
      setVNets([]);
      setPrevBlock({});
    }
  }, [selectedBlock, subscriptions, prevBlock, refreshData]);

  // Derive filtered grid data synchronously to prevent a flash of
  // the no-rows overlay when networks or filter state changes.
  const gridData = useMemo(() => {
    if (!vNets || !filterBlocked) return vNets;

    // An associated Network is never hidden, as it is a state the user has to act on and a hidden
    // row would still be submitted on save.
    return vNets.filter((vnet) => !vnet.blockedBy?.length || associatedIds.has(vnet.id.toLowerCase()));
  }, [vNets, filterBlocked, associatedIds]);

  const blockedCount = useMemo(() => (
    (vNets || []).filter((vnet) => vnet.blockedBy?.length).length
  ), [vNets]);

  const errorCount = useMemo(() => (
    (vNets || []).filter((vnet) => vnet.active === false).length
  ), [vNets]);

  // gridData is vNets when nothing is filtered, so this is zero without consulting filterBlocked.
  // It can be lower than blockedCount, as a blocked Network which is associated is never hidden.
  const hiddenCount = (vNets?.length ?? 0) - (gridData?.length ?? 0);

  const blockedLabel = hiddenCount === 0
    ? `Blocked: ${blockedCount}`
    : hiddenCount === blockedCount
      ? `Blocked: ${blockedCount} (Hidden)`
      : `Blocked: ${blockedCount} (${hiddenCount} Hidden)`;

  const extraMenuItems = useMemo(() => [
    {
      icon: filterBlocked ? VisibilityOffOutlined : VisibilityOutlined,
      label: filterBlocked ? 'Showing Available' : 'Showing All',
      onClick: () => setFilterBlocked(prev => !prev)
    }
  ], [filterBlocked]);

  // A blocked or unresolved Network anywhere in the selection fails the whole save, so it is called
  // out here rather than left to a refusal from the engine.
  const refusedSelection = useMemo(() => {
    const selectedKeys = new Set(selectedRows.map((row) => row.rowKey));

    return (vNets || []).filter((vnet) => selectedKeys.has(vnet.rowKey) && (vnet.blockedBy?.length || vnet.active === false));
  }, [selectedRows, vNets]);

  const unchanged = !loadedRows || sameNetworks(loadedRows, selectedRows);
  const loadFailed = selectedBlock && subscriptions && !loadedRows && !refreshing;
  const countsPending = sending || !subscriptions || !spaces || !blocks || !vNets || refreshing;

  // Handle selection changes from the grid
  const handleSelectionChanged = useCallback((rows) => {
    if (isAdmin) {
      setSelectedRows(rows);
    }
  }, [isAdmin]);

  // No rows overlay component
  const noRowsOverlay = useMemo(() => {
    return (
      <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'center', height: '100%' }}>
        <Typography
          variant="overline"
          sx={{
            display: "block",
            mt: 1
          }}>
          { !selectedBlock
            ? "Please Select a Space & Block"
            : loadFailed
              ? "Unable to Load Virtual Networks for Selected Block"
              : filterBlocked
                ? "No Available Virtual Networks Found for Selected Block CIDR"
                : "No Virtual Networks Found for Selected Block CIDR"
          }
        </Typography>
      </Box>
    );
  }, [selectedBlock, filterBlocked, loadFailed]);

  return (
    <Box sx={{ display: 'flex', flexDirection: 'column', height: '100%', width: '100%'}}>
      <Box sx={{ display: 'flex', flexDirection: 'row', gap: '8px', pt: 2, pb: 2, pr: 3, pl: 3, alignItems: 'center', borderBottom: 1, borderColor: 'divider' }}>
        <Box sx={{ display: 'flex', flexDirection: 'row', gap: '8px' }}>
          <Autocomplete
            disabled={refreshing || sending}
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
            disabled={selectedSpace === null || refreshing || sending}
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
        { selectedBlock && !loadFailed &&
          <Box sx={{ display: 'flex', flexDirection: 'row', ml: 4, alignItems: 'center', gap: 2 }}>
            <LegendItem
              color={rowColors.selected}
              label={countsPending ? 'Selected: ...' : `Selected: ${selectedRows.length}/${vNets ? vNets.length : '?'}`}
            />
            { !countsPending && errorCount > 0 && <LegendItem color={rowColors.error} label={`Error: ${errorCount}`} /> }
            { !countsPending && blockedCount > 0 && <LegendItem color={rowColors.blocked} label={blockedLabel} /> }
          </Box>
        }
        <Box sx={{ display: 'flex', ml: 'auto' }}>
          <Tooltip
            title={
              refusedSelection.length > 0
              ? `Deselect ${refusedSelection.map((row) => row.name).join(', ')}, which cannot be associated to this Block`
              : "Save"
            }
            placement="top"
            style={{
              visibility: (unchanged || refreshing) ? 'hidden' : 'visible'
            }}
          >
            <span>
              <IconButton
                color="success"
                aria-label="save associations"
                component="span"
                disabled={sending || refusedSelection.length > 0}
                onClick={onSubmit}
              >
                <SaveAlt />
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
                onClick={() => refreshData()}
                disabled={sending || refreshing || !selectedSpace || !selectedBlock }
              >
                <Refresh />
              </IconButton>
            </span>
          </Tooltip>
        </Box>
      </Box>
      <Box sx={{ flexGrow: 1, pb: 3, pr: 3, pl: 3, overflowY: 'auto', overflowX: 'hidden' }}>
        <Box
          sx={{
            pt: 4,
            height: "100%",
            // Stale row styling (vNets no longer present)
            // Override selection background to prevent AG Grid's blue tint
            '& .ag-row.ipam-block-vnet-stale': {
              '--ag-selected-row-background-color': rowColors.error,
              backgroundColor: `${rowColors.error} !important`,
            },
            // Blocked row styling (vNets overlapping an External Network or Reservation)
            '& .ag-row.ipam-block-vnet-blocked': {
              '--ag-selected-row-background-color': rowColors.blocked,
              backgroundColor: `${rowColors.blocked} !important`,
            },
          }}
        >
          <DataGrid
            viewSettingKey="networks"
            idProperty="rowKey"
            rowData={gridData}
            columnDefs={columns}
            extraMenuItems={extraMenuItems}
            multiSelect={true}
            checkboxSelect={isAdmin}
            readOnlySelection={!isAdmin}
            isLoading={sending || refreshing}
            initialSelectedRows={initialSelection}
            onRowSelectionChanged={handleSelectionChanged}
            rowClassRules={rowClassRules}
            isRowSelectable={isRowSelectable}
            noRowsOverlay={noRowsOverlay}
          />
        </Box>
      </Box>
    </Box>
  );
}

export default Associations;
