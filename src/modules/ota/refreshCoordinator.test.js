import { describe, expect, it, vi } from "vitest";

import {
  DEFAULT_MIN_REFRESH_INTERVAL_MS,
  REFRESH_OUTCOME,
  REFRESH_TRIGGER,
  createOtaRefreshCoordinator,
} from "./refreshCoordinator.js";

const MINUTE = 60 * 1000;

/** A controllable clock, timer and resume signal, so nothing here waits. */
function harness({ sync, soonestExpiryAt = () => null, random = () => 0.5, ...overrides } = {}) {
  let clock = 1_000_000;
  let pending = null;
  let resumeListener = null;
  const coordinator = createOtaRefreshCoordinator({
    sync,
    soonestExpiryAt,
    random,
    now: () => clock,
    setTimer: (fn, ms) => {
      pending = { fn, ms };
      return 1;
    },
    clearTimer: () => {
      pending = null;
    },
    subscribeResume: (listener) => {
      resumeListener = listener;
      return () => {
        resumeListener = null;
      };
    },
    ...overrides,
  });
  return {
    coordinator,
    advance: (ms) => {
      clock += ms;
    },
    pendingDelay: () => pending?.ms ?? null,
    firePending: async () => {
      const fn = pending?.fn;
      pending = null;
      await fn?.();
    },
    resume: async () => {
      await resumeListener?.();
    },
    hasResumeListener: () => resumeListener !== null,
  };
}

describe("one refresh at a time", () => {
  it("collapses concurrent triggers into a single sync", async () => {
    // Four reasons to refresh arriving together must not become four fetches.
    let release;
    const sync = vi.fn(() => new Promise((resolve) => { release = resolve; }));
    const h = harness({ sync });
    h.coordinator.start();

    const joined = [
      h.coordinator.requestRefresh(REFRESH_TRIGGER.RESUME),
      h.coordinator.requestRefresh(REFRESH_TRIGGER.LONG_SESSION),
    ];
    expect(sync).toHaveBeenCalledTimes(1);
    release(true);
    await Promise.all(joined);
    expect(sync).toHaveBeenCalledTimes(1);
    expect(h.coordinator.inspect().history.filter((entry) => entry.outcome === REFRESH_OUTCOME.COALESCED))
      .toHaveLength(2);
  });

  it("refuses to start another refresh inside the minimum interval", async () => {
    const sync = vi.fn(async () => true);
    const h = harness({ sync });
    h.coordinator.start();
    await Promise.resolve();
    expect(sync).toHaveBeenCalledTimes(1);

    h.advance(MINUTE);
    const outcome = await h.coordinator.requestRefresh(REFRESH_TRIGGER.RESUME);
    expect(outcome.outcome).toBe(REFRESH_OUTCOME.TOO_SOON);
    expect(sync).toHaveBeenCalledTimes(1);

    h.advance(DEFAULT_MIN_REFRESH_INTERVAL_MS);
    await h.coordinator.requestRefresh(REFRESH_TRIGGER.RESUME);
    expect(sync).toHaveBeenCalledTimes(2);
  });
});

describe("the four triggers", () => {
  it("refreshes on startup and unsubscribes on stop", async () => {
    const sync = vi.fn(async () => true);
    const h = harness({ sync });
    h.coordinator.start();
    await Promise.resolve();
    expect(sync).toHaveBeenCalledWith(REFRESH_TRIGGER.STARTUP);
    expect(h.hasResumeListener()).toBe(true);

    h.coordinator.stop();
    expect(h.hasResumeListener()).toBe(false);
    expect(h.pendingDelay()).toBeNull();
    // A stopped coordinator does nothing, whatever asks it to.
    expect((await h.coordinator.requestRefresh(REFRESH_TRIGGER.RESUME)).outcome)
      .toBe(REFRESH_OUTCOME.STOPPED);
  });

  it("refreshes when the app comes back, reusing the shared resume signal", async () => {
    const sync = vi.fn(async () => true);
    const h = harness({ sync });
    h.coordinator.start();
    await Promise.resolve();
    h.advance(DEFAULT_MIN_REFRESH_INTERVAL_MS + 1);

    await h.resume();
    expect(sync).toHaveBeenLastCalledWith(REFRESH_TRIGGER.RESUME);
  });

  it("arms a long-session check when nothing is expiring", async () => {
    const sync = vi.fn(async () => true);
    const h = harness({ sync, maxIntervalMs: 90 * MINUTE });
    h.coordinator.start();
    await Promise.resolve();
    expect(h.pendingDelay()).toBe(90 * MINUTE);

    h.advance(90 * MINUTE);
    await h.firePending();
    expect(sync).toHaveBeenLastCalledWith(REFRESH_TRIGGER.LONG_SESSION);
  });
});

describe("early refresh near the soonest relevant expiry", () => {
  it("schedules ahead of the expiry rather than after it", async () => {
    // A reachable client should renew before the grant lapses, not be stripped
    // of authorization and then notice.
    const sync = vi.fn(async () => true);
    let clockAtStart = 0;
    const h = harness({
      sync,
      expiryLeadMs: 30 * MINUTE,
      soonestExpiryAt: () => clockAtStart + 120 * MINUTE,
    });
    clockAtStart = 1_000_000;
    h.coordinator.start();
    await Promise.resolve();
    expect(h.pendingDelay()).toBe(90 * MINUTE);
  });

  it("never schedules below the minimum interval, even past the expiry", async () => {
    // An expiry already inside the lead window must not spin the coordinator.
    const sync = vi.fn(async () => true);
    const h = harness({ sync, soonestExpiryAt: () => 0 });
    h.coordinator.start();
    await Promise.resolve();
    expect(h.pendingDelay()).toBe(DEFAULT_MIN_REFRESH_INTERVAL_MS);
  });

  it("caps a distant expiry at the long-session interval", async () => {
    const sync = vi.fn(async () => true);
    const h = harness({ sync, maxIntervalMs: 60 * MINUTE, soonestExpiryAt: () => 1_000_000 + 10 * 24 * 60 * MINUTE });
    h.coordinator.start();
    await Promise.resolve();
    expect(h.pendingDelay()).toBe(60 * MINUTE);
  });
});

describe("failure backoff", () => {
  it("backs off further with each consecutive failure", async () => {
    const sync = vi.fn(async () => false);
    const h = harness({ sync, random: () => 1, retryBaseMs: 4 * MINUTE, minIntervalMs: MINUTE });
    h.coordinator.start();
    await Promise.resolve();
    const first = h.pendingDelay();

    h.advance(MINUTE);
    await h.firePending();
    const second = h.pendingDelay();
    expect(second).toBeGreaterThan(first);
    expect(h.coordinator.inspect().consecutiveFailures).toBe(2);
  });

  it("jitters the retry so a fleet does not retry in lockstep", async () => {
    const delays = new Set();
    for (const value of [0, 0.25, 0.5, 1]) {
      const h = harness({ sync: async () => false, random: () => value, retryBaseMs: 8 * MINUTE, minIntervalMs: MINUTE });
      h.coordinator.start();
      await Promise.resolve();
      delays.add(h.pendingDelay());
    }
    expect(delays.size).toBeGreaterThan(1);
  });

  it("clears the backoff after a success", async () => {
    let succeed = false;
    const h = harness({ sync: async () => succeed, maxIntervalMs: 42 * MINUTE, minIntervalMs: MINUTE });
    h.coordinator.start();
    await Promise.resolve();
    expect(h.coordinator.inspect().consecutiveFailures).toBe(1);

    succeed = true;
    h.advance(MINUTE);
    await h.firePending();
    expect(h.coordinator.inspect().consecutiveFailures).toBe(0);
    expect(h.pendingDelay()).toBe(42 * MINUTE);
  });

  it("treats a thrown sync as a failure rather than propagating it", async () => {
    const h = harness({ sync: async () => { throw new Error("offline"); }, minIntervalMs: MINUTE });
    h.coordinator.start();
    await Promise.resolve();
    expect(h.coordinator.inspect().consecutiveFailures).toBe(1);
    expect(h.coordinator.inspect().timerArmed).toBe(true);
  });
});
