import type { Renewal } from "../../types/index.js";

import { transactionAmountCents, transactionDate } from "./normalize.js";
import type { DetectedRenewalSuggestion, RenewalLedgerMatchResult, RenewalLedgerTransaction } from "./types.js";

function isTransaction(value: RenewalLedgerTransaction | undefined): value is RenewalLedgerTransaction {
  return Boolean(value);
}

export function selectRenewalLedgerMatches(result: RenewalLedgerMatchResult, renewalId: string) {
  const matches = result.byRenewalId.get(String(renewalId || "")) || [];
  return {
    linked: matches.filter((match) => match.state === "linked" && match.renewalId === renewalId),
    suggested: matches.filter((match) => match.state === "suggested" && (match.renewalId === renewalId || match.competingRenewalIds.includes(renewalId))),
    excluded: matches.filter((match) => match.state === "excluded" && match.renewalId === renewalId),
    estimated: matches.filter((match) => match.state === "estimated" && match.renewalId === renewalId),
  };
}

export function selectRenewalLedgerTracking(result: RenewalLedgerMatchResult, renewalId: string) {
  const groups = selectRenewalLedgerMatches(result, renewalId);
  const confirmed = groups.linked
    .map((match) => result.transactionsById.get(match.transactionId))
    .filter(isTransaction)
    .sort((left, right) => transactionDate(right).localeCompare(transactionDate(left)));
  return {
    status: confirmed.length > 0 ? "tracked" as const : groups.suggested.length > 0 ? "review" as const : "not_linked" as const,
    confirmedCount: confirmed.length,
    suggestedCount: groups.suggested.length,
    excludedCount: groups.excluded.length,
    lastConfirmed: confirmed[0] || null,
    confirmedTotalCents: confirmed.reduce((sum, transaction) => sum + transactionAmountCents(transaction), 0),
    priceReviewCount: groups.linked.filter((match) => match.priceReview).length,
  };
}

export function selectConfirmedSpendCoverage(
  renewal: Renewal,
  result: RenewalLedgerMatchResult,
  availableTransactions = [...result.transactionsById.values()]
) {
  const tracking = selectRenewalLedgerTracking(result, String(renewal.id || ""));
  const availableDates = availableTransactions.map(transactionDate).filter(Boolean).sort();
  const confirmedDates = selectRenewalLedgerMatches(result, String(renewal.id || ""))
    .linked
    .map((match) => result.transactionsById.get(match.transactionId))
    .filter(isTransaction)
    .map(transactionDate)
    .filter(Boolean)
    .sort();
  const earliestAvailableDate = availableDates[0] || "";
  const startedAt = String(renewal.startedAt || "").slice(0, 10);
  return {
    confirmedTotalCents: tracking.confirmedTotalCents,
    confirmedCount: tracking.confirmedCount,
    earliestConfirmedDate: confirmedDates[0] || "",
    earliestAvailableDate,
    coverageComplete: Boolean(startedAt && earliestAvailableDate && earliestAvailableDate <= startedAt),
  };
}

export function suggestionOverlapsRelationshipEvidence(
  suggestion: Pick<DetectedRenewalSuggestion, "transactionIds">,
  result: RenewalLedgerMatchResult
) {
  return suggestion.transactionIds.some((id) => {
    const match = result.byTransactionId.get(String(id));
    return match?.state === "linked" || match?.state === "excluded";
  });
}
