import type { RenewalLedgerMatchReason, RenewalLedgerTransactionMatch } from "../../renewalLedgerLinks/types.js";
import type { DetectedRenewalSuggestion } from "../../renewalLedgerLinks/types.js";
import type { TransactionRecord } from "./types.js";
import { normalizeMerchantName } from "../../../../shared/merchantIdentity.js";

export function expenseLinkReasonText(reasons: RenewalLedgerMatchReason[]) {
  const evidence = new Set(reasons);
  if (evidence.has("competing_expense")) return "More than one expense matches. Choose the right one.";
  if (evidence.has("pending")) return "Pending charges can be linked after they post.";
  if (evidence.has("explicitly_excluded")) return "You excluded this charge from recurring spending.";
  if (evidence.has("payment_source_changed")) {
    return evidence.has("same_merchant") && evidence.has("cadence_match")
      ? "Merchant and billing timing match, but the payment source changed."
      : "The payment source changed. Review before linking.";
  }
  if (evidence.has("amount_changed")) {
    return evidence.has("same_merchant") && evidence.has("cadence_match")
      ? "Merchant and billing timing match, but the amount changed."
      : "The amount changed. Review before linking.";
  }
  if (evidence.has("same_merchant") && evidence.has("same_payment_source") && evidence.has("cadence_match")) {
    return "Same merchant, payment source, and billing date.";
  }
  if (evidence.has("same_merchant") && evidence.has("cadence_match")) return "Same merchant and expected billing date.";
  if (evidence.has("same_merchant") && evidence.has("same_payment_source")) return "Same merchant and payment source.";
  if (evidence.has("same_merchant")) return "Same merchant. Review the source and billing date.";
  if (evidence.has("legacy_fuzzy_estimate")) return "Possible merchant match. Verify it before linking.";
  if (evidence.has("explicitly_confirmed")) return "You linked this charge.";
  return "Review this charge before linking it.";
}

export type ExpenseLinkStatusTone = "linked" | "suggested" | "warning" | "neutral";

export interface ExpenseLinkStatusPresentation {
  label: string;
  detail: string;
  tone: ExpenseLinkStatusTone;
}

interface ExpenseLinkStatusInput {
  match: RenewalLedgerTransactionMatch | null;
  currentRenewalId: string | null;
  currentRenewalName?: string | null;
  selectedRenewalId: string | null;
  selectedRenewalName?: string | null;
  suggestedRenewalName?: string | null;
}

export function getExpenseLinkStatusPresentation({
  match,
  currentRenewalId,
  currentRenewalName,
  selectedRenewalId,
  selectedRenewalName,
  suggestedRenewalName,
}: ExpenseLinkStatusInput): ExpenseLinkStatusPresentation {
  if (selectedRenewalId !== currentRenewalId) {
    if (!selectedRenewalId) {
      return { label: "Will unlink", detail: "This charge will stop counting toward the expense after you save.", tone: "warning" };
    }
    if (currentRenewalId) {
      return { label: `Will move to ${selectedRenewalName || "another expense"}`, detail: "The current expense will keep its other linked charges.", tone: "warning" };
    }
    return { label: `Will link to ${selectedRenewalName || "this expense"}`, detail: "This posted charge will count toward tracked spending after you save.", tone: "linked" };
  }

  if (currentRenewalId) {
    return {
      label: `Linked to ${currentRenewalName || "recurring expense"}`,
      detail: "This posted charge counts toward tracked spending.",
      tone: "linked",
    };
  }

  if (match?.state === "excluded") {
    return { label: "Excluded", detail: expenseLinkReasonText(match.reasons), tone: "neutral" };
  }
  if (match?.state === "estimated") {
    return { label: "Possible match", detail: expenseLinkReasonText(match.reasons), tone: "warning" };
  }
  if (match?.state === "suggested") {
    return {
      label: suggestedRenewalName ? `Suggested: ${suggestedRenewalName}` : "Suggested match",
      detail: expenseLinkReasonText(match.reasons),
      tone: match.reasons.includes("competing_expense") || match.reasons.includes("payment_source_changed") ? "warning" : "suggested",
    };
  }
  return {
    label: "Not linked",
    detail: "No deterministic match found. Choose an expense or create one.",
    tone: "neutral",
  };
}

export function buildSingleTransactionEvidenceSeed(transaction: TransactionRecord): DetectedRenewalSuggestion {
  const id = String(transaction.id || "");
  const name = String(transaction.merchantName || transaction.description || transaction.name || "Recurring expense").trim();
  const cycleAmountCents = Math.max(1, Math.round(Math.abs(Number(transaction.amount) || 0) * 100));
  const paymentSourceId = String(transaction.linkedCardId || transaction.linkedBankAccountId || transaction.accountId || "");
  const paymentSourceType = transaction.linkedCardId ? "card" : transaction.linkedBankAccountId ? "bank" : "account";
  const paymentSourceLabel = String(transaction.accountName || transaction.institution || "Ledger source");
  const merchantKey = normalizeMerchantName(name) || name.toLowerCase();
  return {
    id: `ledger-${id}`,
    dismissalKey: `ledger-${id}`,
    name,
    merchantKey,
    merchantEntityId: transaction.merchantId || null,
    transactionIds: [id],
    occurrenceCount: 1,
    evidenceLevel: "manual_review",
    amountStability: "unknown",
    cycleAmountCents,
    monthlyAmountCents: cycleAmountCents,
    annualAmountCents: cycleAmountCents * 12,
    amount: cycleAmountCents / 100,
    interval: 1,
    intervalUnit: "months",
    cadence: "monthly",
    nextDue: "",
    lastSeenAt: transaction.date,
    txDate: transaction.date,
    paymentSource: { id: paymentSourceId, type: paymentSourceType, label: paymentSourceLabel },
    chargedTo: paymentSourceLabel,
    chargedToId: paymentSourceId,
    chargedToType: paymentSourceType,
    seriesId: `ledger-${id}`,
    laneId: `ledger-${id}`,
    matchTier: "possible",
    category: transaction.category || "subs",
    source: "Created from a reviewed Ledger charge",
    frequency: "monthly",
  };
}
