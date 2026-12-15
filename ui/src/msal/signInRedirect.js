// The sign-ins this tab has started with a redirect to Microsoft Entra ID, kept in sessionStorage so the
// pages that come back can tell:
//
// - awaitingReturn: a sign-in has left this tab and its result hasn't been processed yet. MSAL processes it
//   on a later page load, after navigating back to the page that started the sign-in.
// - resources: when each resource was last signed in for, from when that sign-in, or a later one, came back.
//   A request for one of them that still needs the user to sign in soon afterwards doesn't redirect again on
//   its own; the user chooses to try again. A token obtained since doesn't count: signing in for one
//   resource can leave another needing the user, and alternating between them would otherwise repeat
//   without end.
// - account: the home account ID this tab signed in with, so the tab keeps it when Azure IPAM reloads the
//   page, such as after a restart, even if another tab has since signed in with a different account.
// - signedOut: the tab's account was signed out elsewhere. It stays signed out, even across reloads and if
//   another tab signs in, until the user signs in from this tab and picks the account.
const KEY = "ipam.signIn";
const OIDC_SCOPES = new Set(["openid", "profile", "offline_access"]);

// How long a sign-in for a resource stops another being made on its own. A sign-in that didn't help shows
// up within seconds, and Conditional Access sign-in frequency asks for a new sign-in an hour apart at most.
const SIGN_IN_RECENT_MS = 10 * 60 * 1000;

const EMPTY = { awaitingReturn: false, current: null, resources: {}, account: null, signedOut: false };

// Used once sessionStorage can't be, so protection still holds for the page that's open. MSAL keeps the
// state of a redirect in sessionStorage too, so without it, sign-in can't complete anyway.
let memory = EMPTY;
let persistent = true;

function read() {
  if (!persistent) {
    return memory;
  }

  try {
    const value = window.sessionStorage.getItem(KEY);
    memory = value ? { ...EMPTY, ...JSON.parse(value) } : EMPTY;
  } catch {
    persistent = false;
  }

  return memory;
}

function write(state) {
  memory = state;

  if (!persistent) {
    return;
  }

  try {
    window.sessionStorage.setItem(KEY, JSON.stringify(state));
  } catch {
    persistent = false;
  }
}

// A key for the resource a request is for: its scopes, apart from the OpenID Connect ones MSAL adds.
function resourceKey(scopes) {
  return (scopes ?? [])
    .map((scope) => scope.toLowerCase())
    .filter((scope) => !OIDC_SCOPES.has(scope))
    .sort()
    .join(" ");
}

// Read once per page load, before MSAL processes a response.
const returned = read().awaitingReturn;

// Whether this page was loaded with a response from Microsoft Entra ID, as OAuth 2.0 sends it: state with
// either code or error, in the fragment or the query.
const response = [window.location.hash, window.location.search].some((part) => {
  const params = new URLSearchParams(part.replace(/^[#?]/, ""));
  return params.has("state") && (params.has("code") || params.has("error"));
});

// A sign-in left this tab and the page loaded without a response: the user came back another way, such as
// with Back when the browser couldn't restore the page as it was.
export function abandonedSignIn() {
  return returned && !response;
}

export function signInStarted(scopes) {
  const state = read();
  const key = resourceKey(scopes);

  write({ ...state, awaitingReturn: true, current: key, resources: { ...state.resources, [key]: Date.now() } });
}

// The redirect failed to start, the user came back with Back, or Microsoft Entra ID returned an error.
export function signInFailed() {
  const state = read();
  const { [state.current]: _failed, ...others } = state.resources;

  write({ ...state, awaitingReturn: false, current: null, resources: others });
}

// MSAL has finished with the page that loaded, with result being the sign-in it completed, if any. Every
// resource signed in for counts from the return, so a sign-in that took a while, such as with a password
// reset or for another resource, still stops one that didn't help being repeated. A page loaded with a
// response that MSAL didn't complete a sign-in from may be one it only navigates on from, to the page that
// started the sign-in, so the sign-in still awaits its return there.
export function signInReturned(result) {
  const state = read();

  if (state.awaitingReturn && (result || !response)) {
    const now = Date.now();
    const resources = Object.fromEntries(Object.keys(state.resources).map((key) => [key, now]));

    write({ ...state, awaitingReturn: false, resources });
  }
}

export function signedInFor(scopes) {
  const signedInAt = read().resources[resourceKey(scopes)];

  return signedInAt !== undefined && Date.now() - signedInAt < SIGN_IN_RECENT_MS;
}

// The user chose to sign in again. The tab keeps its account, and stays signed out if it was.
export function clearSignIns() {
  const { account, signedOut } = read();

  write({ ...EMPTY, account, signedOut });
}

export function tabAccountId() {
  return read().account;
}

export function tabSignedOut() {
  return read().signedOut;
}

// The account the tab signed in with, which also ends it being signed out, or null once it signs out itself.
export function setTabAccountId(homeAccountId) {
  const state = read();

  if (state.account !== homeAccountId || state.signedOut) {
    write({ ...state, account: homeAccountId, signedOut: false });
  }
}

export function setTabSignedOut() {
  const state = read();

  if (!state.signedOut) {
    write({ ...state, signedOut: true });
  }
}
