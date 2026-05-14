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
  LEDGER_PREVIEW_TELEMETRY_KEY,
  bucketLedgerCachedAge,
  bucketLedgerTransactionCount,
  trackLedgerPreviewOpened,
} from "./TransactionFeed.js";
import { trackLedgerPreviewUpgrade } from "./ProPaywall.js";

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
