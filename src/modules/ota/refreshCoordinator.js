// One place that decides when the catalog is fetched again.
//
// Startup, returning to the foreground, reconnecting and a long-running session
// are four reasons to check for a newer release, and before this each of them
// either did not exist or would have been its own loop. Four loops means four
// concurrent syncs on a flaky connection, and a client that polls hardest
// exactly when the network is worst.
//
// So: one in-flight refresh at a time, a floor on how often one may start, an
// upper bound on how long the client goes without checking, jittered backoff
// after failures, and an early check timed to the soonest expiry that actually
// matters. Everything is injected, so this is testable without a network, a
// clock or a browser.

import { subscribeImageResume } from "../hooks/persistentImageResumeSignal.js";
import { log } from "../logger.js";

export const REFRESH_TRIGGER = Object.freeze({
  STARTUP: "STARTUP",
  RESUME: "RESUME",
  LONG_SESSION: "LONG_SESSION",
  EXPIRY_APPROACHING: "EXPIRY_APPROACHING",
  RETRY: "RETRY",
});

export const REFRESH_OUTCOME = Object.freeze({
  RAN: "RAN",
  COALESCED: "COALESCED",
  TOO_SOON: "TOO_SOON",
  STOPPED: "STOPPED",
});

export const DEFAULT_MIN_REFRESH_INTERVAL_MS = 5 * 60 * 1000;
export const DEFAULT_MAX_REFRESH_INTERVAL_MS = 6 * 60 * 60 * 1000;
// Check before the grant lapses rather than after, so a reachable client is not
// briefly stripped of monetary authorization it could have renewed.
export const DEFAULT_EXPIRY_LEAD_MS = 30 * 60 * 1000;
export const DEFAULT_RETRY_BASE_MS = 60 * 1000;
export const DEFAULT_MAX_RETRY_MS = 60 * 60 * 1000;

/**
 * `sync` performs one refresh and resolves truthy when it succeeded.
 * `soonestExpiryAt` returns the epoch time of the nearest expiry worth
 * pre-empting, or null when nothing is expiring.
 */
/**
 * @param {{ sync: (trigger: string) => Promise<unknown>, soonestExpiryAt?: () => number | null,
 *   now?: () => number, setTimer?: (fn: () => void, ms: number) => unknown,
 *   clearTimer?: (handle: unknown) => void,
 *   subscribeResume?: (listener: () => void) => () => void, random?: () => number,
 *   minIntervalMs?: number, maxIntervalMs?: number, expiryLeadMs?: number,
 *   retryBaseMs?: number, maxRetryMs?: number }} options
 */
export function createOtaRefreshCoordinator({
  sync,
  soonestExpiryAt = () => /** @type {number | null} */ (null),
  now = () => Date.now(),
  setTimer = (fn, ms) => setTimeout(fn, ms),
  clearTimer = (handle) => clearTimeout(handle),
  subscribeResume = subscribeImageResume,
  random = Math.random,
  minIntervalMs = DEFAULT_MIN_REFRESH_INTERVAL_MS,
  maxIntervalMs = DEFAULT_MAX_REFRESH_INTERVAL_MS,
  expiryLeadMs = DEFAULT_EXPIRY_LEAD_MS,
  retryBaseMs = DEFAULT_RETRY_BASE_MS,
  maxRetryMs = DEFAULT_MAX_RETRY_MS,
} = {}) {
  if (typeof sync !== "function") throw new TypeError("a sync function is required");
  let started = false;
  let inFlight = null;
  let lastAttemptAt = null;
  let consecutiveFailures = 0;
  let timer = null;
  let unsubscribeResume = null;
  const history = [];

  const cancelTimer = () => {
    if (timer !== null) clearTimer(timer);
    timer = null;
  };

  /**
   * Full jitter. A fleet that all failed at the same moment must not all retry
   * at the same moment; spreading the retry across the whole window is what
   * stops a recovering backend being knocked over by its own clients.
   */
  const retryDelay = () => {
    const ceiling = Math.min(maxRetryMs, retryBaseMs * 2 ** Math.min(consecutiveFailures, 10));
    return Math.max(minIntervalMs, Math.round(ceiling * random()));
  };

  const nextDelay = () => {
    if (consecutiveFailures > 0) return { ms: retryDelay(), trigger: REFRESH_TRIGGER.RETRY };
    const expiry = soonestExpiryAt();
    if (Number.isFinite(expiry)) {
      const untilEarly = expiry - expiryLeadMs - now();
      // Already inside the lead window: check at the floor, not immediately, so
      // an expiry that has passed cannot spin.
      const ms = Math.min(maxIntervalMs, Math.max(minIntervalMs, untilEarly));
      return { ms, trigger: REFRESH_TRIGGER.EXPIRY_APPROACHING };
    }
    return { ms: maxIntervalMs, trigger: REFRESH_TRIGGER.LONG_SESSION };
  };

  const scheduleNext = () => {
    if (!started) return;
    cancelTimer();
    const { ms, trigger } = nextDelay();
    timer = setTimer(() => {
      timer = null;
      void requestRefresh(trigger);
    }, ms);
    return { ms, trigger };
  };

  async function requestRefresh(trigger) {
    if (!started) return { outcome: REFRESH_OUTCOME.STOPPED, trigger };
    // One at a time. Every other trigger joins the refresh already running
    // rather than starting a second.
    if (inFlight) {
      history.push({ trigger, outcome: REFRESH_OUTCOME.COALESCED });
      return inFlight;
    }
    const since = lastAttemptAt === null ? Infinity : now() - lastAttemptAt;
    if (since < minIntervalMs) {
      history.push({ trigger, outcome: REFRESH_OUTCOME.TOO_SOON });
      return { outcome: REFRESH_OUTCOME.TOO_SOON, trigger, retryInMs: minIntervalMs - since };
    }
    lastAttemptAt = now();
    const run = (async () => {
      let succeeded = false;
      try {
        succeeded = Boolean(await sync(trigger));
      } catch (error) {
        log.warn("ota", `Refresh (${trigger}) threw: ${error?.message || error}`);
        succeeded = false;
      } finally {
        inFlight = null;
      }
      consecutiveFailures = succeeded ? 0 : consecutiveFailures + 1;
      history.push({ trigger, outcome: REFRESH_OUTCOME.RAN, succeeded });
      scheduleNext();
      return { outcome: REFRESH_OUTCOME.RAN, trigger, succeeded };
    })();
    inFlight = run;
    return run;
  }

  return {
    start() {
      if (started) return;
      started = true;
      // Resume and reconnect share the platform signal the image cache already
      // listens to, rather than adding a second set of listeners.
      unsubscribeResume = subscribeResume(() => {
        void requestRefresh(REFRESH_TRIGGER.RESUME);
      });
      void requestRefresh(REFRESH_TRIGGER.STARTUP);
    },
    stop() {
      started = false;
      cancelTimer();
      if (unsubscribeResume) unsubscribeResume();
      unsubscribeResume = null;
    },
    requestRefresh,
    scheduleNext,
    /** Inspectable state, so a test asserts behaviour rather than timing. */
    inspect: () => ({
      started,
      refreshing: inFlight !== null,
      lastAttemptAt,
      consecutiveFailures,
      timerArmed: timer !== null,
      history: [...history],
    }),
  };
}
