import { useCallback, useEffect, useMemo, useState } from "react";
import { useSelector } from "react-redux";

import { getRefreshInterval } from "@/app/slices/ipamSlice";

import { fetchBlock, fetchBlockNetworks } from "@/api/ipamAPI";

import { CIDR_REGEX } from "@/utils/ip";

// Long enough for the Engine to wait out Azure's throttling, which it does for up to about 30 seconds
const REQUEST_OPTIONS = {
  timeout: 90 * 1000,
  timeoutErrorMessage: "Azure IPAM took too long to respond."
};

const EMPTY = { key: null, version: null, block: null, networks: null, error: null };

const cidrPattern = new RegExp(CIDR_REGEX);

const hasCidr = (item) => cidrPattern.test(item?.cidr);

// Anything incomplete is refused, as skipping it would show the address space it uses as free
function checkResponse(block, networks) {
  const complete = hasCidr(block) &&
    Array.isArray(block.externals) && block.externals.every(hasCidr) &&
    Array.isArray(block.resv) && block.resv.every(hasCidr) &&
    Array.isArray(networks) && networks.every((network) => (
      typeof network?.id === "string" &&
      Array.isArray(network.prefixes) &&
      network.prefixes.every((prefix) => cidrPattern.test(prefix))
    ));

  if (!complete) {
    throw new Error("Azure IPAM returned incomplete details of this Block.");
  }
}

/**
 * Loads a Block together with its networks, and keeps them up to date while the map is open.
 *
 * Neither comes from the Redux store. Its networks are only those the user can read in Azure, and when a
 * refresh of the store fails, it keeps the old data without recording that it's out of date.
 *
 * The Block is loaded first, then its networks, and the two are only ever handed out together. When a
 * Reservation is fulfilled it leaves the Block as its network joins, so in this order its address space can be
 * counted twice for a moment, but never missed.
 *
 * It's also loaded again when the store's copy changes, as a Reservation can finish saving after the map opens.
 *
 * @param {Object|null} selected - The Block to load, as listed in the store
 * @returns {{block: Object|null, networks: Object[]|null, loading: boolean, error: Error|null, retry: function}} -
 *   The last complete pair for the Block, or nulls if there isn't one yet. An `error` stays until a later
 *   attempt succeeds, and means that any pair returned with it may be out of date.
 */
export default function useBlockData(selected) {
  const [result, setResult] = useState(EMPTY);
  const [attempt, setAttempt] = useState(0);

  const refreshInterval = useSelector(getRefreshInterval);

  const space = selected?.parentSpace;
  const name = selected?.name;
  // A Block's name can be reused, so its range is part of what identifies it
  const key = selected ? `${selected.id}|${selected.cidr}` : null;

  // Compared by content, as each refresh of the store replaces the Block even when nothing in it changed
  const contents = useMemo(() => (
    JSON.stringify([selected?.vnets, selected?.externals, selected?.resv])
  ), [selected]);
  const version = `${attempt}|${contents}`;

  useEffect(() => {
    if (key === null) {
      return;
    }

    const controller = new AbortController();
    const options = { ...REQUEST_OPTIONS, signal: controller.signal };

    (async () => {
      try {
        const block = await fetchBlock(space, name, options);
        const networks = await fetchBlockNetworks(space, name, options);

        checkResponse(block, networks);

        if (!controller.signal.aborted) {
          setResult({ key, version, block, networks, error: null });
        }
      } catch (error) {
        if (!controller.signal.aborted) {
          // Only this Block's own data is worth keeping
          setResult((previous) => ({ ...(previous.key === key ? previous : EMPTY), key, version, error }));
        }
      }
    })();

    return () => {
      controller.abort();
    };
  }, [space, name, key, version]);

  const retry = useCallback(() => setAttempt((previous) => previous + 1), []);

  const current = key !== null && result.key === key;
  const settled = current && result.version === version;

  // Timed from when the last attempt finished, so it never cuts a slow one short
  useEffect(() => {
    if (!refreshInterval || !settled) {
      return;
    }

    const timeout = setTimeout(retry, refreshInterval * 60 * 1000);

    return () => {
      clearTimeout(timeout);
    };
  }, [refreshInterval, settled, retry]);

  return {
    block: current ? result.block : null,
    networks: current ? result.networks : null,
    loading: key !== null && !settled,
    error: current ? result.error : null,
    retry
  };
}
