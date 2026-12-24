import { isCheckFresh } from "../../shared/catalogRowFreshness.js";
import { getDecisionRowCheck, getDecisionRowWindowDays } from "../../shared/recordCurrentnessRuntime.js";

/**
 * Whether an offer is still inside its section's window. Once a daily catalog is in use, only the
 * offer's own signed check counts, to the minute. Before that, the reviewed UTC day decides.
 */
export function isOfferReviewCurrent(section, rowId, reviewedDayMs, referenceDate, maximumDays) {
  const servedDays = getDecisionRowWindowDays(section);
  if (servedDays !== undefined) return isCheckFresh(section, getDecisionRowCheck(section, rowId), referenceDate, servedDays);
  const referenceDay = Date.UTC(referenceDate.getUTCFullYear(), referenceDate.getUTCMonth(), referenceDate.getUTCDate());
  const ageDays = Math.floor((referenceDay - reviewedDayMs) / (24 * 60 * 60 * 1000));
  return ageDays >= 0 && ageDays <= maximumDays;
}
