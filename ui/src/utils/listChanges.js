/**
 * Helpers for saving a list that someone else may have changed since it was loaded
 */

import { differenceBy, unionBy } from "lodash-es";

/**
 * Applies what the user added to and removed from the loaded list to the latest one. Items are compared
 * by the key getKey returns, or as they are without it.
 */
export function applyChanges(latest, loaded, selected, getKey) {
  const added = differenceBy(selected, loaded, getKey);
  const removed = differenceBy(loaded, selected, getKey);

  return unionBy(differenceBy(latest, removed, getKey), added, getKey);
}

/**
 * The JSON Patch that replaces a list, unless it has changed since it was read.
 */
export function replaceIfUnchanged(read, updated) {
  return [
    { op: "test", path: "", value: read },
    { op: "replace", path: "", value: updated }
  ];
}
