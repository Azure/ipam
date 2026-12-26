import { useState, useRef, useMemo, useCallback, useEffect, useId, createContext, memo, use } from "react";
import { AgGridReact } from "ag-grid-react";
import {
  Box,
  Menu,
  MenuItem,
  ListItemIcon,
  CircularProgress,
  Divider,
  Typography,
} from "@mui/material";
import {
  TaskAltOutlined,
  CancelOutlined,
  ExpandCircleDownOutlined,
  FileDownloadOutlined,
  FileUploadOutlined,
  ReplayOutlined,
  ViewColumnOutlined,
  ChevronRightOutlined,
  CheckOutlined,
  FilterListOffOutlined
} from '@mui/icons-material';
import { useTheme } from '@mui/material/styles';
import { useSnackbar } from 'notistack';
import { SpinnerDotted } from 'spinners-react';

import { DataGridContext } from './dataGridContext';
import { gridTheme as borderedGridTheme, gridThemeNoBorder } from '../gridTheme';
import '../agGridSetup';
import { useSavedView } from '../useSavedView';
import { ACTIONS_COLUMN_FIELD, DEFAULT_FLEX, canGrow, isAlwaysShown, keepGridFilled } from '../gridColumns';

// Constants
const DEFAULT_VIEW_SETTING_KEY = 'defaultGrid';

// ============================================================================
// Column Visibility Menu Component
// ============================================================================

// The columns the user can show or hide, in the order the grid presents them, named as their headers
// show them. An entry is disabled while its column is the only shown one that can grow, as hiding it
// would leave the grid's columns unable to fill its width.
const readMenuColumns = (gridApi) => {
  const columns = gridApi?.getAllGridColumns() ?? [];
  const shownThatCanGrow = columns.filter((column) => column.isVisible() && canGrow(column.getColDef())).length;

  return columns
    .filter((column) => !isAlwaysShown(column.getColDef()))
    .map((column) => ({
      colId: column.getColId(),
      name: gridApi.getDisplayNameForColumn(column, 'header'),
      visible: column.isVisible(),
      disabled: column.isVisible() && canGrow(column.getColDef()) && shownThatCanGrow === 1,
    }));
};

const ColumnVisibilityMenu = memo(({ anchorEl, open, onClose, columns, onToggle }) => {
  if (!open) return null;

  return (
    <Menu
      anchorEl={anchorEl}
      open={open}
      onClose={onClose}
      anchorOrigin={{ horizontal: 'left', vertical: 'top' }}
      transformOrigin={{ horizontal: 'right', vertical: 'top' }}
      slotProps={{
        paper: {
          elevation: 0,
          sx: {
            overflow: 'visible',
            filter: 'drop-shadow(0px 2px 8px rgba(0,0,0,0.32))',
            mt: 0,
            minWidth: 200,
          },
        },
      }}
    >
      {columns.map((col) => (
        <MenuItem
          key={col.colId}
          onClick={() => onToggle(col.colId)}
          disabled={col.disabled}
          sx={{
            padding: '8px 16px',
            display: 'flex',
            alignItems: 'center'
          }}
        >
          <ListItemIcon
            sx={{
              minWidth: 'auto',
              marginRight: 1,
              visibility: col.visible ? 'visible' : 'hidden'
            }}
          >
            <CheckOutlined fontSize="small" color="primary" />
          </ListItemIcon>
          <Box
            component="span"
            sx={{
              fontSize: '0.875rem'
            }}
          >
            {col.name}
          </Box>
        </MenuItem>
      ))}
    </Menu>
  );
});

ColumnVisibilityMenu.displayName = 'ColumnVisibilityMenu';

// ============================================================================
// Header Menu Placeholder Component (renders icon in grid header)
// ============================================================================
const HeaderMenuPlaceholder = memo(() => {
  const { saving, sendResults, menuOpen, setMenuOpen, setMenuAnchor, menuId } = use(DataGridContext);

  const handleClick = useCallback((event) => {
    if (!saving && sendResults === null) {
      event.stopPropagation();
      setMenuOpen(prev => !prev);
    }
  }, [setMenuOpen, saving, sendResults]);

  const handleKeyDown = useCallback((event) => {
    if (saving || sendResults !== null) return;
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      event.stopPropagation();
      setMenuOpen(prev => !prev);
    }
  }, [saving, sendResults, setMenuOpen]);

  return (
    <Box
      // The menu is anchored to this element, and is no longer shown if the grid removes it
      ref={setMenuAnchor}
      onClick={handleClick}
      onKeyDown={handleKeyDown}
      sx={{
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        height: "100%",
        width: "100%",
        cursor: (!saving && sendResults === null) ? "pointer" : "default",
      }}
      role="button"
      tabIndex={0}
      aria-label="Actions"
      aria-haspopup="menu"
      aria-expanded={menuOpen ? 'true' : 'false'}
      aria-controls={menuId}
    >
      {saving && <CircularProgress size={20} />}
      {sendResults !== null && !saving && (
        sendResults ? <TaskAltOutlined color="success" /> : <CancelOutlined color="error" />
      )}
      {!saving && sendResults === null && <ExpandCircleDownOutlined />}
    </Box>
  );
});

HeaderMenuPlaceholder.displayName = 'HeaderMenuPlaceholder';

// ============================================================================
// Standalone Header Menu Component (outside of AG Grid)
// ============================================================================
const StandaloneHeaderMenu = memo(({ viewSettingKey = DEFAULT_VIEW_SETTING_KEY, extraMenuItems = [] }) => {
  const {
    saveConfig,
    loadConfig,
    resetConfig,
    toggleColumnVisibility,
    gridRef,
    menuOpen,
    setMenuOpen,
    menuAnchor,
    hasSavedView,
    menuId
  } = use(DataGridContext);

  const [columnMenuOpen, setColumnMenuOpen] = useState(false);
  const [columnMenuAnchor, setColumnMenuAnchor] = useState(null);
  const [menuColumns, setMenuColumns] = useState([]);

  const handleMenuClose = useCallback(() => {
    setMenuOpen(false);
  }, [setMenuOpen]);

  const handleMenuAction = useCallback((action) => {
    action();
    setMenuOpen(false);
  }, [setMenuOpen]);

  const handleExtraMenuItemClick = useCallback((item) => {
    if (item.onClick) {
      item.onClick();
    }
    if (item.closeMenuAfterClick !== false) {
      setMenuOpen(false);
    }
  }, [setMenuOpen]);

  const handleClearFilters = useCallback(() => {
    if (gridRef?.current?.api) {
      gridRef.current.api.setFilterModel(null);
    }
    setMenuOpen(false);
  }, [gridRef, setMenuOpen]);

  // Columns are read when the menu opens and after each change, as the grid can reorder them at any time
  const handleColumnMenuOpen = useCallback((event) => {
    event.stopPropagation();
    setMenuColumns(readMenuColumns(gridRef.current?.api));
    setColumnMenuAnchor(event.currentTarget);
    setColumnMenuOpen(true);
  }, [gridRef]);

  const handleColumnToggle = useCallback((colId) => {
    toggleColumnVisibility(colId);
    setMenuColumns(readMenuColumns(gridRef.current?.api));
  }, [toggleColumnVisibility, gridRef]);

  const handleColumnMenuClose = useCallback(() => {
    setColumnMenuOpen(false);
    setColumnMenuAnchor(null);
  }, []);

  const generateMenuKey = useCallback((item, index) => {
    return item.key || `extra-menu-item-${index}`;
  }, []);

  if (!menuAnchor) return null;

  return (
    <>
      <Menu
        id={menuId}
        anchorEl={menuAnchor}
        open={menuOpen}
        onClose={handleMenuClose}
        slotProps={{
          paper: {
            elevation: 0,
            sx: {
              overflow: 'visible',
              filter: 'drop-shadow(0px 2px 8px rgba(0,0,0,0.32))',
              mt: 1.5,
              '&::before': {
                content: '""',
                display: 'block',
                position: 'absolute',
                top: 0,
                right: 28,
                width: 10,
                height: 10,
                bgcolor: 'background.paper',
                transform: 'translateY(-50%) rotate(45deg)',
                zIndex: 0,
              },
            },
          },

          list: {
            'aria-label': 'Table settings menu',
            disableListWrap: true
          }
        }}
        transformOrigin={{ horizontal: 'center', vertical: 'top' }}
        anchorOrigin={{ horizontal: 'center', vertical: 'bottom' }}>
        {/* Extra menu items passed from parent */}
        {extraMenuItems.map((item, index) => (
          <MenuItem
            key={generateMenuKey(item, index)}
            onClick={() => handleExtraMenuItemClick(item)}
            disabled={item.disabled}
          >
            {item.icon && (
              <ListItemIcon>
                <item.icon fontSize="small" />
              </ListItemIcon>
            )}
            {item.label}
          </MenuItem>
        ))}

        {extraMenuItems.length > 0 && <Divider />}

        <MenuItem
          onClick={() => handleMenuAction(loadConfig)}
          disabled={!hasSavedView}
        >
          <ListItemIcon>
            <FileDownloadOutlined fontSize="small" />
          </ListItemIcon>
          Load Saved View
        </MenuItem>

        <MenuItem onClick={() => handleMenuAction(saveConfig)}>
          <ListItemIcon>
            <FileUploadOutlined fontSize="small" />
          </ListItemIcon>
          Save Current View
        </MenuItem>

        <MenuItem onClick={() => handleMenuAction(resetConfig)}>
          <ListItemIcon>
            <ReplayOutlined fontSize="small" />
          </ListItemIcon>
          Reset Default View
        </MenuItem>

        <Divider />

        <MenuItem onClick={handleClearFilters}>
          <ListItemIcon>
            <FilterListOffOutlined fontSize="small" />
          </ListItemIcon>
          Clear All Filters
        </MenuItem>

        <MenuItem onClick={handleColumnMenuOpen}>
          <ListItemIcon>
            <ViewColumnOutlined fontSize="small" />
          </ListItemIcon>
          Manage Columns
          <ChevronRightOutlined
            fontSize="small"
            sx={{ marginLeft: 'auto', marginRight: '-8px' }}
          />
        </MenuItem>
      </Menu>
      <ColumnVisibilityMenu
        anchorEl={columnMenuAnchor}
        open={columnMenuOpen}
        onClose={handleColumnMenuClose}
        columns={menuColumns}
        onToggle={handleColumnToggle}
      />
    </>
  );
});

StandaloneHeaderMenu.displayName = 'StandaloneHeaderMenu';

// ============================================================================
// Combined Overlay Component (AG Grid v35+)
// ============================================================================

// Context for passing reactive overlay config to CombinedOverlay.
// React context changes bypass React.memo, ensuring overlays re-render
// when parent state changes — even when AG Grid itself doesn't propagate
// updated overlayComponentParams to an already-visible overlay.
const OverlayContext = createContext(null);

/**
 * CombinedOverlay - Single overlay component for both loading and no-rows states.
 *
 * Reads the consumer-provided noRowsOverlay element from OverlayContext
 * rather than from AG Grid props, so that React context reactivity drives
 * re-renders independently of AG Grid's overlay lifecycle.
 *
 * @param {Object} props - Props from AG Grid
 * @param {'loading'|'noRows'|'noMatchingRows'} props.overlayType - Overlay type determined by AG Grid
 */
const CombinedOverlay = memo(({ overlayType }) => {
  const overlayConfig = use(OverlayContext);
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
          Loading data...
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
        No data available
      </Typography>
    </Box>
  );
});

CombinedOverlay.displayName = 'CombinedOverlay';

// ============================================================================
// Main DataGrid Component
// ============================================================================
/**
 * DataGrid - A full-featured AG Grid wrapper component for IPAM.
 *
 * This component provides a standardized grid with:
 * - Header dropdown menu with custom actions
 * - Column visibility management
 * - Save/Load/Reset view configuration (persisted via Redux)
 * - Dark/Light theme support
 * - Single and multi-row selection
 * - Loading overlay
 * - Copy-on-double-click (enabled by default)
 *
 * @param {string} props.viewSettingKey - Required. Unique identifier for view persistence (e.g., 'networks', 'spaces').
 * @param {Array} props.rowData - The data to display in the grid
 * @param {Array} props.columnDefs - Column definitions
 * @param {Function} props.onRowSelectionChanged - Callback when selection changes (receives array for multiSelect, single row otherwise)
 * @param {boolean} props.multiSelect - Enable multi-row selection (default: false)
 * @param {boolean} props.checkboxSelect - Show checkboxes and only allow selection via checkbox click (default: false)
 * @param {boolean} props.readOnlySelection - Show initialSelectedRows as selected without letting the user change the selection (default: false)
 * @param {Array} props.extraMenuItems - Additional menu items for the header dropdown
 * @param {Array} props.initialSelectedRows - Rows to select initially
 * @param {Object} props.rowClassRules - AG Grid row class rules for conditional row styling
 * @param {Function} props.isRowSelectable - Callback receiving a row node, returning false for rows which cannot be selected
 * @param {boolean} props.isLoading - Show loading overlay (default: false)
 * @param {React.ReactNode} props.noRowsOverlay - Custom element to display when grid has no rows (reactive via OverlayContext)
 * @param {boolean} props.copyOnDoubleClick - Copy cell value to clipboard on double-click (default: true)
 * @param {string} props.idProperty - Property to use as row ID (default: 'id')
 * @param {boolean} props.noBorder - Remove grid wrapper border (default: false) - useful when grid is inside a bordered container
 * @param {Function} props.actionsCellRenderer - Custom cell renderer for the actions column (receives params object)
 * @param {Function} props.onRowClicked - Custom row click handler (receives event object) - overrides default single-select toggle
 * @param {Function} props.onGridReady - Callback when grid is ready, receives { api, columnApi } for programmatic control
 */
const DataGrid = ({
  rowData,
  columnDefs,
  viewSettingKey = DEFAULT_VIEW_SETTING_KEY,
  onRowSelectionChanged,
  multiSelect = false,
  checkboxSelect = false,
  readOnlySelection = false,
  extraMenuItems = [],
  initialSelectedRows = [],
  rowClassRules = {},
  isRowSelectable = null,
  isLoading = false,
  noRowsOverlay = null,
  copyOnDoubleClick = true,
  idProperty = 'id',
  noBorder = false,
  actionsCellRenderer = null,
  onRowClicked = null,
  onGridReady: onGridReadyProp = null,
}) => {
  const { enqueueSnackbar } = useSnackbar();

  const gridTheme = noBorder ? gridThemeNoBorder : borderedGridTheme;

  // Overlay context value — consumed by CombinedOverlay via React context.
  // Context changes bypass React.memo, guaranteeing overlay re-renders
  // when the consumer's noRowsOverlay reference changes.
  const overlayContextValue = useMemo(() => ({
    noRowsOverlay,
  }), [noRowsOverlay]);

  // Component state
  const [menuOpen, setMenuOpen] = useState(false);
  const [menuAnchor, setMenuAnchor] = useState(null);
  // Every grid has its own Actions menu, so its id must be unique on the page
  const menuId = useId();
  const gridRef = useRef(null);
  const initialSelectionAppliedRef = useRef(false);

  // Memoized column definitions with actions column appended
  const colDefs = useMemo(() => {
    const actionsColumn = {
      field: ACTIONS_COLUMN_FIELD,
      headerName: "",
      width: 50,
      minWidth: 50,
      maxWidth: 50,
      sortable: false,
      filter: false,
      suppressMovable: true,
      // Keeps the column last, including when a saved layout doesn't list a column added since.
      lockPosition: 'right',
      suppressHeaderMenuButton: true,
      suppressSizeToFit: true,
      suppressAutoSize: true,
      resizable: false,
      headerComponent: HeaderMenuPlaceholder,
      // Action renderers read the whole row, but AG Grid refreshes a cell only when its value changes.
      // Using the row as the value refreshes the cell whenever the row is replaced.
      valueGetter: (params) => params.data,
      cellRenderer: actionsCellRenderer || (() => ''),
      cellStyle: { display: 'flex', alignItems: 'center', justifyContent: 'center' },
    };

    return [...columnDefs, actionsColumn];
  }, [columnDefs, actionsCellRenderer]);

  // Shows or hides a column from the Manage Columns menu, which only lists, and only enables, the
  // columns the user may hide.
  const toggleColumnVisibility = useCallback((colId) => {
    const gridApi = gridRef.current?.api;
    const column = gridApi?.getColumn(colId);

    if (column) {
      gridApi.setColumnsVisible([colId], !column.isVisible());
    }
  }, []);

  // ============================================================================
  // Config Management
  // ============================================================================

  const {
    hasSavedView,
    saving,
    sendResults,
    saveConfig,
    loadConfig,
    resetConfig,
    initialState,
    onGridReady: onSavedViewGridReady,
    onGridPreDestroyed,
  } = useSavedView({ gridRef, viewSettingKey, columnDefs: colDefs });

  // ============================================================================
  // Context Value
  // ============================================================================

  const gridContextValue = useMemo(() => ({
    saving,
    sendResults,
    toggleColumnVisibility,
    saveConfig,
    loadConfig,
    resetConfig,
    gridRef,
    menuOpen,
    setMenuOpen,
    menuAnchor,
    setMenuAnchor,
    hasSavedView,
    menuId,
  }), [
    saving,
    sendResults,
    toggleColumnVisibility,
    saveConfig,
    loadConfig,
    resetConfig,
    menuOpen,
    menuAnchor,
    hasSavedView,
    menuId,
  ]);

  // ============================================================================
  // Grid Configuration
  // ============================================================================

  const defaultColDef = useMemo(() => ({
    initialFlex: DEFAULT_FLEX,
    resizable: true,
    filter: true,
    floatingFilter: true,
  }), []);

  const rowSelection = useMemo(() => ({
    mode: multiSelect ? 'multiRow' : 'singleRow',
    checkboxes: checkboxSelect,
    // For single-select, we handle click selection manually to support toggle behavior.
    // Keyboard selection needs a focused cell, which suppressCellFocus rules out, so with
    // no checkboxes and no click selection the user has no way to change a read-only selection.
    enableClickSelection: (multiSelect && !readOnlySelection) ? !checkboxSelect : false,
    headerCheckbox: checkboxSelect && multiSelect,
    // AG Grid's default of 'all' would also select and clear rows hidden by a column filter.
    selectAll: 'filtered',
    // A checkbox that can never be checked still takes focus, so it is hidden rather than disabled.
    ...(isRowSelectable && { isRowSelectable, hideDisabledCheckboxes: true }),
  }), [multiSelect, checkboxSelect, readOnlySelection, isRowSelectable]);

  // ============================================================================
  // Event Handlers
  // ============================================================================

  const onColumnMoved = useCallback(() => {
    // Column move logic can be added here if needed
  }, []);

  // Initial row selection handling
  const initialRowSelection = useMemo(() => {
    if (!initialSelectedRows || initialSelectedRows.length === 0) {
      return {};
    }

    return initialSelectedRows.reduce((acc, row) => {
      const rowId = row[idProperty];
      if (rowId !== undefined && rowId !== null) {
        acc[rowId] = true;
      }
      return acc;
    }, {});
  }, [initialSelectedRows, idProperty]);

  const onGridReady = useCallback((params) => {
    const { api } = params;

    onSavedViewGridReady(params);

    // Apply initial selection when grid is ready and has data
    if (Object.keys(initialRowSelection).length > 0 && !initialSelectionAppliedRef.current) {
      requestAnimationFrame(() => {
        api.deselectAll();

        api.forEachNode((node) => {
          const rowId = node.data?.[idProperty];
          if (rowId !== undefined && rowId !== null && initialRowSelection[rowId]) {
            node.setSelected(true);
          }
        });

        initialSelectionAppliedRef.current = true;

        if (onRowSelectionChanged) {
          const selectedRows = api.getSelectedRows();
          onRowSelectionChanged(selectedRows);
        }
      });
    }

    // Call external onGridReady callback if provided
    if (onGridReadyProp) {
      onGridReadyProp(params);
    }
  }, [initialRowSelection, onRowSelectionChanged, idProperty, onSavedViewGridReady, onGridReadyProp]);

  // Reset selection state when initialSelectedRows changes
  useEffect(() => {
    initialSelectionAppliedRef.current = false;
  }, [initialSelectedRows]);

  // Apply selection when initialSelectedRows changes after grid is ready
  // Only runs when initialSelectedRows is explicitly provided (not the default empty array)
  useEffect(() => {
    const gridApi = gridRef.current?.api;
    if (!gridApi) return;

    // Only apply if we have rows to select
    if (Object.keys(initialRowSelection).length === 0) {
      return;
    }

    // Apply selection
    requestAnimationFrame(() => {
      gridApi.deselectAll();

      gridApi.forEachNode((node) => {
        if (node.data?.[idProperty] && initialRowSelection[node.data[idProperty]]) {
          node.setSelected(true);
        }
      });

      initialSelectionAppliedRef.current = true;
    });
  }, [initialRowSelection, idProperty]);

  // Handle selection changes (primarily for multi-select mode)
  const onSelectionChanged = useCallback(() => {
    // For single-select, we handle selection in onRowClicked to support toggle behavior
    if (!multiSelect) return;

    const gridApi = gridRef.current?.api;
    if (!gridApi || !onRowSelectionChanged) return;

    const selectedRows = gridApi.getSelectedRows();
    onRowSelectionChanged(selectedRows);
  }, [onRowSelectionChanged, multiSelect]);

  // Handle row click for single-select toggle behavior
  const handleRowClicked = useCallback((event) => {
    // If custom onRowClicked handler is provided, use it instead
    if (onRowClicked) {
      onRowClicked(event);
      return;
    }

    // Only handle clicks for single-select mode
    if (multiSelect || readOnlySelection || !onRowSelectionChanged) return;

    const clickedNode = event.node;
    const wasSelected = clickedNode.isSelected();

    if (wasSelected) {
      // Clicking a selected row deselects it
      clickedNode.setSelected(false);
      onRowSelectionChanged(null);
    } else {
      // Clicking an unselected row selects it
      clickedNode.setSelected(true);
      onRowSelectionChanged(event.data);
    }
  }, [multiSelect, readOnlySelection, onRowSelectionChanged, onRowClicked]);

  // Handle cell double-click - copies value to clipboard by default
  const handleCellDoubleClick = useCallback((params) => {
    if (copyOnDoubleClick && params.colDef.field !== ACTIONS_COLUMN_FIELD) {
      const value = params.value;
      if (value !== undefined && value !== null) {
        navigator.clipboard.writeText(String(value));
        enqueueSnackbar("Cell value copied to clipboard", { variant: "success" });
      }
    }
  }, [copyOnDoubleClick, enqueueSnackbar]);

  // Get row ID from data using idProperty
  const getRowId = useCallback((params) => {
    return params.data?.[idProperty];
  }, [idProperty]);

  // ============================================================================
  // Render
  // ============================================================================

  return (
    <DataGridContext value={gridContextValue}>
      <OverlayContext value={overlayContextValue}>
      <div style={{ width: "100%", height: "100%" }}>
        <AgGridReact
          ref={gridRef}
          theme={gridTheme}
          rowData={rowData}
          columnDefs={colDefs}
          defaultColDef={defaultColDef}
          getRowId={getRowId}
          accentedSort={true}
          suppressMovableColumns={false}
          animateRows={true}
          rowSelection={rowSelection}
          suppressCellFocus={true}
          suppressColumnVirtualisation={true}
          // AG Grid waits two seconds by default, which reads as no tooltip at all.
          tooltipShowDelay={500}
          onColumnMoved={onColumnMoved}
          onColumnResized={keepGridFilled}
          onDisplayedColumnsChanged={keepGridFilled}
          onDragStarted={keepGridFilled}
          initialState={initialState}
          onGridReady={onGridReady}
          onGridPreDestroyed={onGridPreDestroyed}
          onRowClicked={handleRowClicked}
          onSelectionChanged={onSelectionChanged}
          onCellDoubleClicked={handleCellDoubleClick}
          rowClassRules={rowClassRules}
          overlayComponent={CombinedOverlay}
          loading={isLoading}
        />
        <StandaloneHeaderMenu viewSettingKey={viewSettingKey} extraMenuItems={extraMenuItems} />
      </div>
      </OverlayContext>
    </DataGridContext>
  );
};

DataGrid.displayName = 'DataGrid';

export default DataGrid;
