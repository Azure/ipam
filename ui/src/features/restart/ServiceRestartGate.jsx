import { useEffect, useRef, useState } from 'react';
import { useSelector, useDispatch } from 'react-redux';

import { useMsal } from '@azure/msal-react';
import { InteractionStatus } from '@azure/msal-browser';

import Box from '@mui/material/Box';
import Stack from '@mui/material/Stack';
import Button from '@mui/material/Button';
import Typography from '@mui/material/Typography';

import { getRestart, endServiceRestart } from './restartSlice';
import { fetchStatus } from '@/api/ipamAPI';
import ServiceOverlay, { OverlaySpinner } from '@/components/ServiceOverlay';
import { hasRestarted } from '@/utils/serviceRestart';

// --- Recovery detection ---------------------------------------------------
const POLL_INTERVAL_MS = 5000; // how often to poll /api/status
const SLOW_SEC = 180; // surface the escape hatch (a restart — image pull or zip deploy — realistically takes 1-3 min)
const TIMEOUT_SEC = 300; // declare the service unreachable after this

// Full-screen blocking overlay shown while the backend service restarts (e.g.
// after a registry migration or an in-app update). The live SPA stays in memory
// and drives the wait, then reloads to pick up the new build.
//
// Recovery detection polls /api/status until an instance reports what the baseline,
// from the response of the action that restarts the service, says to wait for (see
// hasRestarted).
function ServiceRestartGate() {
  const dispatch = useDispatch();
  const { active, reason, baseline } = useSelector(getRestart);
  const { inProgress } = useMsal();

  const [phase, setPhase] = useState('restarting');
  const [elapsed, setElapsed] = useState(0);
  const inProgressRef = useRef(InteractionStatus.None);

  // Keep the latest MSAL interaction status readable inside the poll interval
  // without re-subscribing the poller when it changes.
  useEffect(() => {
    inProgressRef.current = inProgress;
  }, [inProgress]);

  // Reset + elapsed ticker whenever a restart begins.
  useEffect(() => {
    if (!active) {
      return undefined;
    }

    setPhase('restarting');
    setElapsed(0);

    const ticker = setInterval(() => setElapsed((value) => value + 1), 1000);

    return () => clearInterval(ticker);
  }, [active, baseline]);

  // Recovery detection: poll /api/status until it shows the service has restarted.
  useEffect(() => {
    if (!active) {
      return undefined;
    }

    let canceled = false;
    let poller = null;

    const poll = async () => {
      try {
        const status = await fetchStatus();

        if (canceled || !hasRestarted(status, baseline)) {
          return;
        }

        // Don't reload mid-interaction: interrupting an MSAL redirect orphans the
        // interaction lock. The next poll retries once idle.
        if (inProgressRef.current === InteractionStatus.None) {
          setPhase('reloading');
          window.location.reload();
        }
      } catch {
        // Unreachable while the service is cycling, so keep waiting
      }
    };

    // Each check is scheduled once the last has finished, so a slow one never overlaps the next.
    const pollThenSchedule = async () => {
      await poll();

      if (!canceled) {
        poller = setTimeout(pollThenSchedule, POLL_INTERVAL_MS);
      }
    };

    pollThenSchedule();

    return () => {
      canceled = true;
      clearTimeout(poller);
    };
  }, [active, baseline]);

  // Real timeout: we never stop polling on the user's behalf, but past the
  // timeout the prolonged render state acknowledges something may be wrong and
  // offers a deliberate manual reload (see below). No phase change here.

  if (!active) {
    return null;
  }

  const handleManualReload = () => {
    window.location.reload();
  };

  const phaseCopy = {
    restarting: {
      title: 'Applying changes\u2026',
      subtitle: `Azure IPAM is restarting to apply ${reason}. This can take a few minutes \u2014 please keep this window open.`,
    },
    reloading: {
      title: 'Reloading\u2026',
      subtitle: 'Loading the latest version of Azure IPAM.',
    },
  };

  const slowThreshold = SLOW_SEC;
  const timeoutThreshold = TIMEOUT_SEC;

  // Past the timeout we keep polling on the user's behalf, but acknowledge that
  // something may be wrong and offer a deliberate manual "try it anyway".
  const prolonged = phase === 'restarting' && elapsed >= timeoutThreshold;

  // Calm, time-keyed reassurance while restarting — phrases at intervals instead
  // of a raw seconds counter ticking up. The slow escape hatch takes over later.
  let waitPhrase = null;

  if (phase === 'restarting' && elapsed < slowThreshold) {
    if (elapsed >= 90) {
      waitPhrase = 'Still working — this can take a couple of minutes.';
    } else if (elapsed >= 30) {
      waitPhrase = 'Hang tight while the service comes back online…';
    }
  }

  return (
    <ServiceOverlay>
      <Box role="status" sx={{ display: 'flex', flexDirection: 'column', alignItems: 'center' }}>
        <OverlaySpinner />

        <Typography variant="h6" sx={{ mt: 3, fontWeight: 600 }}>
          {phaseCopy[phase].title}
        </Typography>
        <Typography variant="body2" sx={{ mt: 1, maxWidth: 440, color: 'rgba(255,255,255,0.8)' }}>
          {phaseCopy[phase].subtitle}
        </Typography>

        {phase === 'restarting' && waitPhrase && (
          <Typography variant="caption" sx={{ mt: 2, color: 'rgba(255,255,255,0.6)' }}>
            {waitPhrase}
          </Typography>
        )}

        {phase === 'restarting' && elapsed >= slowThreshold && !prolonged && (
          <Typography variant="body2" sx={{ mt: 3, maxWidth: 440, color: 'rgba(255,255,255,0.8)' }}>
            This is taking longer than usual. We&apos;ll bring you back automatically as soon as Azure IPAM is online.
          </Typography>
        )}

        {prolonged && (
          <Typography variant="body2" sx={{ mt: 3, maxWidth: 460, color: 'rgba(255,255,255,0.8)' }}>
            This is taking longer than expected — something may have gone wrong. We&apos;ll keep
            checking on your behalf. If you believe Azure IPAM is already back, you can try reloading.
          </Typography>
        )}
      </Box>

      {prolonged && (
        <Stack direction="row" spacing={1.5} sx={{ mt: 1.5, justifyContent: 'center' }}>
          <Button variant="contained" color="primary" disableElevation onClick={handleManualReload}>
            Try it anyway
          </Button>
          <Button variant="outlined" color="inherit" onClick={() => dispatch(endServiceRestart())}>
            Dismiss
          </Button>
        </Stack>
      )}
    </ServiceOverlay>
  );
}

export default ServiceRestartGate;
