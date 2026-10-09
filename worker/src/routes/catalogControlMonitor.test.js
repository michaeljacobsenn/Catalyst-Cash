import { describe, expect, it, vi } from "vitest";
import {
  flushCatalogControlAlerts,
  monitorCatalogControl,
} from "./catalogControlRoutes.js";
import {
  BINDING_ENV,
  DEFAULT_ATTEMPT_ID,
  FAKE_NOW,
  TEST_STARTED_AT,
  TEST_DISCORD_WEBHOOK_URL,
  CatalogControlD1,
  callRoute,
  makeCounts,
  makeHeartbeat,
} from "./catalogControlTestSupport.js";

function monitorEnv(db, overrides = {}) {
  return {
    DB: db,
    DISCORD_CATALOG_CONTROL_WEBHOOK_URL: TEST_DISCORD_WEBHOOK_URL,
    CATALOG_CONTROL_STALE_HOURS: "27",
    CATALOG_CONTROL_ALERT_REPEAT_HOURS: "24",
    ...BINDING_ENV,
    ...overrides,
  };
}

function pendingAlert(overrides = {}) {
  return {
    fingerprint: "test-alert",
    alert_kind: "test",
    message: "bounded test alert",
    status: "pending",
    attempt_count: 0,
    next_attempt_at: TEST_STARTED_AT,
    lease_until: null,
    last_error: null,
    created_at: TEST_STARTED_AT,
    sent_at: null,
    ...overrides,
  };
}

describe("catalog control alert outbox", () => {
  it("leases each alert so concurrent flushes deliver it once", async () => {
    const db = new CatalogControlD1();
    db.outbox.set("concurrent-alert", pendingAlert({ fingerprint: "concurrent-alert" }));
    const fetchImpl = vi.fn().mockResolvedValue(new Response(null, { status: 204 }));
    const env = monitorEnv(db);

    await Promise.all([
      flushCatalogControlAlerts(env, { now: FAKE_NOW, fetchImpl }),
      flushCatalogControlAlerts(env, { now: FAKE_NOW, fetchImpl }),
    ]);

    expect(fetchImpl).toHaveBeenCalledTimes(1);
    const deliveryUrl = new URL(fetchImpl.mock.calls[0][0]);
    expect(deliveryUrl.origin + deliveryUrl.pathname).toBe(TEST_DISCORD_WEBHOOK_URL);
    expect([...deliveryUrl.searchParams.entries()]).toEqual([["wait", "true"]]);
    expect(fetchImpl.mock.calls[0][1]).toMatchObject({ redirect: "error" });
    expect(db.outbox.get("concurrent-alert").status).toBe("sent");
  });

  it("does not send alerts to an arbitrary HTTPS endpoint", async () => {
    const db = new CatalogControlD1();
    db.outbox.set("invalid-webhook", pendingAlert({ fingerprint: "invalid-webhook" }));
    const fetchImpl = vi.fn();
    const result = await flushCatalogControlAlerts(
      monitorEnv(db, {
        DISCORD_CATALOG_CONTROL_WEBHOOK_URL: "https://example.com/not-discord",
      }),
      { now: FAKE_NOW, fetchImpl }
    );

    expect(result).toMatchObject({ ok: true, sent: 0, pending: 1, attempted: 1 });
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(db.outbox.get("invalid-webhook")).toMatchObject({
      status: "pending",
      last_error: "catalog_control_webhook_invalid",
    });
  });

  it("times out a hung webhook, releases the lease, and retries without retaining the webhook URL", async () => {
    const db = new CatalogControlD1();
    db.outbox.set("timeout-alert", pendingAlert({ fingerprint: "timeout-alert" }));
    const fetchImpl = vi.fn((_url, init) => new Promise((resolve, reject) => {
      void resolve;
      init.signal.addEventListener("abort", () => {
        const error = new Error("request aborted");
        error.name = "AbortError";
        reject(error);
      }, { once: true });
    }));
    const env = monitorEnv(db);

    const timedOut = await flushCatalogControlAlerts(env, {
      now: FAKE_NOW,
      fetchImpl,
      webhookTimeoutMs: 5,
    });

    expect(timedOut).toMatchObject({ ok: true, sent: 0, pending: 1, attempted: 1 });
    expect(db.outbox.get("timeout-alert")).toMatchObject({
      status: "pending",
      attempt_count: 1,
      lease_until: null,
      last_error: "catalog_control_webhook_timeout",
    });
    expect(JSON.stringify(db.outbox.get("timeout-alert"))).not.toContain("discord.com");

    const retryAt = new Date(FAKE_NOW.getTime() + 11 * 60 * 1000);
    const retried = await flushCatalogControlAlerts(env, {
      now: retryAt,
      fetchImpl: vi.fn().mockResolvedValue(new Response(null, { status: 204 })),
      webhookTimeoutMs: 5,
    });
    expect(retried).toMatchObject({ ok: true, sent: 1, pending: 0, attempted: 1 });
    expect(db.outbox.get("timeout-alert")).toMatchObject({
      status: "sent",
      lease_until: null,
      last_error: null,
    });
  });

  it("reclaims an expired sending lease before delivery", async () => {
    const db = new CatalogControlD1();
    db.outbox.set("expired-lease", pendingAlert({
      fingerprint: "expired-lease",
      status: "sending",
      lease_until: new Date(FAKE_NOW.getTime() - 1000).toISOString(),
      next_attempt_at: new Date(FAKE_NOW.getTime() + 60 * 60 * 1000).toISOString(),
    }));
    const fetchImpl = vi.fn().mockResolvedValue(new Response(null, { status: 204 }));

    const result = await flushCatalogControlAlerts(monitorEnv(db), {
      now: FAKE_NOW,
      fetchImpl,
    });

    expect(result).toMatchObject({ ok: true, sent: 1, pending: 0, attempted: 1 });
    expect(fetchImpl).toHaveBeenCalledOnce();
    expect(db.outbox.get("expired-lease")).toMatchObject({
      status: "sent",
      lease_until: null,
    });
  });

  it("returns the post-delivery backlog, including alerts not yet due", async () => {
    const db = new CatalogControlD1();
    db.outbox.set("due", pendingAlert({ fingerprint: "due" }));
    db.outbox.set("future", pendingAlert({
      fingerprint: "future",
      next_attempt_at: new Date(FAKE_NOW.getTime() + 60 * 60 * 1000).toISOString(),
    }));
    const result = await flushCatalogControlAlerts(
      monitorEnv(db),
      {
        now: FAKE_NOW,
        fetchImpl: vi.fn().mockResolvedValue(new Response(null, { status: 204 })),
      }
    );

    expect(result).toMatchObject({ ok: true, sent: 1, pending: 1, attempted: 1 });
    expect(db.outbox.get("due").status).toBe("sent");
    expect(db.outbox.get("future").status).toBe("pending");
  });
});

describe("catalog control off-machine monitor", () => {
  it("alerts once for a missing heartbeat and suppresses repeat noise", async () => {
    const db = new CatalogControlD1();
    const fetchImpl = vi.fn().mockResolvedValue(new Response(null, { status: 204 }));
    const env = monitorEnv(db);

    const first = await monitorCatalogControl(env, { now: FAKE_NOW, fetchImpl });
    const second = await monitorCatalogControl(env, {
      now: new Date(FAKE_NOW.getTime() + 60 * 60 * 1000),
      fetchImpl,
    });

    expect(first).toMatchObject({ ok: true, healthy: false, reason: "missing" });
    expect(second).toMatchObject({ ok: true, healthy: false, suppressed: true });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it("keeps a completed degraded run live while catalog readiness stays false", async () => {
    const db = new CatalogControlD1();
    await callRoute({ db, body: makeHeartbeat() });

    const originalFetch = globalThis.fetch;
    globalThis.fetch = vi.fn().mockResolvedValue(new Response(null, { status: 204 }));
    try {
      await callRoute({
        db,
        body: makeHeartbeat({
          attemptId: "watcher-test-later-degraded",
          status: "degraded",
          counts: makeCounts({ brokenSource: 1 }),
        }),
        env: { DISCORD_CATALOG_CONTROL_WEBHOOK_URL: TEST_DISCORD_WEBHOOK_URL },
      });
    } finally {
      globalThis.fetch = originalFetch;
    }

    const result = await monitorCatalogControl(
      monitorEnv(db),
      {
        now: new Date(FAKE_NOW.getTime() + 60 * 60 * 1000),
        fetchImpl: vi.fn().mockResolvedValue(new Response(null, { status: 204 })),
      }
    );
    expect(result).toMatchObject({
      ok: true,
      healthy: false,
      livenessHealthy: true,
      catalogReady: false,
      reason: "catalog_action_required",
      latestLivenessAccepted: {
        attemptId: "watcher-test-later-degraded",
        status: "degraded",
      },
      latestFullCurrent: { attemptId: DEFAULT_ATTEMPT_ID },
    });
  });

  it("keeps repeated complete degraded runs live, but a later failure is an execution incident", async () => {
    const db = new CatalogControlD1();
    const originalFetch = globalThis.fetch;
    globalThis.fetch = vi.fn().mockResolvedValue(new Response(null, { status: 204 }));
    try {
      for (const attemptId of ["watcher-test-degraded-01", "watcher-test-degraded-02"]) {
        await callRoute({
          db,
          body: makeHeartbeat({
            attemptId,
            status: "degraded",
            counts: makeCounts({ brokenSource: 1 }),
          }),
        });
      }
    } finally {
      globalThis.fetch = originalFetch;
    }

    const liveDebt = await monitorCatalogControl(monitorEnv(db), {
      now: new Date(FAKE_NOW.getTime() + 60 * 60 * 1000),
      fetchImpl: vi.fn().mockResolvedValue(new Response(null, { status: 204 })),
    });
    expect(liveDebt).toMatchObject({
      livenessHealthy: true,
      catalogReady: false,
      reason: "catalog_action_required",
      latestLivenessAccepted: { attemptId: "watcher-test-degraded-02" },
    });

    globalThis.fetch = vi.fn().mockResolvedValue(new Response(null, { status: 204 }));
    try {
      await callRoute({
        db,
        body: makeHeartbeat({ attemptId: "watcher-test-failed-after-debt", status: "failed" }),
      });
    } finally {
      globalThis.fetch = originalFetch;
    }
    const failed = await monitorCatalogControl(monitorEnv(db), {
      now: new Date(FAKE_NOW.getTime() + 2 * 60 * 60 * 1000),
      fetchImpl: vi.fn().mockResolvedValue(new Response(null, { status: 204 })),
    });
    expect(failed).toMatchObject({
      livenessHealthy: false,
      catalogReady: false,
      reason: "latest_attempt_failed",
      latest: { attemptId: "watcher-test-failed-after-debt" },
      latestLivenessAccepted: { attemptId: "watcher-test-degraded-02" },
    });
  });

  it("dead-mans a stale degraded run and a later completion restores both states", async () => {
    const db = new CatalogControlD1();
    const originalFetch = globalThis.fetch;
    globalThis.fetch = vi.fn().mockResolvedValue(new Response(null, { status: 204 }));
    try {
      await callRoute({
        db,
        body: makeHeartbeat({
          attemptId: "watcher-test-stale-degraded",
          status: "degraded",
          counts: makeCounts({ brokenSource: 1 }),
        }),
      });
    } finally {
      globalThis.fetch = originalFetch;
    }

    const stale = await monitorCatalogControl(monitorEnv(db), {
      now: new Date(FAKE_NOW.getTime() + 28 * 60 * 60 * 1000),
      fetchImpl: vi.fn().mockResolvedValue(new Response(null, { status: 204 })),
    });
    expect(stale).toMatchObject({
      livenessHealthy: false,
      catalogReady: false,
      reason: "stale",
    });

    await callRoute({
      db,
      body: makeHeartbeat({ attemptId: "watcher-test-current-after-degraded" }),
    });
    const restored = await monitorCatalogControl(monitorEnv(db), {
      now: new Date(FAKE_NOW.getTime() + 60 * 60 * 1000),
      fetchImpl: vi.fn(),
    });
    expect(restored).toMatchObject({
      livenessHealthy: true,
      catalogReady: true,
      latestLivenessAccepted: { attemptId: "watcher-test-current-after-degraded" },
      latestFullCurrent: { attemptId: "watcher-test-current-after-degraded" },
    });
  });

  it("alerts on any post-persistence heartbeat row tampering", async () => {
    const db = new CatalogControlD1();
    await callRoute({ db, body: makeHeartbeat() });

    const counts = makeCounts({ pendingEvents: 3, changed: 3 });
    const stored = db.runs.get(DEFAULT_ATTEMPT_ID);
    stored.counts_json = JSON.stringify(counts);
    stored.currentness_json = JSON.stringify(
      makeHeartbeat({ status: "degraded", counts }).currentness
    );

    const fetchImpl = vi.fn().mockResolvedValue(new Response(null, { status: 204 }));
    const first = await monitorCatalogControl(monitorEnv(db), { now: FAKE_NOW, fetchImpl });
    const second = await monitorCatalogControl(
      monitorEnv(db),
      {
        now: new Date(FAKE_NOW.getTime() + 60 * 60 * 1000),
        fetchImpl,
      }
    );

    expect(first).toMatchObject({
      ok: true,
      healthy: false,
      livenessHealthy: false,
      catalogReady: false,
      reason: "latest_attempt_completed_invalid",
      pendingAlertCount: 0,
    });
    expect(second).toMatchObject({ ok: true, healthy: false, suppressed: true });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect([...db.outbox.values()][0]).toMatchObject({
      alert_kind: "run-degraded",
      status: "sent",
    });
  });

  it("treats a recent authoritative completion as live and catalog-ready", async () => {
    const db = new CatalogControlD1();
    await callRoute({ db, body: makeHeartbeat() });
    const fetchImpl = vi.fn();

    const result = await monitorCatalogControl(
      monitorEnv(db),
      {
        now: new Date(FAKE_NOW.getTime() + 60 * 60 * 1000),
        fetchImpl,
      }
    );

    expect(result).toMatchObject({
      ok: true,
      healthy: true,
      livenessHealthy: true,
      catalogReady: true,
      latestLivenessAccepted: {
        attemptId: DEFAULT_ATTEMPT_ID,
      },
      latestFullCurrent: {
        attemptId: DEFAULT_ATTEMPT_ID,
      },
      pendingAlertCount: 0,
    });
    expect(fetchImpl).not.toHaveBeenCalled();
  });
});
