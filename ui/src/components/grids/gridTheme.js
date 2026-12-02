/**
 * The AG Grid theme shared by every grid in the application, and the border colour that goes with it.
 *
 * Define the theme here, once, rather than in each component, so every grid looks the same and keeps
 * the same theme object between renders.
 */

import { themeQuartz } from "ag-grid-community";

/**
 * Border colour for grids in each theme mode: Quartz's own default, its text colour at 15% opacity.
 * App adds it to the MUI theme as palette.border.grid, so a title bar or frame drawn around a grid
 * can match the grid's border with borderColor: 'border.grid'.
 */
export const GRID_BORDER_COLORS = {
  light: "rgba(24, 29, 31, 0.15)",
  dark: "rgba(255, 255, 255, 0.15)",
};

// The mode names match the data-ag-theme-mode attribute App sets on <body>, which picks the active mode.
// See https://www.ag-grid.com/react-data-grid/theming-colors/#theme-modes
function withThemeModes(params) {
  return themeQuartz
    .withParams({ ...params, borderColor: GRID_BORDER_COLORS.light, modalOverlayBackgroundColor: "rgba(255, 255, 255, 0.66)" }, "light")
    .withParams({ ...params, borderColor: GRID_BORDER_COLORS.dark, modalOverlayBackgroundColor: "rgba(0, 0, 0, 0.2)" }, "dark");
}

// Slightly tighter than Quartz's default spacing of 8
const baseParams = { spacing: 7 };

/** Theme for a grid that draws its own outer border. */
export const gridTheme = withThemeModes(baseParams);

/** Theme for a grid inside a container that already has a border. */
export const gridThemeNoBorder = withThemeModes({ ...baseParams, wrapperBorder: false, wrapperBorderRadius: 0 });
