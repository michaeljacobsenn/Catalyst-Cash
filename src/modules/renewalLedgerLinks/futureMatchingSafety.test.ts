import { describe, expect, it } from "vitest";

import type { Renewal } from "../../types/index.js";
import {
  evaluateFutureMatching,
  withFutureMatchingApproved,
} from "./futureMatching.js";
import { assessRenewalFutureMatchingSelection } from "./futureMatchingReview.js";
import { matchRenewalLedgerTransactions } from "./matcher.js";
import { createEmptyRenewalLedgerLinkStore } from "./normalize.js";
import type {
  FutureMatchingBasis,
  RenewalLedgerLinkRecord,
  RenewalLedgerTransaction,
} from "./types.js";

const NOW = "2026-07-20T12:00:00Z";

function renewal(overrides: Partial<Renewal> = {}): Renewal {
  return {
    id: "renewal-1",
    name: "Streamly",
    amount: 19.99,
    interval: 1,
    intervalUnit: "months",
    chargedToId: "card-1",
    ...overrides,
  };
}

function transaction(id: string, overrides: Partial<RenewalLedgerTransaction> = {}): RenewalLedgerTransaction {
  return {
    id,
    date: "2026-07-15",
    amount: 19.99,
    merchantName: "Streamly",
    merchantKey: "streamly",
    merchantEntityId: "merchant-streamly",
    linkedCardId: "card-1",
    pending: false,
    isCredit: false,
    ...overrides,
  };
}

function basis(overrides: Partial<FutureMatchingBasis> = {}): FutureMatchingBasis {
  return {
    paymentSourceId: "card-1",
    merchantKeys: [],
    merchantEntityIds: ["merchant-streamly"],
    cadence: { interval: 1, intervalUnit: "months", anchorDate: "2026-06-15", dayWindow: 3 },
    amountPolicy: { expectedCycleCents: 1999, behavior: "fixed", toleranceCents: 300 },
    ...overrides,
  };
}

function record(overrides: Partial<RenewalLedgerLinkRecord> = {}): RenewalLedgerLinkRecord {
  return {
    renewalId: "renewal-1",
    mode: "confirmed_series",
    futureMatchingApproved: true,
    futureMatching: {
      state: "on",
      periods: [{
        startDate: "2026-01-01",
        basis: basis(),
        openedBy: "user_approval",
        updatedAt: NOW,
      }],
    },
    merchantKeys: ["streamly"],
    merchantEntityIds: ["merchant-streamly"],
    cadence: { interval: 1, intervalUnit: "months", anchorDate: "2026-06-15", dayWindow: 3 },
    amountPolicy: { expectedCycleCents: 1999, behavior: "fixed", toleranceCents: 300 },
    anchors: [],
    exclusions: [],
    priceReviewDismissals: [],
    provenance: "manual",
    createdAt: "2026-01-01T00:00:00Z",
    updatedAt: NOW,
    ...overrides,
  };
}

describe("future-matching approval safety", () => {
  it("derives a narrow reviewed basis from stable evidence", () => {
    const assessment = assessRenewalFutureMatchingSelection({
      renewal: renewal(),
      transactions: [
        transaction("charge-1", { date: "2026-06-15", merchantKey: "streamly_store" }),
        transaction("charge-2", { merchantKey: "streamly_web" }),
      ],
    });

    expect(assessment).toMatchObject({ eligible: true, reason: null });
    expect(assessment.basis).toMatchObject({
      paymentSourceId: "card-1",
      merchantKeys: [],
      merchantEntityIds: ["merchant-streamly"],
      cadence: { anchorDate: "2026-07-15", interval: 1, intervalUnit: "months" },
    });
  });

  it("rejects mixed or missing payment-source evidence without creating a broad rule", () => {
    const mixed = assessRenewalFutureMatchingSelection({
      renewal: renewal({ chargedToId: "" }),
      transactions: [
        transaction("charge-1"),
        transaction("charge-2", { linkedCardId: "card-2" }),
      ],
    });
    const missing = assessRenewalFutureMatchingSelection({
      renewal: renewal({ chargedToId: "" }),
      transactions: [transaction("charge-3", { linkedCardId: null })],
    });

    expect(mixed).toMatchObject({ eligible: false, reason: "payment_source_mismatch", basis: null });
    expect(missing).toMatchObject({ eligible: false, reason: "missing_payment_source", basis: null });
  });

  it("rejects inactive and one-time expenses", () => {
    expect(assessRenewalFutureMatchingSelection({
      renewal: renewal({ status: "paused" }),
      transactions: [transaction("charge-1")],
    })).toMatchObject({ eligible: false, reason: "inactive_expense" });
    expect(assessRenewalFutureMatchingSelection({
      renewal: renewal({ intervalUnit: "one-time" }),
      transactions: [transaction("charge-1")],
    })).toMatchObject({ eligible: false, reason: "one_time_expense" });
  });

  it("uses an explicitly reviewed basis instead of widening to the record merchant union", () => {
    const reviewedBasis = basis({ merchantEntityIds: ["merchant-current"] });
    const next = withFutureMatchingApproved(record({
      merchantKeys: ["old_brand", "new_brand"],
      merchantEntityIds: ["merchant-old", "merchant-current"],
    }), {
      renewal: renewal(),
      startDate: "2026-07-20",
      now: NOW,
      basis: reviewedBasis,
    });

    expect(next.futureMatching?.periods.at(-1)?.basis).toEqual(reviewedBasis);
  });
});

describe("open-rule drift and historical truth", () => {
  it("requires review for current source or cadence drift", () => {
    expect(evaluateFutureMatching({
      record: record(),
      renewal: renewal({ chargedToId: "card-2" }),
      candidate: {
        date: "2026-07-15",
        amountCents: 1999,
        merchantKey: "streamly",
        merchantEntityId: "merchant-streamly",
        paymentSourceId: "card-1",
      },
    })).toMatchObject({ allowed: false, reason: "rule_needs_review" });
    expect(evaluateFutureMatching({
      record: record(),
      renewal: renewal({ interval: 2 }),
      candidate: {
        date: "2026-07-15",
        amountCents: 1999,
        merchantKey: "streamly",
        merchantEntityId: "merchant-streamly",
        paymentSourceId: "card-1",
      },
    })).toMatchObject({ allowed: false, reason: "rule_needs_review" });
    expect(evaluateFutureMatching({
      record: record(),
      renewal: renewal({ nextDue: "2026-08-03" }),
      candidate: {
        date: "2026-07-15",
        amountCents: 1999,
        merchantKey: "streamly",
        merchantEntityId: "merchant-streamly",
        paymentSourceId: "card-1",
      },
    })).toMatchObject({ allowed: false, reason: "rule_needs_review" });
  });

  it("stops an open rule immediately for an inactive expense but preserves closed history", () => {
    const candidate = {
      date: "2026-05-15",
      amountCents: 1999,
      merchantKey: "streamly",
      merchantEntityId: "merchant-streamly",
      paymentSourceId: "card-1",
    };
    expect(evaluateFutureMatching({
      record: record(),
      renewal: renewal({ isCancelled: true }),
      candidate: { ...candidate, date: "2026-07-15" },
    })).toMatchObject({ allowed: false, reason: "inactive_expense" });
    expect(evaluateFutureMatching({
      record: record(),
      renewal: renewal({ isCancelled: true, cancelledAt: "2026-07-01" }),
      candidate,
    })).toMatchObject({ allowed: true, reason: "approved" });

    const historical = record({
      futureMatching: {
        state: "on",
        periods: [{
          startDate: "2026-01-01",
          endDate: "2026-06-30",
          basis: basis(),
          openedBy: "user_approval",
          closedBy: "lifecycle_suspended",
          updatedAt: NOW,
        }],
      },
    });
    expect(evaluateFutureMatching({
      record: historical,
      renewal: renewal({ isCancelled: true, chargedToId: "card-2" }),
      candidate,
    })).toMatchObject({ allowed: true, reason: "approved" });
  });

  it("uses effective-dated price history so an older linked charge does not reverse-alert", () => {
    const store = createEmptyRenewalLedgerLinkStore();
    store.byRenewalId["renewal-1"] = record();
    const currentRenewal = renewal({
      amount: 22.99,
      priceHistory: [
        { amount: 19.99, effectiveAt: "2026-01-01", source: "manual" },
        { amount: 22.99, effectiveAt: "2026-07-01", source: "detected" },
      ],
    });
    const historicalCharge = transaction("historical", { date: "2026-06-15", amount: 19.99 });
    const currentCharge = transaction("current", { date: "2026-07-15", amount: 22.99 });
    const result = matchRenewalLedgerTransactions({
      store,
      renewals: [currentRenewal],
      transactions: [historicalCharge, currentCharge],
    });

    expect(result.byTransactionId.get("historical")).toMatchObject({ state: "linked", priceReview: false });
    expect(result.byTransactionId.get("current")).toMatchObject({ state: "linked", priceReview: false });
  });
});
