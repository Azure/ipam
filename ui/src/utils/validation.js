/**
 * Patterns for the names and descriptions of Azure IPAM resources, checked as the user types.
 *
 * They mirror the patterns the Engine enforces in engine/app/routers/common/validation.py, so the UI
 * rejects the same values the API does. When you change one, change the other to match.
 *
 * Every resource type uses the same two rules today. Each type still has its own name, matching the
 * Engine's constants, so one type can change without affecting the others.
 *
 * They're strings rather than RegExp objects, so pass them to new RegExp() before testing a value.
 */

// 1 to 64 letters, numbers, periods, underscores and hyphens, not starting or ending with a period,
// underscore or hyphen
const NAME_REGEX = "^(?![._-])([a-zA-Z0-9._-]){1,64}(?<![._-])$";

// 1 to 128 letters, numbers, spaces, slashes, periods, underscores and hyphens, not starting or ending
// with a space, slash, period, underscore or hyphen
const DESC_REGEX = "^(?![ /._-])([a-zA-Z0-9 /._-]){1,128}(?<![ /._-])$";

export const SPACE_NAME_REGEX = NAME_REGEX;
export const SPACE_DESC_REGEX = DESC_REGEX;

export const BLOCK_NAME_REGEX = NAME_REGEX;

export const EXTERNAL_NAME_REGEX = NAME_REGEX;
export const EXTERNAL_DESC_REGEX = DESC_REGEX;

export const EXTSUBNET_NAME_REGEX = NAME_REGEX;
export const EXTSUBNET_DESC_REGEX = DESC_REGEX;

export const EXTENDPOINT_NAME_REGEX = NAME_REGEX;
export const EXTENDPOINT_DESC_REGEX = DESC_REGEX;

export const RESERVATION_DESC_REGEX = DESC_REGEX;