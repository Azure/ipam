import axios from 'axios';

import { getApiToken } from '@/msal/tokenService';
import { getEngineURL } from '@/config/env';
import { isServiceUnavailable, reportServiceUnavailable } from '@/features/serviceMode/serviceEvents';

const ENGINE_URL = getEngineURL();

const api = axios.create();

api.interceptors.request.use(
  async config => {
    const token = await getApiToken();

    config.headers['Authorization'] = `Bearer ${token}`;

    return config;
  },
  error => {
    return Promise.reject(error);
});

// The Engine returns { error } for handled failures, but unhandled exceptions, request
// validation (422) and upstream proxy errors use other shapes; without this the message
// resolves to undefined and the UI renders an empty error snackbar.
function getErrorMessage(error) {
  const data = error.response?.data;

  if (typeof data === 'string') {
    const text = data.trim();

    if (text && !text.startsWith('<')) {
      return text;
    }
  } else if (data && typeof data === 'object') {
    if (data.error) {
      return String(data.error);
    }

    if (typeof data.detail === 'string' && data.detail) {
      return data.detail;
    }

    if (Array.isArray(data.detail)) {
      const detail = data.detail.map(item => item?.msg).filter(Boolean).join('; ');

      if (detail) {
        return detail;
      }
    }
  }

  return error.message || 'An unexpected error occurred.';
}

api.interceptors.response.use(
  response => response.data,
  error => {
    console.log("ERROR CALLING IPAM API");
    console.log(error);

    // A canceled request isn't a sign of anything wrong with the service.
    if (!axios.isCancel(error) && isServiceUnavailable(error)) {
      reportServiceUnavailable();
    }

    if (error.response) {
      return Promise.reject(new Error(getErrorMessage(error)));
    }

    return Promise.reject(error);
});

export function fetchSpaces(utilization = false) {
  var url = new URL(`${ENGINE_URL}/api/spaces`);
  var urlParams = url.searchParams;

  utilization && urlParams.append('utilization', true);

  return api.get(url);
}

export function fetchSpace(space) {
  var url = new URL(`${ENGINE_URL}/api/spaces/${space}`);

  return api.get(url);
}

export function createSpace(body) {
  const url = new URL(`${ENGINE_URL}/api/spaces`);

  return api.post(url, body);
}

export function updateSpace(space, body) {
  const url = new URL(`${ENGINE_URL}/api/spaces/${space}`);

  return api.patch(url, body);
}

export function deleteSpace(space, force) {
  var url = new URL(`${ENGINE_URL}/api/spaces/${space}`);
  var urlParams = url.searchParams;

  force && urlParams.append('force', true);

  return api.delete(url);
}

export function createBlock(space, body) {
  const url = new URL(`${ENGINE_URL}/api/spaces/${space}/blocks`);

  return api.post(url, body);
}

export function updateBlock(space, block, body) {
  const url = new URL(`${ENGINE_URL}/api/spaces/${space}/blocks/${block}`);

  return api.patch(url, body);
}

export function deleteBlock(space, block, force) {
  var url = new URL(`${ENGINE_URL}/api/spaces/${space}/blocks/${block}`);
  var urlParams = url.searchParams;

  force && urlParams.append('force', true);

  return api.delete(url);
}

export function fetchBlockAvailable(space, block) {
  var url = new URL(`${ENGINE_URL}/api/spaces/${space}/blocks/${block}/available`);
  var urlParams = url.searchParams;

  urlParams.append('expand', true);
  urlParams.append('includeBlocked', true);

  return api.get(url);
}

export function fetchBlock(space, block, options) {
  const url = new URL(`${ENGINE_URL}/api/spaces/${space}/blocks/${block}`);

  return api.get(url, options);
}

/**
 * Lists the networks associated with a Block, each with all of its prefixes. Every user gets the whole list,
 * including networks they can't read in Azure, so it can be used to tell which address space is taken.
 */
export function fetchBlockNetworks(space, block, options) {
  const url = new URL(`${ENGINE_URL}/api/spaces/${space}/blocks/${block}/networks`);

  url.searchParams.append('expand', true);

  return api.get(url, options);
}

export function updateBlockNetworks(space, block, body) {
  const url = new URL(`${ENGINE_URL}/api/spaces/${space}/blocks/${block}/networks`);

  return api.patch(url, body);
}

export function createBlockExternal(space, block, body) {
  const url = new URL(`${ENGINE_URL}/api/spaces/${space}/blocks/${block}/externals`);

  return api.post(url, body);
}

export function updateBlockExternal(space, block, external, body) {
  const url = new URL(`${ENGINE_URL}/api/spaces/${space}/blocks/${block}/externals/${external}`);

  return api.patch(url, body);
}

export function deleteBlockExternal(space, block, external, force) {
  const url = new URL(`${ENGINE_URL}/api/spaces/${space}/blocks/${block}/externals/${external}`);
  var urlParams = url.searchParams;

  force && urlParams.append('force', true);

  return api.delete(url);
}

export function createBlockExtSubnet(space, block, external, body) {
  const url = new URL(`${ENGINE_URL}/api/spaces/${space}/blocks/${block}/externals/${external}/subnets`);

  return api.post(url, body);
}

export function updateBlockExtSubnet(space, block, external, subnet, body) {
  const url = new URL(`${ENGINE_URL}/api/spaces/${space}/blocks/${block}/externals/${external}/subnets/${subnet}`);

  return api.patch(url, body);
}

export function deleteBlockExtSubnet(space, block, external, subnet, force) {
  const url = new URL(`${ENGINE_URL}/api/spaces/${space}/blocks/${block}/externals/${external}/subnets/${subnet}`);
  var urlParams = url.searchParams;

  force && urlParams.append('force', true);

  return api.delete(url);
}

export function replaceBlockExtSubnetEndpoints(space, block, external, subnet, body) {
  const url = new URL(`${ENGINE_URL}/api/spaces/${space}/blocks/${block}/externals/${external}/subnets/${subnet}/endpoints`);

  return api.put(url, body);
}

export function replaceBlockExternals(space, block, body) {
  const url = new URL(`${ENGINE_URL}/api/spaces/${space}/blocks/${block}/externals`);

  return api.put(url, body);
}

export function createBlockResv(space, block, body) {
  var url = new URL(`${ENGINE_URL}/api/spaces/${space}/blocks/${block}/reservations`);

  return api.post(url, body);
}

export function fetchBlockResv(space, block) {
  var url = new URL(`${ENGINE_URL}/api/spaces/${space}/blocks/${block}/reservations`);

  return api.get(url);
}

export function deleteBlockResvs(space, block, body) {
  var url = new URL(`${ENGINE_URL}/api/spaces/${space}/blocks/${block}/reservations`);

  return api.delete(url, { data: body });
}

export function fetchSubscriptions() {
  var url = new URL(`${ENGINE_URL}/api/azure/subscription`);

  return api.get(url);
}

export function fetchVNets() {
  var url = new URL(`${ENGINE_URL}/api/azure/vnet`);

  return api.get(url);
}

export function fetchVHubs() {
  var url = new URL(`${ENGINE_URL}/api/azure/vhub`);

  return api.get(url);
}

export function fetchSubnets() {
  var url = new URL(`${ENGINE_URL}/api/azure/subnet`);

  return api.get(url);
}

export function fetchEndpoints() {
  var url = new URL(`${ENGINE_URL}/api/azure/multi`);

  return api.get(url);
}

export function fetchNetworks() {
  var url = new URL(`${ENGINE_URL}/api/azure/network`);

  return api.get(url);
}

export function refreshAll() {
  const stack = [
    (async () => await fetchSpaces(true))(),
    (async () => await fetchSubscriptions(true))(),
    (async () => await fetchNetworks())(),
    (async () => await fetchEndpoints())()
  ];

  return Promise.allSettled(stack);
}

export function getAdmins() {
  var url = new URL(`${ENGINE_URL}/api/admin/admins`);

  return api.get(url);
}

export function updateAdmins(body) {
  var url = new URL(`${ENGINE_URL}/api/admin/admins`);

  return api.patch(url, body);
}

export function getExclusions() {
  var url = new URL(`${ENGINE_URL}/api/admin/exclusions`);

  return api.get(url);
}

export function updateExclusions(body) {
  var url = new URL(`${ENGINE_URL}/api/admin/exclusions`);

  return api.patch(url, body);
}

export function getMe() {
  var url = new URL(`${ENGINE_URL}/api/users/me`);
  var urlParams = url.searchParams;

  urlParams.append('expand', true);

  return api.get(url);
}

export function updateMe(body) {
  var url = new URL(`${ENGINE_URL}/api/users/me`);

  return api.patch(url, body);
}

export function fetchRoles() {
  var url = new URL(`${ENGINE_URL}/api/roles`);

  return api.get(url);
}

export function fetchNextAvailableVNet(body) {
  const url = new URL(`${ENGINE_URL}/api/tools/nextAvailableVnet`);

  return api.post(url, body);
}

export function fetchNextAvailableSubnet(body) {
  const url = new URL(`${ENGINE_URL}/api/tools/nextAvailableSubnet`);

  return api.post(url, body);
}

export function fetchNotifications(refresh = false) {
  var url = new URL(`${ENGINE_URL}/api/notifications`);
  var urlParams = url.searchParams;

  refresh && urlParams.append('refresh', true);

  return api.get(url);
}

export function resolveNotification(id) {
  var url = new URL(`${ENGINE_URL}/api/notifications/${id}/resolve`);

  return api.post(url);
}

// Long enough for a healthy engine to answer through a new connection, which takes well under a
// second, and short enough that a check never waits on a request App Service is holding while the
// engine starts. Either gate then treats the engine as unreachable and checks again.
const STATUS_TIMEOUT_MS = 5000;

// /api/status is public: use bare axios (no auth token) and unwrap data manually.
export function fetchStatus() {
  var url = new URL(`${ENGINE_URL}/api/status`);

  return axios.get(url, { timeout: STATUS_TIMEOUT_MS }).then(response => response.data);
}
