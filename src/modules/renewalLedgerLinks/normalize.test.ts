import { describe, expect, it } from "vitest";

import {
  MAX_PRICE_REVIEW_DISMISSALS_PER_LIST,
  MAX_TRANSACTION_DECISIONS_PER_LIST,
  isConfirmedSpendEligible,
  normalizeRenewalLedgerLinkStore,
  transactionFingerprint,
} from "./normalize.js";

function validRecord(renewalId: string) {
  return {
    renewalId,
    mode: "confirmed_series",
    futureMatchingApproved: true,
    merchantKeys: ["Example Merchant"],
    merchantEntityIds: ["entity-1"],
    cadence: { interval: 1, intervalUnit: "months", anchorDate: "2026-01-15", dayWindow: 3 },
    amountPolicy: { expectedCycleCents: 1999, behavior: "fixed", toleranceCents: 200 },
    anchors: [],
    exclusions: [],
    priceReviewDismissals: [],
    provenance: "manual",
    createdAt: "2026-01-01T00:00:00Z",
    updatedAt: "2026-01-01T00:00:00Z",
  };
}

describe("renewal Ledger link normalization", () => {
  it("retains valid siblings when one record is malformed", () => {
    const normalized = normalizeRenewalLedgerLinkStore({
      schemaVersion: 1,
      matcherVersion: 1,
      updatedAt: "2026-07-17T00:00:00Z",
      byRenewalId: {
        valid: validRecord("valid"),
        broken: { renewalId: "broken", cadence: {}, amountPolicy: {} },
      },
    });

    expect(normalized.compatible).toBe(true);
    expect(Object.keys(normalized.store.byRenewalId)).toEqual(["valid"]);
    expect(normalized.discardedRenewalIds).toEqual(["broken"]);
    expect(normalized.store.byRenewalId.valid?.priceReviewDismissals).toEqual([]);
  });

  it("fails closed for unknown schema or matcher versions", () => {
    const normalized = normalizeRenewalLedgerLinkStore({
      schemaVersion: 2,
      matcherVersion: 9,
      byRenewalId: { valid: validRecord("valid") },
    });

    expect(normalized.compatible).toBe(false);
    expect(normalized.store.byRenewalId).toEqual({});
  });

  it("caps decision history beyond the Ledger retention horizon", () => {
    const anchors = Array.from({ length: MAX_TRANSACTION_DECISIONS_PER_LIST + 25 }, (_, index) => ({
      transactionId: `transaction-${index}`,
      fingerprint: `fingerprint-${index}`,
      state: "confirmed",
      origin: "manual",
      updatedAt: new Date(Date.UTC(2026, 0, 1, 0, 0, index)).toISOString(),
    }));
    const normalized = normalizeRenewalLedgerLinkStore({
      schemaVersion: 1,
      matcherVersion: 1,
      byRenewalId: { valid: { ...validRecord("valid"), anchors } },
      updatedAt: "2026-07-17T00:00:00Z",
    });

    expect(normalized.store.byRenewalId.valid?.anchors).toHaveLength(MAX_TRANSACTION_DECISIONS_PER_LIST);
  });

  it("validates and caps persisted price-review dismissals", () => {
    const priceReviewDismissals = Array.from(
      { length: MAX_PRICE_REVIEW_DISMISSALS_PER_LIST + 25 },
      (_, index) => ({
        transactionId: `transaction-${index}`,
        fingerprint: `fingerprint-${index}`,
        expectedCycleCents: 1999,
        observedCycleCents: 2299 + index,
        updatedAt: new Date(Date.UTC(2026, 0, 1, 0, 0, index)).toISOString(),
      })
    );
    priceReviewDismissals.push({
      transactionId: "invalid",
      fingerprint: "invalid-fingerprint",
      expectedCycleCents: 0,
      observedCycleCents: 0,
      updatedAt: "not-a-date",
    });
    const normalized = normalizeRenewalLedgerLinkStore({
      schemaVersion: 1,
      matcherVersion: 1,
      byRenewalId: { valid: { ...validRecord("valid"), priceReviewDismissals } },
      updatedAt: "2026-07-17T00:00:00Z",
    });

    expect(normalized.store.byRenewalId.valid?.priceReviewDismissals).toHaveLength(
      MAX_PRICE_REVIEW_DISMISSALS_PER_LIST
    );
    expect(normalized.store.byRenewalId.valid?.priceReviewDismissals.some(
      (dismissal) => dismissal.transactionId === "invalid"
    )).toBe(false);
    expect(normalized.store.byRenewalId.valid?.priceReviewDismissals.every(
      (dismissal) => !("observedCycleCents" in dismissal)
    )).toBe(true);
  });

  it("allows posted outgoing transfers while keeping account payments ineligible", () => {
    const base = {
      id: "transfer-1",
      date: "2026-07-15",
      amount: 52.5,
      merchantName: "EZPass reimbursement",
      category: "Transfer",
    };

    expect(isConfirmedSpendEligible({ ...base, subcategory: "Outgoing transfer" })).toBe(true);
    expect(isConfirmedSpendEligible({ ...base, subcategory: "Credit card payment" })).toBe(false);
    expect(isConfirmedSpendEligible({ ...base, isAccountPayment: true })).toBe(false);
  });

  it("fingerprints merchant, date, cents, and stable payment source without raw payloads", () => {
    const base = {
      id: "transaction-1",
      merchantName: "Example Merchant",
      date: "2026-07-15",
      amount: 19.99,
      linkedCardId: "card-1",
    };
    const fingerprint = transactionFingerprint(base);

    expect(fingerprint).toMatch(/^txnfp1_[a-z0-9]+$/);
    expect(fingerprint).not.toContain("Example");
    expect(transactionFingerprint({ ...base, linkedCardId: "card-2" })).not.toBe(fingerprint);
  });
});

describe("future-matching rule normalization", () => {
  function ruleRecord(rule: unknown) {
    return { ...validRecord("tracked"), futureMatching: rule };
  }

  function normalizeRule(rule: unknown) {
    const normalized = normalizeRenewalLedgerLinkStore({
      schemaVersion: 1,
      matcherVersion: 1,
      updatedAt: "2026-07-20T00:00:00Z",
      byRenewalId: { tracked: ruleRecord(rule) },
    });
    return normalized.store.byRenewalId.tracked;
  }

  const validPeriod = {
    startDate: "2026-05-01",
    basis: {
      paymentSourceId: "card-1",
      merchantKeys: ["Example Merchant"],
      merchantEntityIds: ["entity-1"],
      cadence: { interval: 1, intervalUnit: "months", anchorDate: "2026-05-15", dayWindow: 3 },
      amountPolicy: { expectedCycleCents: 1999, behavior: "fixed", toleranceCents: 200 },
    },
    openedBy: "user_approval",
    updatedAt: "2026-07-20T00:00:00Z",
  };

  it("round-trips a valid rule and keeps the legacy boolean consistent", () => {
    const stored = normalizeRule({ state: "on", periods: [validPeriod] });
    expect(stored?.futureMatching?.state).toBe("on");
    expect(stored?.futureMatching?.periods).toHaveLength(1);
    expect(stored?.futureMatching?.periods[0]?.basis.merchantKeys).toEqual(["example_merchant"]);
    expect(stored?.futureMatchingApproved).toBe(true);
  });

  it("never lets the legacy boolean outrun the explicit rule", () => {
    const disabled = normalizeRule({ state: "off", periods: [validPeriod] });
    expect(disabled?.futureMatchingApproved).toBe(false);
    const closedOnly = normalizeRule({
      state: "on",
      periods: [{ ...validPeriod, endDate: "2026-06-30", closedBy: "lifecycle_suspended" }],
    });
    expect(closedOnly?.futureMatchingApproved).toBe(false);
  });

  it("drops structurally invalid periods and unknown rule shapes", () => {
    const noStart = normalizeRule({ state: "on", periods: [{ ...validPeriod, startDate: "not-a-date" }] });
    expect(noStart?.futureMatching?.periods).toEqual([]);
    expect(noStart?.futureMatchingApproved).toBe(false);
    const inverted = normalizeRule({ state: "on", periods: [{ ...validPeriod, endDate: "2026-04-01" }] });
    expect(inverted?.futureMatching?.periods).toEqual([]);
    const badState = normalizeRule({ state: "sometimes", periods: [validPeriod] });
    expect(badState?.futureMatching).toBeUndefined();
    expect(badState?.futureMatchingApproved).toBe(true);
  });

  it("drops periods whose basis is missing a usable cadence or amount", () => {
    const noCadence = normalizeRule({
      state: "on",
      periods: [{ ...validPeriod, basis: { ...validPeriod.basis, cadence: {} } }],
    });
    expect(noCadence?.futureMatching?.periods).toEqual([]);
    const noAmount = normalizeRule({
      state: "on",
      periods: [{ ...validPeriod, basis: { ...validPeriod.basis, amountPolicy: { expectedCycleCents: 0 } } }],
    });
    expect(noAmount?.futureMatching?.periods).toEqual([]);
  });
});
