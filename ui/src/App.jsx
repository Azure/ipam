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
  getDarkMode
} from "./features/ipam/ipamSlice";

function App() {
  const darkModeSetting = useSelector(getDarkMode);

  // Every AG Grid theme uses light and dark theme modes, which AG Grid selects from this attribute
  // on <body>. The CSS for AG Grid rows in index.css reads it too.
  useEffect(() => {
    document.body.dataset.agThemeMode = darkModeSetting ? 'dark' : 'light';
  }, [darkModeSetting]);

  const ipamTheme = createTheme({
    palette: {
      mode: darkModeSetting ? 'dark' : 'light',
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
