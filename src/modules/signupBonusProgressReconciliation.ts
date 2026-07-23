import {
  addDaysToSignupBonusDate,
  getSignupBonusTransactionMerchantKey,
  normalizeSignupBonusEvidenceDate,
  refundMatchesSignupBonusManualEvidence,
  transactionMatchesSignupBonusManualEvidence,
} from "./signupBonusEvidence.js";
import type {
  SignupBonusManualSpendEvidence,
  SignupBonusManualSpendReconciliation,
  SignupBonusTransaction,
} from "./signupBonusTypes.js";

type TransactionEligibility =
  | { status: "eligible"; reason: "purchase"; amount: number }
  | { status: "ineligible"; reason: string; amount: number }
  | { status: "unknown"; reason: string; amount: number };

interface ReconciliationContext {
  transactions: SignupBonusTransaction[];
  startDate: string | null;
  endDate: string | null;
  referenceDateKey: string;
  matchesCard: (transaction: SignupBonusTransaction) => boolean;
  classify: (transaction: SignupBonusTransaction) => TransactionEligibility;
}

export interface SignupBonusLiveProgress {
  trackedSpend: number;
  matchedTransactionCount: number;
  earliestDate: string | null;
  latestEligibleTransactionDate: string | null;
  unknownTransactionCount: number;
  refundAmount: number;
  latestRefundDate: string | null;
  postWindowRefundAmount: number;
  transactionDataAvailable: boolean;
}

export function aggregateSignupBonusTransactions({
  transactions,
  startDate,
  endDate,
  referenceDateKey,
  matchesCard,
  classify,
}: ReconciliationContext): SignupBonusLiveProgress {
  const relevantTransactions = transactions.flatMap((transaction) => {
    if (!matchesCard(transaction)) return [];
    const date = normalizeSignupBonusEvidenceDate(transaction.date);
    return date && date <= referenceDateKey ? [{ transaction, date, classification: classify(transaction) }] : [];
  });
  const eligiblePurchaseSignatures = new Set(relevantTransactions.flatMap(({ transaction, date, classification }) => {
    if ((startDate && date < startDate) || (endDate && date > endDate) || classification.status !== "eligible") return [];
    const merchantKey = getSignupBonusTransactionMerchantKey(transaction);
    return merchantKey ? [`${merchantKey}:${Math.round(classification.amount * 100)}`] : [];
  }));
  const postWindowRefundCutoff = endDate ? addDaysToSignupBonusDate(endDate, 90) : null;

  return relevantTransactions.reduce<SignupBonusLiveProgress>((state, { transaction, date, classification }) => {
    if (startDate && date < startDate) return state;
    const insideWindow = !endDate || date <= endDate;
    const merchantKey = getSignupBonusTransactionMerchantKey(transaction);
    const refundSignature = `${merchantKey}:${Math.round(classification.amount * 100)}`;
    const boundedPostWindowRefund = classification.status === "ineligible" &&
      classification.reason === "refund" &&
      Boolean(endDate && postWindowRefundCutoff && date > endDate && date <= postWindowRefundCutoff) &&
      Boolean(merchantKey && eligiblePurchaseSignatures.has(refundSignature));
    if (!insideWindow && !boundedPostWindowRefund) return state;
    if (classification.status === "unknown") {
      return { ...state, unknownTransactionCount: state.unknownTransactionCount + 1 };
    }
    if (classification.status === "ineligible" && classification.reason !== "refund") return state;

    const isEligible = classification.status === "eligible";
    const signedAmount = classification.reason === "refund" ? -classification.amount : classification.amount;
    return {
      ...state,
      trackedSpend: state.trackedSpend + signedAmount,
      matchedTransactionCount: state.matchedTransactionCount + (isEligible ? 1 : 0),
      earliestDate: isEligible && (!state.earliestDate || date < state.earliestDate) ? date : state.earliestDate,
      latestEligibleTransactionDate:
        isEligible && (!state.latestEligibleTransactionDate || date > state.latestEligibleTransactionDate)
          ? date
          : state.latestEligibleTransactionDate,
      refundAmount: state.refundAmount + (classification.reason === "refund" ? classification.amount : 0),
      latestRefundDate:
        classification.reason === "refund" && (!state.latestRefundDate || date > state.latestRefundDate)
          ? date
          : state.latestRefundDate,
      postWindowRefundAmount: state.postWindowRefundAmount + (boundedPostWindowRefund ? classification.amount : 0),
    };
  }, {
    trackedSpend: 0,
    matchedTransactionCount: 0,
    earliestDate: null,
    latestEligibleTransactionDate: null,
    unknownTransactionCount: 0,
    refundAmount: 0,
    latestRefundDate: null,
    postWindowRefundAmount: 0,
    transactionDataAvailable: relevantTransactions.length > 0,
  });
}

export function reconcileSignupBonusManualSpend({
  transactions,
  startDate,
  endDate,
  referenceDateKey,
  matchesCard,
  classify,
  recordedManualSpent,
  evidence,
  useCachedTrackedSpend,
  cachedUpdatedAt,
}: ReconciliationContext & {
  recordedManualSpent: number;
  evidence: SignupBonusManualSpendEvidence | null;
  useCachedTrackedSpend: boolean;
  cachedUpdatedAt: string | null;
}): { manualSpent: number; reconciliation: SignupBonusManualSpendReconciliation } {
  if (recordedManualSpent <= 0) return { manualSpent: 0, reconciliation: "not_needed" };
  if (!evidence || evidence.recordedAt > referenceDateKey) return { manualSpent: 0, reconciliation: "unverified" };

  const evidenceMatchedLive = transactions.some((transaction) => {
    if (!matchesCard(transaction) || classify(transaction).status !== "eligible") return false;
    const date = normalizeSignupBonusEvidenceDate(transaction.date);
    return Boolean(date && date <= referenceDateKey && (!startDate || date >= startDate) && (!endDate || date <= endDate)) &&
      transactionMatchesSignupBonusManualEvidence(transaction, evidence);
  });
  const postWindowRefundCutoff = endDate ? addDaysToSignupBonusDate(endDate, 90) : null;
  const evidenceRefunded = transactions.some((transaction) => {
    if (!matchesCard(transaction)) return false;
    const date = normalizeSignupBonusEvidenceDate(transaction.date);
    if (!date || date > referenceDateKey || (postWindowRefundCutoff && date > postWindowRefundCutoff)) return false;
    const classification = classify(transaction);
    return classification.status === "ineligible" &&
      classification.reason === "refund" &&
      refundMatchesSignupBonusManualEvidence(transaction, evidence);
  });
  const cachedDate = normalizeSignupBonusEvidenceDate(String(cachedUpdatedAt || "").slice(0, 10));
  const cacheCouldContainManualSpend = Boolean(useCachedTrackedSpend && cachedDate && cachedDate >= evidence.transactionDate);
  const reconciliation: SignupBonusManualSpendReconciliation = evidenceRefunded
    ? "refunded"
    : evidenceMatchedLive
      ? "matched_live"
      : cacheCouldContainManualSpend
        ? "cached_overlap_unknown"
        : "counted";
  return { manualSpent: reconciliation === "counted" ? recordedManualSpent : 0, reconciliation };
}
