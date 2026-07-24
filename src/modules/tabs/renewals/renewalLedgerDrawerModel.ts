import { describeFutureMatchingStatus } from "../../renewalLedgerLinks/futureMatching.js";
import type { FutureMatchingStatus } from "../../renewalLedgerLinks/futureMatching.js";
import type { Renewal } from "../../../types/index.js";
import type { RenewalLedgerLinkRecord } from "../../renewalLedgerLinks/types.js";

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
  return `${count} ${noun}${count === 1 ? "" : "s"}`;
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
    newLinkCount > 0 ? `${plural(newLinkCount, "entry")} will be linked` : "",
    reassignedCount > 0 ? `${plural(reassignedCount, "entry")} will move here` : "",
    removedCount > 0 ? `${plural(removedCount, "entry")} will be unlinked` : "",
    trackingChange === "enable" ? "future matching charges will link automatically" : "",
    trackingChange === "disable" ? "future charges will wait for your review" : "",
  ].filter(Boolean);
}

export function drawerSaveLabel({
  newLinkCount,
  reassignedCount,
  removedCount,
  trackingChange,
  hadError,
}: {
  newLinkCount: number;
  reassignedCount: number;
  removedCount: number;
  trackingChange: DrawerTrackingChange;
  hadError: boolean;
}) {
  if (hadError) return "Try saving again";
  const totalLinked = newLinkCount + reassignedCount;
  if (trackingChange === "enable") {
    return totalLinked > 0
      ? `Link ${plural(totalLinked, "charge")} & turn on tracking`
      : "Turn on tracking";
  }
  if (trackingChange === "disable") {
    return totalLinked > 0 || removedCount > 0 ? "Save & turn off tracking" : "Turn off tracking";
  }
  return "Save changes";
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
