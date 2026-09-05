import { DEFAULT_IMAGE_REVALIDATE_AFTER_MS, imageBlobCache } from "../imageBlobCache.js";
import { notifySessionImageReplacement } from "./persistentImageReplacementBus.js";
import {
  decodeSessionImageBlob,
  setSessionImageBlobDecoderForTests,
  type ImageBlobDecoder,
} from "./persistentImageDecoding.js";

interface DirectSessionImageEntry {
  source: string;
  lastAccessed: number;
}

export interface SessionImageEntry {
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
  freshnessPromise: Promise<SessionImageEntry | null> | null;
  durableWrite: Promise<void>;
  pendingDurableWrites: number;
}

export const IMAGE_RETRY_DELAYS_MS = [750, 2_000, 5_000] as const;
export const DEFAULT_SESSION_IMAGE_CACHE_MAX_BYTES = 4 * 1024 * 1024;
export const DEFAULT_SESSION_IMAGE_CACHE_MAX_ENTRIES = 32;
export const DEFAULT_RETIRED_SESSION_IMAGE_CACHE_MAX_BYTES = 4 * 1024 * 1024;
export const DEFAULT_RETIRED_SESSION_IMAGE_CACHE_MAX_ENTRIES = 32;
export const DEFAULT_DIRECT_SESSION_IMAGE_CACHE_MAX_ENTRIES = 32;

const currentSessionEntries = new Map<string, SessionImageEntry>();
const directSessionEntries = new Map<string, DirectSessionImageEntry>();
const retiredSessionEntries = new Set<SessionImageEntry>();
const sessionImageKeyStates = new Map<string, SessionImageKeyState>();
let sessionImageAccessSequence = 0;

export function getSessionImageKeyState(key: string) {
  let state = sessionImageKeyStates.get(key);
  if (!state) {
    state = {
      generation: 0,
      recoveryRequired: false,
      interests: 0,
      loadPromise: null,
      recoveryPromise: null,
      freshnessPromise: null,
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
    || state.freshnessPromise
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

export function releaseSessionImageEntry(entry: SessionImageEntry | null) {
  if (!entry || entry.leases <= 0) return;
  entry.leases -= 1;
  if ((entry.retired || entry.retirementRequested) && entry.leases === 0) disposeSessionImageEntry(entry);
}

function tryRetireSessionImageEntry(entry: SessionImageEntry, invalidateIfBlocked: boolean) {
  if (entry.retired) return true;
  if (currentSessionEntries.get(entry.key) !== entry) return false;
  if (entry.leases > 0 && !invalidateIfBlocked) return false;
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

export function acquireSessionImageEntry(entry: SessionImageEntry | null) {
  if (!entry || entry.retired || entry.retirementRequested || currentSessionEntries.get(entry.key) !== entry) return null;
  entry.leases += 1;
  touchSessionImageEntry(entry);
  return entry;
}

export function peekCurrentSessionImageEntry(key: string) {
  const entry = currentSessionEntries.get(key) || null;
  return !entry || entry.retirementRequested ? null : entry;
}

export function getCurrentSessionImageEntry(key: string) {
  const entry = peekCurrentSessionImageEntry(key);
  if (!entry) return null;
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

export function addSessionInterest(key: string) {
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

type FreshnessCapableCache = typeof imageBlobCache & {
  read?: (url: string) => Promise<Blob | null>;
  readRecord?: (url: string) => Promise<{ verifiedAt?: number } | null>;
  isDue?: (record: { verifiedAt?: number }, maxAgeMs: number) => boolean;
  revalidate?: (url: string, requestUrl?: string) => Promise<Blob | null>;
};

function readDurableImageBlob(key: string) {
  const cache = imageBlobCache as FreshnessCapableCache;
  return cache.read ? cache.read(key) : imageBlobCache.load(key);
}

/**
 * Bring a past-deadline logo up to date and publish the replacement to mounted
 * consumers through the existing generation and lease rules.
 *
 * A durable-cache update alone is not visible replacement: the session layer
 * owns the decoded object URL that every consumer renders. So a successful
 * revalidation is decoded with the session decoder, then promoted under a new
 * generation, which retires the previous entry only once its leases release.
 * Deduplicated per key, so concurrent mounts cause one refresh.
 *
 * The canonical cache key carries the verification age; the request URL may
 * differ and is never what is aged.
 */
export function requestSessionFreshness(key: string, source: string) {
  const state = getSessionImageKeyState(key);
  if (state.freshnessPromise) return state.freshnessPromise;
  const cache = imageBlobCache as FreshnessCapableCache;
  const { revalidate, readRecord, isDue } = cache;
  if (!revalidate || !readRecord || !isDue) return Promise.resolve(null);
  const generation = state.generation;
  const promise = (async () => {
    if (!isOperationCurrent(key, state, generation, false)) return null;
    const record = await readRecord(key).catch(() => null);
    if (!record || !isDue(record, DEFAULT_IMAGE_REVALIDATE_AFTER_MS)) return null;
    const blob = await revalidate(key, source);
    // No replacement: the origin failed, the bytes did not decode, or a newer
    // verification already landed. The known-good image keeps rendering.
    if (!blob) return null;
    if (!isOperationCurrent(key, state, generation, false)) return null;
    await decodeSessionImageBlob(blob);
    if (!isOperationCurrent(key, state, generation, false)) return null;
    // A new identity for the same key. Bumping the generation is how the session
    // layer expresses replacement, and it leaves a still-leased entry alive
    // until its consumers let go.
    state.generation += 1;
    const entry = promoteSessionImageEntry(key, state, state.generation, blob, false);
    if (entry) notifySessionImageReplacement(key, entry);
    return entry;
  })();
  state.freshnessPromise = promise;
  const clear = () => {
    if (state.freshnessPromise === promise) state.freshnessPromise = null;
    pruneIdleSessionImageKeyState(key, state);
  };
  promise.then(clear, clear);
  return promise;
}

function fetchImageBlob(source: string, cacheMode: RequestCache) {
  const cache = imageBlobCache as typeof imageBlobCache & { fetch?: (url: string, cache: RequestCache) => Promise<Blob> };
  if (cache.fetch) return cache.fetch(source, cacheMode);
  return cacheMode === "no-store" ? imageBlobCache.refresh(source) : imageBlobCache.load(source);
}

export function requestInitialSessionImage(key: string, source: string) {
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
    // Initial acquisition from a durable copy is exactly when an overdue logo
    // must be noticed. The known-good image is already promoted and rendering;
    // the deadline check runs behind it and replaces only on success.
    if (durableBlob) void requestSessionFreshness(key, source);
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

export function requestSessionRecovery(key: string, source: string, retryDelaysMs: readonly number[]) {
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
        if (sessionImageKeyStates.get(key) === state && state.generation === generation) state.recoveryRequired = false;
        await enqueueDurableWrite(key, state, generation, blob);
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

export function markSessionImageFailure(key: string, failedEntry: SessionImageEntry | null) {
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

export function peekDirectSessionImageSource(key: string, source: string) {
  const entry = directSessionEntries.get(key);
  return entry?.source === source ? entry.source : null;
}

export function getDirectSessionImageSource(key: string, source: string) {
  const directSource = peekDirectSessionImageSource(key, source);
  if (!directSource) return null;
  const entry = directSessionEntries.get(key);
  if (entry) entry.lastAccessed = ++sessionImageAccessSequence;
  return directSource;
}

export function rememberDirectSessionImageSource(key: string, source: string) {
  if (currentSessionEntries.has(key)) return;
  directSessionEntries.set(key, { source, lastAccessed: ++sessionImageAccessSequence });
  while (directSessionEntries.size > DEFAULT_DIRECT_SESSION_IMAGE_CACHE_MAX_ENTRIES) {
    const oldest = Array.from(directSessionEntries.entries())
      .sort((left, right) => left[1].lastAccessed - right[1].lastAccessed)[0];
    if (!oldest) break;
    directSessionEntries.delete(oldest[0]);
  }
}

export function forgetDirectSessionImageSource(key: string) {
  directSessionEntries.delete(key);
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

export function __getSessionImageAccessStateForTests() {
  return Array.from(currentSessionEntries.values())
    .map(({ key, lastAccessed, leases }) => ({ key, lastAccessed, leases }))
    .sort((left, right) => left.key.localeCompare(right.key));
}

export function __getSessionImageKeyStateCountForTests() {
  return sessionImageKeyStates.size;
}

export function __getDirectSessionImageSourceCountForTests() {
  return directSessionEntries.size;
}

export function __resetSessionImageSourcesForTests() {
  for (const entry of currentSessionEntries.values()) URL.revokeObjectURL(entry.objectUrl);
  for (const entry of retiredSessionEntries) URL.revokeObjectURL(entry.objectUrl);
  currentSessionEntries.clear();
  retiredSessionEntries.clear();
  directSessionEntries.clear();
  sessionImageKeyStates.clear();
  sessionImageAccessSequence = 0;
  setSessionImageBlobDecoderForTests(null);
}
