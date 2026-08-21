import { describe, expect, it } from "vitest";

import type { Renewal } from "../../types/index.js";
import { applyExpectedChargeReview, findExpectedChargeReviewCandidates } from "./expectedChargeReview.js";
import type {
  RenewalLedgerLinkRecord,
  RenewalLedgerMatchResult,
  RenewalLedgerTransaction,
} from "./types.js";

const RENEWAL: Renewal = {
  id: "streamly",
  name: "Streamly",
  amount: 19.99,
  interval: 1,
  intervalUnit: "months",
  nextDue: "2026-08-15",
  chargedToId: "card-1",
};

function record(): RenewalLedgerLinkRecord {
  const cadence = {
    interval: 1,
    intervalUnit: "months",
    anchorDate: "2026-06-15",
    dayWindow: 3,
  };
  return {
    renewalId: "streamly",
    mode: "confirmed_series",
    futureMatchingApproved: true,
    futureMatching: {
      state: "on",
      periods: [{
        startDate: "2026-01-01",
        basis: {
          paymentSourceId: "card-1",
          merchantKeys: ["streamly"],
          merchantEntityIds: [],
          cadence,
          amountPolicy: {
            expectedCycleCents: 1999,
            behavior: "fixed",
            toleranceCents: 300,
          },
        },
        openedBy: "user_approval",
        updatedAt: "2026-01-01T00:00:00Z",
      }],
    },
    merchantKeys: ["streamly"],
    merchantEntityIds: [],
    cadence,
    amountPolicy: {
      expectedCycleCents: 1999,
      behavior: "fixed",
      toleranceCents: 300,
    },
    anchors: [],
    exclusions: [],
    priceReviewDismissals: [],
    provenance: "manual",
    createdAt: "2026-01-01T00:00:00Z",
    updatedAt: "2026-01-01T00:00:00Z",
  };
}

function matchResult(
  transaction?: RenewalLedgerTransaction,
  state: "linked" | "suggested" = "linked"
): RenewalLedgerMatchResult {
  if (!transaction) {
    return {
      byTransactionId: new Map(),
      byRenewalId: new Map([["streamly", []]]),
      transactionsById: new Map(),
      fingerprintCollisions: new Set(),
    };
  }
  const transactionId = String(transaction.id);
  const match = {
    transactionId,
    renewalId: "streamly",
    competingRenewalIds: [],
    state,
    reasons: state === "suggested" ? ["pending" as const] : ["same_merchant" as const],
    priceReview: false,
  };
  return {
    byTransactionId: new Map([[transactionId, match]]),
    byRenewalId: new Map([["streamly", [match]]]),
    transactionsById: new Map([[transactionId, transaction]]),
    fingerprintCollisions: new Set(),
  };
}

const TRUSTED_LEDGER = {
  loading: false,
  ready: true,
  stale: false,
  error: null,
  coverageComplete: true,
};

function candidates({
  renewal = RENEWAL,
  matches = matchResult(),
  today = "2026-07-16",
  ledgerState = TRUSTED_LEDGER,
  storeHealthy = true,
}: {
  renewal?: Renewal;
  matches?: RenewalLedgerMatchResult;
  today?: string;
  ledgerState?: typeof TRUSTED_LEDGER;
  storeHealthy?: boolean;
} = {}) {
  return findExpectedChargeReviewCandidates({
    renewals: [renewal],
    store: {
      schemaVersion: 1,
      matcherVersion: 1,
      byRenewalId: { streamly: record() },
      updatedAt: "2026-07-16T12:00:00Z",
    },
    matches,
    ledgerState,
    storeHealthy,
    today,
  });
}

describe("expected charge review", () => {
  it("asks on days one through three after a tracked expected charge is absent", () => {
    expect(candidates({ today: "2026-07-15" })).toEqual([]);
    expect(candidates({ today: "2026-07-16" })[0]).toMatchObject({
      renewalId: "streamly",
      expectedDate: "2026-07-15",
      daysLate: 1,
    });
    expect(candidates({ today: "2026-07-18" })[0]).toMatchObject({ daysLate: 3 });
    expect(candidates({ today: "2026-07-19" })).toEqual([]);
  });

  it("stays quiet unless the Ledger snapshot and relationship store are trustworthy", () => {
    expect(candidates({ ledgerState: { ...TRUSTED_LEDGER, stale: true } })).toEqual([]);
    expect(candidates({ ledgerState: { ...TRUSTED_LEDGER, coverageComplete: false } })).toEqual([]);
    expect(candidates({ ledgerState: { ...TRUSTED_LEDGER, error: new Error("offline") } })).toEqual([]);
    expect(candidates({ storeHealthy: false })).toEqual([]);
  });

  it("does not ask when a posted or pending matching charge is already present", () => {
    const posted = {
      id: "posted",
      date: "2026-07-16",
      amount: 19.99,
      pending: false,
    };
    const pending = {
      id: "pending",
      date: "2026-07-15",
      amount: 19.99,
      pending: true,
    };
    expect(candidates({ matches: matchResult(posted, "linked") })).toEqual([]);
    expect(candidates({ matches: matchResult(pending, "suggested") })).toEqual([]);
  });

  it("suppresses a completed waiver and snoozes a still-expected answer for the day", () => {
    expect(candidates({
      renewal: {
        ...RENEWAL,
        expectedChargeReview: {
          expectedDate: "2026-07-15",
          outcome: "waived",
          reviewedAt: "2026-07-16T12:00:00Z",
          reviewedOn: "2026-07-16",
        },
      },
    })).toEqual([]);
    expect(candidates({
      renewal: {
        ...RENEWAL,
        expectedChargeReview: {
          expectedDate: "2026-07-15",
          outcome: "still_expected",
          reviewedAt: "2026-07-16T12:00:00Z",
          reviewedOn: "2026-07-16",
        },
      },
    })).toEqual([]);
    expect(candidates({
      renewal: {
        ...RENEWAL,
        expectedChargeReview: {
          expectedDate: "2026-07-15",
          outcome: "still_expected",
          reviewedAt: "2026-07-16T12:00:00Z",
        },
      },
      today: "2026-07-17",
    })).toHaveLength(1);
  });

  it("fails closed when more than one expense claims the tracked renewal ID", () => {
    const duplicate = { ...RENEWAL, name: "Duplicate Streamly" };
    expect(findExpectedChargeReviewCandidates({
      renewals: [RENEWAL, duplicate],
      store: {
        schemaVersion: 1,
        matcherVersion: 1,
        byRenewalId: { streamly: record() },
        updatedAt: "2026-07-16T12:00:00Z",
      },
      matches: matchResult(),
      ledgerState: TRUSTED_LEDGER,
      storeHealthy: true,
      today: "2026-07-16",
    })).toEqual([]);
  });

  it("records a waiver without cancelling the expense and advances only an overdue schedule", () => {
    const waived = applyExpectedChargeReview(
      { ...RENEWAL, nextDue: "2026-07-15" },
      { expectedDate: "2026-07-15" },
      "waived",
      "2026-07-16T12:00:00Z"
    );
    expect(waived).toMatchObject({
      nextDue: "2026-08-15",
      expectedChargeReview: {
        expectedDate: "2026-07-15",
        outcome: "waived",
        reviewedOn: "2026-07-16",
      },
    });
    expect(waived).not.toHaveProperty("status");
    expect(waived).not.toHaveProperty("isCancelled");
    expect(applyExpectedChargeReview(
      RENEWAL,
      { expectedDate: "2026-07-15" },
      "still_expected",
      "2026-07-16T12:00:00Z"
    )).toMatchObject({
      nextDue: "2026-08-15",
      expectedChargeReview: {
        expectedDate: "2026-07-15",
        outcome: "still_expected",
        reviewedOn: "2026-07-16",
      },
    });
  });
});
