import { useEffect, useRef, useState } from "react";

import { useMsal } from "@azure/msal-react";
import { EventType, InteractionStatus, InteractionRequiredAuthError, InteractionType } from "@azure/msal-browser";

import { loginRequest } from "./authConfig";

const INTERACTION_REQUIRED_ERROR_CODES = new Set([
  "interaction_required",
  "login_required",
  "consent_required",
  "no_tokens_found",
  "refresh_token_expired",
  "monitor_window_timeout",
  "timed_out",
]);

function isInteractionRequiredError(error) {
  if (!error) {
    return false;
  }

  if (error instanceof InteractionRequiredAuthError) {
    return true;
  }

  const errorCode = error.errorCode || error.subError;

  return typeof errorCode === "string" && INTERACTION_REQUIRED_ERROR_CODES.has(errorCode);
}

function AuthHandler() {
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
        event.interactionType === InteractionType.Silent
      ) {
        const error = event.error;

        if (!isInteractionRequiredError(error)) {
          return;
        }

        // A silent token acquisition failed and needs interaction. Trigger a
        // single re-auth redirect via the effect below. loginRedirect(loginRequest)
        // re-consents every scope (API + Graph), so it covers any failed request.
        redirectPendingRef.current = false;
        setPendingReauth({ error });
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

        return instance.loginRedirect(loginRequest).catch((error) => {
          console.error("Re-authentication redirect failed", error);

          // Allow a retry once the in-progress interaction clears. A fresh object
          // changes identity so this effect re-runs.
          redirectPendingRef.current = false;
          setPendingReauth((current) => (current ? { ...current } : current));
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
  }, [pendingReauth, inProgress, instance]);

  return null;
}

export default AuthHandler;
