import { describe, expect, it, vi } from "vitest";

import {
  buildDemoRewardArtifactsForConfig,
  buildDemoRewardTransactionsForConfig,
  getRewardTransactionsForMode,
  isDemoRewardsFinancialConfig,
} from "./demoRewards.js";

describe("card wizard demo rewards helpers", () => {
  it("detects demo reward financial configs", () => {
    expect(isDemoRewardsFinancialConfig({ isDemoConfig: true })).toBe(true);
    expect(isDemoRewardsFinancialConfig({ isDemoConfig: false })).toBe(false);
    expect(isDemoRewardsFinancialConfig(null)).toBe(false);
  });

  it("returns filtered demo reward transactions only in demo mode", () => {
    const transactions = buildDemoRewardTransactionsForConfig(
      { isDemoConfig: true, _demoStage: "everyday_momentum" },
      new Date("2026-06-12T12:00:00Z")
    );

    expect(transactions).toBeTruthy();
    expect(transactions?.length).toBeGreaterThan(0);
    expect(transactions?.every((transaction) => transaction.linkedCardId && !transaction.isCredit)).toBe(true);
    expect(buildDemoRewardTransactionsForConfig({})).toBeNull();
  });

  it("returns demo artifacts only in demo mode", () => {
    expect(buildDemoRewardArtifactsForConfig({ isDemoConfig: true }, new Date("2026-06-12T12:00:00Z"))).toBeTruthy();
    expect(buildDemoRewardArtifactsForConfig({}, new Date("2026-06-12T12:00:00Z"))).toBeNull();
  });

  it("uses demo transactions before stored transactions", async () => {
    const loadStoredTransactions = vi.fn(async () => ({ data: [{ merchant: "Stored" }] }));

    const result = await getRewardTransactionsForMode({
      financialConfig: { isDemoConfig: true, _demoStage: "everyday_momentum" },
      referenceDate: new Date("2026-06-12T12:00:00Z"),
      loadStoredTransactions,
    });

    expect(result.source).toBe("demo");
    expect(result.data.length).toBeGreaterThan(0);
    expect(loadStoredTransactions).not.toHaveBeenCalled();
  });

  it("falls back to stored transactions outside demo mode", async () => {
    const loadStoredTransactions = vi.fn(async () => ({
      data: [{ merchant: "Stored" }],
      fetchedAt: "2026-07-22T12:00:00.000Z",
      stale: false,
      transactionSnapshot: { kind: "full", completeItemIds: ["item-a"] },
    }));

    const result = await getRewardTransactionsForMode({
      financialConfig: {},
      loadStoredTransactions,
    });

    expect(result).toEqual({
      source: "stored",
      data: [{ merchant: "Stored" }],
      fetchedAt: "2026-07-22T12:00:00.000Z",
      stale: false,
      transactionSnapshot: { kind: "full", completeItemIds: ["item-a"] },
      scopeCompleteOverride: false,
    });
  });
});
