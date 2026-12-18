import { BrowserAuthError, BrowserAuthErrorCodes, CacheLookupPolicy, InteractionRequiredAuthError } from "@azure/msal-browser";

import { msalInstance } from "./msalInstance";
import { apiRequest } from "./authConfig";
import { setTabAccountId, setTabSignedOut, tabAccountId, tabSignedOut } from "./signInRedirect";

const GRAPH_SCOPES = ["User.Read", "Directory.Read.All"];

// The account this page uses, once resolvePageAccount has chosen it.
let pageAccountId = null;

// AuthHandler's responses to a request that needs the user to sign in, and to the page's account being
// removed, such as by signing out in another tab.
let handlers = {};

/**
 * Choose the account this page uses once MSAL has processed any response that loaded it, and return
 * "account" once it has one, "removed" if the tab was signed out, such as by signing out in another tab,
 * "choose" if several accounts are cached and none has been chosen, or "none" if none is cached.
 *
 * The page keeps that account even if another tab makes a different account active in the storage tabs
 * share, and the tab keeps it across reloads, so each tab stays signed in as the account it signed in
 * with and a page never requests tokens as an account the user didn't choose. A tab that was signed out
 * stays signed out until the user signs in from it, even if another tab signs in. A tab that hasn't
 * signed in continues with the only account signed in, and with several, the user picks: Microsoft
 * documents that MSAL's list of accounts has no order, and the active account is only the one another
 * tab chose last.
 */
export function resolvePageAccount(result) {
  const pin = (account) => {
    pageAccountId = account.homeAccountId;
    setTabAccountId(pageAccountId);
    return "account";
  };

  // A sign-in in this tab chooses its account.
  if (result?.account) {
    return pin(result.account);
  }

  if (tabSignedOut()) {
    return "removed";
  }

  const previous = tabAccountId();

  if (previous) {
    const account = msalInstance.getAccount({ homeAccountId: previous });

    if (account) {
      return pin(account);
    }

    setTabSignedOut();
    return "removed";
  }

  // A tab that hasn't signed in continues the browser's session, as a new tab does, but only when one
  // account is signed in. With several, MSAL's active account is just the one another tab signed in with
  // last, such as an elevated account, so the user picks.
  const accounts = msalInstance.getAllAccounts();

  if (accounts.length === 1) {
    return pin(accounts[0]);
  }

  return accounts.length > 0 ? "choose" : "none";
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

    throw new BrowserAuthError(BrowserAuthErrorCodes.noAccountError);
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
