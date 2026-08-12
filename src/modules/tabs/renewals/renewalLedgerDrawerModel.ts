import { describeFutureMatchingStatus, hasOpenFutureMatchingPeriod } from "../../renewalLedgerLinks/futureMatching.js";
import type { FutureMatchingStatus } from "../../renewalLedgerLinks/futureMatching.js";
import { assessRenewalFutureMatchingSelection } from "../../renewalLedgerLinks/futureMatchingReview.js";
import type { FutureMatchingReviewReason } from "../../renewalLedgerLinks/futureMatchingReview.js";
import type { Renewal } from "../../../types/index.js";
import type { RenewalLedgerLinkRecord, RenewalLedgerTransaction } from "../../renewalLedgerLinks/types.js";

export type DrawerTrackingChange = "enable" | "disable" | null;

export function initialFutureMatchingChecked(record: RenewalLedgerLinkRecord | undefined | null) {
  if (!record) return true;
  if (record.futureMatching) return record.futureMatching.state === "on";
  return record.mode === "confirmed_series" && record.futureMatchingApproved;
}

/**
 * What saving will do to the tracking rule. A missing record counts as
 * tracking-off, so a new relationship saved with the default-on toggle still
 * reads as "turn on tracking" even though the toggle was never touched.
 */
export function drawerTrackingIntent(
  record: RenewalLedgerLinkRecord | undefined | null,
  checked: boolean
): DrawerTrackingChange {
  const currentlyOn = record ? initialFutureMatchingChecked(record) : false;
  if (checked && !currentlyOn) return "enable";
  if (!checked && currentlyOn) return "disable";
  return null;
}

/** Whether the toggle differs from what the drawer opened with. */
export function drawerToggleDirty(
  record: RenewalLedgerLinkRecord | undefined | null,
  checked: boolean
) {
  return checked !== initialFutureMatchingChecked(record);
}

function plural(count: number, noun: string) {
  const label = count === 1 ? noun : noun.endsWith("y") ? `${noun.slice(0, -1)}ies` : `${noun}s`;
  return `${count} ${label}`;
}

export function drawerChangeParts({
  newLinkCount,
  reassignedCount,
  removedCount,
  trackingChange,
}: {
  newLinkCount: number;
  reassignedCount: number;
  removedCount: number;
  trackingChange: DrawerTrackingChange;
}) {
  return [
    newLinkCount > 0 ? `${plural(newLinkCount, "Entry")} will be linked` : "",
    reassignedCount > 0 ? `${plural(reassignedCount, "Entry")} will move here` : "",
    removedCount > 0 ? `${plural(removedCount, "Entry")} will be unlinked` : "",
    trackingChange === "enable" ? "Future matching charges will link automatically" : "",
    trackingChange === "disable" ? "Future charges will wait for your review" : "",
  ].filter(Boolean);
}

const FUTURE_APPROVAL_WARNINGS: Record<FutureMatchingReviewReason, string> = {
  missing_evidence: "Choose a posted charge before turning on automatic matching. Exact links can still be saved.",
  inactive_expense: "Automatic matching stays off while this expense is inactive. Exact links can still be saved.",
  one_time_expense: "Automatic matching is unavailable for one-time expenses. Exact links can still be saved.",
  ineligible_evidence: "Automatic matching needs a posted debit or outgoing transfer. Exact links can still be saved.",
  merchant_mismatch: "Automatic matching needs one stable merchant. Save the exact links now, or narrow the selection.",
  missing_payment_source: "Automatic matching needs a payment source. Save the exact links now, then add one to this expense.",
  payment_source_mismatch: "Automatic matching needs the expense and selected charges to use the same payment source. Exact links can still be saved.",
  cadence_unavailable: "Automatic matching needs a valid recurring schedule. Exact links can still be saved.",
  amount_outlier: "Automatic matching needs charges within the tracked price range. Save the exact links now, or narrow the selection.",
};

export function drawerFutureApprovalWarning(reason: FutureMatchingReviewReason) {
  return FUTURE_APPROVAL_WARNINGS[reason];
}

export function drawerFutureApprovalState({
  checked,
  record,
  renewal,
  ruleNeedsReview,
  selectedTransactions,
  selectedTransactionCount,
}: {
  checked: boolean;
  record: RenewalLedgerLinkRecord | undefined | null;
  renewal: Renewal;
  ruleNeedsReview: boolean;
  selectedTransactions: RenewalLedgerTransaction[];
  selectedTransactionCount: number;
}) {
  const approvalNeeded = checked && (!record || !hasOpenFutureMatchingPeriod(record) || ruleNeedsReview);
  const selectionComplete = selectedTransactions.length === selectedTransactionCount;
  const assessment = approvalNeeded && selectionComplete
    ? assessRenewalFutureMatchingSelection({
        renewal,
        transactions: selectedTransactions,
        relationship: record || null,
      })
    : null;
  const warning = approvalNeeded && !selectionComplete
    ? drawerFutureApprovalWarning("missing_evidence")
    : assessment && !assessment.eligible && assessment.reason && (Boolean(record) || selectedTransactions.length > 0)
      ? drawerFutureApprovalWarning(assessment.reason)
      : null;
  return { warning, approveFutureMatching: checked && !warning };
}

export function drawerSaveLabel({
  newLinkCount,
  reassignedCount,
  removedCount,
  trackingChange,
  hadError,
  automaticMatchingBlocked = false,
}: {
  newLinkCount: number;
  reassignedCount: number;
  removedCount: number;
  trackingChange: DrawerTrackingChange;
  hadError: boolean;
  automaticMatchingBlocked?: boolean;
}) {
  if (hadError) return "Try Saving Again";
  if (automaticMatchingBlocked) return "Save Exact Links";
  const totalLinked = newLinkCount + reassignedCount;
  if (trackingChange === "enable") {
    return totalLinked > 0
      ? `Link ${plural(totalLinked, "Charge")} & Turn On Tracking`
      : "Turn On Tracking";
  }
  if (trackingChange === "disable") {
    return totalLinked > 0 || removedCount > 0 ? "Save & Turn Off Tracking" : "Turn Off Tracking";
  }
  return "Save Changes";
}

export function drawerFutureMatchingStatus({
  record,
  renewal,
  storeHealthy,
  today = new Date().toISOString().slice(0, 10),
}: {
  record: RenewalLedgerLinkRecord | undefined | null;
  renewal: Renewal;
  storeHealthy: boolean;
  today?: string;
}): { status: FutureMatchingStatus; scheduledStartDate?: string } {
  return describeFutureMatchingStatus({ record: record || null, renewal, today, storeHealthy });
}
