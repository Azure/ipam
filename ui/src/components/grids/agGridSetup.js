/**
 * AG Grid setup shared by every grid in the application.
 *
 * Import this module for its side effects from any component that renders an AgGridReact,
 * so the modules are registered before the first grid is created, whichever grid that is.
 */

import { AllCommunityModule, ModuleRegistry, enableDevValidations } from "ag-grid-community";

ModuleRegistry.registerModules([AllCommunityModule]);

// Full diagnostics while developing. Vite replaces import.meta.env.DEV with false in production
// builds, so this call and AG Grid's validation module are left out of the deployed bundle.
if (import.meta.env.DEV) {
  enableDevValidations();
}