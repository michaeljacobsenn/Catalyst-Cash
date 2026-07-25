import { describe, expect, it } from "vitest";

import type { DetectedRenewalSuggestion } from "../../renewalLedgerLinks/types.js";
import { getDetectedSuggestionPresentation } from "./detectedSuggestionPresentation";

function suggestion(overrides: Partial<DetectedRenewalSuggestion> = {}): DetectedRenewalSuggestion {
  return {
    id: "spotify-series",
    dismissalKey: "spotify-series",
    name: "Spotify",
    merchantKey: "spotify",
    transactionIds: ["may", "jun", "jul"],
    occurrenceCount: 3,
    evidenceLevel: "confirmed_recurring",
    amountStability: "stable",
    cycleAmountCents: 1299,
    monthlyAmountCents: 1299,
    annualAmountCents: 15588,
    interval: 1,
    intervalUnit: "months",
    cadence: "monthly",
    nextDue: "2026-08-15",
    lastSeenAt: "2026-07-15",
    paymentSource: { id: "card-1", type: "card", label: "Freedom Unlimited" },
    seriesId: "spotify-series",
    laneId: "spotify-lane",
    matchTier: "strong",
    category: "music",
    source: "detected",
    amount: 12.99,
    chargedTo: "Freedom Unlimited",
    chargedToId: "card-1",
    chargedToType: "card",
    txDate: "2026-07-15",
    frequency: "monthly",
    ...overrides,
  };
}

describe("detected suggestion presentation", () => {
  it("explains a strong pattern with a human date and known source", () => {
    expect(getDetectedSuggestionPresentation(suggestion())).toMatchObject({
      tierLabel: "Strong match",
      cadenceLabel: "Monthly",
      evidenceLabel: "3 posted charges · last Jul 15",
      explanation: "Stable cadence on the same payment source",
      paymentSourceLabel: "Freedom Unlimited",
      compactEvidenceLabel: "3 posted · Jul 15",
    });
  });

  it("removes redundant payment-source detail from compact evidence", () => {
    expect(getDetectedSuggestionPresentation(suggestion({
      paymentSource: { id: "card-1", type: "card", label: "Freedom (Freedom Unlimited)" },
    })).paymentSourceLabel).toBe("Freedom");
  });

  it("labels variable two-occurrence evidence without overstating confidence", () => {
    expect(getDetectedSuggestionPresentation(suggestion({
      occurrenceCount: 2,
      transactionIds: ["jun", "jul"],
      amountStability: "variable",
      matchTier: "likely",
    }))).toMatchObject({
      tierLabel: "Likely match",
      explanation: "Recurring cadence · amount varies",
    });
  });

  it("explains partial ownership instead of hiding the candidate", () => {
    expect(getDetectedSuggestionPresentation(suggestion({
      relationshipReview: {
        renewalId: "renewal-1",
        renewalName: "Spotify Family",
        state: "review",
        reasons: ["partial_evidence_linked"],
      },
    }))).toMatchObject({
      isManualReview: true,
      explanation: "Some charges already link to Spotify Family; review the remaining evidence",
    });
  });

  it("explains conflicting saved decisions without claiming ownership", () => {
    expect(getDetectedSuggestionPresentation(suggestion({
      relationshipReview: {
        renewalId: "",
        renewalName: "saved Ledger decisions",
        state: "review",
        reasons: ["relationship_conflict"],
      },
    }))).toMatchObject({
      isManualReview: true,
      explanation: "Some charges conflict with saved Ledger decisions; review the evidence",
    });
  });

  it("does not invent a schedule from a one-charge manual review", () => {
    expect(getDetectedSuggestionPresentation(suggestion({
      occurrenceCount: 1,
      transactionIds: ["jul"],
      evidenceLevel: "manual_review",
      amountStability: "unknown",
      matchTier: "possible",
    }))).toMatchObject({
      isManualReview: true,
      evidenceLabel: "1 posted charge · last Jul 15",
      explanation: "One charge does not establish a schedule",
    });
  });
});
