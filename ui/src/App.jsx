import { useCallback, useEffect, useState } from "react";
import { BrowserRouter as Router} from "react-router";
import { useSelector } from 'react-redux';

import {
  AuthenticatedTemplate,
  UnauthenticatedTemplate,
  useMsal
} from "@azure/msal-react";
import { InteractionStatus } from "@azure/msal-browser";

import './App.css';

import { ThemeProvider, createTheme } from '@mui/material/styles';
import CssBaseline from '@mui/material/CssBaseline';
import { blue, red } from '@mui/material/colors';

import { SnackbarProvider } from 'notistack';

import Slide from '@mui/material/Slide';

import Login from "./features/login/Login";
import SignInError from "./features/login/SignInError";

import NavDrawer from './features/drawer/NavDrawer';
import ServiceModeGate from './features/serviceMode/ServiceModeGate';
import ServiceRestartGate from './features/restart/ServiceRestartGate';
import AuthHandler from './msal/AuthHandler';
import { selectAccountRequest } from './msal/authConfig';
import { abandonedSignIn, setTabSignedOut, signInReturned } from './msal/signInRedirect';
import { resolvePageAccount } from './msal/tokenService';

import {
  getThemeMode
} from "./app/slices/ipamSlice";

import { GRID_BORDER_COLORS } from "./components/grids/gridTheme";

function App() {
  const { instance, accounts, inProgress } = useMsal();
  const themeMode = useSelector(getThemeMode);
  const [signInError, setSignInError] = useState(null);
  const [signInCanceled, setSignInCanceled] = useState(false);
  const [signedOut, setSignedOut] = useState(false);
  // "account" once the page has its own account, or "none" if there's none to sign in with yet.
  const [pageAccount, setPageAccount] = useState(null);
  const [wasSignedIn, setWasSignedIn] = useState(false);
  const [signingOutHere, setSigningOutHere] = useState(false);
  const [signOutFailed, setSignOutFailed] = useState(false);

  const handleSignedOut = useCallback(() => setSignedOut(true), []);
  const handleSignOutFailed = useCallback(() => setSignOutFailed(true), []);

  // Whether this page has been signed in, and whether this tab has started signing out, so an
  // account that disappears is recognized as signing out in another tab. Recorded during rendering,
  // as React recommends for information from previous renders.
  if (pageAccount === "account" && accounts.length > 0 && !wasSignedIn) {
    setWasSignedIn(true);
  }

  if (inProgress === InteractionStatus.Logout && !signingOutHere) {
    setSigningOutHere(true);
  }

  // The tab stays signed out across reloads, until the user signs in from it.
  useEffect(() => {
    if (signedOut) {
      setTabSignedOut(signedOut);
    }
  }, [signedOut]);

  // MSAL processes the response from Microsoft Entra ID once per page load and returns the same
  // result to every caller. If sign-in failed, show the error even when an account is cached, so
  // the app doesn't load, fail to get a token, and redirect to Microsoft Entra ID again. A page that
  // left to sign in and came back without a response was left with Back, when the browser couldn't
  // restore it as it was, so it explains that instead of signing in again on its own.
  //
  // Then the page's account is chosen. When several accounts are cached and none has been chosen,
  // Microsoft Entra ID asks the user to pick one rather than Azure IPAM guessing.
  useEffect(() => {
    let ignore = false;

    instance.handleRedirectPromise().then(
      (result) => {
        signInReturned(result);

        if (ignore) {
          return;
        }

        if (!result && abandonedSignIn()) {
          setSignInCanceled(true);
          return;
        }

        switch (resolvePageAccount(result)) {
          case "removed":
            setSignedOut(true);
            break;
          case "mismatch":
            setSignedOut("mismatch");
            break;
          case "choose":
            instance.loginRedirect(selectAccountRequest).catch(setSignInError);
            break;
          case "account":
            setPageAccount("account");
            break;
          default:
            setPageAccount("none");
        }
      },
      (error) => {
        if (!ignore) {
          setSignInError(error);
        }
      }
    );

    return () => {
      ignore = true;
    };
  }, [instance]);

  // Every AG Grid theme uses light and dark theme modes, which AG Grid selects from this attribute
  // on <body>. The CSS for AG Grid rows in index.css reads it too.
  useEffect(() => {
    document.body.dataset.agThemeMode = themeMode;
  }, [themeMode]);

  const ipamTheme = createTheme({
    palette: {
      mode: themeMode,
      // MUI's dark error red falls below 4.5:1 contrast on dialogs and grids, which a dark theme
      // lightens. Red A100 is the most saturated MUI red that keeps it on every surface.
      ...(themeMode === 'dark' && { error: { main: red.A100 } }),
      // The name of the item a dialog acts on. The two blues share a hue, so it keeps its color
      // across modes, and each stands apart from the button blue with 4.5:1 contrast.
      spotlight: themeMode === 'dark' ? blue.A100 : blue[900],
      // Title bars and frames around grids use this to match the grids' own borders
      border: {
        grid: GRID_BORDER_COLORS[themeMode],
      },
    },
    components: {
      MuiButtonBase: {
        defaultProps: {
          disableRipple: true
        },
      },
    }
  });

  // Signing out in another tab removes this page's account. Decided here, from the same accounts that
  // would show Login, so Login never mounts and starts signing in while that tab is still signing out.
  const signingOut = signingOutHere || signOutFailed || inProgress === InteractionStatus.Logout;
  const signedOutElsewhere = signedOut || (wasSignedIn && !signingOut && accounts.length === 0);

  // The page stays signed out, even if another tab signs in again, until the user signs in here.
  if (signedOutElsewhere && !signedOut) {
    setSignedOut(true);
  }

  // A sign-in that failed, either the redirect that loaded this page or a later attempt to sign in
  // again, replaces the app with an explanation, as does one the user left with Back, signing out in
  // another tab, or signing out here without reaching Microsoft Entra ID.
  if (signInError || signInCanceled || signOutFailed || signedOutElsewhere) {
    return (
      <div className="App">
        <SignInError
          error={signInError}
          canceled={signInCanceled}
          signedOut={!signInError && !signInCanceled && !signOutFailed && signedOutElsewhere}
          signOutFailed={!signInError && signOutFailed}
        />
      </div>
    );
  }

  // The app is shown only once the page has its own account, so another tab signing in can't show it
  // without one. Without an account, the page signs in, and stays signing in or showing why it couldn't.
  return (
    <div className="App">
      <AuthHandler onError={setSignInError} onSignedOut={handleSignedOut} onSignOutFailed={handleSignOutFailed} />
      {pageAccount === "none" && <Login />}
      {pageAccount === "account" && (
        <>
          <AuthenticatedTemplate>
            <SnackbarProvider
              anchorOrigin={{
                  vertical: 'bottom',
                  horizontal: 'right',
              }}
              TransitionComponent={Slide}
            >
              <Router>
                <ThemeProvider theme={ipamTheme}>
                  <CssBaseline />
                  <ServiceModeGate>
                    <NavDrawer />
                  </ServiceModeGate>
                  {/* Beside the service mode gate, which takes down everything inside it when the service is unavailable */}
                  <ServiceRestartGate />
                </ThemeProvider>
              </Router>
            </SnackbarProvider>
          </AuthenticatedTemplate>
          <UnauthenticatedTemplate>
            <Login />
          </UnauthenticatedTemplate>
        </>
      )}
    </div>
  );
}

export default App;
