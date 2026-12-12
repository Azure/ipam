import { useEffect, useRef, useState } from "react";

import { useMsal } from "@azure/msal-react";
import {
  BrowserAuthErrorCodes,
  EventType,
  InteractionRequiredAuthError,
  InteractionStatus,
  InteractionType,
} from "@azure/msal-browser";

import { loginRequest } from "./authConfig";
import { getAccount } from "./tokenService";

// Token requests use only the cache and the refresh token, never MSAL's hidden iframe, so a refresh
// token that Microsoft Entra ID rejects, such as after a password reset or a revoked session, comes
// back as invalid_grant rather than as an InteractionRequiredAuthError. Either one needs the user to
// sign in again.
function needsInteraction(error) {
  return error instanceof InteractionRequiredAuthError || error?.errorCode === "invalid_grant";
}

/**
 * Signs the user in again when their session can no longer be renewed silently, by redirecting once
 * to Microsoft Entra ID for the same account. It never retries on its own: if the redirect can't
 * start, or the user comes back from Microsoft Entra ID without signing in, onError receives the
 * error so App can explain it, and signing in again is left to the user.
 */
function AuthHandler({ onError }) {
  const { instance, inProgress } = useMsal();
  const [pendingReauth, setPendingReauth] = useState(null);
  const redirectPendingRef = useRef(false);

  useEffect(() => {
    const callbackId = instance.addEventCallback((event) => {
      if (
        event.eventType === EventType.ACQUIRE_TOKEN_SUCCESS ||
        event.eventType === EventType.LOGIN_SUCCESS
      ) {
        // Set the active account after a successful login so acquireTokenSilent can resolve it
        // automatically. MSAL's LOGIN_SUCCESS payload is the signed-in AccountInfo itself.
        if (event.eventType === EventType.LOGIN_SUCCESS && event.payload) {
          instance.setActiveAccount(event.payload);
        }

        redirectPendingRef.current = false;
        setPendingReauth(null);
        return;
      }

      // Only a failed silent request falls back to an interactive sign-in. A failed redirect means
      // the user has just been to Microsoft Entra ID, so App shows the error instead of redirecting again.
      if (
        event.eventType === EventType.ACQUIRE_TOKEN_FAILURE &&
        event.interactionType === InteractionType.Silent &&
        needsInteraction(event.error)
      ) {
        setPendingReauth({ error: event.error });
      }
    });

    return () => {
      if (callbackId) {
        instance.removeEventCallback(callbackId);
      }
    };
  }, [instance]);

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

        redirecting = true;

        // The account lets Microsoft Entra ID sign the same user in again without asking them to
        // pick an account. The request consents every scope (API and Graph), so it covers any
        // failed request.
        return instance.acquireTokenRedirect({ ...loginRequest, account: getAccount() ?? undefined }).catch((error) => {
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