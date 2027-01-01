import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import LinearProgress from '@mui/material/LinearProgress';
import Stack from '@mui/material/Stack';
import SvgIcon from '@mui/material/SvgIcon';
import Typography from '@mui/material/Typography';

import BuildCircleOutlinedIcon from '@mui/icons-material/BuildCircleOutlined';
import CloudOffOutlinedIcon from '@mui/icons-material/CloudOffOutlined';
import OpenInNewIcon from '@mui/icons-material/OpenInNew';
import SystemUpdateAltIcon from '@mui/icons-material/SystemUpdateAlt';
import WarningAmberIcon from '@mui/icons-material/WarningAmber';

import { visuallyHidden } from '@mui/utils';

import ServiceOverlay, { OverlayIcon, OverlaySpinner } from '@/components/ServiceOverlay';
import Database from '@/img/Database';

const DOCS = 'https://azure.github.io/ipam/#';

const INFO = 'info.main';
const WARNING = 'warning.main';

const UPGRADE_TROUBLESHOOTING = {
  label: 'Troubleshooting guide',
  href: `${DOCS}/troubleshooting/README?id=database-preparation-failed-update`,
};

const DATABASE_TROUBLESHOOTING = {
  label: 'Troubleshooting guide',
  href: `${DOCS}/troubleshooting/README?id=database-unavailable`,
};

const UPDATE_GUIDE = { label: 'Update guide', href: `${DOCS}/update/README` };

function DatabaseIcon(props) {
  return (
    <SvgIcon {...props}>
      <Database />
    </SvgIcon>
  );
}

// What each state that keeps the interface from loading tells the user, and what they can do about it.
// A state that resumes on its own shows progress: a spinner while work is under way, or a bar while
// the page waits for the service to answer again.
const STATES = {
  upgrading: {
    progress: 'spinner',
    title: 'Preparing the database',
    message: () =>
      'Azure IPAM is preparing its database for this release. The application will resume automatically when preparation is complete.',
  },
  upgradeFailed: {
    icon: DatabaseIcon,
    color: WARNING,
    title: 'Database preparation failed',
    message: () =>
      'Azure IPAM is unavailable because its database could not be prepared for this release. Please contact your administrator.',
    link: UPGRADE_TROUBLESHOOTING,
  },
  databaseUnavailable: {
    icon: DatabaseIcon,
    color: WARNING,
    title: 'Database unavailable',
    message: () =>
      'Azure IPAM is unavailable because it cannot access its database. The application will resume automatically once it can. If this persists, please contact your administrator.',
    link: DATABASE_TROUBLESHOOTING,
  },
  incompatible: {
    icon: WarningAmberIcon,
    color: WARNING,
    title: 'Incompatible release',
    message: () =>
      'This release of Azure IPAM cannot read its database, which a newer release has updated. Please contact your administrator.',
    link: UPDATE_GUIDE,
  },
  staging: {
    icon: BuildCircleOutlinedIcon,
    color: INFO,
    title: 'Staging slot',
    message: () =>
      'This address is served by a deployment slot that has not been swapped into production. Please use the production address to access Azure IPAM.',
  },
  unreachable: {
    icon: CloudOffOutlinedIcon,
    color: WARNING,
    progress: 'bar',
    title: 'Service unavailable',
    message: () =>
      'Azure IPAM is not responding. The application will resume automatically when the service becomes available.',
  },
  updated: {
    icon: SystemUpdateAltIcon,
    color: INFO,
    title: 'Azure IPAM has been updated',
    message: () => 'A new release of Azure IPAM has been deployed. Please reload the page to continue.',
    reload: true,
  },
  mismatch: {
    icon: WarningAmberIcon,
    color: WARNING,
    title: 'Version mismatch',
    message: ({ uiVersion, engineVersion }) =>
      `The Azure IPAM interface (version ${uiVersion}) does not match the engine (version ${engineVersion}). Please reload the page. If the mismatch persists, please contact your administrator.`,
    reload: true,
    link: UPDATE_GUIDE,
  },
};

/**
 * Full-screen notice shown in place of the interface while it can't be used, explaining why.
 */
function ServiceModeOverlay({ state, uiVersion, engineVersion, onReload }) {
  const view = STATES[state];

  if (!view) {
    return null;
  }

  return (
    <ServiceOverlay>
      <Box role="status" aria-live="polite" sx={{ display: 'flex', flexDirection: 'column', alignItems: 'center' }}>
        {view.progress === 'spinner' ? <OverlaySpinner /> : <OverlayIcon icon={view.icon} color={view.color} />}

        <Typography variant="h6" component="h1" sx={{ mt: 3, fontWeight: 600 }}>
          {view.title}
        </Typography>
        <Typography variant="body2" sx={{ mt: 1, maxWidth: 480, color: 'rgba(255,255,255,0.8)' }}>
          {view.message({ uiVersion, engineVersion })}
        </Typography>

        {view.progress === 'bar' && (
          <LinearProgress
            color="info"
            aria-label="Waiting for Azure IPAM to respond"
            sx={{
              mt: 3,
              width: 280,
              height: 4,
              borderRadius: 2,
              backgroundColor: 'rgba(255,255,255,0.15)',
            }}
          />
        )}
      </Box>

      {(view.reload || view.link) && (
        <Stack direction="row" spacing={1.5} sx={{ mt: 3 }}>
          {view.reload && (
            <Button variant="contained" color="primary" disableElevation onClick={onReload}>
              Reload
            </Button>
          )}
          {view.link && (
            <Button
              variant="outlined"
              color="inherit"
              endIcon={<OpenInNewIcon />}
              href={view.link.href}
              target="_blank"
              rel="noopener noreferrer"
            >
              {view.link.label}
              <Box component="span" sx={visuallyHidden}> (opens in a new tab)</Box>
            </Button>
          )}
        </Stack>
      )}
    </ServiceOverlay>
  );
}

export default ServiceModeOverlay;
