import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";

import { imageBlobCache, isRemoteImageUrl } from "../imageBlobCache.js";
import {
  canUseObjectUrls,
  decodeSessionImageBlob,
  setSessionImageBlobDecoderForTests,
  type ImageBlobDecoder,
} from "./persistentImageDecoding.js";

interface PersistentImageState {
  source: string | null;
  src: string | null;
  networkFallback: boolean;
  retryPending: boolean;
  entry: SessionImageEntry | null;
}

interface PersistentImageSourceOptions {
  retryDelaysMs?: readonly number[];
}

interface SessionImageEntry {
  key: string;
  generation: number;
  objectUrl: string;
  size: number;
  lastAccessed: number;
  leases: number;
  retirementRequested: boolean;
  retired: boolean;
}

interface SessionImageKeyState {
  generation: number;
  recoveryRequired: boolean;
  interests: number;
  loadPromise: Promise<SessionImageEntry | null> | null;
  recoveryPromise: Promise<SessionImageEntry | null> | null;
  durableWrite: Promise<void>;
  pendingDurableWrites: number;
}

export const IMAGE_RETRY_DELAYS_MS = [750, 2_000, 5_000] as const;
export const DEFAULT_SESSION_IMAGE_CACHE_MAX_BYTES = 4 * 1024 * 1024;
export const DEFAULT_SESSION_IMAGE_CACHE_MAX_ENTRIES = 32;
export const DEFAULT_RETIRED_SESSION_IMAGE_CACHE_MAX_BYTES = 4 * 1024 * 1024;
export const DEFAULT_RETIRED_SESSION_IMAGE_CACHE_MAX_ENTRIES = 32;

const currentSessionEntries = new Map<string, SessionImageEntry>();
const retiredSessionEntries = new Set<SessionImageEntry>();
const sessionImageKeyStates = new Map<string, SessionImageKeyState>();
let sessionImageAccessSequence = 0;

function getSessionImageKeyState(key: string) {
  let state = sessionImageKeyStates.get(key);
  if (!state) {
    state = {
      generation: 0,
      recoveryRequired: false,
      interests: 0,
      loadPromise: null,
      recoveryPromise: null,
      durableWrite: Promise.resolve(),
      pendingDurableWrites: 0,
    };
    sessionImageKeyStates.set(key, state);
  }
  return state;
}

function pruneIdleSessionImageKeyState(key: string, state: SessionImageKeyState) {
  if (
    sessionImageKeyStates.get(key) !== state
    || state.interests > 0
    || state.loadPromise
    || state.recoveryPromise
    || state.pendingDurableWrites > 0
    || currentSessionEntries.has(key)
  ) return false;
  sessionImageKeyStates.delete(key);
  return true;
}

function touchSessionImageEntry(entry: SessionImageEntry) {
  entry.lastAccessed = ++sessionImageAccessSequence;
}

function getEntryStats(entries: Iterable<SessionImageEntry>) {
  let bytes = 0;
  let count = 0;
  for (const entry of entries) {
    bytes += entry.size;
    count += 1;
  }
  return { bytes, count };
}

function disposeSessionImageEntry(entry: SessionImageEntry) {
  if (currentSessionEntries.get(entry.key) === entry) currentSessionEntries.delete(entry.key);
  retiredSessionEntries.delete(entry);
  URL.revokeObjectURL(entry.objectUrl);
  const state = sessionImageKeyStates.get(entry.key);
  if (state) pruneIdleSessionImageKeyState(entry.key, state);
}

function releaseSessionImageEntry(entry: SessionImageEntry | null) {
  if (!entry || entry.leases <= 0) return;
  entry.leases -= 1;
  if ((entry.retired || entry.retirementRequested) && entry.leases === 0) disposeSessionImageEntry(entry);
}

function tryRetireSessionImageEntry(entry: SessionImageEntry, invalidateIfBlocked: boolean) {
  if (entry.retired) return true;
  if (currentSessionEntries.get(entry.key) !== entry) return false;
  entry.retirementRequested = entry.retirementRequested || invalidateIfBlocked;
  if (entry.leases === 0) {
    disposeSessionImageEntry(entry);
    return true;
  }
  const retired = getEntryStats(retiredSessionEntries);
  if (retired.bytes + entry.size > DEFAULT_RETIRED_SESSION_IMAGE_CACHE_MAX_BYTES
    || retired.count + 1 > DEFAULT_RETIRED_SESSION_IMAGE_CACHE_MAX_ENTRIES) return false;

  currentSessionEntries.delete(entry.key);
  entry.retirementRequested = true;
  entry.retired = true;
  retiredSessionEntries.add(entry);
  const state = sessionImageKeyStates.get(entry.key);
  if (state) pruneIdleSessionImageKeyState(entry.key, state);
  return true;
}

function acquireSessionImageEntry(entry: SessionImageEntry | null) {
  if (!entry || entry.retired || entry.retirementRequested || currentSessionEntries.get(entry.key) !== entry) return null;
  entry.leases += 1;
  touchSessionImageEntry(entry);
  return entry;
}

function getCurrentSessionImageEntry(key: string) {
  const entry = currentSessionEntries.get(key) || null;
  if (!entry || entry.retirementRequested) return null;
  touchSessionImageEntry(entry);
  return entry;
}

function makeRoomForCurrentEntry(size: number) {
  if (size <= 0 || size > DEFAULT_SESSION_IMAGE_CACHE_MAX_BYTES) return false;
  const retired = getEntryStats(retiredSessionEntries);
  if (retired.bytes > DEFAULT_RETIRED_SESSION_IMAGE_CACHE_MAX_BYTES || retired.count > DEFAULT_RETIRED_SESSION_IMAGE_CACHE_MAX_ENTRIES) return false;

  let current = getEntryStats(currentSessionEntries.values());
  while (current.bytes + size > DEFAULT_SESSION_IMAGE_CACHE_MAX_BYTES || current.count + 1 > DEFAULT_SESSION_IMAGE_CACHE_MAX_ENTRIES) {
    const candidates = Array.from(currentSessionEntries.values()).sort((left, right) => left.lastAccessed - right.lastAccessed);
    let retiredCandidate = false;
    for (const candidate of candidates) {
      if (!tryRetireSessionImageEntry(candidate, false)) continue;
      retiredCandidate = true;
      break;
    }
    if (!retiredCandidate) return false;
    current = getEntryStats(currentSessionEntries.values());
  }
  return true;
}

function promoteSessionImageEntry(
  key: string,
  state: SessionImageKeyState,
  generation: number,
  blob: Blob,
  allowRecovery: boolean,
) {
  if (sessionImageKeyStates.get(key) !== state || state.generation !== generation || state.recoveryRequired !== allowRecovery) return null;
  const existing = currentSessionEntries.get(key);
  if (existing?.generation === generation) return existing.retirementRequested ? null : existing;
  if (existing && existing.generation > generation) return null;
  if (existing && !tryRetireSessionImageEntry(existing, true)) return null;
  if (!makeRoomForCurrentEntry(blob.size)) return null;

  const entry: SessionImageEntry = {
    key,
    generation,
    objectUrl: URL.createObjectURL(blob),
    size: blob.size,
    lastAccessed: 0,
    leases: 0,
    retirementRequested: false,
    retired: false,
  };
  touchSessionImageEntry(entry);
  currentSessionEntries.set(key, entry);
  return entry;
}

function enqueueDurableWrite(key: string, state: SessionImageKeyState, generation: number, blob: Blob) {
  const previous = state.durableWrite.catch(() => undefined);
  state.pendingDurableWrites += 1;
  const write = previous.then(async () => {
    if (sessionImageKeyStates.get(key) !== state || state.generation !== generation) return;
    await imageBlobCache.store(key, blob);
  }).catch(() => {
    // IndexedDB persistence is best-effort; a decoded session entry still renders.
  }).finally(() => {
    state.pendingDurableWrites = Math.max(0, state.pendingDurableWrites - 1);
    pruneIdleSessionImageKeyState(key, state);
  });
  state.durableWrite = write;
  return write;
}

function addSessionInterest(key: string) {
  const state = getSessionImageKeyState(key);
  state.interests += 1;
  return () => {
    state.interests = Math.max(0, state.interests - 1);
    pruneIdleSessionImageKeyState(key, state);
  };
}

function isOperationCurrent(key: string, state: SessionImageKeyState, generation: number, allowRecovery: boolean) {
  return sessionImageKeyStates.get(key) === state
    && state.generation === generation
    && state.recoveryRequired === allowRecovery
    && state.interests > 0;
}

function readDurableImageBlob(key: string) {
  const cache = imageBlobCache as typeof imageBlobCache & { read?: (url: string) => Promise<Blob | null> };
  return cache.read ? cache.read(key) : imageBlobCache.load(key);
}

function fetchImageBlob(source: string, cacheMode: RequestCache) {
  const cache = imageBlobCache as typeof imageBlobCache & { fetch?: (url: string, cache: RequestCache) => Promise<Blob> };
  if (cache.fetch) return cache.fetch(source, cacheMode);
  return cacheMode === "no-store" ? imageBlobCache.refresh(source) : imageBlobCache.load(source);
}

function requestInitialSessionImage(key: string, source: string) {
  const state = getSessionImageKeyState(key);
  if (state.recoveryRequired) return requestSessionRecovery(key, source, IMAGE_RETRY_DELAYS_MS);
  if (state.loadPromise) return state.loadPromise;
  const generation = state.generation;
  const promise = (async () => {
    const durableBlob = await readDurableImageBlob(key);
    const blob = durableBlob || await fetchImageBlob(source, "default");
    if (!isOperationCurrent(key, state, generation, false)) return null;
    await decodeSessionImageBlob(blob);
    if (!isOperationCurrent(key, state, generation, false)) return null;
    const entry = promoteSessionImageEntry(key, state, generation, blob, false);
    if (!durableBlob && isOperationCurrent(key, state, generation, false)) await enqueueDurableWrite(key, state, generation, blob);
    return entry;
  })();
  state.loadPromise = promise;
  promise.then(
    () => {
      if (state.loadPromise === promise) state.loadPromise = null;
      pruneIdleSessionImageKeyState(key, state);
    },
    () => {
      if (state.loadPromise === promise) state.loadPromise = null;
      pruneIdleSessionImageKeyState(key, state);
    },
  );
  return promise;
}

function requestSessionRecovery(key: string, source: string, retryDelaysMs: readonly number[]) {
  const state = getSessionImageKeyState(key);
  if (!state.recoveryRequired) return Promise.resolve(null);
  if (state.recoveryPromise) return state.recoveryPromise;
  const generation = state.generation;
  const promise = (async () => {
    let lastError: unknown = new Error("Image recovery did not start");
    for (const delayMs of retryDelaysMs) {
      if (!isOperationCurrent(key, state, generation, true)) return null;
      await new Promise<void>((resolve) => setTimeout(resolve, Math.max(0, Number(delayMs))));
      if (!isOperationCurrent(key, state, generation, true)) return null;
      try {
        const blob = await fetchImageBlob(source, "no-store");
        if (!isOperationCurrent(key, state, generation, true)) return null;
        await decodeSessionImageBlob(blob);
        if (!isOperationCurrent(key, state, generation, true)) return null;
        const entry = promoteSessionImageEntry(key, state, generation, blob, true);
        if (!entry) return null;
        await enqueueDurableWrite(key, state, generation, blob);
        if (sessionImageKeyStates.get(key) === state && state.generation === generation) state.recoveryRequired = false;
        return entry;
      } catch (error) {
        lastError = error;
      }
    }
    throw lastError;
  })();
  state.recoveryPromise = promise;
  promise.then(
    () => {
      if (state.recoveryPromise === promise) state.recoveryPromise = null;
      pruneIdleSessionImageKeyState(key, state);
    },
    () => {
      if (state.recoveryPromise === promise) state.recoveryPromise = null;
      pruneIdleSessionImageKeyState(key, state);
    },
  );
  return promise;
}

function markSessionImageFailure(key: string, failedEntry: SessionImageEntry | null) {
  const current = currentSessionEntries.get(key) || null;
  if (failedEntry && current && current !== failedEntry) return { current, state: getSessionImageKeyState(key) };
  const state = getSessionImageKeyState(key);
  if (!state.recoveryRequired) {
    state.generation += 1;
    state.recoveryRequired = true;
    if (current) tryRetireSessionImageEntry(current, true);
  }
  return { current: null, state };
}

export function canonicalizeSessionImageKey(source: string) {
  try {
    const url = new URL(source);
    url.hash = "";
    return url.toString();
  } catch {
    return source;
  }
}

export function __setSessionImageBlobDecoderForTests(decoder: ImageBlobDecoder | null) {
  setSessionImageBlobDecoderForTests(decoder);
}

export function __getSessionImageCacheSnapshotForTests() {
  const currentEntries = Array.from(currentSessionEntries.values());
  const current = getEntryStats(currentEntries);
  const retired = getEntryStats(retiredSessionEntries);
  const pendingRetirement = getEntryStats(currentEntries.filter((entry) => entry.retirementRequested));
  return {
    current,
    retired,
    pendingRetirement,
    total: { bytes: current.bytes + retired.bytes, count: current.count + retired.count },
  };
}

export function __getSessionImageKeyStateCountForTests() {
  return sessionImageKeyStates.size;
}

export function __resetSessionImageSourcesForTests() {
  for (const entry of currentSessionEntries.values()) URL.revokeObjectURL(entry.objectUrl);
  for (const entry of retiredSessionEntries) URL.revokeObjectURL(entry.objectUrl);
  currentSessionEntries.clear();
  retiredSessionEntries.clear();
  sessionImageKeyStates.clear();
  sessionImageAccessSequence = 0;
  setSessionImageBlobDecoderForTests(null);
}

export function usePersistentImageSource(
  source: string | null,
  enabled = true,
  options: PersistentImageSourceOptions = {},
) {
  const retryDelaysMs = options.retryDelaysMs || IMAGE_RETRY_DELAYS_MS;
  const activeSource = useRef(source);
  const operationRun = useRef(0);
  const activeLease = useRef<SessionImageEntry | null>(null);
  const recoveryExhausted = useRef(false);
  activeSource.current = source;
  const [state, setState] = useState<PersistentImageState>(() => {
    if (!source || !enabled || !isRemoteImageUrl(source) || !canUseObjectUrls()) {
      return { source, src: source, networkFallback: false, retryPending: false, entry: null };
    }
    const entry = getCurrentSessionImageEntry(canonicalizeSessionImageKey(source));
    return { source, src: entry?.objectUrl || null, networkFallback: false, retryPending: false, entry };
  });

  const releaseActiveLease = useCallback(() => {
    releaseSessionImageEntry(activeLease.current);
    activeLease.current = null;
  }, []);

  const adoptSessionEntry = useCallback((entry: SessionImageEntry, expectedSource: string) => {
    const lease = acquireSessionImageEntry(entry);
    if (!lease) return false;
    const previous = activeLease.current;
    activeLease.current = lease;
    if (previous && previous !== lease) releaseSessionImageEntry(previous);
    recoveryExhausted.current = false;
    setState({ source: expectedSource, src: lease.objectUrl, networkFallback: false, retryPending: false, entry: lease });
    return true;
  }, []);

  useLayoutEffect(() => {
    if (!state.entry || activeLease.current === state.entry) return;
    const lease = acquireSessionImageEntry(state.entry);
    if (!lease) {
      setState((current) => current.entry === state.entry
        ? { source: current.source, src: null, networkFallback: false, retryPending: false, entry: null }
        : current);
      return;
    }
    activeLease.current = lease;
    return () => {
      if (activeLease.current === lease) releaseActiveLease();
    };
  }, [releaseActiveLease, state.entry]);

  const startRecovery = useCallback((expectedSource: string, key: string) => {
    const run = ++operationRun.current;
    setState({ source: expectedSource, src: null, networkFallback: false, retryPending: true, entry: null });
    void requestSessionRecovery(key, expectedSource, retryDelaysMs).then((entry) => {
      if (activeSource.current !== expectedSource || operationRun.current !== run) return;
      if (entry && adoptSessionEntry(entry, expectedSource)) return;
      recoveryExhausted.current = true;
      setState({ source: expectedSource, src: expectedSource, networkFallback: true, retryPending: false, entry: null });
    }).catch(() => {
      if (activeSource.current !== expectedSource || operationRun.current !== run) return;
      recoveryExhausted.current = true;
      setState({ source: expectedSource, src: expectedSource, networkFallback: true, retryPending: false, entry: null });
    });
  }, [adoptSessionEntry, retryDelaysMs]);

  useEffect(() => {
    const run = ++operationRun.current;
    recoveryExhausted.current = false;
    releaseActiveLease();
    if (!source || !enabled || !isRemoteImageUrl(source) || !canUseObjectUrls()) {
      setState({ source, src: source, networkFallback: false, retryPending: false, entry: null });
      return;
    }

    const key = canonicalizeSessionImageKey(source);
    const releaseInterest = addSessionInterest(key);
    const existing = getCurrentSessionImageEntry(key);
    if (existing && adoptSessionEntry(existing, source)) {
      return () => {
        releaseInterest();
        if (operationRun.current === run) releaseActiveLease();
      };
    }

    setState({ source, src: null, networkFallback: false, retryPending: false, entry: null });
    const load = getSessionImageKeyState(key).recoveryRequired
      ? requestSessionRecovery(key, source, retryDelaysMs)
      : requestInitialSessionImage(key, source);
    void load.then((entry) => {
      if (activeSource.current !== source || operationRun.current !== run) return;
      if (entry && adoptSessionEntry(entry, source)) return;
      if (getSessionImageKeyState(key).recoveryRequired) startRecovery(source, key);
      else setState({ source, src: source, networkFallback: false, retryPending: false, entry: null });
    }).catch(() => {
      if (activeSource.current !== source || operationRun.current !== run) return;
      const failure = markSessionImageFailure(key, null);
      if (failure.current && adoptSessionEntry(failure.current, source)) return;
      startRecovery(source, key);
    });

    return () => {
      releaseInterest();
      operationRun.current += 1;
      releaseActiveLease();
    };
  }, [adoptSessionEntry, enabled, releaseActiveLease, retryDelaysMs, source, startRecovery]);

  const fallBackToNetwork = useCallback(() => {
    if (!source || !enabled || !isRemoteImageUrl(source) || !canUseObjectUrls() || recoveryExhausted.current) return false;
    const key = canonicalizeSessionImageKey(source);
    const failure = markSessionImageFailure(key, activeLease.current);
    releaseActiveLease();
    if (failure.current && adoptSessionEntry(failure.current, source)) return true;
    startRecovery(source, key);
    return true;
  }, [adoptSessionEntry, enabled, releaseActiveLease, source, startRecovery]);

  const markLoaded = useCallback(() => {
    if (!source) return;
    setState((current) => {
      if (current.source !== source || !current.networkFallback || current.src !== source) return current;
      return { ...current, networkFallback: false, retryPending: false };
    });
  }, [source]);

  const visibleSrc = !source || !enabled || !isRemoteImageUrl(source) || !canUseObjectUrls()
    ? source
    : state.source === source ? state.src : null;

  return {
    src: visibleSrc,
    fallBackToNetwork,
    markLoaded,
    retryPending: state.source === source && state.retryPending,
  };
}
