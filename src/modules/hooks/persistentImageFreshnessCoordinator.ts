// The verification-deadline coordinator for cached images.
//
// imageBlobCache can revalidate a stable URL, and the session cache owns the
// decoded object URL consumers render. Neither one decides *when* to look. That
// is this module: one source, one timer and one in-flight check per key,
// however many consumers are mounted.
//
// It exists separately because the initial load is only one of four triggers.
// A logo adopted from a warm session entry on remount was never rechecked; a
// deadline can elapse mid-session; and a resume means wall-clock time jumped
// while timers were throttled. All of them land on the same check.

import { DEFAULT_IMAGE_REVALIDATE_AFTER_MS, imageBlobCache } from "../imageBlobCache.js";
import { subscribeImageResume } from "./persistentImageResumeSignal.js";
import {
  getSessionImageKeyState,
  isSessionKeyStateCurrent,
  pruneSessionImageKeyState,
  publishSessionReplacement,
  type FreshnessCapableCache,
  type SessionImageEntry,
  type SessionImageKeyState,
} from "./persistentImageSessionCache.js";

// setTimeout fires immediately past this, and a deadline that fires at once
// would spin.
const MAX_SESSION_FRESHNESS_DELAY_MS = 2 ** 31 - 1;
const MIN_SESSION_FRESHNESS_DELAY_MS = 1_000;

/**
 * Bring a past-deadline logo up to date and publish the replacement through the
 * existing generation and lease rules.
 *
 * Deduplicated per key, so concurrent mounts cause one refresh. The canonical
 * cache key carries the verification age; the request URL may differ and is
 * never what is aged.
 */
export function requestSessionFreshness(key: string, source: string) {
  const state = getSessionImageKeyState(key);
  if (state.freshnessPromise) return state.freshnessPromise;
  const cache = imageBlobCache as FreshnessCapableCache;
  const { revalidate, readRecord, isDue } = cache;
  if (!revalidate || !readRecord || !isDue) return Promise.resolve(null);
  const generation = state.generation;
  const promise = (async () => {
    if (!isSessionKeyStateCurrent(key, state) || state.interests <= 0) return null;
    const record = await readRecord(key).catch(() => null);
    if (!record || !isDue(record, DEFAULT_IMAGE_REVALIDATE_AFTER_MS)) return null;
    const blob = await revalidate(key, source);
    // No replacement: the origin failed, the bytes did not decode or could not
    // be verified, or a newer verification already landed. The known-good image
    // keeps rendering.
    if (!blob) return null;
    return publishSessionReplacement(key, state, generation, blob);
  })();
  state.freshnessPromise = promise;
  const clear = () => {
    if (state.freshnessPromise === promise) state.freshnessPromise = null;
    pruneSessionImageKeyState(key, state);
  };
  promise.then(clear, clear);
  return promise;
}

function scheduleSessionFreshnessCheck(key: string, state: SessionImageKeyState, delayMs: number) {
  if (state.deadlineTimer || state.interests <= 0 || !isSessionKeyStateCurrent(key, state)) return;
  const delay = Math.min(
    MAX_SESSION_FRESHNESS_DELAY_MS,
    Math.max(MIN_SESSION_FRESHNESS_DELAY_MS, Math.round(delayMs)),
  );
  state.deadlineTimer = setTimeout(() => {
    state.deadlineTimer = null;
    void checkSessionFreshnessDeadline(key);
  }, delay);
  // A pending deadline is not a reason to hold a Node event loop open.
  (state.deadlineTimer as unknown as { unref?: () => void })?.unref?.();
}

function remainingUntilDeadline(record: { verifiedAt?: number } | null) {
  if (!record || typeof record.verifiedAt !== "number") return DEFAULT_IMAGE_REVALIDATE_AFTER_MS;
  return record.verifiedAt + DEFAULT_IMAGE_REVALIDATE_AFTER_MS - Date.now();
}

/**
 * Ask whether this key's deadline has passed, then either refresh it or
 * schedule the next look. Deduplicated: every mounted consumer may call it, and
 * a resume calls it for every tracked key, but one check runs at a time.
 */
export function checkSessionFreshnessDeadline(key: string): Promise<SessionImageEntry | null> {
  const state = getSessionImageKeyState(key);
  if (state.deadlineCheck) return state.deadlineCheck;
  const source = state.freshnessSource;
  const { readRecord, isDue } = imageBlobCache as FreshnessCapableCache;
  if (!source || state.interests <= 0 || !readRecord || !isDue) return Promise.resolve(null);
  const check = (async () => {
    // Never replace an image whose initial acquisition has not finished.
    // Bumping the generation underneath an in-flight load makes its promotion
    // fail, and the consumer drops to the network URL it was trying to avoid.
    if (state.loadPromise || state.recoveryPromise) {
      await Promise.allSettled([state.loadPromise, state.recoveryPromise]);
    }
    if (!isSessionKeyStateCurrent(key, state) || state.interests <= 0) return null;
    const record = await readRecord(key).catch(() => null);
    if (!isSessionKeyStateCurrent(key, state) || state.interests <= 0) return null;
    // No durable record means nothing here is aged: a cold load was just
    // verified against the origin, so its deadline is a full interval away.
    if (!record || !isDue(record, DEFAULT_IMAGE_REVALIDATE_AFTER_MS)) {
      scheduleSessionFreshnessCheck(key, state, remainingUntilDeadline(record));
      return null;
    }
    const entry = await requestSessionFreshness(key, source);
    scheduleSessionFreshnessCheck(key, state, DEFAULT_IMAGE_REVALIDATE_AFTER_MS);
    return entry;
  })();
  state.deadlineCheck = check;
  const clear = () => {
    if (state.deadlineCheck === check) state.deadlineCheck = null;
    pruneSessionImageKeyState(key, state);
  };
  check.then(clear, clear);
  return check;
}

/**
 * Keep one key under observation for as long as a consumer is mounted. Called
 * on every mount — warm or cold — and idempotent per key.
 */
export function trackSessionFreshness(key: string, source: string) {
  const state = getSessionImageKeyState(key);
  state.freshnessSource = source;
  if (!state.unsubscribeResume) {
    state.unsubscribeResume = subscribeImageResume(() => {
      void checkSessionFreshnessDeadline(key);
    });
  }
  return checkSessionFreshnessDeadline(key);
}
