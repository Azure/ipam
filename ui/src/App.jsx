import { useEffect } from "react";
import { BrowserRouter as Router} from "react-router";
import { useSelector } from 'react-redux';

import {
  AuthenticatedTemplate,
  UnauthenticatedTemplate
} from "@azure/msal-react";

import './App.css';

import { ThemeProvider, createTheme } from '@mui/material/styles';
import CssBaseline from '@mui/material/CssBaseline';

import { SnackbarProvider } from 'notistack';

import Slide from '@mui/material/Slide';

import Login from "./features/login/login";

import NavDrawer from './features/drawer/drawer';
import AuthHandler from './msal/authHandler';

import {
  getThemeMode
} from "./features/ipam/ipamSlice";

function App() {
  const themeMode = useSelector(getThemeMode);

  // Every AG Grid theme uses light and dark theme modes, which AG Grid selects from this attribute
  // on <body>. The CSS for AG Grid rows in index.css reads it too.
  useEffect(() => {
    document.body.dataset.agThemeMode = themeMode;
  }, [themeMode]);

  const ipamTheme = createTheme({
    palette: {
      mode: themeMode,
    },
    components: {
      MuiButtonBase: {
        defaultProps: {
          disableRipple: true
        },
      },
    }
  });

  return (
    <div className="App">
      <AuthHandler />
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
              <NavDrawer />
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
