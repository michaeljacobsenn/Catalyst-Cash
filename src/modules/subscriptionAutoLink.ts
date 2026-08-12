import type { Renewal } from "../types/index.js";

import { normalizeMerchantName } from "../../shared/merchantIdentity.js";
import {
  renewalAllowsFutureMatching,
  renewalExpectedAmountCentsAt,
  renewalPaymentSourceId,
} from "./renewalLedgerLinks/futureMatching.js";
import { assessRenewalFutureMatchingSelection } from "./renewalLedgerLinks/futureMatchingReview.js";
import { matchRenewalLedgerTransactions } from "./renewalLedgerLinks/matcher.js";
import {
  transactionAmountCents,
  transactionDate,
  transactionId,
} from "./renewalLedgerLinks/normalize.js";
import type {
  DetectedRenewalSuggestion,
  RenewalLedgerLinkStoreV1,
  RenewalLedgerTransaction,
} from "./renewalLedgerLinks/types.js";

export interface DetectedSubscriptionAutoLinkPlan {
  candidate: DetectedRenewalSuggestion;
  renewal: Renewal;
  transactions: RenewalLedgerTransaction[];
}

function normalizedIntervalUnit(value: unknown) {
  const unit = String(value || "").trim().toLowerCase().replace(/[\s_-]+/g, "");
  if (unit.startsWith("day")) return "days";
  if (unit.startsWith("week") || unit === "biweekly") return "weeks";
  if (unit.startsWith("year") || unit === "annual" || unit === "annually") return "years";
  if (unit.startsWith("month") || unit === "quarterly") return "months";
  return unit;
}

function candidateHasExactSchedule(candidate: DetectedRenewalSuggestion, renewal: Renewal) {
  return Math.max(1, Number(candidate.interval) || 1) === Math.max(1, Number(renewal.interval) || 1)
    && normalizedIntervalUnit(candidate.intervalUnit) === normalizedIntervalUnit(renewal.intervalUnit);
}

function candidateHasExactAmounts(
  candidate: DetectedRenewalSuggestion,
  renewal: Renewal,
  transactions: RenewalLedgerTransaction[]
) {
  return transactions.every((transaction) => {
    const date = transactionDate(transaction);
    if (!date) return false;
    const expectedCents = renewalExpectedAmountCentsAt(renewal, date, candidate.cycleAmountCents);
    return expectedCents > 0 && transactionAmountCents(transaction) === expectedCents;
  });
}

/**
 * Promotes only a uniquely authoritative legacy expense match. Any missing,
 * mixed, stale, user-reviewed, or competing evidence stays in review.
 */
export function planDetectedSubscriptionAutoLinks({
  candidates = [],
  existingRenewals = [],
  transactions = [],
  relationshipStore = null,
}: {
  candidates?: DetectedRenewalSuggestion[];
  existingRenewals?: Renewal[];
  transactions?: RenewalLedgerTransaction[];
  relationshipStore?: RenewalLedgerLinkStoreV1 | null;
} = {}) {
  const plans = new Map<string, DetectedSubscriptionAutoLinkPlan>();
  if (!relationshipStore) return plans;

  const matches = matchRenewalLedgerTransactions({
    store: relationshipStore,
    renewals: existingRenewals,
    transactions,
  });
  const activeRenewalById = new Map(existingRenewals
    .filter((renewal) => renewal.id && renewalAllowsFutureMatching(renewal))
    .map((renewal) => [String(renewal.id), renewal]));
  const transactionById = new Map(transactions
    .map((transaction) => [transactionId(transaction), transaction] as const)
    .filter(([id]) => Boolean(id)));
  const provisional: DetectedSubscriptionAutoLinkPlan[] = [];

  for (const candidate of candidates) {
    if (
      candidate.matchTier !== "strong" ||
      candidate.evidenceLevel !== "confirmed_recurring" ||
      candidate.amountStability !== "stable" ||
      Math.max(candidate.occurrenceCount || 0, candidate.transactionIds?.length || 0) < 3
    ) continue;

    const ids = [...new Set((candidate.transactionIds || []).map(String).filter(Boolean))];
    const evidence = ids.map((id) => transactionById.get(id)).filter((row): row is RenewalLedgerTransaction => Boolean(row));
    if (ids.length < 3 || evidence.length !== ids.length) continue;

    const evidenceMatches = ids.map((id) => matches.byTransactionId.get(id));
    if (evidenceMatches.some((match) => (
      match?.state !== "suggested" ||
      !match.renewalId ||
      match.competingRenewalIds.length > 0 ||
      !match.reasons.includes("same_merchant") ||
      !match.reasons.includes("same_payment_source") ||
      !match.reasons.includes("cadence_match")
    ))) continue;

    const renewalIds = new Set(evidenceMatches.map((match) => String(match?.renewalId || "")));
    if (renewalIds.size !== 1) continue;
    const renewalId = [...renewalIds][0] || "";
    const renewal = activeRenewalById.get(renewalId);
    if (!renewal || relationshipStore.byRenewalId[renewalId]) continue;

    const renewalSourceId = renewalPaymentSourceId(renewal);
    const candidateSourceId = String(candidate.paymentSource?.id || candidate.chargedToId || "").trim();
    if (!renewalSourceId || candidateSourceId !== renewalSourceId) continue;
    if (normalizeMerchantName(candidate.name) !== normalizeMerchantName(renewal.name)) continue;
    if (!candidateHasExactSchedule(candidate, renewal)) continue;
    if (!candidateHasExactAmounts(candidate, renewal, evidence)) continue;

    const assessment = assessRenewalFutureMatchingSelection({ renewal, transactions: evidence });
    if (!assessment.eligible || !assessment.basis) continue;
    provisional.push({ candidate, renewal, transactions: evidence });
  }

  const planCountByRenewalId = new Map<string, number>();
  for (const plan of provisional) {
    const renewalId = String(plan.renewal.id || "");
    planCountByRenewalId.set(renewalId, (planCountByRenewalId.get(renewalId) || 0) + 1);
  }
  for (const plan of provisional) {
    if (planCountByRenewalId.get(String(plan.renewal.id || "")) === 1) plans.set(plan.candidate.id, plan);
  }
  return plans;
}
