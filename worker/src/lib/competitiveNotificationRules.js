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
    "A tracked card benefit credit is expiring soon. Open Catalyst Cash to use it before the reset.",
    "#E0A84D",
    { daysBefore: 21 }
  ),
  trackedOfferExpiry: portfolioRule(
    6105,
    "Tracked Offer Expiring",
    "A tracked card offer still has value left. Open Catalyst Cash to review it before it expires.",
    "#2ECC71",
    { daysBefore: 21 }
  ),
  missedRewardsWeekly: portfolioRule(
    6106,
    "Rewards Left on the Table",
    "Recent spending may have missed better card rewards. Open Catalyst Cash to tune next week's card choices.",
    "#7B69D8",
    { maxPerWeek: 1, minAmountCents: 200 }
  ),
  trialValueSummary: portfolioRule(
    6109,
    "Your Trial Results",
    "Your trial found value so far. Open Catalyst Cash to review your 7-day results.",
    "#7B69D8",
    { enabled: true, maxPerWeek: 1 }
  ),
});
