// Lets the API client report a request that failed in a way that suggests the service itself is unavailable,
// without depending on the component that decides what to do about it (ServiceModeGate).

const listeners = new Set();

// Statuses that come from the service or the platform in front of it, rather than from the request.
const UNAVAILABLE_STATUSES = new Set([502, 503, 504]);

// Azure IPAM answers every error with JSON. An error that isn't JSON came from the platform in front of
// it instead, such as the 403 page App Service and Function Apps show for a stopped app, or the 404
// Container Apps shows for a stopped one. ServiceModeGate checks /api/status before treating either as
// an outage, so one refused request, such as by a firewall, changes nothing.
function fromPlatform(response) {
  const type = response.headers?.get?.('content-type') ?? response.headers?.['content-type'] ?? '';

  return response.status >= 400 && !/\bjson\b/i.test(type);
}

export function isServiceUnavailable(error) {
  if (error?.response) {
    return UNAVAILABLE_STATUSES.has(error.response.status) || fromPlatform(error.response);
  }

  // A request that was sent but got no answer never reached Azure IPAM. A request that was never
  // sent, such as when an access token couldn't be acquired, says nothing about the service.
  return Boolean(error?.isAxiosError && error.request);
}

export function reportServiceUnavailable() {
  listeners.forEach((listener) => listener());
}

export function onServiceUnavailable(listener) {
  listeners.add(listener);

  return () => listeners.delete(listener);
}
