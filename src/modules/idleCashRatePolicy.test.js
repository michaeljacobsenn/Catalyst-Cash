import { afterEach, describe, expect, it } from "vitest";

import {
  BUNDLED_IDLE_CASH_RATE_POLICY,
  getIdleCashRatePolicy,
  injectOTAIdleCashRatePolicy,
  isIdleCashRatePolicyDecisionReady,
  normalizeIdleCashRatePolicy,
  resetIdleCashRatePolicyForTests,
} from "./idleCashRatePolicy.js";

afterEach(() => resetIdleCashRatePolicyForTests());

describe("idle-cash rate policy", () => {
  it("accepts a bounded official benchmark and applies it at runtime", () => {
    const next = {
      ...BUNDLED_IDLE_CASH_RATE_POLICY,
      lastUpdated: "2026-07-22",
      benchmarkRates: [{
        ...BUNDLED_IDLE_CASH_RATE_POLICY.benchmarkRates[0],
        asOf: "2026-07-22",
        apy: 3.5,
      }],
    };
    expect(injectOTAIdleCashRatePolicy(next)).toBe(true);
    expect(isIdleCashRatePolicyDecisionReady()).toBe(false);
    expect(getIdleCashRatePolicy()).toMatchObject({
      lastUpdated: "2026-07-22",
      benchmarkRates: [{ apy: 3.5, maxEligibleBalanceCents: 100_000_000 }],
    });
  });

  it.each([
    { benchmarkRates: [] },
    { maxAgeDays: 30 },
    { maxAgeDays: "7" },
    { accountEvidenceMaxAgeDays: 8 },
    { minAnnualDeltaCents: 9_999 },
    { minAnnualDeltaCents: "10000" },
    { depositInsurance: null },
    { depositInsurance: { ...BUNDLED_IDLE_CASH_RATE_POLICY.depositInsurance, coverageLimitCents: 1_000_000_000 } },
    { depositInsurance: { ...BUNDLED_IDLE_CASH_RATE_POLICY.depositInsurance, insuredBank: "Lookalike Bank" } },
    { depositInsurance: { ...BUNDLED_IDLE_CASH_RATE_POLICY.depositInsurance, unexpectedField: true } },
    { benchmarkRates: [{ ...BUNDLED_IDLE_CASH_RATE_POLICY.benchmarkRates[0], sourceUrl: "http://example.com" }] },
    { benchmarkRates: [{ ...BUNDLED_IDLE_CASH_RATE_POLICY.benchmarkRates[0], sourceUrl: "https://evil.example/rate" }] },
    { benchmarkRates: [{ ...BUNDLED_IDLE_CASH_RATE_POLICY.benchmarkRates[0], termsUrl: "" }] },
    { benchmarkRates: [{ ...BUNDLED_IDLE_CASH_RATE_POLICY.benchmarkRates[0], bank: "Marcus Lookalike" }] },
    { benchmarkRates: [{ ...BUNDLED_IDLE_CASH_RATE_POLICY.benchmarkRates[0], maxEligibleBalanceCents: null }] },
    { benchmarkRates: [{ ...BUNDLED_IDLE_CASH_RATE_POLICY.benchmarkRates[0], maxEligibleBalanceCents: "100000000" }] },
    { benchmarkRates: [{ ...BUNDLED_IDLE_CASH_RATE_POLICY.benchmarkRates[0], asOf: "2026-02-31" }] },
    { benchmarkRates: [{ ...BUNDLED_IDLE_CASH_RATE_POLICY.benchmarkRates[0], apy: "3.4" }] },
    { benchmarkRates: [{ ...BUNDLED_IDLE_CASH_RATE_POLICY.benchmarkRates[0], apy: 99 }] },
    { lastUpdated: "2026-07-23" },
    { benchmarkRates: [
      BUNDLED_IDLE_CASH_RATE_POLICY.benchmarkRates[0],
      BUNDLED_IDLE_CASH_RATE_POLICY.benchmarkRates[0],
    ] },
    { unexpectedField: true },
    { benchmarkRates: [{ ...BUNDLED_IDLE_CASH_RATE_POLICY.benchmarkRates[0], unexpectedField: true }] },
  ])("rejects unsafe or incomplete policy payloads", (overrides) => {
    expect(normalizeIdleCashRatePolicy({
      ...BUNDLED_IDLE_CASH_RATE_POLICY,
      ...overrides,
    })).toBeNull();
  });
});
