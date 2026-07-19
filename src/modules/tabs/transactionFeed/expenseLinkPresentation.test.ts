import { describe, expect, it } from "vitest";

import {
  buildSingleTransactionEvidenceSeed,
  expenseLinkReasonText,
  getExpenseLinkStatusPresentation,
} from "./expenseLinkPresentation";

describe("expenseLinkPresentation", () => {
  it("puts ambiguity ahead of supporting evidence", () => {
    expect(expenseLinkReasonText([
      "same_merchant",
      "same_payment_source",
      "cadence_match",
      "competing_expense",
    ])).toBe("More than one expense matches. Choose the right one.");
  });

  it("explains changed source and amount without treating either as identity", () => {
    expect(expenseLinkReasonText(["same_merchant", "cadence_match", "payment_source_changed"]))
      .toBe("Merchant and billing timing match, but the payment source changed.");
    expect(expenseLinkReasonText(["same_merchant", "cadence_match", "amount_changed"]))
      .toBe("Merchant and billing timing match, but the amount changed.");
  });

  it("describes a uniquely strong series match in plain language", () => {
    expect(expenseLinkReasonText(["same_merchant", "same_payment_source", "cadence_match"]))
      .toBe("Same merchant, payment source, and billing date.");
  });

  it("presents staged reassignment and ambiguous suggestions as review states", () => {
    expect(getExpenseLinkStatusPresentation({
      match: null,
      currentRenewalId: "music",
      currentRenewalName: "Music plan",
      selectedRenewalId: "streaming",
      selectedRenewalName: "Streaming plan",
    })).toEqual({
      label: "Will move to Streaming plan",
      detail: "The current expense will keep its other linked charges.",
      tone: "warning",
    });

    expect(getExpenseLinkStatusPresentation({
      match: {
        transactionId: "txn-1",
        renewalId: null,
        state: "suggested",
        reasons: ["same_merchant", "competing_expense"],
      },
      currentRenewalId: null,
      selectedRenewalId: null,
      suggestedRenewalName: null,
    })).toEqual({
      label: "Suggested match",
      detail: "More than one expense matches. Choose the right one.",
      tone: "warning",
    });
  });

  it("builds a compact one-charge evidence seed from the reviewed Ledger row", () => {
    const seed = buildSingleTransactionEvidenceSeed({
      id: "txn-spotify-1",
      date: "2026-07-15",
      amount: 12.99,
      merchantName: "Spotify",
      category: "subscriptions",
      linkedCardId: "card-freedom",
      accountId: "plaid-account",
      accountName: "Freedom ••4242",
      merchantId: "merchant-spotify",
    });

    expect(seed).toMatchObject({
      name: "Spotify",
      merchantKey: "spotify",
      merchantEntityId: "merchant-spotify",
      transactionIds: ["txn-spotify-1"],
      occurrenceCount: 1,
      evidenceLevel: "manual_review",
      cycleAmountCents: 1299,
      matchTier: "possible",
      paymentSource: {
        id: "card-freedom",
        type: "card",
        label: "Freedom ••4242",
      },
    });
  });
});
