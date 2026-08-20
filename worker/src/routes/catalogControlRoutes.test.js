import { describe, expect, it, vi } from "vitest";

vi.mock("../lib/catalogSigningReadiness.js", () => ({
  validateConfiguredCatalogSigningKeyPair: vi.fn(async () => true),
}));

import { validateConfiguredCatalogSigningKeyPair } from "../lib/catalogSigningReadiness.js";
import {
  getCatalogControlReadiness,
  monitorCatalogControl,
} from "./catalogControlRoutes.js";
import { withComputedCurrentnessHash } from "./catalogControlSchema.js";
import {
  AUTH_VALUE,
  BINDING_ENV,
  DEFAULT_ATTEMPT_ID,
  FAKE_NOW,
  STATUS_AUTH_VALUE,
  TEST_DISCORD_WEBHOOK_URL,
  CatalogControlD1,
  callRoute,
  makeCounts,
  makeHeartbeat,
} from "./catalogControlTestSupport.js";

describe("catalog control Worker route", () => {
  it("rejects a structurally valid heartbeat when a bound hash changes after signing", async () => {
    const signed = await withComputedCurrentnessHash(makeHeartbeat());
    const tampered = {
      ...signed,
      hashes: {
        ...signed.hashes,
        queueWatermark: "a" + signed.hashes.queueWatermark.slice(1),
      },
    };

    const result = await callRoute({
      body: tampered,
      signHeartbeat: false,
    });

    expect(result.response.status).toBe(400);
    await expect(result.response.json()).resolves.toEqual({
      error: "invalid_heartbeat_currentness_hash",
    });
  });

  it("fails closed when auth is missing, weakly configured, incorrect, or shared", async () => {
    const missing = await callRoute({ body: makeHeartbeat(), token: null });
    expect(missing.response.status).toBe(401);

    const wrong = await callRoute({ body: makeHeartbeat(), token: "wrong" });
    expect(wrong.response.status).toBe(401);

    const unconfigured = await callRoute({
      body: makeHeartbeat(),
      env: { CATALOG_CONTROL_HEARTBEAT_TOKEN: "" },
    });
    expect(unconfigured.response.status).toBe(503);

    const weak = await callRoute({
      body: makeHeartbeat(),
      token: "short",
      env: { CATALOG_CONTROL_HEARTBEAT_TOKEN: "short" },
    });
    expect(weak.response.status).toBe(503);

    const shared = await callRoute({
      body: makeHeartbeat(),
      env: { CATALOG_CONTROL_STATUS_TOKEN: AUTH_VALUE },
    });
    expect(shared.response.status).toBe(503);
    expect(await shared.response.json()).toEqual({
      error: "catalog_control_tokens_not_separated",
    });
  });

  it("uses a separate read-only credential for status", async () => {
    const db = new CatalogControlD1();
    const accepted = await callRoute({ db, body: makeHeartbeat() });
    expect(accepted.response.status).toBe(201);

    const heartbeatCredential = await callRoute({
      db,
      method: "GET",
      path: "/api/admin/catalog-control/status",
      token: AUTH_VALUE,
    });
    expect(heartbeatCredential.response.status).toBe(401);

    const statusCredential = await callRoute({
      db,
      method: "GET",
      path: "/api/admin/catalog-control/status",
      token: STATUS_AUTH_VALUE,
    });
    expect(statusCredential.response.status).toBe(200);
    expect(await statusCredential.response.json()).toMatchObject({
      ok: true,
      livenessHealthy: true,
      catalogReady: true,
    });

    const sharedCredential = await callRoute({
      db,
      method: "GET",
      path: "/api/admin/catalog-control/status",
      token: AUTH_VALUE,
      env: { CATALOG_CONTROL_STATUS_TOKEN: AUTH_VALUE },
    });
    expect(sharedCredential.response.status).toBe(503);
    await expect(sharedCredential.response.json()).resolves.toMatchObject({
      readiness: {
        ready: false,
        errors: expect.arrayContaining(["catalog_control_tokens_not_separated"]),
      },
    });
  });

  it("persists immutable attempts, permits exact retries, and rejects conflicts", async () => {
    const db = new CatalogControlD1();
    const first = await callRoute({ db, body: makeHeartbeat() });
    expect(first.response.status).toBe(201);
    expect(await first.response.json()).toMatchObject({
      ok: true,
      attemptId: DEFAULT_ATTEMPT_ID,
      duplicate: false,
    });

    const duplicate = await callRoute({ db, body: makeHeartbeat() });
    expect(duplicate.response.status).toBe(200);
    expect((await duplicate.response.json()).duplicate).toBe(true);

    const conflict = await callRoute({
      db,
      body: makeHeartbeat({ status: "failed" }),
    });
    expect(conflict.response.status).toBe(409);
    expect(await conflict.response.json()).toEqual({ error: "attempt_id_conflict" });
  });

  it("atomically caps unique attempts per epoch while preserving idempotent retries", async () => {
    const db = new CatalogControlD1();
    const env = { CATALOG_CONTROL_MAX_ATTEMPTS_PER_EPOCH: "2" };
    const first = await callRoute({
      db,
      env,
      body: makeHeartbeat({ attemptId: "watcher-test-attempt-01" }),
    });
    const second = await callRoute({
      db,
      env,
      body: makeHeartbeat({ attemptId: "watcher-test-attempt-02" }),
    });
    const limited = await callRoute({
      db,
      env,
      body: makeHeartbeat({ attemptId: "watcher-test-attempt-03" }),
    });
    const retry = await callRoute({
      db,
      env,
      body: makeHeartbeat({ attemptId: "watcher-test-attempt-01" }),
    });

    expect(first.response.status).toBe(201);
    expect(second.response.status).toBe(201);
    expect(limited.response.status).toBe(429);
    expect(await limited.response.json()).toEqual({ error: "heartbeat_epoch_attempt_limit" });
    expect(retry.response.status).toBe(200);
  });

  it("treats post-persistence row tampering as an invalid active attempt", async () => {
    const db = new CatalogControlD1();
    const accepted = await callRoute({ db, body: makeHeartbeat() });
    expect(accepted.response.status).toBe(201);

    const counts = makeCounts({ changed: 2, pendingEvents: 2 });
    const stored = db.runs.get(DEFAULT_ATTEMPT_ID);
    stored.counts_json = JSON.stringify(counts);
    stored.currentness_json = JSON.stringify(
      makeHeartbeat({ status: "degraded", counts }).currentness
    );

    const { response } = await callRoute({
      db,
      method: "GET",
      path: "/api/admin/catalog-control/status",
    });
    expect(response.status).toBe(503);
    const payload = await response.json();
    expect(payload).toMatchObject({
      ok: false,
      livenessHealthy: false,
      catalogReady: false,
      releaseBindingCurrent: false,
      contractCurrent: false,
      reason: "latest_attempt_completed_invalid",
      latestLivenessAccepted: {
        attemptId: DEFAULT_ATTEMPT_ID,
        status: "completed",
        integrityValid: false,
      },
      pendingAlertCount: 0,
      expectedBinding: {
        surfaceCount: Number(BINDING_ENV.CATALOG_CONTROL_SURFACE_COUNT),
        componentCount: 343,
      },
    });
    expect(JSON.stringify(payload)).not.toContain("payload_json");
    expect(JSON.stringify(payload)).not.toContain("surface_contract_hash");

    stored.currentness_json = JSON.stringify({
      ...JSON.parse(stored.currentness_json),
      fullyCurrent: true,
      reasons: [],
      oldestPendingAt: null,
    });
    const corrupted = await callRoute({
      db,
      method: "GET",
      path: "/api/admin/catalog-control/status",
    });
    expect(corrupted.response.status).toBe(503);
    expect(await corrupted.response.json()).toMatchObject({
      ok: false,
      catalogReady: false,
      contractCurrent: false,
      reason: "latest_attempt_completed_invalid",
    });
  });

  it("requires a fresh heartbeat when any promoted release binding changes", async () => {
    const db = new CatalogControlD1();
    await callRoute({ db, body: makeHeartbeat() });
    const { response } = await callRoute({
      db,
      method: "GET",
      path: "/api/admin/catalog-control/status",
      env: { CATALOG_CONTROL_CONTRACT_CANONICAL_HASH: "e".repeat(64) },
    });
    expect(response.status).toBe(503);
    expect(await response.json()).toMatchObject({
      ok: false,
      livenessHealthy: true,
      catalogReady: false,
      contractCurrent: false,
      reason: "release_binding_awaiting_fresh_heartbeat",
    });
  });

  it("allows a new bound release and rejects rollback to a previously accepted release", async () => {
    const db = new CatalogControlD1();
    const first = await callRoute({ db, body: makeHeartbeat() });
    expect(first.response.status).toBe(201);

    const nextReleaseId = "catalog-release-test-0002";
    const nextReceiptHash = "4".repeat(64);
    const nextCompletedAt = new Date(Date.parse(makeHeartbeat().completedAt) + 1_000).toISOString();
    const nextHeartbeat = makeHeartbeat({
      attemptId: "watcher-test-next-release",
      completedAt: nextCompletedAt,
    });
    nextHeartbeat.release = {
      ...nextHeartbeat.release,
      appSnapshotCommit: "b".repeat(40),
      releaseId: nextReleaseId,
    };
    nextHeartbeat.hashes = {
      ...nextHeartbeat.hashes,
      releaseBindingReceiptCanonicalHash: nextReceiptHash,
    };
    const nextRelease = await callRoute({
      db,
      env: { CATALOG_CONTROL_RELEASE_ID: nextReleaseId },
      body: nextHeartbeat,
    });
    expect(nextRelease.response.status).toBe(400);
    expect(await nextRelease.response.json()).toEqual({
      error: "heartbeat_release_binding_mismatch",
    });

    const acceptedNext = await callRoute({
      db,
      env: {
        CATALOG_CONTROL_APP_SNAPSHOT_COMMIT: "b".repeat(40),
        CATALOG_CONTROL_RELEASE_ID: nextReleaseId,
        CATALOG_CONTROL_RELEASE_BINDING_RECEIPT_CANONICAL_HASH: nextReceiptHash,
      },
      body: nextHeartbeat,
    });
    expect(acceptedNext.response.status).toBe(201);

    const rollback = await callRoute({
      db,
      body: makeHeartbeat({
        attemptId: "watcher-test-release-rollback",
        completedAt: new Date(Date.parse(nextCompletedAt) + 1_000).toISOString(),
      }),
    });
    expect(rollback.response.status).toBe(409);
    expect(await rollback.response.json()).toEqual({
      error: "stale_release_downgrade",
    });
  });

  it("durably queues a degraded action-required alert and retries it later", async () => {
    const db = new CatalogControlD1();
    const failedFetch = vi.fn().mockResolvedValue(new Response(null, { status: 503 }));
    const originalFetch = globalThis.fetch;
    globalThis.fetch = failedFetch;
    try {
      const { response } = await callRoute({
        db,
        body: makeHeartbeat({
          attemptId: "watcher-test-degraded-attempt",
          status: "degraded",
          counts: makeCounts({ brokenSource: 2, pendingEvents: 4 }),
        }),
        env: { DISCORD_CATALOG_CONTROL_WEBHOOK_URL: TEST_DISCORD_WEBHOOK_URL },
      });
      expect(response.status).toBe(201);
      expect(await response.json()).toMatchObject({ alertQueued: true });
      expect([...db.outbox.values()][0]).toMatchObject({
        alert_kind: "run-degraded",
        status: "pending",
        attempt_count: 1,
        last_error: "catalog_control_webhook_failed_503",
      });
    } finally {
      globalThis.fetch = originalFetch;
    }

    const retryFetch = vi.fn().mockResolvedValue(new Response(null, { status: 204 }));
    const result = await monitorCatalogControl(
      {
        DB: db,
        DISCORD_CATALOG_CONTROL_WEBHOOK_URL: TEST_DISCORD_WEBHOOK_URL,
        CATALOG_CONTROL_STALE_HOURS: "27",
        CATALOG_CONTROL_ALERT_REPEAT_HOURS: "24",
        ...BINDING_ENV,
      },
      {
        now: new Date(FAKE_NOW.getTime() + 11 * 60 * 1000),
        fetchImpl: retryFetch,
      }
    );
    expect(result).toMatchObject({
      ok: true,
      healthy: false,
      reason: "catalog_action_required",
      livenessHealthy: true,
      catalogReady: false,
      pendingAlertCount: 0,
    });
    expect(retryFetch).toHaveBeenCalledTimes(1);
    expect([...db.outbox.values()][0].status).toBe("sent");
  });
});

describe("catalog control readiness", () => {
  it("accepts only credential-free standard-port Discord webhook endpoints", async () => {
    const suffix = ["/api", "webhooks", "123456789012345678", "not-a-real-token"].join("/");
    const credentials = ["user", "password"].join(":");
    const invalidUrls = [
      "https://example.com" + suffix,
      "https://discord.com:8443" + suffix,
      "https://" + credentials + "@discord.com" + suffix,
      "https://127.0.0.1" + suffix,
      "https://discord.com" + suffix + "#fragment",
    ];
    const base = {
      DB: new CatalogControlD1(),
      CATALOG_CONTROL_HEARTBEAT_TOKEN: AUTH_VALUE,
      CATALOG_CONTROL_STATUS_TOKEN: STATUS_AUTH_VALUE,
      ...BINDING_ENV,
    };

    const valid = await getCatalogControlReadiness({
      ...base,
      DISCORD_CATALOG_CONTROL_WEBHOOK_URL: TEST_DISCORD_WEBHOOK_URL,
    });
    expect(valid.errors).not.toContain("discord_webhook_invalid");

    for (const webhook of invalidUrls) {
      const result = await getCatalogControlReadiness({
        ...base,
        DISCORD_CATALOG_CONTROL_WEBHOOK_URL: webhook,
      });
      expect(result.errors).toContain("discord_webhook_invalid");
    }
  });

  it.each([
    "CATALOG_CONTROL_HEARTBEAT_TOKEN",
    "CATALOG_SIGNING_P256_PRIVATE_KEY_PKCS8_B64URL",
    "CATALOG_PUBLIC_SOURCE_CANONICAL_HASH",
    "CATALOG_SIGNING_KEY_ID",
    "CATALOG_CONTROL_STATUS_TOKEN",
    "DISCORD_CATALOG_CONTROL_WEBHOOK_URL",
  ])("fails readiness closed without exposing the missing %s binding", async (name) => {
    const env = {
      DB: new CatalogControlD1(),
      CATALOG_CONTROL_HEARTBEAT_TOKEN: AUTH_VALUE,
      CATALOG_CONTROL_STATUS_TOKEN: STATUS_AUTH_VALUE,
      DISCORD_CATALOG_CONTROL_WEBHOOK_URL: TEST_DISCORD_WEBHOOK_URL,
      ...BINDING_ENV,
    };
    const removedValue = env[name];
    delete env[name];

    const readiness = await getCatalogControlReadiness(env, { bypassCache: true });
    const serialized = JSON.stringify(readiness);

    expect(readiness.ready).toBe(false);
    expect(readiness.errors).toContain("catalog_runtime_bindings_invalid");
    expect(serialized).not.toContain(name);
    expect(serialized).not.toContain(String(removedValue));
  });

  it.each([
    "CATALOG_SIGNING_P256_PRIVATE_KEY_PKCS8_B64URL",
    "CATALOG_PUBLIC_SOURCE_CANONICAL_HASH",
    "CATALOG_SIGNING_KEY_ID",
  ])("returns generic 503 status when %s is absent", async (name) => {
    const result = await callRoute({
      method: "GET",
      path: "/api/admin/catalog-control/status",
      token: STATUS_AUTH_VALUE,
      env: { [name]: "" },
    });
    const payload = await result.response.json();
    const serialized = JSON.stringify(payload);

    expect(result.response.status).toBe(503);
    expect(payload).toMatchObject({
      readiness: {
        ready: false,
        errors: expect.arrayContaining(["catalog_runtime_bindings_invalid"]),
      },
    });
    expect(serialized).not.toContain(name);
    expect(serialized).not.toContain("test-" + "x".repeat(120));
  });

  it("rejects pairwise-swapped signing roles with only a generic readiness error", async () => {
    const env = {
      DB: new CatalogControlD1(),
      CATALOG_CONTROL_HEARTBEAT_TOKEN: AUTH_VALUE,
      CATALOG_CONTROL_STATUS_TOKEN: STATUS_AUTH_VALUE,
      DISCORD_CATALOG_CONTROL_WEBHOOK_URL: TEST_DISCORD_WEBHOOK_URL,
      ...BINDING_ENV,
      CATALOG_SIGNING_P256_PRIVATE_KEY_PKCS8_B64URL:
        BINDING_ENV.CATALOG_PUBLIC_SOURCE_CANONICAL_HASH,
      CATALOG_PUBLIC_SOURCE_CANONICAL_HASH: BINDING_ENV.CATALOG_SIGNING_KEY_ID,
      CATALOG_SIGNING_KEY_ID:
        BINDING_ENV.CATALOG_SIGNING_P256_PRIVATE_KEY_PKCS8_B64URL,
    };

    const readiness = await getCatalogControlReadiness(env, { bypassCache: true });
    expect(readiness).toMatchObject({
      ready: false,
      errors: expect.arrayContaining(["catalog_runtime_bindings_invalid"]),
    });
    expect(JSON.stringify(readiness)).not.toContain("CATALOG_SIGNING_");
  });

  it("fails closed when any required D1 column or contract binding is missing", async () => {
    const db = {
      prepare() {
        return {
          bind() {
            return this;
          },
          async all() {
            return { results: [] };
          },
        };
      },
    };
    const readiness = await getCatalogControlReadiness({
      DB: db,
      CATALOG_CONTROL_HEARTBEAT_TOKEN: AUTH_VALUE,
      CATALOG_CONTROL_STATUS_TOKEN: STATUS_AUTH_VALUE,
      DISCORD_CATALOG_CONTROL_WEBHOOK_URL: TEST_DISCORD_WEBHOOK_URL,
      ...BINDING_ENV,
    });

    expect(readiness.ready).toBe(false);
    expect(readiness.errors).toEqual([
      "storage_schema_invalid:catalog_control_runs",
      "storage_schema_invalid:catalog_control_monitor",
      "storage_schema_invalid:catalog_control_alert_outbox",
    ]);
  });

  it("revalidates signing readiness even when the storage schema cache hits", async () => {
    const signingValidation = vi.mocked(validateConfiguredCatalogSigningKeyPair);
    signingValidation
      .mockResolvedValueOnce(true)
      .mockResolvedValueOnce(false)
      .mockResolvedValueOnce(true);
    const healthyDb = new CatalogControlD1();
    let pragmaCalls = 0;
    const db = {
      prepare(sql) {
        const statement = healthyDb.prepare(sql);
        if (!sql.startsWith("PRAGMA table_info(")) return statement;
        return {
          bind(...values) {
            statement.bind(...values);
            return this;
          },
          async all() {
            pragmaCalls += 1;
            return statement.all();
          },
        };
      },
    };
    const env = {
      DB: db,
      CATALOG_CONTROL_HEARTBEAT_TOKEN: AUTH_VALUE,
      CATALOG_CONTROL_STATUS_TOKEN: STATUS_AUTH_VALUE,
      DISCORD_CATALOG_CONTROL_WEBHOOK_URL: TEST_DISCORD_WEBHOOK_URL,
      ...BINDING_ENV,
    };
    const validationCallsBefore = signingValidation.mock.calls.length;

    const ready = await getCatalogControlReadiness(env, { nowMs: 0, bypassCache: true });
    expect(ready.ready).toBe(true);
    expect(pragmaCalls).toBe(3);

    env.CATALOG_SIGNING_P256_PRIVATE_KEY_PKCS8_B64URL = "test-" + "y".repeat(120);
    const mutated = await getCatalogControlReadiness(env, { nowMs: 1 });
    expect(mutated).toMatchObject({
      ready: false,
      errors: expect.arrayContaining(["catalog_runtime_bindings_invalid"]),
    });
    expect(pragmaCalls).toBe(3);
    expect(signingValidation.mock.calls.length - validationCallsBefore).toBe(2);

    const authenticatedRefresh = await getCatalogControlReadiness(env, {
      nowMs: 1,
      bypassCache: true,
    });
    expect(authenticatedRefresh.ready).toBe(true);
    expect(pragmaCalls).toBe(6);
    expect(signingValidation.mock.calls.length - validationCallsBefore).toBe(3);
    signingValidation.mockResolvedValue(true);
  });

  it("caches healthy probes briefly and retries a failed schema after the short recovery TTL", async () => {
    const healthyDb = new CatalogControlD1();
    let migrated = false;
    let pragmaCalls = 0;
    const db = {
      prepare(sql) {
        const statement = healthyDb.prepare(sql);
        if (!sql.startsWith("PRAGMA table_info(")) return statement;
        return {
          bind(...values) {
            statement.bind(...values);
            return this;
          },
          async all() {
            pragmaCalls += 1;
            return migrated ? statement.all() : { results: [] };
          },
        };
      },
    };
    const env = {
      DB: db,
      CATALOG_CONTROL_HEARTBEAT_TOKEN: AUTH_VALUE,
      CATALOG_CONTROL_STATUS_TOKEN: STATUS_AUTH_VALUE,
      DISCORD_CATALOG_CONTROL_WEBHOOK_URL: TEST_DISCORD_WEBHOOK_URL,
      ...BINDING_ENV,
    };

    const beforeMigration = await getCatalogControlReadiness(env, { nowMs: 0 });
    expect(beforeMigration.ready).toBe(false);
    expect(pragmaCalls).toBe(3);

    migrated = true;
    const stillCached = await getCatalogControlReadiness(env, { nowMs: 4_999 });
    expect(stillCached.ready).toBe(false);
    expect(pragmaCalls).toBe(3);

    const recovered = await getCatalogControlReadiness(env, { nowMs: 5_001 });
    expect(recovered.ready).toBe(true);
    expect(pragmaCalls).toBe(6);

    const healthyCacheHit = await getCatalogControlReadiness(env, { nowMs: 60_000 });
    expect(healthyCacheHit.ready).toBe(true);
    expect(pragmaCalls).toBe(6);

    const authenticatedRefresh = await getCatalogControlReadiness(env, {
      nowMs: 60_000,
      bypassCache: true,
    });
    expect(authenticatedRefresh.ready).toBe(true);
    expect(pragmaCalls).toBe(9);
  });
});
