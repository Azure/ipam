import Box from '@mui/material/Box';
import Typography from '@mui/material/Typography';

import ServiceOverlay, { OverlaySpinner } from '@/components/ServiceOverlay';

// Shown while Azure IPAM loads after sign-in.
function LoadingScreen({ open = true, transitionDuration }) {
  return (
    <ServiceOverlay open={open} layer="content" transitionDuration={transitionDuration}>
      <Box role="status" sx={{ display: 'flex', flexDirection: 'column', alignItems: 'center' }}>
        <OverlaySpinner />
        <Typography variant="h6" component="p" sx={{ mt: 3, fontWeight: 600 }}>
          Loading Azure IPAM
        </Typography>
      </Box>
    </ServiceOverlay>
  );
}

export default LoadingScreen;
