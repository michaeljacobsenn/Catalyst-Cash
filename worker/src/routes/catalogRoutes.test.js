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
import { FDIC_STANDARD_DEPOSIT_INSURANCE } from "../../../shared/idleCashRatePolicy.js";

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

const OFFICIAL_IDLE_CASH_FIXTURE = `
  <main>
    <h2>Online Savings Account</h2>
    <strong>3.55%</strong><span>Annual Percentage Yield</span>
    <p>Annual Percentage Yield as of June 7, 2026. APY may change at any time.</p>
    <h2>High-Yield CD</h2><strong>4.10%</strong>
  </main>
`;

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

async function governedCatalogEnv(overrides = {}) {
  return {
    ...TEST_SIGNING_ENV,
    CATALOG_PUBLIC_SOURCE_CANONICAL_HASH:
      await catalogSourceCanonicalHash(SOURCE_CATALOG),
    ...overrides,
  };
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
    const signed = await signPublicCatalogEnvelope(
      envelope,
      TEST_SIGNING_ENV,
      { now: new Date("2026-06-07T12:01:00.000Z") }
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
    await expect(signPublicCatalogEnvelope(envelope, {}))
      .rejects.toThrow("catalog_signing_private_key_missing");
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

    await expect(signPublicCatalogEnvelope(envelope, TEST_SIGNING_ENV))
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
    await expect(signPublicCatalogEnvelope(envelope, TEST_SIGNING_ENV, {
      now: new Date("2026-07-19T12:01:00.000Z"),
    })).resolves.toMatchObject({
      signature: { algorithm: "ECDSA-P256-SHA256" },
    });

    const truncated = structuredClone(envelope);
    truncated.ISSUER_CARD_PICKER.issuers = Object.fromEntries(
      Object.entries(truncated.ISSUER_CARD_PICKER.issuers).slice(0, 2),
    );
    await expect(signPublicCatalogEnvelope(truncated, TEST_SIGNING_ENV, {
      now: new Date("2026-07-19T12:01:00.000Z"),
    })).rejects.toThrow("catalog_ota_data_sections_invalid");
  });

  it("publishes a pruned signed catalog to D1", async () => {
    const db = new CatalogFakeD1();
    const fetcher = vi.fn(async () => new Response(OFFICIAL_IDLE_CASH_FIXTURE, {
      status: 200,
      headers: { "Content-Type": "text/html" },
    }));
    const result = await publishLatestPublicCatalog(await governedCatalogEnv({
      DB: db,
      PUBLIC_CATALOG_JSON: JSON.stringify(SOURCE_CATALOG),
    }), {
      now: new Date("2026-06-07T12:00:00.000Z"),
      fetchWithTimeout: fetcher,
    });

    expect(result.stored).toBe(true);
    expect(db.snapshot.PUBLIC_OFFERS.map((offer) => offer.id)).toEqual(["pub:today", "pub:no-expiry"]);
    expect(db.snapshot.PUBLIC_CARD_INCENTIVES.map((incentive) => incentive.id)).toEqual(["incentive:active"]);
    expect(db.snapshot.IDLE_CASH_RATE_POLICY).toMatchObject({
      lastUpdated: "2026-06-07",
      benchmarkRates: [{ apy: 3.55, asOf: "2026-06-07" }],
    });
    expect(db.snapshot.serverCatalog.idleCashRatePolicy).toMatchObject({
      present: true,
      ageDays: 0,
      needsReview: 0,
      refreshStatus: "official_live",
      fallbackReason: null,
    });
    expect(db.snapshot.signature.algorithm).toBe("ECDSA-P256-SHA256");
  });

  it("preserves the last source policy fail-closed when the official refresh fails", async () => {
    const workerLog = vi.fn();
    const result = await publishLatestPublicCatalog(await governedCatalogEnv({
      PUBLIC_CATALOG_JSON: JSON.stringify(SOURCE_CATALOG),
    }), {
      now: new Date("2026-06-07T12:00:00.000Z"),
      fetchWithTimeout: vi.fn(async () => new Response("unparseable", { status: 200 })),
      workerLog,
    });

    expect(result.envelope.IDLE_CASH_RATE_POLICY).toEqual(SOURCE_CATALOG.IDLE_CASH_RATE_POLICY);
    expect(result.stats.idleCashRatePolicy).toMatchObject({
      needsReview: 0,
      refreshStatus: "source_fallback",
      fallbackReason: "idle_cash_rate_source_parse_failed",
    });
    expect(workerLog).toHaveBeenCalledWith(
      expect.anything(),
      "warn",
      "catalog",
      expect.stringContaining("refresh failed"),
      expect.objectContaining({ error: expect.any(Error) }),
    );
  });

  it("serves the Worker catalog endpoint from source when D1 is empty", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-06-07T12:00:00.000Z"));
    try {
      const fetcher = vi.fn(async (url) => String(url).includes("marcus.com")
        ? new Response(OFFICIAL_IDLE_CASH_FIXTURE, {
            status: 200,
            headers: { "Content-Type": "text/html" },
          })
        : new Response(JSON.stringify(SOURCE_CATALOG), {
            status: 200,
            headers: { "Content-Type": "application/json" },
          }));
      const response = await handleCatalogRoute({
        request: new Request("https://api.catalystcash.app/data/catalog.json"),
        url: new URL("https://api.catalystcash.app/data/catalog.json"),
        env: await governedCatalogEnv({
          DB: new CatalogFakeD1(),
        }),
        ctx: { waitUntil: vi.fn() },
        cors: { "Access-Control-Allow-Origin": "*" },
        buildHeaders,
        fetchWithTimeout: fetcher,
        workerLog: vi.fn(),
      });

      expect(response.status).toBe(200);
      expect(fetcher).toHaveBeenCalledWith(
        "https://catalystcash.app/data/catalog.json",
        { headers: { Accept: "application/json" } },
        10000
      );
      const body = await response.json();
      expect(body.PUBLIC_OFFERS.map((offer) => offer.id)).toEqual(["pub:today", "pub:no-expiry"]);
      expect(body.PUBLIC_CARD_INCENTIVES.map((incentive) => incentive.id)).toEqual(["incentive:active"]);
      expect(body.IDLE_CASH_RATE_POLICY).toMatchObject({
        lastUpdated: "2026-06-07",
        benchmarkRates: [{ apy: 3.55 }],
      });
      expect(body.signature.algorithm).toBe("ECDSA-P256-SHA256");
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
