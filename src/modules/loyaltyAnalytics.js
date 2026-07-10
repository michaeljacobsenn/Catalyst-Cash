import { trackInteraction } from "./funnelAnalytics.js";

export function trackLoyaltyProgramAdded(context = {}) {
  return trackInteraction("loyalty_program_added", context);
}

export function trackLoyaltyBalanceUpdated(context = {}) {
  return trackInteraction("loyalty_balance_updated", context);
}
