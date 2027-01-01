/**
 * Rules about columns shared by every grid in the application: which columns always stay shown, and
 * which can stretch to fill the grid's width.
 *
 * Each rule takes a column definition, so it works on a live column (column.getColDef()) as well as
 * on the definitions a saved view is checked against.
 */

import { SELECTION_COLUMN_ID } from "ag-grid-community";

/** Field of the Actions column that DataGrid and the Manage External Subnet Endpoints dialog add. */
export const ACTIONS_COLUMN_FIELD = "actions";

/**
 * Flex for a column that doesn't set its own. Flex values are whole numbers, as flex works like CSS
 * flex-grow: columns whose flex totals less than 1 share out only that part of the free width.
 */
export const DEFAULT_FLEX = 20;

const columnId = (colDef) => colDef.colId ?? colDef.field;

// The columns a grid adds itself, rather than ones holding the table's data.
const isGridColumn = (colDef) => [ACTIONS_COLUMN_FIELD, SELECTION_COLUMN_ID].includes(columnId(colDef));

/** Whether a column always stays shown: the Actions and selection checkbox columns, and any column that sets lockVisible. */
export const isAlwaysShown = (colDef) => isGridColumn(colDef) || Boolean(colDef.lockVisible);

/** Whether a column can stretch to fill the grid's width: a data column with no maxWidth. */
export const canGrow = (colDef) => !isGridColumn(colDef) && colDef.maxWidth == null;

const totalWidth = (columns) => columns.reduce((sum, column) => sum + column.getActualWidth(), 0);

// How far the shown columns are wider than the grid.
const overflowOf = (api) => {
  const { left, right } = api.getHorizontalPixelRange();

  return totalWidth(api.getAllDisplayedColumns()) - (right - left);
};

// How far each grid's columns overflowed it when the current drag started.
const overflowAtDragStart = new WeakMap();

// When the user lets go of a column's edge, that column takes up any difference the drag made between
// the shown columns and the grid's width. AG Grid takes width from the flex columns to its right, so
// dragging past the point where they reach their minimum width overflows the grid, and dragging the
// last column that can grow, which has none to its right, moves the columns after it. Correcting
// that while the drag is under way makes the columns shake, as AG Grid raises its events after the
// browser has drawn each step, so AG Grid's own resizing shows during the drag and the column
// settles once it ends. Columns that already overflowed when the drag started, such as after the
// window narrowed, can be narrowed but not widened, rather than the dragged column narrowing to make
// them fit. The column being dragged is the one in the event without flex, as resizing a column
// takes its flex away.
function fitDraggedColumn({ api, columns, finished }) {
  const dragged = columns?.find((column) => !column.getFlex());

  if (!dragged) return;

  const overflow = overflowOf(api);

  // Narrowing the columns during the drag lowers the overflow allowed, so they can't widen again.
  const allowed = Math.min(overflowAtDragStart.get(api) ?? 0, Math.max(overflow, 0));

  overflowAtDragStart.set(api, allowed);

  if (finished === false) return;

  const width = Math.max(Math.floor(dragged.getActualWidth() - (overflow - allowed)), dragged.getMinWidth());

  if (width !== dragged.getActualWidth()) {
    api.setColumnWidths([{ key: dragged, newWidth: width }]);
  }
}

/**
 * Keeps the grid's columns filling its width, so a column locked to the right, such as Actions,
 * stays at the grid's right edge, and brings back a column dragged past that point when the drag
 * ends. Pass it to onDisplayedColumnsChanged, onColumnResized and onDragStarted.
 *
 * Resizing a column takes its flex away, and AG Grid only stretches flex columns to the right of
 * the resized one, so the last shown column that can grow, which has none to its right, would leave
 * a gap. It gets the flex its definition gives it back instead, so it returns to its share of the
 * width. A flex of at least 1 also fills the grid when the shown columns' flex totals less than 1,
 * such as from a view saved with fractional flex, and lets the correction settle at once.
 */
export function keepGridFilled(event) {
  const { api, type, source, finished } = event;

  if (type === "dragStarted") {
    overflowAtDragStart.set(api, Math.max(overflowOf(api), 0));
    return;
  }

  if (source === "uiColumnResized") {
    fitDraggedColumn(event);
  }

  // A resize is still being dragged
  if (finished === false) return;

  const growing = api.getAllDisplayedColumns().filter((column) => canGrow(column.getColDef()));
  const last = growing.at(-1);

  if (!last) return;

  const totalFlex = growing.reduce((total, column) => total + (column.getFlex() ?? 0), 0);

  if (!last.getFlex() || totalFlex < 1) {
    const colDef = last.getColDef();
    const flex = Math.max(colDef.flex ?? colDef.initialFlex ?? DEFAULT_FLEX, 1);

    api.applyColumnState({ state: [{ colId: last.getColId(), flex }] });
  }
}
