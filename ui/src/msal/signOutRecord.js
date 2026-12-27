// Azure IPAM's record of signing out, kept in localStorage so every tab and later browser session in this
// browser shares it. It's separate from MSAL's cache, which MSAL clears and empties when the browser closes,
// and it decides only when Azure IPAM asks the user which account to sign in with:
//
// - latest: an ID for the most recent sign-out from Azure IPAM in this browser, or null if there hasn't been
//   one. Signing out ends only that account's Microsoft Entra ID session, so another one, such as an elevated
//   account, may remain and would otherwise sign straight back in.
// - chosen: the accounts the user has picked since that sign-out, when Azure IPAM asked them to pick one.
//
// Each sign-out gets a new ID rather than being cleared, so a sign-in that started before it, or a write from
// a tab that hasn't seen it yet, can't be mistaken for one that came after it.
const LATEST = "ipam.signOut.latest";
const CHOSEN = "ipam.signOut.chosen";

/**
 * Read the record. known is false when localStorage can't be read, in which case nothing can be trusted and
 * every sign-in asks the user to pick the account. settled is true when there's no sign-out to protect, or the
 * user has picked an account since the latest one.
 */
export function readSignOut() {
  let latest;

  try {
    latest = window.localStorage.getItem(LATEST);
  } catch {
    return { known: false, latest: null, chosen: [], settled: false };
  }

  let chosen = [];

  try {
    const value = JSON.parse(window.localStorage.getItem(CHOSEN) ?? "null");

    if (latest !== null && value?.gen === latest && Array.isArray(value.accounts)) {
      chosen = value.accounts;
    }
  } catch {
    // Unreadable, so no account counts as picked.
  }

  return { known: true, latest, chosen, settled: latest === null || chosen.length > 0 };
}

// This browser is signing out of Azure IPAM. If it can't be recorded, other tabs can't learn of it, but this
// tab's own sign-out is unaffected.
export function recordSignOut() {
  try {
    window.localStorage.setItem(LATEST, window.crypto.randomUUID());
  } catch {
    // Nothing more can be done without storage.
  }
}

// The user picked this account after the sign-out with ID latest. Another tab recording a pick at the same time
// can drop one of them, which only means another new tab asks again.
export function recordChosen(homeAccountId, latest) {
  let value = null;

  try {
    value = JSON.parse(window.localStorage.getItem(CHOSEN) ?? "null");
  } catch {
    // An unreadable record is replaced.
  }

  try {
    const accounts = value?.gen === latest && Array.isArray(value.accounts) ? value.accounts : [];

    if (!accounts.includes(homeAccountId)) {
      window.localStorage.setItem(CHOSEN, JSON.stringify({ gen: latest, accounts: [...accounts, homeAccountId] }));
    }
  } catch {
    // Without storage, new tabs ask which account to use.
  }
}
