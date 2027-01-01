import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useDispatch, useSelector } from "react-redux";
import { useSnackbar } from "notistack";

import { isEqual, pick } from "lodash-es";

import { canGrow, DEFAULT_FLEX, isAlwaysShown } from "./gridColumns";

import {
  selectViewSetting,
  updateMeAsync,
} from "@/app/slices/ipamSlice";

const RESULT_INDICATOR_TIMEOUT = 3000;

// The sections of AG Grid's grid state that make up a table's layout, all available in Community,
// each with a check of its shape. Filters, selection, scroll position and the like describe what the
// user is doing, not the layout.
const LAYOUT_SECTION_CHECKS = {
  columnOrder: (section) => Array.isArray(section.orderedColIds),
  columnSizing: (section) => Array.isArray(section.columnSizingModel),
  columnVisibility: (section) => Array.isArray(section.hiddenColIds),
  columnPinning: (section) => Array.isArray(section.leftColIds) && Array.isArray(section.rightColIds),
  sort: (section) => Array.isArray(section.sortModel),
};

export const LAYOUT_SECTIONS = Object.keys(LAYOUT_SECTION_CHECKS);

/**
 * Whether a saved view holds a layout a table can apply: at least one of the layout sections of
 * AG Grid's grid state, each in the shape AG Grid uses. Views in other formats, such as the pre-v4
 * format, whose sort is shaped differently, hold nothing a table can apply.
 *
 * @param {Object} view - A saved view from the user's view settings
 * @returns {boolean}
 */
export const isUsableView = (view) => {
  const present = LAYOUT_SECTIONS.filter((section) => view?.[section] != null);

  return present.length > 0 && present.every((section) => LAYOUT_SECTION_CHECKS[section](view[section]));
};

// The layout sections of a grid state, along with the version of AG Grid that produced it.
const toLayout = (state) => pick(state, ["version", ...LAYOUT_SECTIONS]);

/**
 * A saved layout fitted to the current column definitions. A layout lists every column it knew of
 * in columnOrder and every hidden one in columnVisibility, so a column added since would otherwise
 * be shown even if it's hidden by default, and placed last. Each is placed after the column before
 * it in the definitions instead, and hidden if its definition hides it.
 */
const fitLayout = (layout, columnDefs) => {
  const known = layout.columnOrder?.orderedColIds;

  if (!known) return layout;

  const order = [...known];
  const added = [];

  columnDefs.forEach((colDef, index) => {
    if (!colDef.field || order.includes(colDef.field)) return;

    const previous = columnDefs.slice(0, index).reverse().find((def) => order.includes(def.field));

    order.splice(previous ? order.indexOf(previous.field) + 1 : 0, 0, colDef.field);
    added.push(colDef);
  });

  if (added.length === 0) return layout;

  const hiddenAdded = added.filter((colDef) => colDef.hide).map((colDef) => colDef.field);
  const hidden = [...(layout.columnVisibility?.hiddenColIds ?? []), ...hiddenAdded];

  return {
    ...layout,
    columnOrder: { orderedColIds: order },
    ...(hidden.length > 0 && { columnVisibility: { hiddenColIds: hidden } }),
  };
};

/**
 * A saved layout's column sizes, with each column it doesn't size given the size its definition
 * gives it, such as a column added since. A grid opened on a layout gives such a column AG Grid's
 * default width, while one the layout is loaded into leaves it as it is, so a layout that sizes only
 * some columns would otherwise look different each way, and could overflow the grid.
 */
const fitSizing = (layout, columnDefs) => {
  const sized = layout.columnSizing?.columnSizingModel;

  if (!sized) return layout;

  const unsized = columnDefs.filter((colDef) => colDef.field && !sized.some((entry) => entry.colId === colDef.field));

  if (unsized.length === 0) return layout;

  const sizeOf = (colDef) => (colDef.flex == null && colDef.width != null
    ? { width: colDef.width }
    : { flex: colDef.flex ?? colDef.initialFlex ?? DEFAULT_FLEX });

  return {
    ...layout,
    columnSizing: { columnSizingModel: [...sized, ...unsized.map((colDef) => ({ colId: colDef.field, ...sizeOf(colDef) }))] },
  };
};

/**
 * A saved layout's hidden columns, fitted to what the grid allows. A column that's always shown,
 * such as the selection checkbox column, is shown even when the layout hides it. A layout that hides
 * every column that can grow gets the grid's default hidden columns instead, as its columns couldn't
 * fill the grid. A layout breaks these rules when it was saved before a rule applied, or through the
 * API, which doesn't know any grid's columns.
 */
const fitVisibility = (layout, columnDefs) => {
  const hidden = layout.columnVisibility?.hiddenColIds;

  if (!hidden) return layout;

  // The selection checkbox column isn't among the definitions, so an unknown column is looked up by its ID.
  const colDefFor = (colId) => columnDefs.find((colDef) => colDef.field === colId) ?? { colId };
  const shown = hidden.filter((colId) => !isAlwaysShown(colDefFor(colId)));
  const thatCanGrow = columnDefs.filter(canGrow).map((colDef) => colDef.field);

  if (thatCanGrow.length > 0 && thatCanGrow.every((field) => shown.includes(field))) {
    // Listed rather than left out, as a grid that's already open would otherwise show every column.
    const hiddenByDefault = columnDefs.filter((colDef) => colDef.hide).map((colDef) => colDef.field);

    return { ...layout, columnVisibility: { hiddenColIds: hiddenByDefault } };
  }

  if (shown.length === hidden.length) return layout;

  return { ...layout, columnVisibility: { hiddenColIds: shown } };
};

// A saved layout fitted to the current column definitions and to what the grid allows.
const fitToColumns = (layout, columnDefs) => [fitLayout, fitSizing, fitVisibility].reduce((fitted, fit) => fit(fitted, columnDefs), layout);

/**
 * Saves, loads and resets the layout of an AG Grid table, persisted in the user's view settings
 * under viewSettingKey as the layout sections of AG Grid's grid state.
 *
 * Pass initialState, onGridReady and onGridPreDestroyed to the grid. A saved layout is applied
 * through initialState when the grid is created, or with api.setState() when the user's views
 * arrive after it was created.
 *
 * @param {Object} options
 * @param {Object} options.gridRef - Ref to the AgGridReact component
 * @param {string} options.viewSettingKey - Key the layout is saved under
 * @param {Array} options.columnDefs - The grid's column definitions, which a saved layout is fitted to
 */
export function useSavedView({ gridRef, viewSettingKey, columnDefs }) {
  const dispatch = useDispatch();
  const { enqueueSnackbar } = useSnackbar();

  const viewSetting = useSelector((state) => selectViewSetting(state, viewSettingKey));

  const savedLayout = useMemo(
    () => (isUsableView(viewSetting) ? fitToColumns(toLayout(viewSetting), columnDefs) : undefined),
    [viewSetting, columnDefs]
  );
  const hasSavedView = savedLayout !== undefined;

  const [saving, setSaving] = useState(false);
  const [sendResults, setSendResults] = useState(null);

  // initialState is read only when a grid is created, and AG Grid warns if it changes afterwards,
  // so it follows the saved layout only while no grid exists.
  const [gridExists, setGridExists] = useState(false);
  const [initialState, setInitialState] = useState(savedLayout);

  if (!gridExists && !isEqual(initialState, savedLayout)) {
    setInitialState(savedLayout);
  }

  // Whether the current grid shows a saved layout, so one arriving later isn't applied over it.
  const appliedRef = useRef(false);
  const resultTimerRef = useRef(null);

  const showResult = useCallback((result) => {
    clearTimeout(resultTimerRef.current);
    setSendResults(result);
    resultTimerRef.current = setTimeout(() => setSendResults(null), RESULT_INDICATOR_TIMEOUT);
  }, []);

  useEffect(() => () => clearTimeout(resultTimerRef.current), []);

  const applySavedView = useCallback((api) => {
    if (!api || !savedLayout) return false;

    try {
      // setState resets every section it isn't given, so the rest of the grid's state is left as it is.
      const unrelated = Object.keys(api.getState()).filter((key) => key !== "version" && !LAYOUT_SECTIONS.includes(key));

      // setState leaves a column a layout doesn't mention as it is, such as at a width the user
      // dragged it to, so columns go back to their definitions first, as when the grid opens.
      api.resetColumnState();
      api.setState(savedLayout, unrelated);
      appliedRef.current = true;

      return true;
    } catch (error) {
      console.error("Error applying saved view:", error);

      return false;
    }
  }, [savedLayout]);

  const onGridReady = useCallback(({ api }) => {
    setGridExists(true);
    appliedRef.current = initialState !== undefined;

    // The user's views changed while the grid was being created.
    if (!isEqual(initialState, savedLayout)) {
      applySavedView(api);
    }
  }, [initialState, savedLayout, applySavedView]);

  const onGridPreDestroyed = useCallback(() => {
    setGridExists(false);
  }, []);

  // The user's views can arrive after the grid is created.
  useEffect(() => {
    if (gridExists && !appliedRef.current) {
      applySavedView(gridRef.current?.api);
    }
  }, [gridExists, gridRef, applySavedView]);

  const saveConfig = useCallback(async () => {
    const api = gridRef.current?.api;

    if (!api) {
      showResult(false);
      return;
    }

    const body = [
      { "op": "add", "path": `/views/${viewSettingKey}`, "value": toLayout(api.getState()) }
    ];

    try {
      setSaving(true);
      await dispatch(updateMeAsync({ body })).unwrap();
      appliedRef.current = true;
      showResult(true);
    } catch (error) {
      console.error("Error saving view:", error);
      enqueueSnackbar("Error saving view settings", { variant: "error" });
      showResult(false);
    } finally {
      setSaving(false);
    }
  }, [gridRef, viewSettingKey, dispatch, enqueueSnackbar, showResult]);

  const loadConfig = useCallback(() => {
    showResult(applySavedView(gridRef.current?.api));
  }, [gridRef, applySavedView, showResult]);

  const resetConfig = useCallback(() => {
    const api = gridRef.current?.api;

    if (!api) {
      showResult(false);
      return;
    }

    try {
      api.resetColumnState();
      api.setFilterModel(null);

      showResult(true);
    } catch (error) {
      console.error("Error resetting view:", error);
      showResult(false);
    }
  }, [gridRef, showResult]);

  return {
    hasSavedView,
    saving,
    sendResults,
    saveConfig,
    loadConfig,
    resetConfig,
    initialState,
    onGridReady,
    onGridPreDestroyed,
  };
}

export default useSavedView;