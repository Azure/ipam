import { SEVERITY_COLOR } from './notificationConstants';

// Resolve the MUI palette color for a notification severity. The returned value
// doubles as a theme palette color key (info | warning | error).
export function getSeverityColor(severity) {
  return SEVERITY_COLOR[severity] ?? 'info';
}
