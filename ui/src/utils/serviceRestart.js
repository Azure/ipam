// The parts of /api/status that a restart is judged by, read before the action that restarts the service.
export function restartBaseline(status) {
  return {
    serverTime: status?.server_time ?? null,
    startTime: status?.start_time ?? null,
    version: status?.version ?? null,
  };
}

// Whether a status response shows the service has restarted since its baseline was read. Any instance can
// answer a poll, so its start time is compared with when the baseline was read, which only an instance that
// started afterwards can pass, rather than with the start time of whichever instance answered then. Without
// those times, a status from an older engine falls back to a changed start time, and a missing baseline to
// whether the service has been unreachable since.
export function hasRestarted(status, baseline, sawDown) {
  const since = Date.parse(baseline?.serverTime);

  if (!Number.isNaN(since)) {
    return Date.parse(status?.start_time) > since;
  }

  if (baseline?.startTime) {
    return (status?.start_time ?? null) !== baseline.startTime;
  }

  return sawDown;
}
