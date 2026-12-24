import { getDecisionRowWindowDays } from "../../shared/recordCurrentnessRuntime.js";

/**
 * Whether an offer reviewed on this UTC day is still inside its section's window. The signed catalog
 * may shorten the window or switch the section off (0), never lengthen it.
 */
export function isOfferReviewCurrent(section, reviewedDayMs, referenceDate, maximumDays) {
  const referenceDay = Date.UTC(referenceDate.getUTCFullYear(), referenceDate.getUTCMonth(), referenceDate.getUTCDate());
  const ageDays = Math.floor((referenceDay - reviewedDayMs) / (24 * 60 * 60 * 1000));
  const windowDays = Math.min(maximumDays, getDecisionRowWindowDays(section) ?? maximumDays);
  return windowDays > 0 && ageDays >= 0 && ageDays <= windowDays;
}
