import type { Renewal } from "../../types/index.js";

import { withFutureMatchingApproved } from "./futureMatching.js";
import { assessRenewalFutureMatchingSelection } from "./futureMatchingReview.js";
import { decisionFor, nowTimestamp } from "./mutationSupport.js";
import {
  canonicalMerchantKey,
  isConfirmedSpendEligible,
  transactionDate,
  transactionId,
  transactionMerchantEntityId,
  transactionMerchantKey,
} from "./normalize.js";
import type {
  DetectedRenewalSuggestion,
  RenewalLedgerLinkRecord,
  RenewalLedgerTransaction,
} from "./types.js";

export function buildRelationshipFromEvidence({
  renewal,
  suggestion,
  transactions,
  approveFuture = true,
  acceptanceOrigin = "user",
  now,
}: {
  renewal: Renewal;
  suggestion: DetectedRenewalSuggestion;
  transactions: RenewalLedgerTransaction[];
  approveFuture?: boolean;
  acceptanceOrigin?: "user" | "automatic_strong_match";
  now?: string;
}): RenewalLedgerLinkRecord {
  const renewalId = String(renewal.id || "").trim();
  if (!renewalId) throw new Error("A stable renewal ID is required before relationship creation");
  const timestamp = nowTimestamp(now);
  const reviewedIds = new Set(suggestion.transactionIds.map(String));
  const reviewed = transactions.filter((transaction) => reviewedIds.has(transactionId(transaction)));
  if (reviewed.length !== reviewedIds.size) throw new Error("Reviewed Ledger evidence is incomplete");
  if (reviewed.some((transaction) => !isConfirmedSpendEligible(transaction))) {
    throw new Error("Only posted Ledger debits or outgoing transfers can be linked.");
  }
  const latestDate = reviewed.map(transactionDate).filter(Boolean).sort().at(-1) || suggestion.lastSeenAt;
  const merchantKeys = [...new Set([
    canonicalMerchantKey(suggestion.merchantKey),
    ...reviewed.map(transactionMerchantKey),
  ].filter(Boolean))];
  const merchantEntityIds = [...new Set([
    String(suggestion.merchantEntityId || "").trim(),
    ...reviewed.map(transactionMerchantEntityId),
  ].filter(Boolean))];
  const expectedCycleCents = Math.max(1, Math.round(suggestion.cycleAmountCents || Number(renewal.amount) * 100));
  const record: RenewalLedgerLinkRecord = {
    renewalId,
    mode: "manual_only",
    futureMatchingApproved: false,
    merchantKeys,
    merchantEntityIds,
    cadence: {
      interval: Math.max(1, Number(renewal.interval || suggestion.interval) || 1),
      intervalUnit: String(renewal.intervalUnit || suggestion.intervalUnit || "months"),
      ...(latestDate ? { anchorDate: latestDate } : {}),
      dayWindow: 3,
      ...(suggestion.expectedEndDate ? { expectedEndDate: suggestion.expectedEndDate } : {}),
    },
    amountPolicy: {
      expectedCycleCents,
      behavior: suggestion.amountStability === "variable" ? "variable" : "fixed",
      toleranceCents: suggestion.amountStability === "variable"
        ? Math.max(500, Math.round(expectedCycleCents * 0.5))
        : Math.max(200, Math.round(expectedCycleCents * 0.15)),
    },
    anchors: reviewed.map((transaction) => decisionFor(
      transaction,
      "confirmed",
      acceptanceOrigin === "automatic_strong_match" ? "detected_auto_match" : "detected_acceptance",
      timestamp
    )),
    exclusions: [],
    priceReviewDismissals: [],
    provenance: "detected",
    createdAt: timestamp,
    updatedAt: timestamp,
  };
  const futureAssessment = approveFuture
    ? assessRenewalFutureMatchingSelection({ renewal, transactions: reviewed, relationship: record })
    : null;
  if (!futureAssessment?.eligible || !futureAssessment.basis) return record;
  return withFutureMatchingApproved({ ...record, mode: "confirmed_series" }, {
    renewal,
    startDate: latestDate || timestamp.slice(0, 10),
    openedBy: acceptanceOrigin === "automatic_strong_match" ? "detected_auto_match" : "user_approval",
    now: timestamp,
    basis: futureAssessment.basis,
  });
}
