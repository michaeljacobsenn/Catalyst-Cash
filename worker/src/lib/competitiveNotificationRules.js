const portfolioRule = (id, title, body, iconColor, extra = {}) => ({
  enabled: false,
  id,
  title,
  body,
  route: "portfolio",
  iconColor,
  minDelayMinutes: 5,
  minQuietHours: 24,
  maxPerDay: 1,
  maxPerWeek: 5,
  ...extra,
});

export const COMPETITIVE_NOTIFICATION_RULES = Object.freeze({
  benefitCreditExpiry: portfolioRule(
    6104,
    "Card Credit Expiring",
    "Review Rewards before the reset so an already-paid-for benefit does not go unused.",
    "#E0A84D",
    { daysBefore: 21 }
  ),
  trackedOfferExpiry: portfolioRule(
    6105,
    "Tracked Offer Expiring",
    "Review Rewards before the deadline so the remaining offer value does not get left behind.",
    "#2ECC71",
    { daysBefore: 21 }
  ),
  missedRewardsWeekly: portfolioRule(
    6106,
    "Rewards Left on the Table",
    "Recent card choices are worth reviewing. Open the Ledger decisions to improve the next purchase.",
    "#7B69D8",
    { maxPerWeek: 1, minAmountCents: 200 }
  ),
  trialValueSummary: portfolioRule(
    6109,
    "Your Trial Results",
    "Your 7-day trial has a result to review. Open the summary to see what contributed.",
    "#7B69D8",
    { enabled: true, maxPerWeek: 1 }
  ),
});
