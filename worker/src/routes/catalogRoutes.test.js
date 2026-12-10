import { readFileSync } from "node:fs";
import { beforeAll, describe, expect, it, vi } from "vitest";

import {
  catalogSourceCanonicalHash,
  handleCatalogRoute,
  prunePublicCatalog,
  publishLatestPublicCatalog,
  signPublicCatalogEnvelope,
  shouldRefreshStoredPublicCatalog,
} from "./catalogRoutes.js";
import { buildHeaders, fetchWithTimeout } from "../lib/http.js";
import { verifyCatalogEnvelopeSignature } from "../../../shared/catalogEnvelopeSignature.js";
import { ACTIVE_CATALOG_SIGNING_KEY_ID } from "../../../shared/catalogSigningKeys.js";
import {
  DECISION_SECTION_SURFACES,
  hashCatalogValue,
} from "../../../shared/recordCurrentness.js";
import { FDIC_STANDARD_DEPOSIT_INSURANCE } from "../../../shared/idleCashRatePolicy.js";
import { handleCatalogControlCompilerDeliveryRoute } from "./catalogControlCompilerDelivery.js";
import { handleCatalogControlRoute } from "./catalogControlRoutes.js";
import { loadCatalogControlLiveReadiness } from "./catalogControlLiveReadiness.js";
import { runCatalogControlScheduled } from "./catalogControlScheduled.js";
import { loadCatalogServingReadiness } from "./catalogRuntimeValidity.js";

const compiledPilot = vi.hoisted(() => ({ active: false }));
vi.mock("./catalogControlK1PilotPurpose.js", async (importOriginal) => ({
  ...await importOriginal(),
  c341PublicCatalogHeld: () => compiledPilot.active,
}));

it("refuses public reads, publication and app signing before any cached or external operation on a C341 Worker", async () => {
  compiledPilot.active = true;
  try {
    const env = { DB: { prepare: vi.fn(() => { throw new Error("unexpected D1 read or write"); }) } };
    const egress = vi.fn();
    const readiness = vi.fn();
    const catalogRead = new Request("https://fixture.invalid/data/catalog.json");
    const refresh = new Request("https://fixture.invalid/api/admin/catalog/refresh", { method: "POST" });
    for (const request of [catalogRead, refresh]) {
      const response = await handleCatalogRoute({
        request, url: new URL(request.url), env, cors: {}, buildHeaders,
        fetchWithTimeout: egress, getCatalogControlLiveReadiness: readiness,
      });
      expect(response.status).toBe(503);
      expect(response.headers.get("Cache-Control")).toBe("no-store");
      expect(await response.json()).toEqual({ error: "catalog_unavailable" });
    }
    await expect(publishLatestPublicCatalog(env, { fetchWithTimeout: egress })).rejects.toThrow("catalog_held_for_supervised_pilot");
    expect(await loadCatalogControlLiveReadiness(env)).toMatchObject({ catalogReady: false });
    const proveCatalogSigningKeyPin = vi.fn();
    expect(await loadCatalogServingReadiness(env, { proveCatalogSigningKeyPin })).toMatchObject({ catalogServingReady: false });
    expect(proveCatalogSigningKeyPin).not.toHaveBeenCalled();
    const compiler = new Request("https://fixture.invalid/api/admin/catalog-control/a6-compiler-delivery", { method: "POST" });
    expect((await handleCatalogControlCompilerDeliveryRoute({ request: compiler, url: new URL(compiler.url), env })).status).toBe(503);
    for (const [name, method] of [["heartbeat", "POST"], ["status", "GET"]]) {
      const request = new Request("https://fixture.invalid/api/admin/catalog-control/" + name, { method });
      const held = await handleCatalogControlRoute({ request, url: new URL(request.url), env });
      expect(held.status).toBe(503);
      expect(held.headers.get("Cache-Control")).toBe("no-store");
      await expect(held.json()).resolves.toEqual({ error: "catalog_held_for_supervised_pilot" });
    }

    const monitorCatalogControl = vi.fn(async () => ({ ok: true, pendingAlertCount: 0 }));
    const publish = vi.fn();
    const scheduled = await runCatalogControlScheduled({ cron: "0 4 * * *" }, env, {
      monitorCatalogControl, publishLatestPublicCatalog: publish, workerLog: vi.fn(),
      purgeCatalogControlHistory: vi.fn(async () => ({})), purgeExpiredAuditLogs: vi.fn(async () => ({})),
    });
    expect(scheduled.publication).toBeNull();
    expect(monitorCatalogControl).not.toHaveBeenCalled();
    expect(env.DB.prepare).not.toHaveBeenCalled();
    expect(publish).not.toHaveBeenCalled();
    expect(egress).not.toHaveBeenCalled();
    expect(readiness).not.toHaveBeenCalled();
  } finally {
    compiledPilot.active = false;
  }
});

class CatalogFakeD1 {
  constructor() {
    this.snapshot = null;
  }

  prepare(sql) {
    const db = this;
    return {
      bind(...params) {
        return {
          async first() {
            if (sql.includes("SELECT payload_json FROM public_catalog_snapshots")) {
              return db.snapshot ? { payload_json: JSON.stringify(db.snapshot) } : null;
            }
            return null;
          },
          async run() {
            if (sql.includes("INSERT INTO public_catalog_snapshots")) {
              db.snapshot = JSON.parse(params[4]);
            }
            return { success: true };
          },
          async all() {
            return { results: [] };
          },
        };
      },
    };
  }
}

function readOtaDataSection(fileName) {
  return JSON.parse(
    readFileSync(new URL(`../../../catalog/sections/${fileName}`, import.meta.url), "utf8"),
  );
}

const OTA_DATA_SECTIONS = {
  MERCHANT_IDENTITY_RULES: readOtaDataSection("merchant-identity-rules.json"),
  BRAND_ASSET_REGISTRY: readOtaDataSection("brand-asset-registry.json"),
  ISSUER_CARD_PICKER: readOtaDataSection("issuer-card-picker.json"),
};

const SOURCE_CATALOG = {
  schemaVersion: 2,
  version: "2026-06-01.1",
  generatedAt: "2026-06-01T00:00:00.000Z",
  reviewedAt: "2026-06-01T00:00:00.000Z",
  REWARDS_CATALOG: {
    "Test Card": { currency: "CASH", "catch-all": 1 },
  },
  REWARDS_EVIDENCE: {
    schemaVersion: 1,
    algorithmVersion: "rewards-semantic-evidence-v4",
    generatedAt: "2026-06-01T00:00:00.000Z",
    freshnessSlaDays: 1,
    surfaceContractHash: "a".repeat(64),
    rows: {
      "Test Card": {
        observedAt: "2026-06-01T00:00:00.000Z",
        sourceUrl: "https://issuer.example/test-card",
      },
    },
  },
  IDLE_CASH_RATE_POLICY: {
    lastUpdated: "2026-06-07",
    maxAgeDays: 7,
    accountEvidenceMaxAgeDays: 7,
    minAnnualDeltaCents: 10000,
    depositInsurance: FDIC_STANDARD_DEPOSIT_INSURANCE,
    benchmarkRates: [{
      bank: "Marcus (Goldman Sachs)",
      name: "Marcus Online Savings Account",
      apy: 3.4,
      maxEligibleBalanceCents: 100_000_000,
      asOf: "2026-06-07",
      sourceUrl: "https://www.marcus.com/us/en/savings/high-yield-savings",
      termsUrl: "https://www.marcus.com/content/dam/marcus/us/en/pdfs/Marcus_Deposit_Account_Agreement1.pdf",
    }],
  },
  PUBLIC_OFFERS: [
    {
      id: "pub:expired",
      title: "Expired offer",
      category: "dining",
      percentBack: 10,
      expiresAt: "2026-06-06",
    },
    {
      id: "pub:today",
      title: "Today offer",
      category: "dining",
      percentBack: 10,
      verifiedAt: "2026-06-01T00:00:00.000Z",
      expiresAt: "2026-06-07",
    },
    {
      id: "pub:future",
      title: "Future offer",
      category: "gas",
      percentBack: 10,
      startsAt: "2026-06-08",
      expiresAt: "2026-06-30",
    },
    {
      id: "pub:no-expiry",
      title: "No expiry offer",
      category: "online_shopping",
      fixedValue: 5,
    },
  ],
  PUBLIC_WELCOME_BONUSES: [
    {
      id: "bonus:expired",
      issuer: "Test",
      cardName: "Expired Card",
      title: "Expired bonus",
      rewardAmount: 100,
      rewardCurrency: "CASH",
      spendRequired: 500,
      spendWindowDays: 90,
      endsAt: "2026-06-06",
    },
    {
      id: "bonus:future",
      issuer: "Test",
      cardName: "Future Card",
      title: "Future bonus",
      rewardAmount: 100,
      rewardCurrency: "CASH",
      spendRequired: 500,
      spendWindowDays: 90,
      startsAt: "2026-06-08",
      endsAt: "2026-07-07",
      verifiedAt: "2026-06-01T00:00:00.000Z",
    },
    {
      id: "bonus:active",
      issuer: "Test",
      cardName: "Active Card",
      title: "Active bonus",
      rewardAmount: 100,
      rewardCurrency: "CASH",
      spendRequired: 500,
      spendWindowDays: 90,
      endsAt: "2026-06-07",
      endsAtInstant: "2026-06-08T06:59:00.000Z",
      verifiedAt: "2026-06-01T00:00:00.000Z",
    },
  ],
  PUBLIC_CARD_INCENTIVES: [
    { id: "incentive:expired", verifiedAt: "2026-06-01", endsAt: "2026-06-06" },
    { id: "incentive:future", verifiedAt: "2026-06-01", startsAt: "2026-06-08", endsAt: "2026-07-07" },
    { id: "incentive:active", verifiedAt: "2026-06-01", endsAt: "2026-06-07" },
  ],
};

let TEST_SIGNING_ENV;
let TEST_PINNED_KEYS;

beforeAll(async () => {
  const pair = await crypto.subtle.generateKey(
    { name: "ECDSA", namedCurve: "P-256" },
    true,
    ["sign", "verify"]
  );
  TEST_SIGNING_ENV = {
    CATALOG_SIGNING_KEY_ID: ACTIVE_CATALOG_SIGNING_KEY_ID,
    CATALOG_SIGNING_P256_PRIVATE_KEY_PKCS8_B64URL: Buffer.from(
      await crypto.subtle.exportKey("pkcs8", pair.privateKey)
    ).toString("base64url"),
  };
  TEST_PINNED_KEYS = {
    [ACTIVE_CATALOG_SIGNING_KEY_ID]: Buffer.from(
      await crypto.subtle.exportKey("spki", pair.publicKey)
    ).toString("base64url"),
  };
});

async function withRecordCurrentness(envelope, nowInput) {
  const now = nowInput instanceof Date ? nowInput : new Date(nowInput);
  const sections = [];
  for (const payloadKey of Object.keys(DECISION_SECTION_SURFACES).sort()) {
    const payloadPresent = Object.hasOwn(envelope, payloadKey);
    const surfaceStates = DECISION_SECTION_SURFACES[payloadKey].map((descriptor) => {
      const external = descriptor.maintenanceClass === "EXTERNAL_RECORD";
      return {
        surfaceId: descriptor.surfaceId,
        maintenanceClass: descriptor.maintenanceClass,
        current: payloadPresent,
        verifiedRecords: external && payloadPresent ? 1 : 0,
        recordDenominator: external && payloadPresent ? 1 : 0,
        evidenceHash: payloadPresent ? "a".repeat(64) : null,
      };
    });
    const recordDenominator = surfaceStates.reduce(
      (sum, state) => sum + state.recordDenominator,
      0,
    );
    const receiptBackedRecordCount = surfaceStates.reduce(
      (sum, state) => sum + state.verifiedRecords,
      0,
    );
    sections.push({
      payloadKey,
      payloadPresent,
      payloadValueHash: payloadPresent
        ? await hashCatalogValue(envelope[payloadKey])
        : null,
      surfaceStates,
      recordDenominator,
      receiptBackedRecordCount,
      withheldRecordCount: recordDenominator - receiptBackedRecordCount,
      current: payloadPresent,
    });
  }
  return {
    ...envelope,
    RECORD_CURRENTNESS: {
      schemaVersion: 1,
      type: "catalog-record-currentness",
      recordMetricVersion: "catalog-external-records-v2",
      releaseId: "worker-catalog-route-test",
      appSnapshotCommit: "f".repeat(40),
      generatedAt: now.toISOString(),
      expiresAt: new Date(now.getTime() + 24 * 60 * 60 * 1000).toISOString(),
      recordContractHash: "b".repeat(64),
      evidenceRowsHash: "c".repeat(64),
      nonExternalMaintenanceContractHash: "d".repeat(64),
      sections,
    },
  };
}

async function governedCatalogEnv(overrides = {}, sourceCatalog = SOURCE_CATALOG) {
  return {
    ...TEST_SIGNING_ENV,
    CATALOG_PUBLIC_SOURCE_CANONICAL_HASH:
      await catalogSourceCanonicalHash(sourceCatalog),
    CATALOG_CONTROL_APP_SNAPSHOT_COMMIT: "f".repeat(40),
    ...overrides,
  };
}

async function readyCatalogControl() {
  return { catalogReady: true, livenessHealthy: true, reason: null };
}

describe("Worker public catalog route", () => {
  it("prunes expired and not-yet-live public offers, welcome bonuses, and card incentives while keeping records live through expiry day", () => {
    const { envelope, stats } = prunePublicCatalog(SOURCE_CATALOG, {
      now: new Date("2026-06-07T12:00:00.000Z"),
    });

    expect(envelope.version).toBe("2026-06-01.1.server-2026-06-07");
    expect(envelope.generatedAt).toBe("2026-06-07T12:00:00.000Z");
    expect(envelope.reviewedAt).toBe(SOURCE_CATALOG.reviewedAt);
    expect(envelope.REWARDS_EVIDENCE).toEqual(SOURCE_CATALOG.REWARDS_EVIDENCE);
    expect(envelope.REWARDS_EVIDENCE.rows["Test Card"].observedAt).toBe("2026-06-01T00:00:00.000Z");
    expect(envelope.PUBLIC_OFFERS.map((offer) => offer.id)).toEqual(["pub:today", "pub:no-expiry"]);
    expect(envelope.PUBLIC_WELCOME_BONUSES.map((bonus) => bonus.id)).toEqual(["bonus:active"]);
    expect(envelope.PUBLIC_CARD_INCENTIVES.map((incentive) => incentive.id)).toEqual(["incentive:active"]);
    expect(stats.publicOffers).toEqual({
      before: 4,
      after: 2,
      removedExpired: 1,
      removedNotStarted: 1,
      reviewFreshness: {
        maxAgeDays: 90,
        missingDate: 1,
        staleDate: 0,
        needsReview: 1,
      },
    });
    expect(stats.publicWelcomeBonuses).toEqual({
      before: 3,
      after: 1,
      removedExpired: 1,
      removedNotStarted: 1,
      reviewFreshness: {
        maxAgeDays: 65,
        missingDate: 0,
        staleDate: 0,
        needsReview: 0,
      },
    });
    expect(stats.publicCardIncentives).toEqual({
      before: 3,
      after: 1,
      removedExpired: 1,
      removedNotStarted: 1,
      reviewFreshness: {
        maxAgeDays: 180,
        missingDate: 0,
        staleDate: 0,
        needsReview: 0,
      },
    });
    expect(stats.idleCashRatePolicy).toEqual({
      present: true,
      valid: true,
      asOf: "2026-06-07",
      oldestAsOf: "2026-06-07",
      ageDays: 0,
      maxAgeDays: 7,
      rowCount: 1,
      staleRows: 0,
      futureRows: 0,
      needsReview: 0,
      refreshStatus: "source_policy",
      fallbackReason: null,
    });
  });

  it("honors an exact issuer cutoff instant before falling back to the date-only end", () => {
    const exactCutoffCatalog = {
      ...SOURCE_CATALOG,
      PUBLIC_OFFERS: [],
      PUBLIC_CARD_INCENTIVES: [],
      PUBLIC_WELCOME_BONUSES: [{
        ...SOURCE_CATALOG.PUBLIC_WELCOME_BONUSES[2],
        endsAt: "2026-07-29",
        endsAtInstant: "2026-07-30T06:59:00.000Z",
      }],
    };

    expect(prunePublicCatalog(exactCutoffCatalog, {
      now: new Date("2026-07-30T06:59:00.000Z"),
    }).envelope.PUBLIC_WELCOME_BONUSES).toHaveLength(1);
    expect(prunePublicCatalog(exactCutoffCatalog, {
      now: new Date("2026-07-30T06:59:00.001Z"),
    }).envelope.PUBLIC_WELCOME_BONUSES).toEqual([]);

    const invalidInstantCatalog = {
      ...exactCutoffCatalog,
      PUBLIC_WELCOME_BONUSES: [{
        ...exactCutoffCatalog.PUBLIC_WELCOME_BONUSES[0],
        endsAtInstant: "not-an-instant",
      }],
    };
    expect(prunePublicCatalog(invalidInstantCatalog, {
      now: new Date("2026-07-30T00:00:00.000Z"),
    }).envelope.PUBLIC_WELCOME_BONUSES).toEqual([]);
  });

  it("knows when a stored catalog needs server refresh", () => {
    const now = new Date("2026-06-07T12:00:00.000Z");
    expect(shouldRefreshStoredPublicCatalog(SOURCE_CATALOG, now)).toBe(true);

    const { envelope } = prunePublicCatalog(SOURCE_CATALOG, { now });
    expect(shouldRefreshStoredPublicCatalog(envelope, new Date("2026-06-07T13:00:00.000Z"))).toBe(false);
    expect(shouldRefreshStoredPublicCatalog(envelope, new Date("2026-06-07T13:00:00.000Z"), { requiresSignature: true })).toBe(true);
    expect(shouldRefreshStoredPublicCatalog(envelope, new Date("2026-06-09T13:00:00.000Z"))).toBe(true);
  });

  it("adds a verifiable P-256 signature with the active pinned key ID", async () => {
    const { envelope } = prunePublicCatalog(SOURCE_CATALOG, {
      now: new Date("2026-06-07T12:00:00.000Z"),
    });
    const now = new Date("2026-06-07T12:01:00.000Z");
    const governedEnvelope = await withRecordCurrentness(envelope, now);
    const signed = await signPublicCatalogEnvelope(
      governedEnvelope,
      TEST_SIGNING_ENV,
      { now }
    );

    expect(signed.signature).toMatchObject({
      algorithm: "ECDSA-P256-SHA256",
      keyId: ACTIVE_CATALOG_SIGNING_KEY_ID,
    });
    expect(signed).not.toHaveProperty("publicKey");
    await expect(verifyCatalogEnvelopeSignature(signed, {
      pinnedKeys: TEST_PINNED_KEYS,
    })).resolves.toMatchObject({ valid: true });
  });

  it("refuses unsigned output when the private key is missing", async () => {
    const { envelope } = prunePublicCatalog(SOURCE_CATALOG, {
      now: new Date("2026-06-07T12:00:00.000Z"),
    });
    const now = new Date("2026-06-07T12:01:00.000Z");
    const governedEnvelope = await withRecordCurrentness(envelope, now);
    await expect(signPublicCatalogEnvelope(governedEnvelope, {}, { now }))
      .rejects.toThrow("catalog_signing_private_key_missing");
  });

  it("rejects missing or unpinned signing key IDs without fallback", async () => {
    const { envelope } = prunePublicCatalog(SOURCE_CATALOG, {
      now: new Date("2026-06-07T12:00:00.000Z"),
    });
    const now = new Date("2026-06-07T12:01:00.000Z");
    const governedEnvelope = await withRecordCurrentness(envelope, now);
    const privateKeyOnly = {
      CATALOG_SIGNING_P256_PRIVATE_KEY_PKCS8_B64URL:
        TEST_SIGNING_ENV.CATALOG_SIGNING_P256_PRIVATE_KEY_PKCS8_B64URL,
    };

    await expect(signPublicCatalogEnvelope(governedEnvelope, privateKeyOnly, { now }))
      .rejects.toThrow("catalog_signing_key_id_missing");
    await expect(signPublicCatalogEnvelope(governedEnvelope, {
      ...privateKeyOnly,
      CATALOG_SIGNING_KEY_ID: "catalog-unpinned-test-key",
    }, { now })).rejects.toThrow("catalog_signing_key_id_unpinned");
  });

  it("refuses a source whose canonical hash was not release-pinned", async () => {
    await expect(publishLatestPublicCatalog({
      ...TEST_SIGNING_ENV,
      PUBLIC_CATALOG_JSON: JSON.stringify(SOURCE_CATALOG),
      CATALOG_PUBLIC_SOURCE_CANONICAL_HASH: "0".repeat(64),
    })).rejects.toThrow("catalog_source_hash_mismatch");
  });

  it("refuses to sign a malformed or untrusted idle-cash policy", async () => {
    const { envelope } = prunePublicCatalog({
      ...SOURCE_CATALOG,
      IDLE_CASH_RATE_POLICY: {
        ...SOURCE_CATALOG.IDLE_CASH_RATE_POLICY,
        benchmarkRates: [{
          ...SOURCE_CATALOG.IDLE_CASH_RATE_POLICY.benchmarkRates[0],
          sourceUrl: "https://evil.example/rate",
        }],
      },
    }, { now: new Date("2026-06-07T12:00:00.000Z") });

    const now = new Date("2026-06-07T12:01:00.000Z");
    const governedEnvelope = await withRecordCurrentness(envelope, now);
    await expect(signPublicCatalogEnvelope(governedEnvelope, TEST_SIGNING_ENV, { now }))
      .rejects.toThrow("catalog_idle_cash_rate_policy_invalid");
  });

  it("marks malformed, future, and stale policy evidence for refresh without emitting NaN", () => {
    const malformed = {
      ...SOURCE_CATALOG,
      generatedAt: "2026-06-07T12:00:00.000Z",
      IDLE_CASH_RATE_POLICY: {
        ...SOURCE_CATALOG.IDLE_CASH_RATE_POLICY,
        lastUpdated: "2026-99-99",
        benchmarkRates: [{
          ...SOURCE_CATALOG.IDLE_CASH_RATE_POLICY.benchmarkRates[0],
          asOf: "2026-99-99",
        }],
      },
    };
    const malformedStats = prunePublicCatalog(malformed, {
      now: new Date("2026-06-07T12:00:00.000Z"),
    }).stats.idleCashRatePolicy;
    expect(shouldRefreshStoredPublicCatalog(malformed, new Date("2026-06-07T13:00:00.000Z"))).toBe(true);
    expect(malformedStats).toMatchObject({ valid: false, ageDays: null, needsReview: 1 });
    expect(JSON.stringify(malformedStats)).not.toContain("NaN");

    const future = structuredClone(SOURCE_CATALOG);
    future.generatedAt = "2026-06-07T12:00:00.000Z";
    future.IDLE_CASH_RATE_POLICY.lastUpdated = "2026-06-08";
    future.IDLE_CASH_RATE_POLICY.benchmarkRates[0].asOf = "2026-06-08";
    expect(prunePublicCatalog(future, {
      now: new Date("2026-06-07T12:00:00.000Z"),
    }).stats.idleCashRatePolicy).toMatchObject({ futureRows: 1, needsReview: 1 });

    const boundary = {
      schemaVersion: 2,
      version: "boundary-test",
      generatedAt: "2026-06-14T12:00:00.000Z",
      IDLE_CASH_RATE_POLICY: structuredClone(SOURCE_CATALOG.IDLE_CASH_RATE_POLICY),
    };
    expect(shouldRefreshStoredPublicCatalog(boundary, new Date("2026-06-14T12:00:00.000Z"))).toBe(false);
    expect(shouldRefreshStoredPublicCatalog(boundary, new Date("2026-06-15T12:00:00.000Z"))).toBe(true);
  });

  it("validates every optional OTA data section immediately before signing", async () => {
    const { envelope } = prunePublicCatalog({
      ...SOURCE_CATALOG,
      ...OTA_DATA_SECTIONS,
    }, {
      now: new Date("2026-07-19T12:00:00.000Z"),
    });
    const now = new Date("2026-07-19T12:01:00.000Z");
    const governedEnvelope = await withRecordCurrentness(envelope, now);
    await expect(signPublicCatalogEnvelope(governedEnvelope, TEST_SIGNING_ENV, {
      now,
    })).resolves.toMatchObject({
      signature: { algorithm: "ECDSA-P256-SHA256" },
    });

    const truncated = structuredClone(envelope);
    truncated.ISSUER_CARD_PICKER.issuers = Object.fromEntries(
      Object.entries(truncated.ISSUER_CARD_PICKER.issuers).slice(0, 2),
    );
    const governedTruncated = await withRecordCurrentness(truncated, now);
    await expect(signPublicCatalogEnvelope(governedTruncated, TEST_SIGNING_ENV, {
      now,
    })).rejects.toThrow("catalog_ota_data_sections_invalid");
  });

  it("publishes an exact currentness-bound release to D1 without post-release decision mutation", async () => {
    const now = new Date("2026-06-07T12:00:00.000Z");
    const db = new CatalogFakeD1();
    const pruned = prunePublicCatalog(SOURCE_CATALOG, { now }).envelope;
    const sourceCatalog = await withRecordCurrentness(pruned, now);
    const fetcher = vi.fn();
    const result = await publishLatestPublicCatalog(await governedCatalogEnv({
      DB: db,
      PUBLIC_CATALOG_JSON: JSON.stringify(sourceCatalog),
    }, sourceCatalog), {
      now,
      fetchWithTimeout: fetcher,
    });

    expect(result.stored).toBe(true);
    expect(fetcher).not.toHaveBeenCalled();
    expect(db.snapshot.PUBLIC_OFFERS.map((offer) => offer.id)).toEqual(["pub:today", "pub:no-expiry"]);
    expect(db.snapshot.PUBLIC_CARD_INCENTIVES.map((incentive) => incentive.id)).toEqual(["incentive:active"]);
    expect(db.snapshot.IDLE_CASH_RATE_POLICY).toEqual(sourceCatalog.IDLE_CASH_RATE_POLICY);
    expect(db.snapshot.serverCatalog.idleCashRatePolicy).toMatchObject({
      present: true,
      ageDays: 0,
      needsReview: 0,
      refreshStatus: "source_policy",
      fallbackReason: null,
    });
    expect(db.snapshot.serverCatalog.sourceCanonicalHash)
      .toBe(await catalogSourceCanonicalHash(sourceCatalog));
    expect(db.snapshot.signature.algorithm).toBe("ECDSA-P256-SHA256");
  });

  it("serves a fresh signed D1 snapshot only when currentness and the source pin match", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-06-07T12:00:00.000Z"));
    try {
      const now = new Date();
      const db = new CatalogFakeD1();
      const pruned = prunePublicCatalog(SOURCE_CATALOG, { now }).envelope;
      const sourceCatalog = await withRecordCurrentness(pruned, now);
      const env = await governedCatalogEnv({
        DB: db,
        PUBLIC_CATALOG_JSON: JSON.stringify(sourceCatalog),
      }, sourceCatalog);
      await publishLatestPublicCatalog(env, { now });

      const response = await handleCatalogRoute({
        request: new Request("https://api.catalystcash.app/data/catalog.json"),
        url: new URL("https://api.catalystcash.app/data/catalog.json"),
        env,
        ctx: { waitUntil: vi.fn() },
        cors: { "Access-Control-Allow-Origin": "*" },
        buildHeaders,
        fetchWithTimeout: vi.fn(),
        workerLog: vi.fn(),
        pinnedCatalogPublicKeys: TEST_PINNED_KEYS,
        getCatalogControlLiveReadiness: readyCatalogControl,
      });

      expect(response.status).toBe(200);
      expect(response.headers.get("X-Catalog-Source")).toBe("d1");
      expect(response.headers.get("X-Catalog-Control")).toBe("ready");
      expect(response.headers.get("Cache-Control")).toContain("must-revalidate");
      expect(response.headers.get("Cache-Control")).not.toContain("stale-while-revalidate");
      await expect(response.json()).resolves.toMatchObject({
        serverCatalog: {
          sourceCanonicalHash: await catalogSourceCanonicalHash(sourceCatalog),
        },
      });
    } finally {
      vi.useRealTimers();
    }
  });

  it.each([
    ["action-required", async () => ({
      catalogReady: false,
      livenessHealthy: true,
      reason: "catalog_action_required",
    })],
    ["readiness-exception", async () => {
      throw new Error("readiness unavailable");
    }],
  ])("blocks a valid D1 snapshot when live control is %s", async (_label, readinessBehavior) => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-06-07T12:00:00.000Z"));
    try {
      const now = new Date();
      const db = new CatalogFakeD1();
      const pruned = prunePublicCatalog(SOURCE_CATALOG, { now }).envelope;
      const sourceCatalog = await withRecordCurrentness(pruned, now);
      const env = await governedCatalogEnv({
        DB: db,
        PUBLIC_CATALOG_JSON: JSON.stringify(sourceCatalog),
      }, sourceCatalog);
      await publishLatestPublicCatalog(env, { now });
      const dbPrepare = vi.spyOn(db, "prepare");
      dbPrepare.mockClear();
      const fetcher = vi.fn();
      const getCatalogControlLiveReadiness = vi.fn(readinessBehavior);

      const response = await handleCatalogRoute({
        request: new Request("https://api.catalystcash.app/data/catalog.json"),
        url: new URL("https://api.catalystcash.app/data/catalog.json"),
        env,
        cors: { "Access-Control-Allow-Origin": "*" },
        buildHeaders,
        fetchWithTimeout: fetcher,
        workerLog: vi.fn(),
        pinnedCatalogPublicKeys: TEST_PINNED_KEYS,
        getCatalogControlLiveReadiness,
      });

      expect(response.status).toBe(503);
      expect(response.headers.get("Cache-Control")).toBe("no-store");
      expect(response.headers.get("X-Catalog-Control")).toBe("blocked");
      await expect(response.json()).resolves.toEqual({ error: "catalog_unavailable" });
      expect(getCatalogControlLiveReadiness).toHaveBeenCalledWith(
        env,
        { now: expect.any(Date), bypassCache: true },
      );
      expect(dbPrepare).not.toHaveBeenCalled();
      expect(fetcher).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  it("rejects a signed D1 snapshot from a different app commit", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-06-07T12:00:00.000Z"));
    try {
      const now = new Date();
      const db = new CatalogFakeD1();
      const pruned = prunePublicCatalog(SOURCE_CATALOG, { now }).envelope;
      const sourceCatalog = await withRecordCurrentness(pruned, now);
      const env = await governedCatalogEnv({
        DB: db,
        PUBLIC_CATALOG_JSON: JSON.stringify(sourceCatalog),
      }, sourceCatalog);
      await publishLatestPublicCatalog(env, { now });
      const fetcher = vi.fn();

      const response = await handleCatalogRoute({
        request: new Request("https://api.catalystcash.app/data/catalog.json"),
        url: new URL("https://api.catalystcash.app/data/catalog.json"),
        env: {
          ...env,
          CATALOG_CONTROL_APP_SNAPSHOT_COMMIT: "e".repeat(40),
        },
        cors: { "Access-Control-Allow-Origin": "*" },
        buildHeaders,
        fetchWithTimeout: fetcher,
        workerLog: vi.fn(),
        pinnedCatalogPublicKeys: TEST_PINNED_KEYS,
        getCatalogControlLiveReadiness: readyCatalogControl,
      });

      expect(response.status).toBe(503);
      expect(response.headers.get("Cache-Control")).toBe("no-store");
      await expect(response.json()).resolves.toEqual({ error: "catalog_unavailable" });
      expect(fetcher).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  it("returns 503 instead of serving a signed D1 snapshot with expired currentness", async () => {
    vi.useFakeTimers();
    try {
      const publishedAt = new Date("2026-06-07T12:00:00.000Z");
      const db = new CatalogFakeD1();
      const pruned = prunePublicCatalog(SOURCE_CATALOG, { now: publishedAt }).envelope;
      const sourceCatalog = await withRecordCurrentness(pruned, publishedAt);
      const env = await governedCatalogEnv({
        DB: db,
        PUBLIC_CATALOG_JSON: JSON.stringify(sourceCatalog),
      }, sourceCatalog);
      await publishLatestPublicCatalog(env, { now: publishedAt });
      vi.setSystemTime(new Date(publishedAt.getTime() + 24 * 60 * 60 * 1000 + 1));
      const fetcher = vi.fn(async () => {
        throw new Error("source unavailable");
      });

      const response = await handleCatalogRoute({
        request: new Request("https://api.catalystcash.app/data/catalog.json"),
        url: new URL("https://api.catalystcash.app/data/catalog.json"),
        env: { ...env, PUBLIC_CATALOG_JSON: "" },
        ctx: { waitUntil: vi.fn() },
        cors: { "Access-Control-Allow-Origin": "*" },
        buildHeaders,
        fetchWithTimeout: fetcher,
        workerLog: vi.fn(),
        pinnedCatalogPublicKeys: TEST_PINNED_KEYS,
        getCatalogControlLiveReadiness: readyCatalogControl,
      });

      expect(response.status).toBe(503);
      expect(response.headers.get("Cache-Control")).toBe("no-store");
      await expect(response.json()).resolves.toEqual({
        error: "catalog_unavailable",
      });
    } finally {
      vi.useRealTimers();
    }
  });

  it("returns 503 instead of serving a signed D1 snapshot from a stale source pin", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-06-07T12:00:00.000Z"));
    try {
      const now = new Date();
      const db = new CatalogFakeD1();
      const pruned = prunePublicCatalog(SOURCE_CATALOG, { now }).envelope;
      const sourceCatalog = await withRecordCurrentness(pruned, now);
      const env = await governedCatalogEnv({
        DB: db,
        PUBLIC_CATALOG_JSON: JSON.stringify(sourceCatalog),
      }, sourceCatalog);
      await publishLatestPublicCatalog(env, { now });
      const fetcher = vi.fn(async () => {
        throw new Error("source unavailable");
      });

      const response = await handleCatalogRoute({
        request: new Request("https://api.catalystcash.app/data/catalog.json"),
        url: new URL("https://api.catalystcash.app/data/catalog.json"),
        env: {
          ...env,
          PUBLIC_CATALOG_JSON: "",
          CATALOG_PUBLIC_SOURCE_CANONICAL_HASH: "0".repeat(64),
        },
        ctx: { waitUntil: vi.fn() },
        cors: { "Access-Control-Allow-Origin": "*" },
        buildHeaders,
        fetchWithTimeout: fetcher,
        workerLog: vi.fn(),
        pinnedCatalogPublicKeys: TEST_PINNED_KEYS,
        getCatalogControlLiveReadiness: readyCatalogControl,
      });

      expect(response.status).toBe(503);
      expect(response.headers.get("Cache-Control")).toBe("no-store");
      await expect(response.json()).resolves.toEqual({
        error: "catalog_unavailable",
      });
    } finally {
      vi.useRealTimers();
    }
  });

  it("never serves a signed stored snapshot whose currentness binding has expired, even inside the refresh window", async () => {
    const publishedAt = new Date("2026-06-07T00:30:00.000Z");
    // The binding expires at the earliest evidence expiry, which can be far
    // sooner than the 25h snapshot refresh window. Bind for 6h and serve 8h30m
    // later: every row is still inside its own window and the snapshot is
    // young enough that signature + age alone would serve it.
    const later = new Date(publishedAt.getTime() + (8 * 60 + 30) * 60 * 1000);
    vi.useFakeTimers();
    vi.setSystemTime(publishedAt);
    try {
      const db = new CatalogFakeD1();
      const bound = await withRecordCurrentness(prunePublicCatalog(SOURCE_CATALOG, { now: publishedAt }).envelope, publishedAt);
      const sourceCatalog = {
        ...bound,
        RECORD_CURRENTNESS: {
          ...bound.RECORD_CURRENTNESS,
          expiresAt: new Date(publishedAt.getTime() + 6 * 60 * 60 * 1000).toISOString(),
        },
      };
      await publishLatestPublicCatalog(await governedCatalogEnv({ DB: db, PUBLIC_CATALOG_JSON: JSON.stringify(sourceCatalog) }, sourceCatalog), { now: publishedAt });
      expect(shouldRefreshStoredPublicCatalog(db.snapshot, later, { requiresSignature: true })).toBe(false);

      vi.setSystemTime(later);
      const fetcher = vi.fn(async () => { throw new Error("source unavailable"); });
      const workerLog = vi.fn();
      const response = await handleCatalogRoute({
        request: new Request("https://api.catalystcash.app/data/catalog.json"),
        url: new URL("https://api.catalystcash.app/data/catalog.json"),
        env: await governedCatalogEnv({ DB: db }, sourceCatalog),
        ctx: { waitUntil: vi.fn() }, cors: { "Access-Control-Allow-Origin": "*" }, buildHeaders,
        fetchWithTimeout: fetcher, workerLog, pinnedCatalogPublicKeys: TEST_PINNED_KEYS,
        getCatalogControlLiveReadiness: readyCatalogControl,
      });
      expect(response.status).toBe(503);
      expect(await response.json()).toEqual({ error: "catalog_unavailable" });
      expect(response.headers.get("X-Catalog-Source")).toBeNull();
      // G0 (live parity): reads never publish or re-sign; the expired binding is
      // refused by the serve-time inspection, with no source fetch.
      expect(response.headers.get("Cache-Control")).toBe("no-store");
      expect(fetcher).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  it("refuses a canonical-hash-pinned source when a decision child changed after currentness approval", async () => {
    const now = new Date("2026-06-07T12:00:00.000Z");
    const pruned = prunePublicCatalog(SOURCE_CATALOG, { now }).envelope;
    const governed = await withRecordCurrentness(pruned, now);
    const mutated = {
      ...governed,
      PUBLIC_OFFERS: [{ ...governed.PUBLIC_OFFERS[0], percentBack: 99 }],
    };
    await expect(publishLatestPublicCatalog(await governedCatalogEnv({
      PUBLIC_CATALOG_JSON: JSON.stringify(mutated),
    }, mutated), { now })).rejects.toThrow(
      "catalog_record_currentness_invalid:record_currentness_envelope:PUBLIC_OFFERS:payload_hash_mismatch",
    );
  });

  it("does not publish from the public source when D1 is empty", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-06-07T12:00:00.000Z"));
    try {
      const now = new Date("2026-06-07T12:00:00.000Z");
      const pruned = prunePublicCatalog(SOURCE_CATALOG, { now }).envelope;
      const sourceCatalog = await withRecordCurrentness(pruned, now);
      const fetcher = vi.fn(async () => new Response(JSON.stringify(sourceCatalog), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      }));
      const response = await handleCatalogRoute({
        request: new Request("https://api.catalystcash.app/data/catalog.json"),
        url: new URL("https://api.catalystcash.app/data/catalog.json"),
        env: await governedCatalogEnv({
          DB: new CatalogFakeD1(),
        }, sourceCatalog),
        ctx: { waitUntil: vi.fn() },
        cors: { "Access-Control-Allow-Origin": "*" },
        buildHeaders,
        fetchWithTimeout: fetcher,
        workerLog: vi.fn(),
        getCatalogControlLiveReadiness: readyCatalogControl,
      });

      expect(response.status).toBe(503);
      expect(response.headers.get("Cache-Control")).toBe("no-store");
      expect(fetcher).not.toHaveBeenCalled();
      await expect(response.json()).resolves.toEqual({ error: "catalog_unavailable" });
    } finally {
      vi.useRealTimers();
    }
  });

  it("returns null for unrelated Worker paths", async () => {
    await expect(handleCatalogRoute({
      request: new Request("https://api.catalystcash.app/health"),
      url: new URL("https://api.catalystcash.app/health"),
      env: {},
      cors: {},
      buildHeaders,
      fetchWithTimeout,
    })).resolves.toBeNull();
  });
});
