import { describe, expect, it } from "vitest";

import {
  buildIdleCashYieldOpportunity,
  buildIdleCashYieldOpportunityForManualPreview,
  getFreshIdleCashBenchmark,
  isYieldEligibleSavingsAccount,
} from "./idleCashOpportunity.js";
import { normalizeSavingsAccountFocusIds } from "./savingsAccountEligibility.js";

const POLICY = {
  maxAgeDays: 45,
  minAnnualDeltaCents: 2500,
  benchmarkRates: [
    {
      bank: "Example Bank",
      name: "Example Savings",
      apy: 4,
      maxEligibleBalanceCents: 100_000_000,
      asOf: "2026-07-01",
      sourceUrl: "https://example.com/savings",
      termsUrl: "https://example.com/savings/terms",
    },
  ],
};

describe("idle cash opportunity", () => {
  it("withholds automatic monetary guidance without a receipt-backed policy", () => {
    expect(buildIdleCashYieldOpportunity({
      referenceDate: "2026-07-21",
      policy: {
        ...POLICY,
        benchmarkRates: [{ ...POLICY.benchmarkRates[0], apy: 10 }],
      },
      accounts: [{
        id: "poisoned-savings",
        accountType: "savings",
        balance: 50000,
        apy: 0,
        balanceObservedAt: "2026-07-20",
        apyObservedAt: "2026-07-20",
      }],
    })).toBeNull();
  });

  it("uses strict calendar dates and rejects stale benchmark evidence", () => {
    expect(getFreshIdleCashBenchmark("2026-07-21", POLICY)).toMatchObject({
      bank: "Example Bank",
      apy: 4,
      asOf: "2026-07-01",
    });
    expect(getFreshIdleCashBenchmark("2026-02-31", POLICY)).toBeNull();
    expect(getFreshIdleCashBenchmark("2026-08-20", POLICY)).toBeNull();
    expect(getFreshIdleCashBenchmark("2026-03-01", {
      ...POLICY,
      benchmarkRates: [{ ...POLICY.benchmarkRates[0], asOf: "2026-02-31" }],
    })).toBeNull();
  });

  it("requires at least $100 per year of grounded savings-account upside", () => {
    expect(buildIdleCashYieldOpportunityForManualPreview({
      referenceDate: "2026-07-21",
      policy: POLICY,
      accounts: [
        { id: "small-savings", accountType: "savings", balance: 2000, apy: 0, balanceObservedAt: "2026-07-20", apyObservedAt: "2026-07-20" },
      ],
    })).toBeNull();

    const opportunity = buildIdleCashYieldOpportunityForManualPreview({
      referenceDate: "2026-07-21",
      policy: POLICY,
      accounts: [
        { id: "checking", accountType: "checking", balance: 50000, apy: 0 },
        { name: "Missing stable ID", accountType: "savings", balance: 50000, apy: 0 },
        { id: "meaningful-savings", subtype: "money_market", balance: 5000, apy: 0, balanceObservedAt: "2026-07-20", apyObservedAt: "2026-07-20" },
      ],
    });

    expect(opportunity).toMatchObject({
      annualDeltaCents: 20000,
      balanceCents: 500000,
      accountCount: 1,
      eligibleAccountIds: ["meaningful-savings"],
      currentWeightedApy: 0,
      benchmarkApy: 4,
      asOf: "2026-07-01",
      expiresAt: "2026-08-15",
    });
    expect(JSON.stringify(opportunity)).not.toContain("checking");
    expect(JSON.stringify(opportunity)).not.toContain("Missing stable ID");
  });

  it("uses the visible manual balance when a Plaid account is in fallback mode", () => {
    const opportunity = buildIdleCashYieldOpportunityForManualPreview({
      referenceDate: "2026-07-21",
      policy: POLICY,
      accounts: [{
        id: "fallback-savings",
        accountType: "savings",
        balance: 5000,
        apy: 0,
        _plaidBalance: 100000,
        _plaidAvailable: 90000,
        _plaidManualFallback: true,
        balanceObservedAt: "2026-07-20",
        apyObservedAt: "2026-07-20",
      }],
    });

    expect(opportunity).toMatchObject({
      annualDeltaCents: 20000,
      balanceCents: 500000,
      eligibleAccountIds: ["fallback-savings"],
    });
  });

  it("rejects savings accounts whose APY is unknown instead of inventing a zero yield", () => {
    for (const apy of [null, undefined, "", "   "]) {
      expect(buildIdleCashYieldOpportunityForManualPreview({
        referenceDate: "2026-07-21",
        policy: POLICY,
        accounts: [
          { id: "unknown-yield", accountType: "savings", balance: 50000, apy, balanceObservedAt: "2026-07-20", apyObservedAt: "2026-07-20" },
        ],
      })).toBeNull();
    }
  });

  it("classifies savings and money-market account shapes consistently", () => {
    expect(isYieldEligibleSavingsAccount({ accountType: "savings" })).toBe(true);
    expect(isYieldEligibleSavingsAccount({ subtype: "money_market" })).toBe(true);
    expect(isYieldEligibleSavingsAccount({ type: "money-market" })).toBe(true);
    expect(isYieldEligibleSavingsAccount({ accountType: "checking", subtype: "money_market" })).toBe(false);
  });

  it("normalizes bounded savings-account focus targets", () => {
    expect(normalizeSavingsAccountFocusIds([" savings-1 ", "", "savings-1", 42, "savings-2"], 1))
      .toEqual(["savings-1"]);
  });

  it("honors a stricter configured annual-value threshold", () => {
    expect(buildIdleCashYieldOpportunityForManualPreview({
      referenceDate: "2026-07-21",
      policy: { ...POLICY, minAnnualDeltaCents: 30000 },
      accounts: [
        { id: "savings", accountType: "savings", balance: 5000, apy: 0, balanceObservedAt: "2026-07-20", apyObservedAt: "2026-07-20" },
      ],
    })).toBeNull();
  });

  it("requires fresh balance and APY evidence for every included account", () => {
    const baseAccount = {
      id: "savings",
      accountType: "savings",
      balance: 5000,
      apy: 0,
      balanceObservedAt: "2026-07-20",
      apyObservedAt: "2026-07-20",
    };
    expect(buildIdleCashYieldOpportunityForManualPreview({
      referenceDate: "2026-07-21",
      policy: { ...POLICY, accountEvidenceMaxAgeDays: 7 },
      accounts: [{ ...baseAccount, apyObservedAt: "2026-07-01" }],
    })).toBeNull();
    expect(buildIdleCashYieldOpportunityForManualPreview({
      referenceDate: "2026-07-21",
      policy: { ...POLICY, accountEvidenceMaxAgeDays: 7 },
      accounts: [{ ...baseAccount, balanceObservedAt: null }],
    })).toBeNull();
    expect(buildIdleCashYieldOpportunityForManualPreview({
      referenceDate: "2026-07-21",
      policy: { ...POLICY, accountEvidenceMaxAgeDays: 7 },
      accounts: [{
        ...baseAccount,
        _plaidAccountId: "account-1",
        balanceObservedAt: null,
        _plaidLastSync: "2026-07-20T12:00:00Z",
      }],
    })).toBeNull();
    expect(buildIdleCashYieldOpportunityForManualPreview({
      referenceDate: "2026-07-21",
      policy: { ...POLICY, accountEvidenceMaxAgeDays: 7 },
      accounts: [{
        ...baseAccount,
        _plaidAccountId: "account-1",
        balanceObservedAt: null,
        _plaidLastSync: "2026-07-20T12:00:00Z",
        _plaidBalanceObservedAt: "2026-07-20T12:00:00Z",
      }],
    })).not.toBeNull();
  });

  it("rejects a benchmark without an official HTTPS source", () => {
    expect(getFreshIdleCashBenchmark("2026-07-21", {
      ...POLICY,
      benchmarkRates: [{ ...POLICY.benchmarkRates[0], sourceUrl: "" }],
    })).toBeNull();
    expect(getFreshIdleCashBenchmark("2026-07-21", {
      ...POLICY,
      benchmarkRates: [{ ...POLICY.benchmarkRates[0], termsUrl: "" }],
    })).toBeNull();
  });

  it("caps modeled principal at the standard FDIC coverage limit, not the product ceiling", () => {
    const opportunity = buildIdleCashYieldOpportunityForManualPreview({
      referenceDate: "2026-07-21",
      policy: POLICY,
      accounts: [
        { id: "zero-apy", accountType: "savings", balance: 750_000, apy: 0, balanceObservedAt: "2026-07-20", apyObservedAt: "2026-07-20" },
        { id: "one-percent", accountType: "savings", balance: 750_000, apy: 1, balanceObservedAt: "2026-07-20", apyObservedAt: "2026-07-20" },
      ],
    });

    expect(opportunity).toMatchObject({
      annualDeltaCents: 1_000_000,
      balanceCents: 25_000_000,
      sourceEligibleBalanceCents: 150_000_000,
      benchmarkMaxEligibleBalanceCents: 100_000_000,
      standardCoverageLimitCents: 25_000_000,
      insuredCapacityCents: 25_000_000,
      existingBenchmarkDepositCents: 0,
      capacityLimited: true,
      insuranceLimited: true,
      insuredBank: "Goldman Sachs Bank USA",
      eligibleAccountIds: ["zero-apy"],
    });
  });

  it("subtracts fresh known same-bank deposits and fails closed when that exposure is stale", () => {
    const accounts = [
      {
        id: "existing-marcus",
        bank: "Marcus (Goldman Sachs)",
        accountType: "savings",
        balance: 100_000,
        apy: 3.4,
        balanceObservedAt: "2026-07-20",
        apyObservedAt: "2026-07-20",
      },
      {
        id: "external-savings",
        bank: "Example Bank",
        accountType: "savings",
        balance: 500_000,
        apy: 0,
        balanceObservedAt: "2026-07-20",
        apyObservedAt: "2026-07-20",
      },
    ];
    expect(buildIdleCashYieldOpportunityForManualPreview({
      referenceDate: "2026-07-21",
      policy: { ...POLICY, accountEvidenceMaxAgeDays: 7 },
      accounts,
    })).toMatchObject({
      annualDeltaCents: 600_000,
      balanceCents: 15_000_000,
      insuredCapacityCents: 15_000_000,
      existingBenchmarkDepositCents: 10_000_000,
      eligibleAccountIds: ["external-savings"],
    });
    expect(buildIdleCashYieldOpportunityForManualPreview({
      referenceDate: "2026-07-21",
      policy: { ...POLICY, accountEvidenceMaxAgeDays: 7 },
      accounts: [{ ...accounts[0], balanceObservedAt: "2026-07-01" }, accounts[1]],
    })).toBeNull();
  });
});
