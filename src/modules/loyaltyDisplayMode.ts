import { getDecisionRowWindowDays } from "../../shared/recordCurrentnessRuntime.js";

/**
 * How the points screens show values: as estimates, and labelled that way. They are never treated as
 * checked, and the signed catalog can switch them off.
 */
export function getLoyaltyDisplayMode(): "verified" | "manual-preview" {
  return getDecisionRowWindowDays("LOYALTY_PROGRAMS") === 0 ? "verified" : "manual-preview";
}
