// Values the notification center shares with the Engine's notification API: severities, audiences
// and the IDs of notifications the UI handles specially, along with how the UI ranks and colors them.
// They must match engine/app/notifications/models.py and the detectors that produce each ID.

export const NOTIFICATION_SEVERITY = {
  CRITICAL: 'critical',
  WARNING: 'warning',
  INFORMATION: 'information',
};

export const NOTIFICATION_AUDIENCE = {
  ALL: 'all',
  ADMIN: 'admin',
};

// Relative ranking used for center sorting (highest severity first)
export const SEVERITY_PRIORITY = {
  [NOTIFICATION_SEVERITY.CRITICAL]: 3,
  [NOTIFICATION_SEVERITY.WARNING]: 2,
  [NOTIFICATION_SEVERITY.INFORMATION]: 1,
};

// Map notification severity -> MUI palette color (drives color/icon)
export const SEVERITY_COLOR = {
  [NOTIFICATION_SEVERITY.CRITICAL]: 'error',
  [NOTIFICATION_SEVERITY.WARNING]: 'warning',
  [NOTIFICATION_SEVERITY.INFORMATION]: 'info',
};

// Stable id of the engine's "new version available" advisory (see the engine's
// update detector).
export const UPDATE_NOTIFICATION_ID = 'update-available';

// Stable id of the engine's setup mode notification, active while no
// administrators are designated (see the engine's setup detector).
export const SETUP_MODE_NOTIFICATION_ID = 'setup-mode';

// UI-owned copy: the noun phrase shown in the restart gate for a remediation
// that restarts the service, keyed by the notification's stable id. This is
// presentation, so it lives in the UI (the API stays UI-agnostic); unmapped
// notifications fall back to a generic phrase.
export const RESTART_REASON = {
  'registry-migration': 'the registry migration',
  'registry-dev': 'the registry migration',
};

export const DEFAULT_RESTART_REASON = 'the update';

