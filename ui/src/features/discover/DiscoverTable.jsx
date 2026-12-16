import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useSelector } from 'react-redux';
import { useLocation } from "react-router";

import { useTheme } from '@mui/material/styles';

import {
  Box,
  Tooltip,
  IconButton,
  ClickAwayListener,
  Typography
} from "@mui/material";

import {
  ChevronRight
} from "@mui/icons-material";

import Shrug from "@/img/pam/Shrug";

import { DataGrid } from "@/components/grids";

import ItemDetails from "./ItemDetails";

import { TableContext } from "./tableContext";

// ============================================================================
// Styles
// ============================================================================

const openStyle = {
  right: 0,
  transition: "all 0.5s ease-in-out",
};

const closedStyle = {
  right: -300,
  transition: "all 0.5s ease-in-out",
};

// ============================================================================
// Helper Functions
// ============================================================================

/**
 * Maps an IPAM filter operator to its AG Grid text filter type.
 * Anything unrecognized falls back to a substring match.
 */
const TEXT_FILTER_TYPES = {
  equals: 'equals',
  contains: 'contains'
};

/**
 * Converts a single filter entry to its AG Grid filter model fragment.
 */
function toAgGridFilter(entry) {
  const { name, operator, type, value } = entry;

  if (type === 'number') {
    return {
      [name]: {
        filterType: 'number',
        type: 'equals',
        filter: value
      }
    };
  }

  return {
    [name]: {
      filterType: 'text',
      type: TEXT_FILTER_TYPES[operator] ?? 'contains',
      filter: value
    }
  };
}

/**
 * Maps filter state from location.state to AG Grid filter model format.
 * Accepts a single filter object or an array of filter objects.
 *
 * @param {Object|Array} filterState
 * @returns {Object|null} AG Grid filter model
 */
function mapFilterStateToAgGridModel(filterState) {
  if (!filterState) return null;

  // Array of filters (multi-field drill-down)
  if (Array.isArray(filterState)) {
    if (filterState.length === 0) return null;

    const model = filterState.reduce((acc, entry) => {
      if (entry?.name && entry?.value) {
        Object.assign(acc, toAgGridFilter(entry));
      }
      return acc;
    }, {});

    // An empty model would clear every filter, which reads as a successful
    // drill-down into the full table. Treat it as no filter at all instead.
    return Object.keys(model).length > 0 ? model : null;
  }

  // Single filter object (search bar / simple drill-down)
  if (!filterState.name || !filterState.value) return null;
  return toAgGridFilter(filterState);
}

/**
 * Ensures any columns targeted by the filter model are visible in the grid.
 * This prevents the confusing UX of hidden columns being silently filtered.
 */
function showFilteredColumns(api, filterModel) {
  if (!api || !filterModel) return;

  const hiddenFiltered = Object.keys(filterModel).filter((field) => {
    const col = api.getColumn(field);
    return col && !col.isVisible();
  });

  if (hiddenFiltered.length > 0) {
    api.setColumnsVisible(hiddenFiltered, true);
  }
}

// ============================================================================
// Main Component
// ============================================================================

export default function DiscoverTable(props) {
  const { config, columns, detailsMap } = props.map;

  const [loading, setLoading] = useState(true);
  const [rowData, setRowData] = useState({});
  const [menuExpand, setMenuExpand] = useState(false);

  const stateData = useSelector(config.apiFunc);

  const gridApiRef = useRef(null);
  const filterAppliedRef = useRef(false);

  const location = useLocation();
  const theme = useTheme();

  // Handle grid ready - store API reference and apply URL-based filter
  const handleGridReady = useCallback((params) => {
    gridApiRef.current = params.api;

    // Apply filter from URL state if present and not already applied
    if (location.state && !filterAppliedRef.current) {
      const filterModel = mapFilterStateToAgGridModel(location.state);
      if (filterModel) {
        // Small delay to ensure grid is fully initialized
        setTimeout(() => {
          showFilteredColumns(params.api, filterModel);
          params.api.setFilterModel(filterModel);
          filterAppliedRef.current = true;
        }, 100);
      }
    }
  }, [location.state]);

  // Reset filter applied flag when location changes
  useEffect(() => {
    filterAppliedRef.current = false;

    // Apply new filter if grid is ready
    if (gridApiRef.current && location.state) {
      const filterModel = mapFilterStateToAgGridModel(location.state);
      if (filterModel) {
        showFilteredColumns(gridApiRef.current, filterModel);
        gridApiRef.current.setFilterModel(filterModel);
        filterAppliedRef.current = true;
      }
    }
  }, [location.state]);

  // Set loading to false when data is available
  useEffect(() => {
    if (stateData) {
      setLoading(false);
    }
  }, [stateData]);

  // Render expand/details button for actions column
  const actionsCellRenderer = useCallback((params) => {
    const onClick = (e) => {
      e.stopPropagation();
      setRowData(params.data);
      setMenuExpand(true);
    };

    // The tooltip wraps the button directly, as MUI's Tooltip names the element inside it for screen readers.
    return (
      <span style={{ display: "flex", alignItems: "center", justifyContent: "center" }}>
        <Tooltip title="Details">
          <IconButton
            color="primary"
            sx={{ padding: 0 }}
            onClick={onClick}
            disableFocusRipple
            disableTouchRipple
            disableRipple
          >
            <ChevronRight />
          </IconButton>
        </Tooltip>
      </span>
    );
  }, []);

  // Render details panel
  function renderDetails() {
    return (
      <ClickAwayListener onClickAway={() => setMenuExpand(false)}>
        <Box
          style={{
            zIndex: 1000,
            position: "fixed",
            display: "flex",
            flexDirection: "row",
            top: 64,
            right: -300,
            height: "calc(100vh - 64px)",
            backgroundColor: "transparent",
            ...(menuExpand ? openStyle : closedStyle)
          }}
        >
          <Box
            sx={{
              height: "100%",
              width: "300px",
              backgroundColor: theme.palette.background.default,
              borderLeft: "1px solid lightgray"
            }}
          >
            <ItemDetails title={config.title} map={detailsMap} setExpand={setMenuExpand}/>
          </Box>
        </Box>
      </ClickAwayListener>
    );
  }

  // No rows overlay component
  const noRowsOverlay = useMemo(() => {
    return (
      <Fragment>
        <Shrug />
        <Typography
          variant="overline"
          sx={{
            display: "block",
            mt: 1
          }}>
          Nothing yet...
        </Typography>
      </Fragment>
    );
  }, []);

  return (
    <TableContext value={{ stateData, rowData, menuExpand }}>
      {renderDetails()}
      <Box sx={{ flexGrow: 1, height: "100%" }}>
        <DataGrid
          viewSettingKey={config.setting}
          rowData={stateData}
          columnDefs={columns}
          idProperty={config.idProp}
          isLoading={loading}
          noRowsOverlay={noRowsOverlay}
          actionsCellRenderer={actionsCellRenderer}
          onGridReady={handleGridReady}
        />
      </Box>
    </TableContext>
  );
}
