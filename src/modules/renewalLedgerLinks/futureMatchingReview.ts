import type { Renewal } from "../../types/index.js";

import {
  renewalAllowsFutureMatching,
  renewalExpectedAmountCentsAt,
  renewalPaymentSourceId,
} from "./futureMatching.js";
import {
  isConfirmedSpendEligible,
  transactionAmountCents,
  transactionDate,
  transactionMerchantEntityId,
  transactionMerchantKey,
  transactionPaymentSourceId,
} from "./normalize.js";
import type {
  FutureMatchingBasis,
  RenewalLedgerLinkRecord,
  RenewalLedgerTransaction,
} from "./types.js";

export type FutureMatchingReviewReason =
  | "missing_evidence"
  | "inactive_expense"
  | "one_time_expense"
  | "ineligible_evidence"
  | "merchant_mismatch"
  | "missing_payment_source"
  | "payment_source_mismatch"
  | "cadence_unavailable"
  | "amount_outlier";

export interface FutureMatchingSelectionAssessment {
  eligible: boolean;
  reason: FutureMatchingReviewReason | null;
  message: string;
  basis: FutureMatchingBasis | null;
}

const REVIEW_MESSAGES: Record<FutureMatchingReviewReason, string> = {
  missing_evidence: "Select at least one posted charge to review before turning on automatic matching.",
  inactive_expense: "Future matching stays off while this expense is paused, cancelled, archived, or expired.",
  one_time_expense: "One-time expenses cannot automatically match future charges.",
  ineligible_evidence: "Only posted debits or outgoing transfers can approve future matching.",
  merchant_mismatch: "The selected charges do not share one stable merchant identity. Link them exactly or narrow the selection.",
  missing_payment_source: "A stable payment source is required before future charges can link automatically.",
  payment_source_mismatch: "The selected charges and this expense do not share one payment source. Update the expense or narrow the selection.",
  cadence_unavailable: "A valid recurring schedule is required before future charges can link automatically.",
  amount_outlier: "The selected amount is outside the reviewed range. Link it exactly and review the tracked price first.",
};

export function futureMatchingReviewMessage(reason: FutureMatchingReviewReason) {
  return REVIEW_MESSAGES[reason];
}

function fail(reason: FutureMatchingReviewReason): FutureMatchingSelectionAssessment {
  return { eligible: false, reason, message: futureMatchingReviewMessage(reason), basis: null };
}

function intervalUnit(renewal: Renewal) {
  return String(renewal.intervalUnit || "").trim().toLowerCase();
}

function isOneTimeRenewal(renewal: Renewal) {
  return intervalUnit(renewal).replace(/[\s_-]+/g, "").startsWith("onetime") || Number(renewal.interval) <= 0;
}

function commonNonEmptyValue(values: string[]) {
  if (values.length === 0 || values.some((value) => !value)) return "";
  const distinct = new Set(values);
  return distinct.size === 1 ? values[0] || "" : "";
}

function expectedCycleCents(renewal: Renewal, transactions: RenewalLedgerTransaction[]) {
  const configured = Math.round(Number(renewal.amount) * 100);
  if (Number.isFinite(configured) && configured > 0) return configured;
  const amounts = transactions.map(transactionAmountCents).filter((amount) => amount > 0).sort((a, b) => a - b);
  return amounts[Math.floor(amounts.length / 2)] || 0;
}

function amountToleranceCents(behavior: "fixed" | "variable", expectedCents: number) {
  return behavior === "variable"
    ? Math.max(500, Math.round(expectedCents * 0.5))
    : Math.max(200, Math.round(expectedCents * 0.15));
}

export function assessRenewalFutureMatchingSelection({
  renewal,
  transactions,
  relationship = null,
}: {
  renewal: Renewal;
  transactions: RenewalLedgerTransaction[];
  relationship?: RenewalLedgerLinkRecord | null;
}): FutureMatchingSelectionAssessment {
  if (isOneTimeRenewal(renewal)) return fail("one_time_expense");
  if (!renewalAllowsFutureMatching(renewal)) return fail("inactive_expense");
  if (transactions.length === 0) return fail("missing_evidence");
  if (transactions.some((transaction) => !isConfirmedSpendEligible(transaction))) return fail("ineligible_evidence");

  const merchantEntityId = commonNonEmptyValue(transactions.map(transactionMerchantEntityId));
  const merchantKey = commonNonEmptyValue(transactions.map(transactionMerchantKey));
  if (!merchantEntityId && !merchantKey) return fail("merchant_mismatch");

  const paymentSourceIds = transactions.map(transactionPaymentSourceId);
  if (paymentSourceIds.some((sourceId) => !sourceId)) return fail("missing_payment_source");
  const distinctSourceIds = new Set(paymentSourceIds);
  if (distinctSourceIds.size !== 1) return fail("payment_source_mismatch");
  const paymentSourceId = paymentSourceIds[0] || "";
  const configuredSourceId = renewalPaymentSourceId(renewal);
  if (configuredSourceId && configuredSourceId !== paymentSourceId) return fail("payment_source_mismatch");

  const interval = Math.round(Number(renewal.interval));
  const unit = intervalUnit(renewal);
  if (!Number.isFinite(interval) || interval <= 0 || !unit) return fail("cadence_unavailable");

  const expectedCents = expectedCycleCents(renewal, transactions);
  if (expectedCents <= 0) return fail("amount_outlier");
  const behavior = relationship?.amountPolicy.behavior === "variable" ? "variable" : "fixed";
  const toleranceCents = amountToleranceCents(behavior, expectedCents);
  const amountOutsideReview = transactions.some((transaction) => {
    const expectedAtDate = renewalExpectedAmountCentsAt(
      renewal,
      transactionDate(transaction),
      expectedCents
    );
    const toleranceAtDate = amountToleranceCents(behavior, Math.max(1, expectedAtDate));
    return Math.abs(transactionAmountCents(transaction) - expectedAtDate) > toleranceAtDate;
  });
  if (amountOutsideReview) return fail("amount_outlier");

  const anchorDate = transactions.map(transactionDate).filter(Boolean).sort().at(-1);
  if (!anchorDate) return fail("cadence_unavailable");
  const basis: FutureMatchingBasis = {
    paymentSourceId,
    merchantKeys: merchantEntityId ? [] : [merchantKey],
    merchantEntityIds: merchantEntityId ? [merchantEntityId] : [],
    cadence: {
      interval,
      intervalUnit: unit,
      anchorDate,
      dayWindow: Math.min(14, Math.max(0, relationship?.cadence.dayWindow ?? 3)),
      ...(relationship?.cadence.expectedEndDate ? { expectedEndDate: relationship.cadence.expectedEndDate } : {}),
    },
    amountPolicy: { expectedCycleCents: expectedCents, behavior, toleranceCents },
  };
  return { eligible: true, reason: null, message: "", basis };
}
