import { useEffect, useState } from "react";
import { BrowserRouter as Router} from "react-router";
import { useSelector } from 'react-redux';

import {
  AuthenticatedTemplate,
  UnauthenticatedTemplate,
  useMsal
} from "@azure/msal-react";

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
import AuthHandler from './msal/AuthHandler';

import {
  getThemeMode
} from "./app/slices/ipamSlice";

import { GRID_BORDER_COLORS } from "./components/grids/gridTheme";

function App() {
  const { instance } = useMsal();
  const themeMode = useSelector(getThemeMode);
  const [signInError, setSignInError] = useState(null);

  // MSAL processes the response from Microsoft Entra ID once per page load and returns the same
  // result to every caller. If sign-in failed, show the error even when an account is cached, so
  // the app doesn't load, fail to get a token, and redirect to Microsoft Entra ID again.
  useEffect(() => {
    let ignore = false;

    instance.handleRedirectPromise().catch((error) => {
      if (!ignore) {
        setSignInError(error);
      }
    });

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

  // A sign-in that failed, either the redirect that loaded this page or a later attempt to sign in
  // again, replaces the app with an explanation.
  if (signInError) {
    return (
      <div className="App">
        <SignInError error={signInError} />
      </div>
    );
  }

  return (
    <div className="App">
      <AuthHandler onError={setSignInError} />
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
            </ThemeProvider>
          </Router>
        </SnackbarProvider>
      </AuthenticatedTemplate>
      <UnauthenticatedTemplate>
        <Login />
      </UnauthenticatedTemplate>
    </div>
  );
}

export default App;
