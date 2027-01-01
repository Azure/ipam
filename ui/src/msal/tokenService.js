import { CacheLookupPolicy, InteractionRequiredAuthError } from "@azure/msal-browser";

import { msalInstance } from "./msalInstance";
import { apiRequest } from "./authConfig";
import {
  setTabAccountId,
  setTabSignedOut,
  tabAccountId,
  tabAccountSignOut,
  tabRedirect,
  tabSignedOut,
} from "./signInRedirect";
import { readSignOut, recordChosen } from "./signOutRecord";

const GRAPH_SCOPES = ["User.Read", "Directory.Read.All"];

// The account this page uses, once resolvePageAccount has chosen it.
let pageAccountId = null;

// AuthHandler's responses to a request that needs the user to sign in, and to the page's account being
// removed, such as by signing out in another tab.
let handlers = {};

/**
 * Choose the account this page uses once MSAL has processed any response that loaded it, and return
 * "account" once it has one, "removed" if the tab was signed out, such as by signing out in another tab,
 * "mismatch" if signing in again for the tab's account returned a different one, "choose" if the user
 * needs to pick the account, or "none" if none is cached.
 *
 * Deciding which account to use is the application's responsibility, as MSAL's documentation describes. The
 * page keeps its account even if another tab makes a different account active in the storage tabs share,
 * and the tab keeps it across reloads, so another tab can't change which account the page uses.
 * A tab that was signed out stays signed out until the user signs in from it, even if another tab signs in.
 *
 * Signing out ends only that account's Microsoft Entra ID session, so after a sign-out from Azure IPAM (see
 * signOutRecord.js), the next sign-in asks the user to pick one. Once they have, Microsoft Entra ID decides
 * whether a fresh sign-in asks, as when there hasn't been a sign-out. The account it returns is accepted even if the
 * user hasn't picked it since, as the response doesn't say whether they picked it on Microsoft Entra ID's own
 * account picker. So:
 *
 * - A sign-in that started before the latest sign-out, or that didn't ask the user to pick while a sign-out
 *   was waiting for that, signs the tab out instead. Signing in again for the tab's own account must return
 *   that account.
 * - A tab that hasn't signed in continues with the only account cached, if the user picked it when asked since
 *   the latest sign-out, or there hasn't been one. With several, the user picks: MSAL documents that its list of
 *   accounts has no order, and the active account is only the one another tab chose last.
 */
export function resolvePageAccount(result) {
  const signOut = readSignOut();

  // Whether the sign-out the tab's account was chosen after is still the latest. Never true when either was
  // unreadable, as there's then nothing to compare.
  const current = (latest) => signOut.known && latest !== undefined && latest === signOut.latest;

  const pin = (account) => {
    pageAccountId = account.homeAccountId;
    setTabAccountId(pageAccountId, signOut.known ? signOut.latest : undefined);
    return "account";
  };

  const signedOut = (reason = true) => {
    setTabSignedOut(reason);
    return reason === "mismatch" ? "mismatch" : "removed";
  };

  // A sign-in in this tab.
  if (result?.account) {
    const redirect = tabRedirect();

    if (!acceptSignIn(redirect, result.account, signOut, current)) {
      // Signing in again for the tab's own account, after no newer sign-out, returned a different account.
      const mismatch =
        redirect?.known && signOut.known && redirect.signOut === signOut.latest && redirect.account &&
        redirect.account !== result.account.homeAccountId;

      return signedOut(mismatch ? "mismatch" : true);
    }

    // Without a readable record when it started and when it returned, it can't be tied to the latest
    // sign-out, so the account is used only by this page and isn't trusted after a reload or by other tabs.
    if (!redirect?.known || !signOut.known) {
      pageAccountId = result.account.homeAccountId;
      setTabAccountId(pageAccountId, undefined);
      return "account";
    }

    if (redirect.picker && signOut.latest !== null) {
      recordChosen(result.account.homeAccountId, signOut.latest);
    }

    return pin(result.account);
  }

  const reason = tabSignedOut();

  if (reason) {
    return reason === "mismatch" ? "mismatch" : "removed";
  }

  const previous = tabAccountId();

  if (previous) {
    const account = msalInstance.getAccount({ homeAccountId: previous });

    return account && current(tabAccountSignOut()) ? pin(account) : signedOut();
  }

  const accounts = msalInstance.getAllAccounts();

  if (accounts.length > 1) {
    return "choose";
  }

  if (accounts.length === 1) {
    const [account] = accounts;
    const picked = signOut.known && (signOut.latest === null || signOut.chosen.includes(account.homeAccountId));

    return picked ? pin(account) : "choose";
  }

  return "none";
}

// Whether to accept the account a redirect from this tab signed in, from how it started (see signInStarted).
function acceptSignIn(redirect, account, signOut, current) {
  // Without a record of how it started, accept it only if there's never been a sign-out to protect.
  if (!redirect) {
    return signOut.known && signOut.latest === null;
  }

  // Without a readable sign-out record, then or now, only an account the user picked.
  if (!redirect.known || !signOut.known) {
    return redirect.picker;
  }

  // Started before the latest sign-out.
  if (redirect.signOut !== signOut.latest) {
    return false;
  }

  // Signing in again for the tab's own account.
  if (redirect.account) {
    return redirect.account === account.homeAccountId && current(tabAccountSignOut());
  }

  return redirect.picker || redirect.settled;
}

export function getPageAccountId() {
  return pageAccountId;
}

/**
 * Register AuthHandler's onInteractionRequired(request, error) and onAccountRemoved(), and return a
 * function that removes them.
 */
export function registerAuthHandlers(next) {
  handlers = next;

  return () => {
    if (handlers === next) {
      handlers = {};
    }
  };
}

/**
 * Resolve the account for token requests: the page's account, or null if it has been removed. Never
 * another account, as MSAL uses the active account for a request without one.
 */
export function getAccount() {
  return pageAccountId ? msalInstance.getAccount({ homeAccountId: pageAccountId }) : null;
}

// Token requests use only the cache and the refresh token, never MSAL's hidden iframe, so a refresh
// token that Microsoft Entra ID rejects, such as after a password reset or a revoked session, comes
// back as invalid_grant rather than as an InteractionRequiredAuthError. Either one needs the user to
// sign in again.
function needsInteraction(error) {
  return error instanceof InteractionRequiredAuthError || error?.errorCode === "invalid_grant";
}

/**
 * Acquire a token silently, as Microsoft's MSAL guidance shows, and pass a request that needs the user
 * to sign in to AuthHandler, which redirects from within the React tree as msal-react requires.
 *
 * Uses CacheLookupPolicy.AccessTokenAndRefreshToken so that
 * acquireTokenSilent will try the cache and refresh token only —
 * it will never fall back to a hidden iframe, avoiding the
 * AADSTS160021 / timed_out errors that occur when the AAD
 * browser session has expired.
 */
async function acquireTokenSilent(request) {
  const account = getAccount();

  // Without an account, MSAL would use the active account, which can be another user's.
  //
  // MSAL #9004 (https://github.com/AzureAD/microsoft-authentication-library-for-js/issues/9004): MSAL 5.24.0
  // and later can delete an account while another tab is saving it, which also lands here and shows
  // Signed out. Nothing here works around it; check this path when upgrading to MSAL's fix.
  if (!account) {
    if (pageAccountId) {
      handlers.onAccountRemoved?.();
    }

    throw new Error("No account is signed in to Azure IPAM in this window.");
  }

  try {
    return await msalInstance.acquireTokenSilent({
      ...request,
      account,
      cacheLookupPolicy: CacheLookupPolicy.AccessTokenAndRefreshToken,
    });
  } catch (error) {
    if (needsInteraction(error)) {
      handlers.onInteractionRequired?.(request, error);
    }

    throw error;
  }
}

/**
 * Acquire an access token for the IPAM Engine API.
 *
 * If the refresh token itself has expired or been revoked,
 * acquireTokenSilent fails immediately and AuthHandler redirects
 * once to re-authenticate the user.
 */
export async function getApiToken() {
  const { accessToken } = await getApiTokenDetails();

  return accessToken;
}

/**
 * Acquire an access token for the IPAM Engine API along with its expiry.
 */
export async function getApiTokenDetails() {
  const response = await acquireTokenSilent(apiRequest);

  return {
    accessToken: response.accessToken,
    expiresOn: response.expiresOn,
  };
}

/**
 * Copy an access token for the IPAM Engine API to the clipboard and return its expiry.
 *
 * MSAL renews a token close to expiry before returning it (see tokenRenewalOffsetSeconds
 * in authConfig), so the copied token always has time left on it.
 */
export async function copyApiToken() {
  const { accessToken, expiresOn } = await getApiTokenDetails();

  await window.navigator.clipboard.writeText(accessToken);

  return expiresOn;
}

/**
 * Acquire an access token for the Microsoft Graph API.
 */
export async function getGraphToken() {
  const response = await acquireTokenSilent({ scopes: GRAPH_SCOPES });

  return response.accessToken;
}
