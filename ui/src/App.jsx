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

import Login from "./features/login/Login";

import NavDrawer from './features/drawer/NavDrawer';
import AuthHandler from './msal/AuthHandler';

import {
  getThemeMode
} from "./app/slices/ipamSlice";

import { GRID_BORDER_COLORS } from "./components/grids/gridTheme";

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
