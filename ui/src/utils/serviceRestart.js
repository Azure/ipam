// What the response to an action that restarts the service says to wait for: a version other than the one it
// replaces, or, when the version stays the same, an instance that started after the action was accepted.
export function restartBaseline(result) {
  return { acceptedAt: result?.acceptedAt ?? null, previousVersion: result?.previousVersion ?? null };
}

// Whether a status response shows the service has restarted. Any instance can answer a poll, including one that
// hasn't restarted yet, so what it reports is judged against the baseline rather than against an earlier poll.
//
// Azure can start the new instance, or an unrelated one, while the engine is still making the change. The version
// tells those apart, so start times are compared only when it doesn't change. acceptedAt then precedes the change,
// so the new instance passes, and an unrelated one that does runs the same release. Both times are in whole
// seconds, which is enough, as the requests the engine makes in between take longer than that.
export function hasRestarted(status, { acceptedAt, previousVersion }) {
  if (previousVersion) {
    return Boolean(status?.version) && status.version !== previousVersion;
  }

  return Date.parse(status?.startTime) > Date.parse(acceptedAt);
}
