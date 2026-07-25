import { describe, expect, it } from "vitest";

import { matchRenewalLedgerTransactions } from "./matcher.js";
import { createEmptyRenewalLedgerLinkStore, transactionFingerprint } from "./normalize.js";
import type { RenewalLedgerLinkRecord, RenewalLedgerTransaction } from "./types.js";

function transaction(id: string, overrides: Partial<RenewalLedgerTransaction> = {}): RenewalLedgerTransaction {
  return {
    id,
    merchantName: "Streamly",
    merchantKey: "streamly",
    date: "2026-07-15",
    amount: 19.99,
    linkedCardId: "card-1",
    pending: false,
    isCredit: false,
    ...overrides,
  };
}

function record(renewalId: string, overrides: Partial<RenewalLedgerLinkRecord> = {}): RenewalLedgerLinkRecord {
  return {
    renewalId,
    mode: "confirmed_series",
    futureMatchingApproved: true,
    merchantKeys: ["streamly"],
    merchantEntityIds: [],
    cadence: { interval: 1, intervalUnit: "months", anchorDate: "2026-06-15", dayWindow: 3 },
    amountPolicy: { expectedCycleCents: 1999, behavior: "fixed", toleranceCents: 200 },
    anchors: [],
    exclusions: [],
    priceReviewDismissals: [],
    provenance: "manual",
    createdAt: "2026-01-01T00:00:00Z",
    updatedAt: "2026-01-01T00:00:00Z",
    ...overrides,
  };
}

function run(records: RenewalLedgerLinkRecord[], transactions: RenewalLedgerTransaction[]) {
  const store = createEmptyRenewalLedgerLinkStore();
  store.byRenewalId = Object.fromEntries(records.map((item) => [item.renewalId, item]));
  const renewals = records.map((item, index) => ({
    id: item.renewalId,
    name: `Expense ${index + 1}`,
    amount: item.amountPolicy.expectedCycleCents / 100,
    interval: item.cadence.interval,
    intervalUnit: item.cadence.intervalUnit,
    chargedToId: `card-${index + 1}`,
  }));
  return matchRenewalLedgerTransactions({ store, renewals, transactions });
}

describe("renewal Ledger matcher", () => {
  it("applies explicit exclusion before explicit confirmation or series matching", () => {
    const row = transaction("transaction-1");
    const decision = {
      transactionId: "transaction-1",
      fingerprint: transactionFingerprint(row),
      origin: "manual" as const,
      updatedAt: "2026-07-17T00:00:00Z",
    };
    const result = run([
      record("renewal-1", {
        anchors: [{ ...decision, state: "confirmed" }],
        exclusions: [{ ...decision, state: "excluded" }],
      }),
    ], [row]);

    expect(result.byTransactionId.get("transaction-1")).toMatchObject({
      state: "excluded",
      reasons: ["explicitly_excluded"],
    });
  });

  it("keeps same-merchant series separate by current payment source", () => {
    const result = run(
      [record("renewal-1"), record("renewal-2")],
      [transaction("card-1-charge", { linkedCardId: "card-1" }), transaction("card-2-charge", { linkedCardId: "card-2" })]
    );

    expect(result.byTransactionId.get("card-1-charge")).toMatchObject({ state: "linked", renewalId: "renewal-1" });
    expect(result.byTransactionId.get("card-2-charge")).toMatchObject({ state: "linked", renewalId: "renewal-2" });
  });

  it("flags a canonical 15% fixed-series hike without weakening auto-link safety", () => {
    const result = run([record("renewal-1", {
      amountPolicy: { expectedCycleCents: 1999, behavior: "fixed", toleranceCents: 300 },
    })], [transaction("price-change", { amount: 22.99 })]);

    expect(result.byTransactionId.get("price-change")).toMatchObject({
      state: "linked",
      renewalId: "renewal-1",
      priceReview: true,
      reasons: expect.arrayContaining(["amount_changed"]),
    });
  });

  it("flags a two-dollar hike on a low-cost fixed series", () => {
    const result = run([record("renewal-1", {
      amountPolicy: { expectedCycleCents: 299, behavior: "fixed", toleranceCents: 200 },
    })], [transaction("cheap-price-change", { amount: 4.99 })]);

    expect(result.byTransactionId.get("cheap-price-change")).toMatchObject({
      state: "linked",
      renewalId: "renewal-1",
      priceReview: true,
      reasons: expect.arrayContaining(["amount_changed"]),
    });
  });

  it("ignores fixed-series variation below the price-review floor", () => {
    const result = run([record("renewal-1")], [transaction("minor-variation", { amount: 20.49 })]);

    expect(result.byTransactionId.get("minor-variation")).toMatchObject({
      state: "linked",
      renewalId: "renewal-1",
      priceReview: false,
    });
  });

  it("keeps a far-out fixed amount out of confirmed spending", () => {
    const result = run([record("renewal-1")], [transaction("amount-outlier", { amount: 499.99 })]);

    expect(result.byTransactionId.get("amount-outlier")).toMatchObject({
      state: "suggested",
      renewalId: "renewal-1",
      priceReview: true,
      reasons: expect.arrayContaining(["amount_changed"]),
    });
  });

  it("does not raise price review for variable series", () => {
    const result = run([
      record("renewal-1", { amountPolicy: { expectedCycleCents: 10000, behavior: "variable", toleranceCents: 5000 } }),
    ], [transaction("utility", { amount: 145 })]);

    expect(result.byTransactionId.get("utility")).toMatchObject({ state: "linked", priceReview: false });
  });

  it("requires review for a changed payment source", () => {
    const result = run([record("renewal-1")], [transaction("moved-card", { linkedCardId: "card-other" })]);

    expect(result.byTransactionId.get("moved-card")).toMatchObject({
      state: "suggested",
      renewalId: "renewal-1",
      reasons: expect.arrayContaining(["payment_source_changed"]),
    });
  });

  it("fails closed to a suggestion when either stable payment-source ID is unavailable", () => {
    const store = createEmptyRenewalLedgerLinkStore();
    store.byRenewalId = { "renewal-1": record("renewal-1") };
    const missingTransactionSource = matchRenewalLedgerTransactions({
      store,
      renewals: [{
        id: "renewal-1",
        name: "Streamly",
        amount: 19.99,
        interval: 1,
        intervalUnit: "months",
        chargedToId: "card-1",
      }],
      transactions: [transaction("missing-transaction-source", { linkedCardId: null })],
    });
    const missingRenewalSource = matchRenewalLedgerTransactions({
      store,
      renewals: [{
        id: "renewal-1",
        name: "Streamly",
        amount: 19.99,
        interval: 1,
        intervalUnit: "months",
        chargedToId: "",
      }],
      transactions: [transaction("missing-renewal-source")],
    });

    for (const match of [
      missingTransactionSource.byTransactionId.get("missing-transaction-source"),
      missingRenewalSource.byTransactionId.get("missing-renewal-source"),
    ]) {
      expect(match).toMatchObject({ state: "suggested", renewalId: "renewal-1" });
      expect(match?.reasons).not.toContain("same_payment_source");
      expect(match?.reasons).not.toContain("payment_source_changed");
    }
  });

  it("keeps an exact transaction-ID anchor linked when an identical twin exists", () => {
    const anchored = transaction("anchored-twin");
    const twin = transaction("unanchored-twin");
    const result = run([record("renewal-1", {
      anchors: [{
        transactionId: "anchored-twin",
        fingerprint: transactionFingerprint(anchored),
        state: "confirmed",
        origin: "manual",
        updatedAt: "2026-07-17T00:00:00Z",
      }],
    })], [anchored, twin]);

    expect(result.fingerprintCollisions).toContain(transactionFingerprint(anchored));
    expect(result.byTransactionId.get("anchored-twin")).toMatchObject({
      state: "linked",
      renewalId: "renewal-1",
      reasons: ["explicitly_confirmed"],
    });
    expect(result.byTransactionId.get("unanchored-twin")).toMatchObject({
      state: "suggested",
      renewalId: "renewal-1",
    });
  });

  it("requires review when fingerprint-only evidence collides", () => {
    const first = transaction("first-twin");
    const second = transaction("second-twin");
    const result = run([record("renewal-1", {
      anchors: [{
        fingerprint: transactionFingerprint(first),
        state: "confirmed",
        origin: "manual",
        updatedAt: "2026-07-17T00:00:00Z",
      }],
    })], [first, second]);

    for (const id of ["first-twin", "second-twin"]) {
      expect(result.byTransactionId.get(id)).toMatchObject({
        state: "suggested",
        renewalId: null,
        reasons: ["competing_expense"],
      });
    }
  });

  it("enforces an expected end date even when the cadence anchor is absent", () => {
    const result = run([record("installment", {
      cadence: {
        interval: 1,
        intervalUnit: "months",
        dayWindow: 3,
        expectedEndDate: "2026-06-30",
      },
    })], [transaction("after-plan-ended", { date: "2026-07-15" })]);

    expect(result.byTransactionId.get("after-plan-ended")).toMatchObject({
      state: "unlinked",
      renewalId: null,
    });
  });

  it("suppresses only the exact kept-price evidence", () => {
    const kept = transaction("kept-price", { amount: 22.99 });
    const baseRecord = record("renewal-1", {
      priceReviewDismissals: [{
        transactionId: "kept-price",
        fingerprint: transactionFingerprint(kept),
        expectedCycleCents: 1999,
        updatedAt: "2026-07-17T00:00:00Z",
      }],
    });

    const keptResult = run([baseRecord], [kept]);
    expect(keptResult.byTransactionId.get("kept-price")).toMatchObject({
      state: "linked",
      priceReview: false,
      reasons: expect.arrayContaining(["amount_changed"]),
    });

    const materiallyNew = transaction("kept-price", { amount: 23.49 });
    const changedResult = run([baseRecord], [materiallyNew]);
    expect(changedResult.byTransactionId.get("kept-price")).toMatchObject({
      state: "suggested",
      priceReview: true,
      reasons: expect.arrayContaining(["amount_changed"]),
    });
  });

  it("uses the current renewal price instead of a stale relationship amount", () => {
    const store = createEmptyRenewalLedgerLinkStore();
    store.byRenewalId = { "renewal-1": record("renewal-1") };
    const result = matchRenewalLedgerTransactions({
      store,
      renewals: [{
        id: "renewal-1",
        name: "Streamly",
        amount: 22.99,
        interval: 1,
        intervalUnit: "months",
        chargedToId: "card-1",
      }],
      transactions: [transaction("updated-price", { amount: 22.99 })],
    });

    expect(result.byTransactionId.get("updated-price")).toMatchObject({
      state: "linked",
      priceReview: false,
    });
    expect(result.byTransactionId.get("updated-price")?.reasons).not.toContain("amount_changed");
  });

  it("leaves equal-quality competing claims unassigned", () => {
    const store = createEmptyRenewalLedgerLinkStore();
    store.byRenewalId = {
      "renewal-1": record("renewal-1"),
      "renewal-2": record("renewal-2"),
    };
    const result = matchRenewalLedgerTransactions({
      store,
      renewals: [
        { id: "renewal-1", name: "One", amount: 19.99, interval: 1, intervalUnit: "months", chargedToId: "card-1" },
        { id: "renewal-2", name: "Two", amount: 19.99, interval: 1, intervalUnit: "months", chargedToId: "card-1" },
      ],
      transactions: [transaction("ambiguous")],
    });

    expect(result.byTransactionId.get("ambiguous")).toMatchObject({
      state: "suggested",
      renewalId: null,
      reasons: ["competing_expense"],
    });
  });

  it("offers non-destructive deterministic suggestions for legacy renewals without durable rules", () => {
    const store = createEmptyRenewalLedgerLinkStore();
    const result = matchRenewalLedgerTransactions({
      store,
      renewals: [{ id: "legacy", name: "Streamly", amount: 19.99, interval: 1, intervalUnit: "months", nextDue: "2026-08-15", chargedToId: "card-1" }],
      transactions: [transaction("legacy-match")],
    });
    expect(result.byTransactionId.get("legacy-match")).toMatchObject({
      state: "suggested",
      renewalId: "legacy",
      reasons: expect.arrayContaining(["same_merchant", "same_payment_source", "cadence_match"]),
    });
    expect(store.byRenewalId).toEqual({});
  });

  it("never counts pending rows as linked", () => {
    const result = run([record("renewal-1")], [transaction("pending", { pending: true })]);
    expect(result.byTransactionId.get("pending")).toMatchObject({ state: "unlinked", reasons: ["pending"] });
  });

  it("matches outgoing transfers while rejecting credits, account payments, zero rows, and ID-less rows", () => {
    const transferResult = run(
      [record("renewal-1")],
      [transaction("transfer", { category: "transfer out" })]
    );
    expect(transferResult.byTransactionId.get("transfer")).toMatchObject({
      state: "linked",
      renewalId: "renewal-1",
    });

    const result = run([record("renewal-1")], [
      transaction("credit", { isCredit: true }),
      transaction("payment", { subcategory: "credit card payment" }),
      transaction("zero", { amount: 0 }),
      transaction("", {}),
    ]);
    for (const id of ["credit", "payment", "zero"]) {
      expect(result.byTransactionId.get(id)).toMatchObject({ state: "unlinked" });
    }
    expect(result.byTransactionId.has("")).toBe(false);
  });

  it("matches about 5,000 transactions against 100 expenses without a cartesian scan", () => {
    const records = Array.from({ length: 100 }, (_, index) => record(`renewal-${index}`, {
      merchantKeys: [`merchant_${index}`],
    }));
    const store = createEmptyRenewalLedgerLinkStore();
    store.byRenewalId = Object.fromEntries(records.map((item) => [item.renewalId, item]));
    const renewals = records.map((item, index) => ({
      id: item.renewalId,
      name: `Merchant ${index}`,
      amount: 19.99,
      interval: 1,
      intervalUnit: "months",
      chargedToId: "card-1",
    }));
    const transactions = Array.from({ length: 5000 }, (_, index) => transaction(`transaction-${index}`, {
      merchantKey: `merchant_${index % 100}`,
      merchantName: `Merchant ${index % 100}`,
      date: `2026-07-${String((index % 28) + 1).padStart(2, "0")}`,
    }));
    const startedAt = performance.now();
    const result = matchRenewalLedgerTransactions({ store, renewals, transactions });
    const duration = performance.now() - startedAt;

    expect(result.byTransactionId).toHaveLength(5000);
    expect(duration).toBeLessThan(750);
  });
});

describe("renewal Ledger matcher period snapshots", () => {
  const NOW = "2026-07-20T12:00:00Z";

  function periodRecord() {
    return record("renewal-1", {
      futureMatching: {
        state: "on",
        periods: [
          {
            startDate: "2026-01-01",
            endDate: "2026-03-31",
            basis: {
              paymentSourceId: "card-old",
              merchantKeys: ["streamly"],
              merchantEntityIds: [],
              cadence: { interval: 1, intervalUnit: "months", anchorDate: "2026-06-15", dayWindow: 3 },
              amountPolicy: { expectedCycleCents: 1999, behavior: "fixed", toleranceCents: 200 },
            },
            openedBy: "user_approval" as const,
            closedBy: "superseded" as const,
            updatedAt: NOW,
          },
          {
            startDate: "2026-05-01",
            basis: {
              paymentSourceId: "card-1",
              merchantKeys: ["streamly"],
              merchantEntityIds: [],
              cadence: { interval: 1, intervalUnit: "months", anchorDate: "2026-06-15", dayWindow: 3 },
              amountPolicy: { expectedCycleCents: 1999, behavior: "fixed", toleranceCents: 200 },
            },
            openedBy: "user_approval" as const,
            updatedAt: NOW,
          },
        ],
      },
    });
  }

  it("keeps historical charges linked through their period's snapshotted source", () => {
    const result = run([periodRecord()], [
      transaction("old-source-history", { date: "2026-02-15", linkedCardId: "card-old" }),
      transaction("current-charge", { date: "2026-06-15", linkedCardId: "card-1" }),
    ]);

    expect(result.byTransactionId.get("old-source-history")).toMatchObject({ state: "linked", renewalId: "renewal-1" });
    expect(result.byTransactionId.get("current-charge")).toMatchObject({ state: "linked", renewalId: "renewal-1" });
  });

  it("suggests instead of linking inside an unapproved gap or with a drifted source", () => {
    const result = run([periodRecord()], [
      transaction("gap-charge", { date: "2026-04-15", linkedCardId: "card-1" }),
      transaction("stale-source", { date: "2026-06-15", linkedCardId: "card-old" }),
    ]);

    expect(result.byTransactionId.get("gap-charge")).toMatchObject({ state: "suggested", renewalId: "renewal-1" });
    expect(result.byTransactionId.get("stale-source")).toMatchObject({
      state: "suggested",
      renewalId: "renewal-1",
      reasons: expect.arrayContaining(["payment_source_changed"]),
    });
  });

  it("fails closed to suggestions when the approval timeline is corrupt", () => {
    const corrupt = periodRecord();
    const firstPeriod = corrupt.futureMatching?.periods[0];
    if (!firstPeriod) throw new Error("test record must define periods");
    firstPeriod.endDate = "2026-05-15";
    const result = run([corrupt], [transaction("corrupt-timeline", { date: "2026-06-15" })]);

    expect(result.byTransactionId.get("corrupt-timeline")).toMatchObject({ state: "suggested", renewalId: "renewal-1" });
  });

  it("does not link today's charge under a future-dated approval", () => {
    const scheduled = record("renewal-1", {
      futureMatching: {
        state: "on",
        periods: [{
          startDate: "2026-08-01",
          basis: {
            paymentSourceId: "card-1",
            merchantKeys: ["streamly"],
            merchantEntityIds: [],
            cadence: { interval: 1, intervalUnit: "months", anchorDate: "2026-06-15", dayWindow: 3 },
            amountPolicy: { expectedCycleCents: 1999, behavior: "fixed", toleranceCents: 200 },
          },
          openedBy: "user_approval" as const,
          updatedAt: NOW,
        }],
      },
    });
    const result = run([scheduled], [transaction("early-charge", { date: "2026-07-15" })]);

    expect(result.byTransactionId.get("early-charge")).toMatchObject({ state: "suggested", renewalId: "renewal-1" });
  });

  it("keeps a user-disabled rule from auto-linking while preserving suggestions", () => {
    const disabled = record("renewal-1", {
      futureMatchingApproved: false,
      futureMatching: { state: "off", userDisabledAt: NOW, periods: [] },
    });
    const result = run([disabled], [transaction("after-disable", { date: "2026-07-15" })]);

    expect(result.byTransactionId.get("after-disable")).toMatchObject({ state: "suggested", renewalId: "renewal-1" });
  });
});
