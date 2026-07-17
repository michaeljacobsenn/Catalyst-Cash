import type { RenewalLedgerMatchReason } from "../../renewalLedgerLinks/types.js";
import type { DetectedRenewalSuggestion } from "../../renewalLedgerLinks/types.js";
import type { TransactionRecord } from "./types.js";
import { normalizeMerchantName } from "../../../../shared/merchantIdentity.js";

const REASON_LABELS: Partial<Record<RenewalLedgerMatchReason, string>> = {
  same_merchant: "Same merchant",
  same_payment_source: "Same payment source",
  cadence_match: "Expected billing date",
  amount_changed: "Amount changed",
  payment_source_changed: "Payment source changed",
  competing_expense: "More than one expense matches",
  pending: "Pending charges cannot be linked",
  explicitly_excluded: "You excluded this charge",
  explicitly_confirmed: "You linked this charge",
};

export function expenseLinkReasonText(reasons: RenewalLedgerMatchReason[]) {
  return reasons.map((reason) => REASON_LABELS[reason]).filter(Boolean).slice(0, 3).join(" · ");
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
