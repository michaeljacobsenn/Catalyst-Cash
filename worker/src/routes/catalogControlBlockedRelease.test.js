import { describe, expect, it, vi } from "vitest";

vi.mock("../lib/catalogSigningReadiness.js", () => ({
  validateConfiguredCatalogSigningKeyPair: vi.fn(async () => true),
}));

import { signCatalogEnvelope } from "../../../shared/catalogEnvelopeSignature.js";
import {
  ACTIVE_CATALOG_SIGNING_KEY_ID,
} from "../../../shared/catalogSigningKeys.js";
import {
  validateCaptureExpectedCatalogControlBinding,
  validateExpectedCatalogControlBinding,
} from "./catalogControlSchema.js";
import {
  verifyCatalogControlLiveStatusAttestation,
} from "./catalogControlRoutes.js";
import { loadCatalogControlLiveReadiness } from "./catalogControlLiveReadiness.js";
import { handleCatalogRoute } from "./catalogRoutes.js";
import {
  BINDING_ENV,
  CatalogControlD1,
  EXPECTED,
  FAKE_NOW,
  callRoute,
  getCatalogControlStatusTestSigning,
  makeAdapterResolution,
  makeHeartbeat,
} from "./catalogControlTestSupport.js";

function blockedStatusCounts() {
  return {
    BLOCKED: 1,
    FULL_PASS: EXPECTED.surfaceCount - 1,
    MIGRATION_REQUIRED: 0,
    REVIEW_READY: 0,
  };
}

function blockedEnv() {
  return {
    CATALOG_CONTROL_ADAPTER_BLOCKED_COUNT: "1",
    CATALOG_CONTROL_ADAPTER_FULL_PASS_COUNT: String(EXPECTED.surfaceCount - 1),
    CATALOG_CONTROL_ADAPTER_MIGRATION_REQUIRED_COUNT: "0",
    CATALOG_CONTROL_ADAPTER_REVIEW_READY_COUNT: "0",
    CATALOG_CONTROL_ADAPTER_STATUS: "BLOCKED",
    CATALOG_CONTROL_ADAPTER_CURRENT: "false",
  };
}

function blockedHeartbeat() {
  return makeHeartbeat({
    status: "degraded",
    adapterResolution: makeAdapterResolution({
      statusCounts: blockedStatusCounts(),
      status: "BLOCKED",
      current: false,
      currentnessBlockerCount: 1,
    }),
  });
}

async function seedBlockedRelease() {
  const db = new CatalogControlD1();
  const accepted = await callRoute({
    db,
    env: blockedEnv(),
    body: blockedHeartbeat(),
  });
  expect(accepted.response.status).toBe(201);
  for (const alert of db.outbox.values()) alert.status = "sent";
  return db;
}

async function readBlockedStatus(db, options = {}) {
  return callRoute({
    db,
    env: {
      ...blockedEnv(),
      ...(options.env || {}),
    },
    method: "GET",
    path: "/api/admin/catalog-control/status",
  });
}

function expectUnsignedFailure(payload) {
  expect(payload).toMatchObject({ ok: false });
  expect(payload.schemaVersion).toBeUndefined();
  expect(payload.servingMode).toBeUndefined();
  expect(payload.signature).toBeUndefined();
}

describe("blocked catalog control releases", () => {
  it("accepts truthful blocked bindings without making them current", () => {
    const blocked = {
      ...EXPECTED,
      adapterStatusCounts: blockedStatusCounts(),
      adapterStatus: "BLOCKED",
      adapterCurrent: false,
    };

    // Configuration (capture) validation accepts a truthful blocked binding;
    // the candidate's publication validation still refuses anything but FULL_PASS.
    expect(validateCaptureExpectedCatalogControlBinding(blocked)).toEqual([]);
    expect(validateExpectedCatalogControlBinding(blocked)).toContain("adapter_status_invalid");
    expect(validateCaptureExpectedCatalogControlBinding({
      ...blocked,
      adapterCurrent: true,
    })).toContain("adapter_current_invalid");
    expect(validateCaptureExpectedCatalogControlBinding({
      ...blocked,
      adapterStatus: "FULL_PASS",
    })).toContain("adapter_status_invalid");
  });

  it("signs only the truthful BLOCK_ALL_UNVERIFIED degraded state", async () => {
    const db = await seedBlockedRelease();
    const status = await readBlockedStatus(db);
    expect(status.response.status).toBe(503);
    const attestation = await status.response.json();

    expect(attestation).toMatchObject({
      schemaVersion: 2,
      type: "catalog-control-live-status-attestation",
      servingMode: "BLOCK_ALL_UNVERIFIED",
      readiness: { ready: true, errors: [] },
      livenessHealthy: true,
      catalogReady: false,
      releaseBindingCurrent: true,
      contractCurrent: true,
      reason: "catalog_action_required",
      pendingAlertCount: 0,
      latest: {
        status: "degraded",
        integrityValid: true,
        adapterResolution: {
          status: "BLOCKED",
          current: false,
          currentnessBlockerCount: 1,
          statusCounts: blockedStatusCounts(),
        },
        currentness: {
          fullyCurrent: false,
          reasons: expect.arrayContaining([
            "ADAPTER_RESOLUTION_UNRESOLVED",
            "SURFACE_CHECKS_UNRESOLVED",
          ]),
        },
      },
      latestFullCurrent: null,
      expectedBinding: {
        adapterStatusCounts: blockedStatusCounts(),
      },
      signature: {
        algorithm: "ECDSA-P256-SHA256",
        keyId: ACTIVE_CATALOG_SIGNING_KEY_ID,
      },
    });
    expect(attestation.ok).toBeUndefined();
    expect(attestation.latest).toEqual(attestation.latestLivenessAccepted);
    expect(attestation.latest.counts.sourcesTotal).toBeGreaterThan(0);
    expect(attestation.latest.counts.sourcesProcessed)
      .toBe(attestation.latest.counts.sourcesTotal);
    expect(new Date(attestation.attestedAt).toISOString())
      .toBe(attestation.attestedAt);

    const signing = await getCatalogControlStatusTestSigning();
    await expect(verifyCatalogControlLiveStatusAttestation(attestation, {
      httpStatus: 503,
      now: new Date(attestation.attestedAt),
      pinnedCatalogPublicKeys: signing.pinnedKeys,
    })).resolves.toMatchObject({
      valid: true,
      reason: null,
      servingMode: "BLOCK_ALL_UNVERIFIED",
    });
    await expect(verifyCatalogControlLiveStatusAttestation(attestation, {
      httpStatus: 200,
      now: new Date(attestation.attestedAt),
      pinnedCatalogPublicKeys: signing.pinnedKeys,
    })).resolves.toEqual({
      valid: false,
      reason: "attestation_schema_invalid",
    });
  });

  it("keeps missing, unhealthy, stale, drifted, and alert-backed 503 states unsigned", async () => {
    const missingConfigDb = await seedBlockedRelease();
    const missingConfig = await readBlockedStatus(missingConfigDb, {
      env: { CATALOG_RECORD_CONTROL_PLAN_CANONICAL_HASH: "UNSET" },
    });
    expect(missingConfig.response.status).toBe(503);
    expectUnsignedFailure(await missingConfig.response.json());

    const driftedDb = await seedBlockedRelease();
    const drifted = await readBlockedStatus(driftedDb, {
      env: { CATALOG_CONTROL_CONTRACT_CANONICAL_HASH: "f".repeat(64) },
    });
    expect(drifted.response.status).toBe(503);
    expectUnsignedFailure(await drifted.response.json());

    const alertDb = await seedBlockedRelease();
    alertDb.outbox.set("forced-alert-backlog", { status: "pending" });
    const alertBacklog = await readBlockedStatus(alertDb);
    expect(alertBacklog.response.status).toBe(503);
    const alertPayload = await alertBacklog.response.json();
    expectUnsignedFailure(alertPayload);
    expect(alertPayload.pendingAlertCount).toBe(1);

    const unhealthyDb = await seedBlockedRelease();
    const unhealthyRow = [...unhealthyDb.runs.values()][0];
    unhealthyRow.adapter_status = "FULL_PASS";
    const unhealthy = await readBlockedStatus(unhealthyDb);
    expect(unhealthy.response.status).toBe(503);
    const unhealthyPayload = await unhealthy.response.json();
    expectUnsignedFailure(unhealthyPayload);
    expect(unhealthyPayload.livenessHealthy).toBe(false);

    const staleDb = await seedBlockedRelease();
    const referenceNow = Date.now();
    vi.useFakeTimers();
    try {
      vi.setSystemTime(referenceNow + 2 * 60 * 60 * 1000);
      const stale = await readBlockedStatus(staleDb, {
        env: { CATALOG_CONTROL_STALE_HOURS: "1" },
      });
      expect(stale.response.status).toBe(503);
      const stalePayload = await stale.response.json();
      expectUnsignedFailure(stalePayload);
      expect(stalePayload.livenessHealthy).toBe(false);
      expect(stalePayload.reason).toBe("stale");
    } finally {
      vi.useRealTimers();
    }
  });

  it("rejects cryptographically signed unsafe blocked-mode contradictions", async () => {
    const db = await seedBlockedRelease();
    const status = await readBlockedStatus(db);
    const attestation = await status.response.json();
    const signing = await getCatalogControlStatusTestSigning();
    const { signature: ignoredSignature, ...unsigned } = attestation;
    void ignoredSignature;

    const processedMismatch = structuredClone(unsigned);
    processedMismatch.latest.counts.sourcesProcessed -= 1;
    processedMismatch.latestLivenessAccepted = structuredClone(
      processedMismatch.latest,
    );
    const candidates = [
      { ...unsigned, servingMode: "FULL_CURRENT" },
      { ...unsigned, catalogReady: true },
      { ...unsigned, pendingAlertCount: 1 },
      { ...unsigned, releaseBindingCurrent: false },
      processedMismatch,
    ];
    for (const candidate of candidates) {
      const signed = await signCatalogEnvelope(candidate, {
        keyId: ACTIVE_CATALOG_SIGNING_KEY_ID,
        privateKeyPkcs8:
          signing.env.CATALOG_SIGNING_P256_PRIVATE_KEY_PKCS8_B64URL,
      });
      await expect(verifyCatalogControlLiveStatusAttestation(signed, {
        httpStatus: 503,
        now: new Date(attestation.attestedAt),
        pinnedCatalogPublicKeys: signing.pinnedKeys,
      })).resolves.toEqual({
        valid: false,
        reason: "attestation_schema_invalid",
      });
    }
  });

  // Review G0 F1: live 764b0b00 refused a FULL_PASS heartbeat against a configured blocked binding
  // (400) and stayed blocked. Capture admission now accepts it, so the public gate itself must
  // refuse: a configured binding that is not publishable never makes the catalog ready.
  it("keeps the public catalog blocked when a FULL_PASS heartbeat contradicts a configured blocked binding", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(FAKE_NOW);
    try {
      const blockedEnv = {
        CATALOG_CONTROL_ADAPTER_BLOCKED_COUNT: "1",
        CATALOG_CONTROL_ADAPTER_FULL_PASS_COUNT: String(EXPECTED.surfaceCount - 1),
        CATALOG_CONTROL_ADAPTER_STATUS: "BLOCKED",
        CATALOG_CONTROL_ADAPTER_CURRENT: "false",
      };
      const db = new CatalogControlD1();
      const heartbeat = await callRoute({ db, body: makeHeartbeat(), env: blockedEnv });
      // As in production before migration 0040: the daily catalog's table does not exist yet.
      const prepare = db.prepare.bind(db);
      db.prepare = (sql) => {
        const missing = /catalog_(?:versions|pipeline_\w+)/.exec(sql)?.[0];
        if (missing) throw new Error(`D1_ERROR: no such table: ${missing}: SQLITE_ERROR`);
        return prepare(sql);
      };
      const env = { DB: db, ...BINDING_ENV, ...blockedEnv };
      const readiness = await loadCatalogControlLiveReadiness(env, { now: FAKE_NOW, bypassCache: true });
      expect(readiness.catalogReady).toBe(false);
      const buildHeaders = (cors, extra = {}) => ({ ...cors, ...extra });
      const response = await handleCatalogRoute({ request: new Request("https://api.catalystcash.app/data/catalog.json"),
        url: new URL("https://api.catalystcash.app/data/catalog.json"), env, cors: {}, buildHeaders,
        fetchWithTimeout: vi.fn(), workerLog: vi.fn() });
      expect(response.status).toBe(503);
      expect(response.headers.get("X-Catalog-Control")).toBe("blocked");
      // The same heartbeat against the configured FULL_PASS binding is what makes it ready.
      const aligned = new CatalogControlD1();
      expect((await callRoute({ db: aligned, body: makeHeartbeat() })).response.status).toBe(201);
      await expect(loadCatalogControlLiveReadiness({ DB: aligned, ...BINDING_ENV }, { now: FAKE_NOW, bypassCache: true }))
        .resolves.toMatchObject({ catalogReady: true });
      expect([201, 400]).toContain(heartbeat.response.status);
    } finally {
      vi.useRealTimers();
    }
  });
});
