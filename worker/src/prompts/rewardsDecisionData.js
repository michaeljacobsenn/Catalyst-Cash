import { sanitizeUntrustedFinancialText } from "../../../shared/untrustedFinancialData.js";

const REWARD_PROMPT_STATUS_PATTERN = /^[a-z][a-z0-9_-]{0,39}$/;
const REWARD_PROMPT_TERMS_PATTERN = /(?:[$€£¥₹₩]\s*\d|\b\d+(?:[.,]\d+)?\s*%|\b(?:minimum|min)\s+spend\b|\bspend\s+\d[\d,.]*\s+(?:and\s+)?(?:get|earn|receive)\b|\b\d[\d,.]*\s+(?:points?|miles?)\b)/i;
const REWARD_PROMPT_TIMESTAMP_PATTERN = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?(?:Z|[+-]\d{2}:\d{2})$/;
const REWARD_PROMPT_VALUE_CEILING = 1_000_000_000;

function sanitizeRewardPromptLabel(value, fallback, maxLength = 160) {
  return sanitizeUntrustedFinancialText(value, { fallback, maxLength }).replace(/[\r\n]+/g, " ");
}

function sanitizeRewardTrackingLabel(value, fallback, maxLength = 160) {
  const label = sanitizeRewardPromptLabel(value, fallback, maxLength);
  return REWARD_PROMPT_TERMS_PATTERN.test(label) ? fallback : label;
}

function normalizeRewardPromptToken(value, fallback = "tracking") {
  const normalized = String(value || "").trim().toLowerCase();
  return REWARD_PROMPT_STATUS_PATTERN.test(normalized) ? normalized : fallback;
}

function normalizeRewardPromptDate(value) {
  const candidate = String(value || "").trim();
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(candidate);
  if (!match) return "";
  const parsed = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]), 12));
  return (
    parsed.getUTCFullYear() === Number(match[1])
    && parsed.getUTCMonth() === Number(match[2]) - 1
    && parsed.getUTCDate() === Number(match[3])
  ) ? candidate : "";
}

function normalizeRewardPromptTimestamp(value) {
  const candidate = String(value || "").trim();
  return candidate && REWARD_PROMPT_TIMESTAMP_PATTERN.test(candidate) && Number.isFinite(Date.parse(candidate)) ? candidate : "";
}

function normalizePositiveRewardValue(value) {
  const amount = Number(value);
  return Number.isFinite(amount) && amount > 0 && amount <= REWARD_PROMPT_VALUE_CEILING
    ? Math.round(amount * 100) / 100
    : 0;
}

function getUserConfirmedIncentivePayout(incentive) {
  if (!incentive || typeof incentive !== "object" || String(incentive.status || "").toLowerCase() !== "received") {
    return null;
  }
  const payout = incentive.confirmedPayout;
  if (!payout || typeof payout !== "object" || Array.isArray(payout) || payout.confirmationSource !== "user") {
    return null;
  }
  const valueUsd = normalizePositiveRewardValue(payout.valueUsd);
  const postedAt = normalizeRewardPromptDate(payout.postedAt);
  const confirmedAt = normalizeRewardPromptTimestamp(payout.confirmedAt);
  return valueUsd && postedAt && confirmedAt
    ? { valueUsd, postedAt, confirmedAt }
    : null;
}

function normalizeEvidenceQualifiedMissedRewardDetails(missedRewards) {
  if (!missedRewards || typeof missedRewards !== "object" || missedRewards.ruleEvidenceVerified !== true) {
    return [];
  }
  return (Array.isArray(missedRewards.details) ? missedRewards.details : [])
    .flatMap((item) => {
      if (!item || typeof item !== "object" || item.ruleEvidenceVerified !== true || item.sourceScopeComplete !== true) {
        return [];
      }
      const confidence = String(item.usedCardMatchConfidence || "").trim().toLowerCase();
      const usedCardEvidenceQualified = confidence === "bank"
        || (item.usedCardMatched === true && (confidence === "high" || confidence === "medium"));
      const id = String(item.id || "").trim();
      const date = normalizeRewardPromptDate(item.date);
      const merchantName = sanitizeRewardTrackingLabel(item.merchantName, "", 140);
      const delta = normalizePositiveRewardValue(item.delta);
      if (!usedCardEvidenceQualified || !id || !date || !merchantName || !delta) return [];
      return [{
        date,
        merchantName,
        usedCard: sanitizeRewardTrackingLabel(item.usedCard, "current card", 140),
        optimalCard: sanitizeRewardTrackingLabel(item.optimalCard, "best card", 140),
        delta,
      }];
    })
    .slice(0, 25);
}

export function buildRewardsDecisionData(rewardDecisionContext = null, cSym = "$", options = {}) {
  if (!rewardDecisionContext || typeof rewardDecisionContext !== "object") return null;
  const offers = (Array.isArray(rewardDecisionContext.offers) ? rewardDecisionContext.offers : [])
    .filter((offer) => offer && typeof offer === "object")
    .slice(0, 12);
  const welcomeBonuses = (Array.isArray(rewardDecisionContext.welcomeBonuses) ? rewardDecisionContext.welcomeBonuses : [])
    .filter((bonus) => bonus && typeof bonus === "object")
    .slice(0, 8);
  const retiredWelcomeBonuses = (Array.isArray(rewardDecisionContext.retiredWelcomeBonuses) ? rewardDecisionContext.retiredWelcomeBonuses : [])
    .filter((bonus) => bonus && typeof bonus === "object")
    .slice(0, 6);
  const cardIncentives = (Array.isArray(rewardDecisionContext.cardIncentives) ? rewardDecisionContext.cardIncentives : [])
    .filter((incentive) => incentive && typeof incentive === "object")
    .slice(0, 12);
  const missedRewards = rewardDecisionContext.missedRewards && typeof rewardDecisionContext.missedRewards === "object"
    ? rewardDecisionContext.missedRewards
    : null;
  const qualifiedMissedRewardDetails = normalizeEvidenceQualifiedMissedRewardDetails(missedRewards);
  if (
    offers.length === 0
    && welcomeBonuses.length === 0
    && retiredWelcomeBonuses.length === 0
    && cardIncentives.length === 0
    && qualifiedMissedRewardDetails.length === 0
  ) {
    return null;
  }

  const currencySymbol = ["$", "€", "£", "¥", "₹", "₩", "C$", "A$"].includes(cSym)
    || /^[A-Z]{3} $/.test(cSym)
    ? cSym
    : "$";
  const confirmedPayouts = cardIncentives.flatMap((incentive) => {
    const payout = getUserConfirmedIncentivePayout(incentive);
    return payout ? [payout] : [];
  });
  const totalQualifiedMissedValue = qualifiedMissedRewardDetails.reduce((sum, item) => sum + item.delta, 0);
  const totalConfirmedPayoutValue = confirmedPayouts.reduce((sum, payout) => sum + payout.valueUsd, 0);

  if (options?.compact === true) {
    const summary = [
      offers.length > 0 ? offers.length + " activated offer tracker(s)" : null,
      welcomeBonuses.length > 0 ? welcomeBonuses.length + " active welcome-bonus tracker(s)" : null,
      retiredWelcomeBonuses.length > 0 ? retiredWelcomeBonuses.length + " bonus cleanup item(s)" : null,
      cardIncentives.length > 0 ? cardIncentives.length + " incentive tracker(s)" : null,
      totalConfirmedPayoutValue > 0
        ? "user-confirmed received incentive payouts " + currencySymbol + totalConfirmedPayoutValue.toFixed(2)
        : null,
      totalQualifiedMissedValue > 0
        ? "evidence-qualified missed rewards " + currencySymbol + totalQualifiedMissedValue.toFixed(2)
          + " across " + qualifiedMissedRewardDetails.length + " transaction(s)"
        : null,
      "offer, welcome-bonus, and projected incentive terms/values excluded",
    ].filter(Boolean);
    return "Reward tracking (server-qualified): " + summary.join("; ") + ".";
  }

  const lines = [];
  if (offers.length > 0) {
    lines.push("  Activated offer trackers: " + offers.length);
    offers.slice(0, 8).forEach((offer) => {
      const details = [
        "card " + sanitizeRewardTrackingLabel(offer.cardName, "Card", 140),
        sanitizeRewardTrackingLabel(offer.target || offer.merchantName || offer.merchant, "eligible purchase", 140),
        normalizeRewardPromptDate(offer.startsAt) ? "starts " + normalizeRewardPromptDate(offer.startsAt) : null,
        normalizeRewardPromptDate(offer.expiresAt) ? "expires " + normalizeRewardPromptDate(offer.expiresAt) : null,
      ].filter(Boolean).join(", ");
      lines.push("  - " + details + "; tracking only; terms and monetary value excluded");
    });
  }

  if (welcomeBonuses.length > 0) {
    lines.push("  Active welcome-bonus trackers: " + welcomeBonuses.length);
    welcomeBonuses.slice(0, 6).forEach((bonus) => {
      const status = normalizeRewardPromptToken(bonus.status);
      const deadline = normalizeRewardPromptDate(bonus.deadline);
      const details = [
        sanitizeRewardTrackingLabel(bonus.cardName, "Card", 140),
        "status " + status,
        deadline ? "deadline " + deadline : null,
      ].filter(Boolean).join(", ");
      lines.push("  - " + details + "; tracking only; reward terms, value, and spend excluded");
    });
  }

  if (retiredWelcomeBonuses.length > 0) {
    lines.push("  Welcome-bonus follow-up queue: " + retiredWelcomeBonuses.length);
    retiredWelcomeBonuses.slice(0, 4).forEach((bonus) => {
      const status = normalizeRewardPromptToken(bonus.status);
      const action = status === "completed" || status === "target_reached"
        ? "confirm issuer posted reward, then archive"
        : status === "expired"
          ? "archive expired tracker unless issuer renewed terms"
          : "review tracker";
      const deadline = normalizeRewardPromptDate(bonus.deadline);
      const details = [
        sanitizeRewardTrackingLabel(bonus.cardName, "Card", 140),
        deadline ? "deadline " + deadline : null,
        "status " + status,
        action,
      ].filter(Boolean).join(", ");
      lines.push("  - " + details + "; reward terms and monetary value excluded");
    });
  }

  if (cardIncentives.length > 0) {
    lines.push("  Card-incentive trackers: " + cardIncentives.length);
    cardIncentives.forEach((incentive) => {
      const status = normalizeRewardPromptToken(incentive.status);
      const payout = getUserConfirmedIncentivePayout(incentive);
      const deadline = normalizeRewardPromptDate(incentive.matchEndsAt || incentive.deadline);
      const details = [
        sanitizeRewardTrackingLabel(incentive.cardName, "Card", 140),
        "type " + normalizeRewardPromptToken(incentive.kind, "incentive"),
        "status " + status,
        deadline ? "deadline " + deadline : null,
      ].filter(Boolean).join(", ");
      if (payout) {
        lines.push(
          "  - " + details + "; confirmed received " + currencySymbol + payout.valueUsd.toFixed(2)
          + " posted " + payout.postedAt + " (user-confirmed)"
        );
      } else {
        const action = status === "received"
          ? "payout omitted until proof-ready user confirmation"
          : status === "awaiting_post"
            ? "verify issuer posting"
            : status === "missed" || status === "cancelled"
              ? "archive tracker"
              : "tracking only";
        lines.push("  - " + details + "; " + action + "; projected terms and monetary value excluded");
      }
    });
  }

  if (qualifiedMissedRewardDetails.length > 0) {
    const requestedLookbackDays = Number.parseInt(missedRewards?.lookbackDays, 10);
    const lookbackDays = Number.isFinite(requestedLookbackDays)
      ? Math.min(365, Math.max(1, requestedLookbackDays))
      : 90;
    lines.push(
      "  Evidence-qualified missed rewards last " + lookbackDays + " days: "
      + currencySymbol + totalQualifiedMissedValue.toFixed(2) + " across "
      + qualifiedMissedRewardDetails.length + " transaction(s)."
    );
    const monthlyTotals = new Map();
    qualifiedMissedRewardDetails.forEach((item) => {
      const month = item.date.slice(0, 7);
      monthlyTotals.set(month, Math.round(((monthlyTotals.get(month) || 0) + item.delta) * 100) / 100);
    });
    lines.push(
      "  Evidence-qualified monthly totals: "
      + [...monthlyTotals.entries()]
        .sort((left, right) => right[0].localeCompare(left[0]))
        .slice(0, 4)
        .map(([month, value]) => month + " " + currencySymbol + value.toFixed(2))
        .join(", ")
    );
    qualifiedMissedRewardDetails.slice(0, 5).forEach((item) => {
      lines.push(
        "  - " + item.date + " " + item.merchantName + ": used " + item.usedCard
        + ", optimal " + item.optimalCard + ", missed " + currencySymbol + item.delta.toFixed(2)
      );
    });
  }

  lines.push(
    "  Rule: offer, welcome-bonus, and projected incentive records are tracking/cleanup metadata only and must not alter card ranking, purchase yield, spend targets, or spending recommendations. Only proof-ready user-confirmed received incentive payouts and evidence-qualified missed-reward dollars explicitly shown above are monetary facts."
  );
  return lines.join("\n");
}
