import { useEffect, useRef, useState } from "react";

import { useMsal } from "@azure/msal-react";
import {
  BrowserAuthErrorCodes,
  EventType,
  InteractionStatus,
  InteractionType,
} from "@azure/msal-browser";

import { loginRequest } from "./authConfig";
import { setTabAccountId, signedInFor, signInFailed, signInStarted } from "./signInRedirect";
import { recordSignOut } from "./signOutRecord";
import { getAccount, getPageAccountId, registerAuthHandlers } from "./tokenService";

const isInteractive = (event) =>
  event.interactionType === InteractionType.Redirect || event.interactionType === InteractionType.Popup;

// Azure IPAM's own notice to its other tabs that the user signed out here. Signing out clears every
// account, and without this, other tabs notice only once MSAL's cache changes reach them.
const SIGN_OUT_CHANNEL = "ipam.signOut";

/**
 * Signs the user in again when their session can no longer be renewed silently, by redirecting once
 * to Microsoft Entra ID for the same account and the request that failed. It never retries on its own:
 * if the redirect can't start, or a request still needs the user to sign in soon after this tab signed in
 * for its resource, onError receives the error so App can explain it, and signing in again is left to
 * the user.
 *
 * Each page keeps the account it signed in with (see resolvePageAccount), so another tab signing in with
 * a different account doesn't change it. onSignedOut is called when the page's account is removed, such
 * as by signing out in another tab, and onSignOutFailed when signing out in this tab couldn't finish.
 */
function AuthHandler({ onError, onSignedOut, onSignOutFailed }) {
  const { instance, inProgress } = useMsal();
  const [pendingReauth, setPendingReauth] = useState(null);
  const redirectPendingRef = useRef(false);

  // Signing out in this tab, which removes the account before MSAL leaves the page.
  const signingOutRef = useRef(false);

  useEffect(() => {
    let removed = false;

    const accountRemoved = () => {
      if (getPageAccountId() && !signingOutRef.current && !removed) {
        removed = true;
        onSignedOut?.();
      }
    };

    const signOutChannel = new BroadcastChannel(SIGN_OUT_CHANNEL);
    signOutChannel.onmessage = accountRemoved;

    // Token requests report a request that needs the user to sign in, and the page's account having
    // gone, which the browser can make known before MSAL's message from the tab that removed it.
    const unregister = registerAuthHandlers({
      onInteractionRequired: (request, error) =>
        setPendingReauth({ error, scopes: request.scopes, claims: error?.claims || undefined }),
      onAccountRemoved: accountRemoved,
    });

    const callbackId = instance.addEventCallback((event) => {
      switch (event.eventType) {
        // MSAL shares these with other tabs, as its documentation describes for keeping tabs in step.
        // Another tab signing out removes this page's account.
        case EventType.ACTIVE_ACCOUNT_CHANGED:
        case EventType.LOGOUT_SUCCESS:
          if (getPageAccountId() && !getAccount()) {
            accountRemoved();
          }
          break;

        // MSAL reports the request a redirect starts with, which tells the page it returns to how it started.
        case EventType.ACQUIRE_TOKEN_START:
          if (event.interactionType === InteractionType.Redirect) {
            signInStarted(event.payload);
          }
          break;

        // Only an interactive sign-in in this tab settles one that's pending. Its account becomes the
        // active one even if it was already cached, as MSAL reports LOGIN_SUCCESS only for a new account.
        case EventType.ACQUIRE_TOKEN_SUCCESS:
          if (isInteractive(event)) {
            const account = event.payload?.account;

            if (account && account.homeAccountId !== instance.getActiveAccount()?.homeAccountId) {
              instance.setActiveAccount(account);
            }

            redirectPendingRef.current = false;
            setPendingReauth(null);
          }
          break;

        // A redirect that failed, or that the user abandoned with Back, didn't leave this tab.
        case EventType.ACQUIRE_TOKEN_FAILURE:
          if (event.interactionType === InteractionType.Redirect) {
            signInFailed();
          }
          break;

        // Once this tab starts signing out, its account is gone whether or not MSAL reaches Microsoft
        // Entra ID, so there's no session left for another tab's sign-out to end. The other tabs are told,
        // this tab no longer has an account to come back to, and the next sign-in asks which account to use.
        case EventType.LOGOUT_START:
          signingOutRef.current = true;
          recordSignOut();
          setTabAccountId(null);
          signOutChannel.postMessage("signedOut");
          break;

        // MSAL has cleared its accounts, but didn't reach Microsoft Entra ID to end the session there.
        case EventType.LOGOUT_FAILURE:
          onSignOutFailed?.();
          break;

        default:
          break;
      }
    });

    // Back from Microsoft Entra ID's signed-out page can restore this page as it was while signing out,
    // with no account to show. A reload starts signing in again, as when the browser doesn't restore it.
    const onPageShow = (event) => {
      if (event.persisted && signingOutRef.current) {
        window.location.reload();
      }
    };

    window.addEventListener("pageshow", onPageShow);

    return () => {
      window.removeEventListener("pageshow", onPageShow);
      unregister();
      signOutChannel.close();

      if (callbackId) {
        instance.removeEventCallback(callbackId);
      }
    };
  }, [instance, onSignedOut, onSignOutFailed]);

  useEffect(() => {
    if (!pendingReauth) {
      return;
    }

    if (inProgress !== InteractionStatus.None || redirectPendingRef.current) {
      return;
    }

    redirectPendingRef.current = true;

    let ignore = false;
    let redirecting = false;

    // The app can render, and request tokens, before MSAL has finished with the response that
    // loaded this page. Wait for it, and if that sign-in failed, don't redirect again: App shows
    // the error instead.
    instance.handleRedirectPromise().then(
      () => {
        if (ignore) {
          return;
        }

        // Sign in for the request that failed, with any claims Microsoft Entra ID asked for, so a
        // policy that applies only to that resource is met.
        const scopes = pendingReauth.scopes?.length ? pendingReauth.scopes : loginRequest.scopes;
        const account = getAccount();

        // The page's account has been removed, which is shown as signed out, and without it Microsoft
        // Entra ID could sign in an account the user didn't choose.
        if (!account) {
          redirectPendingRef.current = false;
          setPendingReauth(null);
          return;
        }

        // This tab has just signed in for this resource, so another sign-in would only repeat it. Try
        // again starts one.
        if (signedInFor(scopes)) {
          redirectPendingRef.current = false;
          setPendingReauth(null);
          onError?.(pendingReauth.error);
          return;
        }

        redirecting = true;

        // The account lets Microsoft Entra ID sign the same user in again without asking them to pick
        // an account, and consent still covers every scope the app uses.
        const request = {
          scopes,
          extraScopesToConsent: [...loginRequest.scopes, ...loginRequest.extraScopesToConsent].filter(
            (scope) => !scopes.includes(scope)
          ),
          ...(pendingReauth.claims && { claims: pendingReauth.claims }),
          account,
        };

        return instance.acquireTokenRedirect(request).catch((error) => {
          redirectPendingRef.current = false;
          setPendingReauth(null);

          // Another sign-in is already under way and will finish on its own.
          if (error?.errorCode === BrowserAuthErrorCodes.interactionInProgress) {
            return;
          }

          onError?.(error);
        });
      },
      () => {}
    );

    return () => {
      ignore = true;

      // A run cleaned up before it redirected gives way to the next one.
      if (!redirecting) {
        redirectPendingRef.current = false;
      }
    };
  }, [pendingReauth, inProgress, instance, onError]);

  return null;
}

export default AuthHandler;