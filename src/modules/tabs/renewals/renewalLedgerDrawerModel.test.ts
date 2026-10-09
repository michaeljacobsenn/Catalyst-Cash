import { describe, expect, it } from "vitest";

import type { Renewal } from "../../../types/index.js";
import { transactionFingerprint } from "../../renewalLedgerLinks/normalize.js";
import type {
  RenewalLedgerLinkRecord,
  RenewalLedgerTransaction,
} from "../../renewalLedgerLinks/types.js";
import { drawerFutureApprovalState } from "./renewalLedgerDrawerModel.js";

const renewal = {
  id: "renewal-1",
  name: "Streamly",
  amount: 19.99,
  interval: 1,
  intervalUnit: "months",
  chargedToId: "card-1",
} as Renewal;

const transaction = (
  id: string,
  merchantKey: string,
  date: string
): RenewalLedgerTransaction => ({
  id,
  merchantName: merchantKey,
  merchantKey,
  date,
  amount: 19.99,
  linkedCardId: "card-1",
  pending: false,
});

function relationship(oldCharge: RenewalLedgerTransaction): RenewalLedgerLinkRecord {
  return {
    renewalId: "renewal-1",
    mode: "manual_only",
    futureMatchingApproved: false,
    merchantKeys: ["streamly"],
    merchantEntityIds: [],
    cadence: { interval: 1, intervalUnit: "months", anchorDate: "2026-05-15", dayWindow: 3 },
    amountPolicy: { expectedCycleCents: 1999, behavior: "fixed", toleranceCents: 300 },
    anchors: [{
      transactionId: "old-charge",
      fingerprint: transactionFingerprint(oldCharge),
      state: "confirmed",
      origin: "manual",
      updatedAt: "2026-05-15T00:00:00Z",
    }],
    exclusions: [],
    priceReviewDismissals: [],
    provenance: "manual",
    createdAt: "2026-05-15T00:00:00Z",
    updatedAt: "2026-05-15T00:00:00Z",
  };
}

describe("drawerFutureApprovalState", () => {
  it("warns when the complete selected relationship mixes merchant evidence", () => {
    const oldCharge = transaction("old-charge", "streamly", "2026-05-15");
    const newCharge = transaction("new-charge", "different_stream", "2026-06-15");

    const state = drawerFutureApprovalState({
      checked: true,
      record: relationship(oldCharge),
      renewal,
      ruleNeedsReview: false,
      selectedTransactions: [oldCharge, newCharge],
      selectedTransactionCount: 2,
    });

    expect(state.approveFutureMatching).toBe(false);
    expect(state.warning).toContain("one stable merchant");
  });

  it("fails closed when any selected evidence is unavailable", () => {
    const oldCharge = transaction("old-charge", "streamly", "2026-05-15");

    const state = drawerFutureApprovalState({
      checked: true,
      record: relationship(oldCharge),
      renewal,
      ruleNeedsReview: false,
      selectedTransactions: [oldCharge],
      selectedTransactionCount: 2,
    });

    expect(state.approveFutureMatching).toBe(false);
    expect(state.warning).toContain("Select at least one posted charge");
  });
});
