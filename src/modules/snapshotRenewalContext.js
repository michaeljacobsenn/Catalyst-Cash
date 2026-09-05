// snapshotRenewalContext — merges the tracked recurring items and rolls them
// forward to the day a snapshot describes.
//
// Extracted from buildSnapshotMessage.js, which consumed the rollover rule but
// owned neither it nor the filter that follows it. The snapshot date stays with
// the caller: this helper takes the day as an argument rather than deciding it,
// so its responsibility is exactly one thing — turning two tracked lists into
// the obligations that are live on that day.

import { rolloverRenewalForToday } from "./renewalSchedule";

// Renewals and card annual fees are the same kind of obligation to a snapshot,
// so they are merged, rolled forward to the given day, and reduced to the ones
// still live: cancelled, archived, and expired items are not obligations. The
// flatMap both concatenates and tolerates a missing or non-array list.
export function buildSnapshotRecurringItems(snapshotDate, renewals, cardAnnualFees) {
  return [renewals, cardAnnualFees]
    .flatMap((items) => Array.isArray(items) ? items : [])
    .map((item) => rolloverRenewalForToday(item, snapshotDate).renewal)
    .filter((item) => item && !item.isCancelled && !item.archivedAt && !item.isExpired);
}
