// A baseline from an /api/status response. `since` is the moment after which a restarted instance must have started.
export function restartBaseline(status) {
  return {
    since: status?.server_time ?? null,
    startTime: status?.start_time ?? null,
    version: status?.version ?? null,
  };
}

// The baseline from the response of the action that restarts the service, taken when the engine accepted it.
// Null for an engine that doesn't report it.
export function acceptedBaseline(result) {
  return result?.acceptedAt ? { since: result.acceptedAt, startTime: null, version: null } : null;
}

// Whether a status response shows the service has restarted since its baseline. Any instance can answer a
// poll, so its start time is compared with the baseline's moment, which only an instance that started
// afterwards can pass, rather than with the start time of whichever instance answered then. Without that
// moment, a status from an older engine falls back to a changed start time, and a missing baseline to
// whether the service has been unreachable since.
export function hasRestarted(status, baseline, sawDown) {
  const since = Date.parse(baseline?.since);

  if (!Number.isNaN(since)) {
    return Date.parse(status?.start_time) > since;
  }

  if (baseline?.startTime) {
    return (status?.start_time ?? null) !== baseline.startTime;
  }

  return sawDown;
}
