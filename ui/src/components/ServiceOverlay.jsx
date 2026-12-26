import Backdrop from '@mui/material/Backdrop';
import Box from '@mui/material/Box';
import { ThemeProvider, createTheme, useTheme } from '@mui/material/styles';

import { SpinnerCircular } from 'spinners-react';

// The spinner, or the icon that replaces it, sits in a slot of the same size on every screen.
const SLOT_SIZE = 150;
const ICON_SIZE = 96;

// Full-screen service states are a dark surface whatever the user's theme, so they look the same in
// either mode and every color on them, including MUI's warning and button colors, comes from one
// palette chosen for it. Info is the Azure IPAM blue used for progress.
const overlayTheme = createTheme({
  palette: {
    mode: 'dark',
    info: { main: '#33ccff' },
  },
  components: {
    MuiButtonBase: {
      defaultProps: {
        disableRipple: true,
      },
      // Without the ripple, MUI shows no keyboard focus on its own.
      styleOverrides: {
        root: {
          '&.Mui-focusVisible': {
            outline: '2px solid #fff',
            outlineOffset: 2,
          },
        },
      },
    },
  },
});

function Slot({ children }) {
  return (
    <Box sx={{ width: SLOT_SIZE, height: SLOT_SIZE, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
      {children}
    </Box>
  );
}

export function OverlaySpinner() {
  const theme = useTheme();

  return (
    <Slot>
      <SpinnerCircular
        size={SLOT_SIZE}
        thickness={120}
        speed={120}
        color={theme.palette.info.main}
        secondaryColor="rgba(255,255,255,0.2)"
      />
    </Slot>
  );
}

export function OverlayIcon({ icon: Icon, color }) {
  return (
    <Slot>
      <Icon sx={{ fontSize: ICON_SIZE, color }} />
    </Slot>
  );
}

/**
 * The full-screen surface shared by the loading screen, the restart gate and the service mode overlay.
 * On the top layer it covers everything, including dialogs and notifications. On the content layer it
 * covers the interface but not dialogs or notifications, so an error raised while it's shown is seen.
 */
function ServiceOverlay({ open = true, layer = 'top', transitionDuration, children }) {
  return (
    <ThemeProvider theme={overlayTheme}>
      <Backdrop
        open={open}
        transitionDuration={transitionDuration}
        sx={{
          zIndex: (theme) => (layer === 'content' ? theme.zIndex.drawer + 1 : theme.zIndex.tooltip + 100),
          color: '#fff',
          flexDirection: 'column',
          // The slot and title start at the same height on every screen, a little above the middle, and
          // whatever follows them extends below, so the title stays put when one state replaces another.
          justifyContent: 'flex-start',
          pt: `max(24px, calc(50vh - ${SLOT_SIZE + 30}px))`,
          pb: 3,
          overflowY: 'auto',
          textAlign: 'center',
          px: 3,
          backgroundColor: 'rgb(15, 23, 33)',
        }}
      >
        {children}
      </Backdrop>
    </ThemeProvider>
  );
}

export default ServiceOverlay;
