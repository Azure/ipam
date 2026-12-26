import { useEffect, useState } from "react";

import {
  Box,
  Button,
  Paper,
  Stack,
  Typography,
} from "@mui/material";

import {
  Check as CheckIcon,
  ContentCopy as ContentCopyIcon,
  OpenInNew as OpenInNewIcon,
} from "@mui/icons-material";

import { BrowserAuthErrorCodes, ClientAuthErrorCodes, InteractionStatus } from "@azure/msal-browser";
import { useMsal } from "@azure/msal-react";
import { visuallyHidden } from "@mui/utils";

import { selectAccountRequest } from "@/msal/authConfig";
import { clearSignIns, signInFailed, signInStarted } from "@/msal/signInRedirect";

const TROUBLESHOOTING_URL = "https://azure.github.io/ipam/#/troubleshooting/README";

// Errors that can clear up without an administrator. server_error and temporarily_unavailable are the
// OAuth error codes Microsoft Entra ID returns for temporary conditions, and the others are MSAL's network
// failures and timeouts, which its error catalog advises trying again. This checks error codes, not AADSTS
// numbers or messages, which Microsoft says can change at any time.
const TRANSIENT_ERRORS = new Set([
  "server_error",
  "temporarily_unavailable",
  BrowserAuthErrorCodes.noNetworkConnectivity,
  BrowserAuthErrorCodes.postRequestFailed,
  BrowserAuthErrorCodes.getRequestFailed,
  BrowserAuthErrorCodes.timedOut,
  ClientAuthErrorCodes.networkError,
  ClientAuthErrorCodes.endpointResolutionError,
]);

const COPY_RESET_MS = 2000;

const COPY_STATUS = {
  copied: "Details copied to the clipboard",
  failed: "Unable to copy the details to the clipboard",
};

// Pages that need the user rather than an administrator, each with a single button that signs in again.
const PROMPTS = {
  canceled: {
    title: "Sign-in canceled",
    message: "Authentication with Microsoft Entra ID was not completed. Please try again to continue using Azure IPAM.",
    action: "Try again",
  },
  signedOut: {
    title: "Signed out",
    message: "You signed out of Azure IPAM in another window or tab. Please sign in again to continue.",
    action: "Sign in",
  },
  mismatch: {
    title: "Account mismatch",
    message: "Microsoft Entra ID authenticated a different account than the one in use in this window. Please select an account to continue using Azure IPAM.",
    action: "Select account",
  },
  signOutFailed: {
    title: "Unable to complete sign-out",
    message: "You are signed out of Azure IPAM, but signing out of Microsoft Entra ID was not completed. To help protect your account, please close all browser windows.",
    action: "Sign in",
  },
};

/**
 * Shown in place of the app when signing in fails, either when Microsoft Entra ID returns an error
 * from sign-in or when signing in can't start, instead of a redirect that would repeat it. Microsoft's
 * error text is meant for administrators, so it's kept in a separate box below a message for the user.
 * A user who leaves Microsoft Entra ID without signing in (canceled), who signed out in another tab, or
 * who signed in again for this window as a different account (signedOut is "mismatch"), sees only a prompt
 * to sign in again, unless that sign-in can't start. So does a user whose sign-out didn't reach Microsoft
 * Entra ID (signOutFailed), whose session there may not have ended.
 */
function SignInError({ error, canceled = false, signedOut = false, signOutFailed = false }) {
  const { instance, inProgress } = useMsal();
  const [copyState, setCopyState] = useState(null);
  // Why signing in from a signed-out tab couldn't start. It's kept here rather than passed to App because the
  // tab is still signed out, so Try again asks for the account rather than reloading to the same prompt.
  const [startError, setStartError] = useState(null);

  const failure = error ?? startError;
  const errorCode = failure?.errorCode || failure?.name || "unknown_error";
  const errorMessage = failure?.errorMessage || failure?.message || "";
  const details = errorMessage ? `${errorCode}\n${errorMessage}` : errorCode;
  const transient = TRANSIENT_ERRORS.has(errorCode);
  // MSAL reports coming back with Back as an error only when the browser restores the page, and it's the
  // user's choice rather than a failure.
  const prompt = canceled || errorCode === BrowserAuthErrorCodes.userCancelled
    ? PROMPTS.canceled
    : signOutFailed
      ? PROMPTS.signOutFailed
      : failure || !signedOut
        ? null
        : signedOut === "mismatch"
          ? PROMPTS.mismatch
          : PROMPTS.signedOut;
  // MSAL allows one interaction at a time, so a sign-in that's starting must finish or fail before another.
  const signingIn = Boolean(signedOut) && inProgress !== InteractionStatus.None;

  useEffect(() => {
    if (!copyState) {
      return;
    }

    const timer = setTimeout(() => setCopyState(null), COPY_RESET_MS);

    return () => clearTimeout(timer);
  }, [copyState]);

  const handleCopy = async () => {
    try {
      await window.navigator.clipboard.writeText(details);
      setCopyState("copied");
    } catch (e) {
      console.error("Unable to copy the sign-in error details", e);
      setCopyState("failed");
    }
  };

  // A reload starts sign-in again from the beginning. MSAL keeps the result of the failed
  // redirect for as long as the page is open, so retrying without a reload fails straight away. It also
  // refuses to sign in after a sign-out that didn't leave the page, until the page is loaded again.
  // Choosing to sign in again also lets the app redirect for a resource it has already signed in for.
  //
  // After signing out, the user picks the account to sign in with, so the tab doesn't continue with
  // another account still signed in, such as one used in another tab. The tab stays signed out until that
  // sign-in comes back with an account, even if the user leaves the account picker. AuthHandler isn't
  // shown with this page, so the sign-in is recorded here, letting the page explain it if the user comes
  // back with Back.
  const handleRetry = () => {
    clearSignIns();

    if (signedOut) {
      signInStarted(selectAccountRequest);
      instance.loginRedirect(selectAccountRequest).catch((e) => {
        console.error(e);
        signInFailed();
        setStartError(e);
      });
      return;
    }

    window.location.reload();
  };

  if (prompt) {
    return (
      <Box sx={{ display: 'flex', flexDirection: 'column', justifyContent: 'center', alignItems: 'center', boxSizing: 'border-box', minHeight: '100vh', px: 2, py: 4 }}>
        <Box sx={{ maxWidth: 720, width: '100%', textAlign: 'center' }}>
          <Typography variant="h3" gutterBottom component="h1">
            {prompt.title}
          </Typography>
          <Typography variant="body1" component="p" sx={{ mb: 3 }}>
            {prompt.message}
          </Typography>
          <Button variant="contained" onClick={handleRetry} disabled={signingIn}>
            {prompt.action}
          </Button>
        </Box>
      </Box>
    );
  }

  return (
    <Box sx={{ display: 'flex', flexDirection: 'column', justifyContent: 'center', alignItems: 'center', boxSizing: 'border-box', minHeight: '100vh', px: 2, py: 4 }}>
      <Box sx={{ maxWidth: 720, width: '100%', textAlign: 'center' }}>
        <Typography variant="h3" gutterBottom component="h1">
          Unable to sign in
        </Typography>
        <Typography variant="body1" component="p" sx={{ mb: 3 }}>
          {transient
            ? "Sign-in to Azure IPAM could not be completed. Please check your network connection and try again in a few minutes. If the problem persists, contact your administrator and provide the details below."
            : "Microsoft Entra ID could not sign you in to Azure IPAM. Please contact your administrator and provide the details below."}
        </Typography>
        <Paper variant="outlined" sx={{ textAlign: 'left', p: 2, mb: 3 }}>
          <Stack direction="row" sx={{ alignItems: 'center', justifyContent: 'space-between', mb: 1 }}>
            <Typography variant="subtitle2" component="h2">
              Details for your administrator
            </Typography>
            <Button
              size="small"
              color={copyState === "failed" ? "error" : "primary"}
              startIcon={copyState === "copied" ? <CheckIcon /> : <ContentCopyIcon />}
              onClick={handleCopy}
            >
              {copyState === "copied" ? "Copied" : copyState === "failed" ? "Unable to copy" : "Copy"}
            </Button>
            {/* Announces the result of Copy to screen readers, which don't reliably read a changed button label */}
            <Box component="span" role="status" sx={visuallyHidden}>
              {copyState ? COPY_STATUS[copyState] : ""}
            </Box>
          </Stack>
          <Typography variant="body2" component="pre" sx={{ m: 0, fontFamily: 'monospace', whiteSpace: 'pre-wrap', wordBreak: 'break-word' }}>
            {details}
          </Typography>
        </Paper>
        <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2} sx={{ justifyContent: 'center', alignItems: { xs: 'stretch', sm: 'center' } }}>
          <Button variant="contained" onClick={handleRetry} disabled={signingIn}>
            Try again
          </Button>
          <Button
            variant="outlined"
            endIcon={<OpenInNewIcon />}
            href={TROUBLESHOOTING_URL}
            target="_blank"
            rel="noopener noreferrer"
          >
            Troubleshooting guide
            <Box component="span" sx={visuallyHidden}> (opens in a new tab)</Box>
          </Button>
        </Stack>
      </Box>
    </Box>
  );
}

export default SignInError;
