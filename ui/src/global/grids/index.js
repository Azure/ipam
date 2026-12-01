/**
 * IPAM Grid Components
 *
 * Shared AG Grid wrappers for the IPAM application.
 *
 * Usage:
 *
 * // Full-featured grid with header menu and view persistence
 * import { DataGrid } from '../../global/grids';
 *
 * // Simple grids for configuration panels (no menu, no persistence)
 * import { ConfigureGrid } from '../../global/grids';
 *
 * // Filter utilities
 * import { dateFilterParams, createArrayColumnDef } from '../../global/grids';
 */

// Main components
export { DataGrid, DataGridContext } from './DataGrid';
export { ConfigureGrid } from './ConfigureGrid';

// Saved views
export { useSavedView, isUsableView } from './useSavedView';

// Theme
export { gridTheme, gridThemeNoBorder, GRID_BORDER_COLORS } from './gridTheme';

// Utilities
export {
  arrayValueGetter,
  arrayFilterValueGetter,
  arrayTextMatcher,
  createArrayColumnDef,
  caseInsensitiveFilterParams,
  numberFilterParams,
  countFilterParams,
  dateFilterParams,
  defaultColumnSettings,
} from './utils';

// Default export is DataGrid for convenience
export { DataGrid as default } from './DataGrid';
