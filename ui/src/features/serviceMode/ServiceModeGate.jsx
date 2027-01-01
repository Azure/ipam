/* global IPAM_VERSION */
import { useCallback, useEffect, useRef, useState } from 'react';
import { useSelector } from 'react-redux';

import { fetchStatus } from '@/api/ipamAPI';
import LoadingScreen from '@/components/LoadingScreen';
import { getRestart } from '@/features/restart/restartSlice';

import ServiceModeOverlay from './ServiceModeOverlay';
import { onServiceUnavailable } from './serviceEvents';

// How often to check again while the interface is blocked: soon while the database is prepared or the
// service can't be reached, as either usually clears in minutes, and less often for a state an
// administrator has to resolve.
const POLL_SOON_MS = 5000;
const POLL_LATER_MS = 30000;

// How long the service can be unreachable before the interface is blocked: briefly on the first load,
// when there's nothing to show yet, and longer during a session, so a restart or a brief network
// problem doesn't interrupt someone reading what's on screen.
const FIRST_LOAD_GRACE_MS = 5000;
const SESSION_GRACE_MS = 60000;
const FIRST_LOAD_RETRY_MS = 1000;

// How often an open, visible page checks whether a new release has been deployed.
const VERSION_CHECK_MS = 5 * 60 * 1000;

// The version this interface was built as. Missing when built without npm, and not meaningful in
// development, where the interface and engine are usually different builds.
const UI_VERSION = typeof IPAM_VERSION === 'string' && !import.meta.env.DEV ? IPAM_VERSION : null;

// Modes the overlay explains. Any other mode a newer engine reports is shown as unavailable.
const KNOWN_MODES = new Set(['upgrading', 'upgradeFailed', 'incompatible', 'staging', 'databaseUnavailable']);

/**
 * Loads the interface only once the API is serving, and takes it down again if the API stops serving
 * during a session, explaining why and continuing automatically where it can.
 *
 * - On the first load, the interface waits for /api/status behind the loading screen. A mode other than
 *   production, or a service that can't be reached within FIRST_LOAD_GRACE_MS, shows the overlay instead.
 * - During a session, a request that fails because the service is unavailable prompts a check. A mode
 *   other than production blocks the interface at once; a service that can't be reached does so only
 *   after SESSION_GRACE_MS.
 * - When the API serves again, an interface that was never shown loads, and one that was is reloaded,
 *   so it runs the code of whatever release is now deployed.
 * - A release deployed while the page is open is noticed when the page is shown again, on any check
 *   and every VERSION_CHECK_MS, and requires a reload.
 * - While the restart gate waits for a restart it started, it takes the place of this one's overlay, and
 *   failed requests are left to it. If the user dismisses it, checking resumes here.
 */
function ServiceModeGate({ children }) {
  const { active: restarting } = useSelector(getRestart);

  const [ready, setReady] = useState(false);
  const [overlay, setOverlay] = useState(null);
  const [engineVersion, setEngineVersion] = useState(null);

  const readyRef = useRef(false);
  const overlayRef = useRef(null);
  const restartingRef = useRef(restarting);
  const matchedRef = useRef(false);
  const troubleSinceRef = useRef(null);
  const checkingRef = useRef(false);
  const mountedRef = useRef(false);
  const timerRef = useRef(null);

  // The latest check, for the timer that schedules the next one.
  const checkRef = useRef(null);

  useEffect(() => {
    const dismissed = restartingRef.current && !restarting;
    restartingRef.current = restarting;

    // Checks stopped while the restart gate was in charge, so an overlay shown before it would never clear
    if (dismissed) {
      checkRef.current();
    }
  }, [restarting]);

  const show = useCallback((state) => {
    overlayRef.current = state;
    setOverlay(state);
  }, []);

  // A restart the interface started is the restart gate's to follow, including an outage already being
  // tracked when it began. It reloads the page when the restart completes.
  const restartOwnsRecovery = useCallback(() => {
    if (!readyRef.current || !restartingRef.current) {
      return false;
    }

    clearTimeout(timerRef.current);
    troubleSinceRef.current = null;
    return true;
  }, []);

  const check = useCallback(async () => {
    if (checkingRef.current || restartOwnsRecovery()) {
      return;
    }

    checkingRef.current = true;
    clearTimeout(timerRef.current);

    const schedule = (ms) => {
      timerRef.current = setTimeout(() => checkRef.current(), ms);
    };

    // An outage counts from when the first check that failed began, so a check that times out
    // doesn't add its own wait to the grace period.
    const startedAt = Date.now();

    let status;

    try {
      status = await fetchStatus();
    } catch {
      status = null;
    } finally {
      checkingRef.current = false;
    }

    // The gate has been taken down, such as by signing out, or a restart that began while this check
    // was waiting has taken over.
    if (!mountedRef.current || restartOwnsRecovery()) {
      return;
    }

    if (!status) {
      const now = Date.now();
      troubleSinceRef.current ??= startedAt;

      const grace = readyRef.current ? SESSION_GRACE_MS : FIRST_LOAD_GRACE_MS;

      if (now - troubleSinceRef.current >= grace) {
        show('unreachable');
      }

      schedule(readyRef.current || overlayRef.current ? POLL_SOON_MS : FIRST_LOAD_RETRY_MS);
      return;
    }

    troubleSinceRef.current = null;
    setEngineVersion(status.version ?? null);

    if (UI_VERSION && status.version && status.version !== UI_VERSION) {
      // A page that has already seen its own version was open when a new release was deployed. One that
      // hasn't was just loaded, so it's out of step with the engine: a cached interface or a deployment
      // with different releases of the two.
      show(matchedRef.current ? 'updated' : 'mismatch');
      return;
    }

    matchedRef.current = true;

    // Releases before v4.0.0 don't report a mode.
    const mode = status.mode ?? 'production';

    if (mode !== 'production') {
      show(KNOWN_MODES.has(mode) ? mode : 'unreachable');
      schedule(mode === 'upgrading' ? POLL_SOON_MS : POLL_LATER_MS);
      return;
    }

    if (overlayRef.current && readyRef.current) {
      window.location.reload();
      return;
    }

    show(null);

    if (!readyRef.current) {
      readyRef.current = true;
      setReady(true);
    }
  }, [show, restartOwnsRecovery]);

  useEffect(() => {
    checkRef.current = check;
  }, [check]);

  // The first load.
  useEffect(() => {
    mountedRef.current = true;
    check();

    return () => {
      mountedRef.current = false;
      clearTimeout(timerRef.current);
    };
  }, [check]);

  // A failed request during a session prompts a check, unless one is under way or a restart is expected.
  useEffect(() => {
    return onServiceUnavailable(() => {
      if (!readyRef.current || overlayRef.current || restartingRef.current || troubleSinceRef.current) {
        return;
      }

      check();
    });
  }, [check]);

  // A newly deployed release, noticed when the page is shown again and periodically while it's visible.
  useEffect(() => {
    if (!ready) {
      return undefined;
    }

    const checkIfVisible = () => {
      if (document.visibilityState === 'visible' && !overlayRef.current && !restartingRef.current) {
        check();
      }
    };

    const interval = setInterval(checkIfVisible, VERSION_CHECK_MS);
    document.addEventListener('visibilitychange', checkIfVisible);

    return () => {
      clearInterval(interval);
      document.removeEventListener('visibilitychange', checkIfVisible);
    };
  }, [ready, check]);

  return (
    <>
      {!ready && !overlay && <LoadingScreen />}
      {ready && !overlay && children}
      {overlay && !restarting && (
        <ServiceModeOverlay
          state={overlay}
          uiVersion={UI_VERSION}
          engineVersion={engineVersion}
          onReload={() => window.location.reload()}
        />
      )}
    </>
  );
}

export default ServiceModeGate;
