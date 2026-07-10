import { beforeEach, describe, expect, it, vi } from "vitest";

const { trackPlaidTelemetry, dbStore } = vi.hoisted(() => ({
  trackPlaidTelemetry: vi.fn(async () => true),
  dbStore: new Map<string, unknown>(),
}));

vi.mock("../funnelAnalytics.js", () => ({
  trackPlaidTelemetry,
  trackFunnel: vi.fn(async () => {}),
}));

vi.mock("../utils.js", () => ({
  db: {
    async get(key: string) {
      return dbStore.get(key);
    },
    async set(key: string, value: unknown) {
      dbStore.set(key, value);
    },
  },
}));

import {
  buildDemoLedgerTransactions,
  shouldUseDemoLedger,
} from "./TransactionFeed.js";
import {
  LEDGER_PREVIEW_TELEMETRY_KEY,
  bucketLedgerCachedAge,
  bucketLedgerTransactionCount,
  trackLedgerPreviewOpened,
} from "./transactionFeed/ledgerPreviewTelemetry.js";
import { trackLedgerPreviewUpgrade } from "./ProPaywall.js";
import { buildPreDemoFinancialConfigRestoreAction } from "../demoReset.js";
import { buildDemoTransactions } from "../demoScenario.js";

describe("ledger Plaid telemetry", () => {
  beforeEach(() => {
    trackPlaidTelemetry.mockClear();
    trackPlaidTelemetry.mockResolvedValue(true);
    dbStore.clear();
  });

  it("emits ledger_preview_opened with safe bucketed context", async () => {
    await expect(
      trackLedgerPreviewOpened({
        surface: "transaction_feed",
        hasPlaid: true,
        transactionCount: 17,
        fetchedAt: new Date(Date.now() - 2 * 60 * 60 * 1000).toISOString(),
      })
    ).resolves.toBe(true);

    expect(trackPlaidTelemetry).toHaveBeenCalledWith("ledger_preview_opened", {
      tier: "free",
      surface: "transaction_feed",
      recordType: "preview",
      hasPlaid: true,
      transactionCountBucket: "6-25",
      cachedAgeBucket: "1h-24h",
    });
    expect(dbStore.get(LEDGER_PREVIEW_TELEMETRY_KEY)).toMatchObject({ hasPlaid: true });
  });

  it("buckets ledger preview counts and cached age only", () => {
    const now = new Date("2026-04-15T12:00:00.000Z").getTime();

    expect(bucketLedgerTransactionCount(0)).toBe("0");
    expect(bucketLedgerTransactionCount(5)).toBe("1-5");
    expect(bucketLedgerTransactionCount(25)).toBe("6-25");
    expect(bucketLedgerTransactionCount(100)).toBe("26-100");
    expect(bucketLedgerTransactionCount(101)).toBe("101+");
    expect(bucketLedgerCachedAge("2026-04-15T11:30:00.000Z", now)).toBe("<1h");
    expect(bucketLedgerCachedAge("2026-04-15T08:00:00.000Z", now)).toBe("1h-24h");
    expect(bucketLedgerCachedAge("2026-04-12T12:00:00.000Z", now)).toBe("1-7d");
    expect(bucketLedgerCachedAge("2026-04-01T12:00:00.000Z", now)).toBe("7d+");
  });

  it("does not let ledger preview telemetry failure affect caller behavior", async () => {
    trackPlaidTelemetry.mockRejectedValueOnce(new Error("telemetry unavailable"));

    await expect(trackLedgerPreviewOpened({ hasPlaid: true, transactionCount: 5 })).resolves.toBe(false);
  });

  it("keeps the ledger empty after Reset replaces demo financial config", () => {
    expect(
      shouldUseDemoLedger({
        financialConfig: { isDemoConfig: true, _demoStage: "wealth_builder" },
        hasPlaidConnections: false,
        transactionCount: 0,
      }),
    ).toBe(true);

    const action = buildPreDemoFinancialConfigRestoreAction({
      isDemoConfig: true,
      _demoStage: "wealth_builder",
      _preDemoSnapshot: { preferredName: "", paycheckStandard: 0 },
    });

    expect(action?.type).toBe("REPLACE");
    expect(
      shouldUseDemoLedger({
        financialConfig: action?.payload,
        hasPlaidConnections: false,
        transactionCount: 0,
      }),
    ).toBe(false);
  });

  it("shows demo ledger rows whenever demo financial config is active", () => {
    expect(
      shouldUseDemoLedger({
        financialConfig: { isDemoConfig: true, _demoStage: "everyday_momentum" },
        hasPlaidConnections: true,
        transactionCount: 42,
      }),
    ).toBe(true);
  });

  it("uses the centralized demo transaction source for ledger rows", () => {
    const referenceDate = new Date("2026-05-19T12:00:00Z");
    const financialConfig = { isDemoConfig: true, _demoStage: "wealth_builder" };

    expect(buildDemoLedgerTransactions(referenceDate, financialConfig)).toEqual(
      buildDemoTransactions(referenceDate, "wealth_builder"),
    );
  });

  it("assigns explicit brand identities to every logo-supported demo merchant", () => {
    const transactions = buildDemoLedgerTransactions(new Date("2026-05-19T12:00:00Z"), {
      isDemoConfig: true,
      _demoStage: "everyday_momentum",
    });
    const brandById = Object.fromEntries(
      transactions
        .filter(transaction => transaction.id.startsWith("demo-ledger-"))
        .map(transaction => [transaction.id, transaction.merchantBrand || null]),
    );

    expect(brandById).toMatchObject({
      "demo-ledger-netflix": "netflix",
      "demo-ledger-trader-joes": "traderjoes",
      "demo-ledger-verizon": "verizon",
      "demo-ledger-dining": "chipotle",
      "demo-ledger-shell": "shell",
      "demo-ledger-gym": "planetfitness",
      "demo-ledger-xfinity": "xfinity",
      "demo-ledger-target": "target",
      "demo-ledger-auto-insurance": "geico",
    });
  });

  it("assigns Sweetgreen as the wealth-builder dining demo brand", () => {
    const transactions = buildDemoLedgerTransactions(new Date("2026-05-19T12:00:00Z"), {
      isDemoConfig: true,
      _demoStage: "wealth_builder",
    });

    expect(transactions.find(transaction => transaction.id === "demo-ledger-dining")).toMatchObject({
      description: "Sweetgreen",
      merchantBrand: "sweetgreen",
      merchantKey: "sweetgreen",
    });
  });

  it("emits ledger_preview_upgraded when the ledger paywall purchase hook succeeds", async () => {
    dbStore.set(LEDGER_PREVIEW_TELEMETRY_KEY, {
      seenAt: Date.now() - 2 * 24 * 60 * 60 * 1000,
      hasPlaid: true,
    });

    await trackLedgerPreviewUpgrade("yearly");

    expect(trackPlaidTelemetry).toHaveBeenCalledWith("ledger_preview_upgraded", {
      tierBefore: "free",
      plan: "yearly",
      surface: "ledger",
      priorEventSeen: true,
      daysSincePreview: 2,
    });
  });
});
