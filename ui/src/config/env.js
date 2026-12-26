/**
 * Settings the UI reads when it starts: the app registrations it signs in with, and where the Engine is.
 *
 * Each one comes from a VITE_ environment variable when you run the UI with npm start, or from the
 * window.env object in env.js, which is written when Azure IPAM starts:
 *
 * - By ipam_init() in engine/app/main.py, in deployments where the Engine serves the UI
 * - By ui/init.sh, in the ipam-ui image of legacy multi-container deployments
 */

export const UI_APP_ID = import.meta.env.VITE_UI_ID || window['env'].VITE_UI_ID;
export const ENGINE_APP_ID = import.meta.env.VITE_ENGINE_ID || window['env'].VITE_ENGINE_ID;
export const TENANT_ID = import.meta.env.VITE_TENANT_ID || window['env'].VITE_TENANT_ID;

/**
 * Returns the origin of the Engine API. If VITE_IPAM_ENGINE_URL isn't set, or isn't a valid URL,
 * it returns the UI's own origin.
 *
 * @returns {string} - Origin such as "https://ipam.contoso.com"
 */
export const getEngineURL = () => {
  try {
    const engineURL = new URL(import.meta.env.VITE_IPAM_ENGINE_URL || window['env'].VITE_IPAM_ENGINE_URL);

    return engineURL.origin;
  } catch {
    return window.location.origin;
  }
}