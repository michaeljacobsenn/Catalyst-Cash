import type {
  MissedRewardsPotentialInput,
  PotentialOpportunityItem,
  CardSpendSuitability,
  WelcomeBonusPotentialInput,
} from "./model.js";
import { assessSignupBonusSpendGuidance } from "../signupBonusSpendGuidance.js";
import {
  addDays,
  ageInDays,
  cleanDisplayLabel,
  cleanLabel,
  dateKey,
  buildDecisionRank,
  buildWelcomeBonusDecisionValue,
  roundedDollar,
  stableFingerprint,
  stableTargetKey,
} from "./candidateBuilderUtils.js";
import {
  MAX_AT_RISK_BONUS_LEAD_DAYS, MAX_ON_TRACK_BONUS_LEAD_DAYS,
  MIN_REPEAT_MERCHANT_REWARD_DELTA_CENTS,
  MIN_REWARD_OPPORTUNITY_CENTS, MIN_SINGLE_MERCHANT_REWARD_DELTA_CENTS,
  MIN_WELCOME_BONUS_VALUE_CENTS, MIN_WELCOME_BONUS_YIELD_BPS,
} from "./thresholds.js";

export {
  bucketCount,
  cleanDisplayLabel,
  cleanLabel,
  dateKey,
  localCalendarDateKey,
} from "./candidateBuilderUtils.js";
export { buildIdleCashItem } from "./idleCashCandidate.js";
export { buildRenewalItems } from "./renewalCandidate.js";

function toCentsFromDollars(value: unknown) {
  const number = Number(value);
  return Number.isFinite(number) && number > 0 ? Math.round(number * 100) : 0;
}

function cleanCount(value: unknown) {
  const number = Number(value);
  return Number.isFinite(number) && number > 0 ? Math.floor(number) : 0;
}

export function buildMissedRewardsItem(
  input: MissedRewardsPotentialInput | null | undefined,
  referenceDate: string,
  isPro: boolean,
  cardSpendSuitability: CardSpendSuitability = "unknown"
): PotentialOpportunityItem | null {
  const lookbackDays = cleanCount(input?.lookbackDays) || 90;
  const latestEvidenceAt = dateKey(input?.latestEvidenceAt);
  const sourceAge = latestEvidenceAt ? ageInDays(latestEvidenceAt, referenceDate) : null;
  if (
    input?.sourceStale !== false ||
    input?.ruleEvidenceVerified !== true ||
    !latestEvidenceAt ||
    sourceAge === null ||
    sourceAge < 0 ||
    sourceAge > lookbackDays
  ) {
    return null;
  }
  if (cardSpendSuitability === "unsafe") return null;

  const seen = new Set<string>();
  const materialMerchants = (Array.isArray(input?.topReviewMerchants) ? input.topReviewMerchants : [])
    .map((merchant) => ({
      merchantKey: stableTargetKey(merchant?.merchantKey),
      merchantName: cleanDisplayLabel(merchant?.merchantName, ""),
      totalDeltaCents: toCentsFromDollars(merchant?.totalDelta),
      txnCount: cleanCount(merchant?.txnCount),
      latestTransactionDate: dateKey(merchant?.latestTransactionDate),
      transactionIds: [...new Set((Array.isArray(merchant?.transactionIds) ? merchant.transactionIds : [])
        .map((id) => cleanLabel(id, ""))
        .filter(Boolean))],
    }))
    .filter((merchant) => {
      const merchantAge = merchant.latestTransactionDate
        ? ageInDays(merchant.latestTransactionDate, referenceDate)
        : null;
      const materialSinglePurchase = merchant.totalDeltaCents >= MIN_SINGLE_MERCHANT_REWARD_DELTA_CENTS;
      const materialRepeatedPattern =
        merchant.totalDeltaCents >= MIN_REPEAT_MERCHANT_REWARD_DELTA_CENTS &&
        merchant.txnCount >= 2;
      return Boolean(
        merchant.merchantKey &&
        merchant.merchantName &&
        merchant.latestTransactionDate &&
        merchantAge !== null &&
        merchantAge >= 0 &&
        merchantAge <= lookbackDays &&
        merchant.transactionIds.length === merchant.txnCount &&
        (materialSinglePurchase || materialRepeatedPattern)
      );
    })
    .filter((merchant) => {
      if (seen.has(merchant.merchantKey)) return false;
      seen.add(merchant.merchantKey);
      return true;
    })
    .sort((left, right) => right.totalDeltaCents - left.totalDeltaCents || left.merchantName.localeCompare(right.merchantName));

  const amountCents = materialMerchants.reduce((sum, merchant) => sum + merchant.totalDeltaCents, 0);
  if (amountCents < MIN_REWARD_OPPORTUNITY_CENTS) return null;

  const top = materialMerchants[0];
  if (!top) return null;
  const transactionCount = materialMerchants.reduce((sum, merchant) => sum + merchant.txnCount, 0);
  const transactionIds = [...new Set(materialMerchants.flatMap((merchant) => merchant.transactionIds))];
  if (transactionIds.length !== transactionCount) return null;
  const additionalCount = materialMerchants.length - 1;
  const observedAt = materialMerchants.reduce(
    (latest, merchant) =>
      merchant.latestTransactionDate && merchant.latestTransactionDate > latest
        ? merchant.latestTransactionDate
        : latest,
    ""
  );
  if (!observedAt) return null;
  const merchantKeys = materialMerchants
    .map((merchant) => merchant.merchantKey)
    .sort();
  const targetId = merchantKeys.join(",");
  const evidenceKey = materialMerchants
    .slice()
    .sort((left, right) => left.merchantKey.localeCompare(right.merchantKey))
    .map((merchant) => `${merchant.merchantKey}:${Math.floor(merchant.totalDeltaCents / 500)}:${merchant.txnCount}`)
    .join(",");
  const fingerprint = stableFingerprint([lookbackDays, observedAt, evidenceKey]);
  const expiresAt = addDays(observedAt, lookbackDays);

  const sourceKey = `missed-rewards:${stableFingerprint(merchantKeys)}`;
  const evidenceScore =
    Math.min(6, materialMerchants.length * 2) +
    Math.min(4, transactionCount);
  const rewardFreshness = Math.max(0, 1 - (sourceAge || 0) / lookbackDays);
  const rewardConfidence = Math.min(0.95, 0.55 + materialMerchants.length * 0.06 + transactionCount * 0.02);
  const annualizedRewardCents = Math.round(amountCents * Math.min(4, 365 / lookbackDays));
  const rewardDecision = buildDecisionRank({
    valueCents: annualizedRewardCents,
    horizonDays: 365,
    basis: "modeled_annual",
    confidence: rewardConfidence,
    controllability: 0.72,
    urgency: 0.35,
    freshness: rewardFreshness,
    effort: 0.2,
    reversibility: 1,
  });

  if (cardSpendSuitability !== "safe") {
    return {
      id: `missed-rewards:${fingerprint}`,
      sourceKey,
      sourceType: "missed_rewards",
      title: "Card Reward Evidence Needs Review",
      detail: "Matched transactions show a material modeled rewards gap, but pay-in-full and liquidity safety are not verified. Review existing Ledger rows only; do not increase card spending.",
      actionLabel: isPro ? "Review Ledger rows" : "See Pro details",
      action: "review_best_card",
      observedAt,
      ...(expiresAt ? { expiresAt } : {}),
      ...(!isPro ? { restricted: true } : { targetId, merchantKeys, transactionIds }),
      ...rewardDecision,
      rankScore: Math.max(24 + evidenceScore, rewardDecision.rankScore - 18),
    };
  }

  if (!isPro) {
    return {
      id: `missed-rewards:${fingerprint}`,
      sourceKey,
      sourceType: "missed_rewards",
      title: "Card Reward Review Available",
      detail: "A recent modeled card-choice review found a meaningful rewards gap. Exact Ledger rows and merchant details are available with Pro.",
      actionLabel: "See Pro details",
      action: "review_best_card",
      observedAt,
      ...(expiresAt ? { expiresAt } : {}),
      restricted: true,
      ...rewardDecision,
    };
  }

  return {
    id: `missed-rewards:${fingerprint}`,
    sourceKey,
    sourceType: "missed_rewards",
    title: additionalCount > 0
      ? `Better Card Choices: ${top.merchantName} and ${additionalCount} More`
      : `Better Card Choice: ${top.merchantName}`,
    detail: transactionCount > 0
      ? `${transactionCount} matched card use${transactionCount === 1 ? "" : "s"} across ${materialMerchants.length} merchant${materialMerchants.length === 1 ? "" : "s"} produced this modeled gap in the last ${lookbackDays} days. Review the exact Ledger rows before changing a habit.`
      : `${materialMerchants.length} matched merchant${materialMerchants.length === 1 ? "" : "s"} produced this modeled gap in the last ${lookbackDays} days. Review the exact Ledger rows before changing a habit.`,
    actionLabel: "Review Ledger rows",
    action: "review_best_card",
    amountCents,
    amountLabel: "Estimated gap",
    amountSuffix: `/${lookbackDays}d`,
    observedAt,
    ...(expiresAt ? { expiresAt } : {}),
    targetId,
    merchantKeys,
    transactionIds,
    ...rewardDecision,
  };
}

export function buildWelcomeBonusItems(
  progressItems: WelcomeBonusPotentialInput[] | null | undefined,
  referenceDate: string,
  cardSpendSuitability: CardSpendSuitability = "unknown"
): PotentialOpportunityItem[] {
  return (Array.isArray(progressItems) ? progressItems : [])
    .map((progress): PotentialOpportunityItem | null => {
      const status = String(progress?.status || "").toLowerCase();
      const dataStatus = String(progress?.dataStatus || "").toLowerCase();
      const bonusId = cleanLabel(progress?.bonus?.id, "");
      const endDate = dateKey(progress?.bonus?.endDate);
      const calendarDaysUntilDeadline = endDate ? ageInDays(referenceDate, endDate) : null;
      const daysLeft = calendarDaysUntilDeadline === null
        ? null
        : calendarDaysUntilDeadline + 1;
      const remainingSpendCents = toCentsFromDollars(progress?.remainingSpend);
      const rewardValueCents = toCentsFromDollars(progress?.rewardValue);
      const rewardCurrency = cleanLabel(progress?.bonus?.rewardCurrency, "").toUpperCase();
      const isNonCashReward = Boolean(
        rewardCurrency && rewardCurrency !== "CASH" && rewardCurrency !== "USD"
      );
      const rewardValueEvidenceVerified = !isNonCashReward || progress?.rewardValueEvidenceVerified === true;
      const manualSpendCents = toCentsFromDollars(progress?.manualSpent);
      const requiredDailySpendCents = toCentsFromDollars(progress?.requiredDailySpend);
      const effectiveStartDate = dateKey(progress?.effectiveStartDate);
      const latestEligibleTransactionDate = dateKey(progress?.latestEligibleTransactionDate);
      const cachedAt = dateKey(progress?.cachedAt);
      const cacheAgeDays = cachedAt ? ageInDays(cachedAt, referenceDate) : null;
      const supportedDataStatus = dataStatus === "live" || dataStatus === "cached" || dataStatus === "partial" || dataStatus === "missing";
      const staleCachedProgress =
        (dataStatus === "cached" || (dataStatus === "partial" && Boolean(progress?.cachedAt))) &&
        (!cachedAt || cacheAgeDays === null || cacheAgeDays < 0 || cacheAgeDays > 7);
      const unsupportedMissingProgress = dataStatus === "missing" && manualSpendCents <= 0;
      const approvedTermsFingerprint = String(progress?.bonus?.approvedTermsFingerprint || "") || null;
      const userConfirmedAt = dateKey(progress?.bonus?.userConfirmedAt);
      const catalogReviewedAt = dateKey(progress?.bonus?.reviewedAt || progress?.bonus?.verifiedAt);
      const plannedSpendEvidenceStatus = String(progress?.plannedSpendEvidenceStatus || "").toLowerCase();
      const plannedSpendRecordedAt = dateKey(progress?.plannedSpendRecordedAt);
      const plannedSpendValidThrough = dateKey(progress?.plannedSpendValidThrough);
      const remainingPlannedSpendCents = toCentsFromDollars(progress?.remainingPlannedEligibleSpend);
      const evidenceLinks: NonNullable<PotentialOpportunityItem["evidenceLinks"]> = [];
      const offerTermsUrl = cleanLabel(progress?.bonus?.catalogSourceUrl, "");
      const rewardValueSourceUrl = cleanLabel(progress?.rewardValueSourceUrl, "");
      if (offerTermsUrl) evidenceLinks.push({ label: "Offer Terms Source", url: offerTermsUrl });
      if (rewardValueSourceUrl && rewardValueSourceUrl !== offerTermsUrl) {
        evidenceLinks.push({ label: "Reward Value Source", url: rewardValueSourceUrl });
      }
      const guidance = assessSignupBonusSpendGuidance({
        progress,
        cardSpendSuitability,
        referenceDate,
      });
      const userApprovedTerms = guidance.userApprovedTerms;
      const catalogEvidenceFresh = guidance.catalogEvidenceFresh;
      const spendGuidanceAllowed = guidance.allowed;
      if (status === "target_reached") {
        if (!bonusId || progress?.bonus?.payoutEvidence || !endDate) return null;
        const observedAt = [
          latestEligibleTransactionDate,
          cachedAt,
          userConfirmedAt,
          effectiveStartDate,
        ]
          .filter((value): value is string => Boolean(value))
          .filter((value) => (ageInDays(value, referenceDate) ?? -1) >= 0)
          .sort()
          .at(-1) || null;
        const expiresAt = addDays(endDate, 120);
        if (!observedAt || !expiresAt || (ageInDays(referenceDate, expiresAt) ?? -1) < 0) return null;
        const cardName = cleanDisplayLabel(progress.card?.name || progress.bonus?.cardName, "Tracked Card");
        const fingerprint = stableFingerprint([
          bonusId,
          endDate,
          observedAt,
          progress?.bonus?.approvedTermsFingerprint || "terms-unavailable",
          "awaiting-issuer-payout",
        ]);
        const payoutDecision = buildDecisionRank({
          valueCents: 0,
          horizonDays: Math.max(1, ageInDays(referenceDate, expiresAt) || 1),
          basis: "one_time_gross",
          confidence: 0.9,
          controllability: 0.95,
          urgency: 0.7,
          freshness: 1,
          effort: 0.1,
          reversibility: 1,
        });
        return {
          id: `welcome-bonus-payout:${bonusId}:${fingerprint}`,
          sourceKey: `welcome-bonus-payout:${bonusId}`,
          sourceType: "welcome_bonus",
          title: `Confirm the ${cardName} Bonus Payout`,
          detail: "Your tracker indicates the spend target was reached. Confirm only after the exact reward appears in issuer activity; until then, no payout is counted in Value Proof.",
          actionLabel: "Confirm Payout",
          action: "confirm_bonus_payout",
          observedAt,
          expiresAt,
          targetId: bonusId,
          ...(evidenceLinks.length > 0 ? { evidenceLinks } : {}),
          ...payoutDecision,
          rankScore: payoutDecision.rankScore,
        };
      }
      const paceUnknown = !effectiveStartDate || dataStatus === "partial" || !spendGuidanceAllowed;
      const atRisk = spendGuidanceAllowed && status === "behind";
      const maxLeadDays = atRisk || paceUnknown
        ? MAX_AT_RISK_BONUS_LEAD_DAYS
        : MAX_ON_TRACK_BONUS_LEAD_DAYS;
      const bonusYieldBps = remainingSpendCents > 0
        ? Math.round((rewardValueCents * 10_000) / remainingSpendCents)
        : 0;
      if (
        !bonusId ||
        !endDate ||
        !userApprovedTerms ||
        !catalogEvidenceFresh ||
        !rewardValueEvidenceVerified ||
        daysLeft === null ||
        daysLeft <= 0 ||
        remainingSpendCents <= 0 ||
        rewardValueCents < MIN_WELCOME_BONUS_VALUE_CENTS ||
        bonusYieldBps < MIN_WELCOME_BONUS_YIELD_BPS ||
        daysLeft > maxLeadDays ||
        !supportedDataStatus ||
        staleCachedProgress ||
        unsupportedMissingProgress ||
        status === "expired"
      ) {
        return null;
      }

      const cardName = cleanDisplayLabel(progress.card?.name || progress.bonus?.cardName, "Tracked Card");
      const progressPrefix = dataStatus === "cached" && cachedAt
        ? `Cached progress from ${cachedAt}. `
        : dataStatus === "partial"
          ? cachedAt
            ? `Partial transaction coverage using progress cached ${cachedAt}; confirm progress in the issuer app. `
            : "Partial transaction coverage; confirm progress in the issuer app. "
        : dataStatus === "missing"
          ? "Manual progress only. "
          : "";
      const deadlineDetail = daysLeft === 1
        ? "Deadline is today"
        : `${daysLeft} days left`;
      const paceDetail = spendGuidanceAllowed && requiredDailySpendCents > 0
        ? ` That implies about $${roundedDollar(requiredDailySpendCents)}/day; use planned purchases only.`
        : "";
      const valuationDetail = isNonCashReward
        ? progress?.rewardValueSource === "custom"
          ? " Dollar value uses your custom rewards valuation and may differ at redemption."
          : " Dollar value uses a currently sourced rewards valuation and may differ at redemption."
        : "";
      const observedAt = [
        latestEligibleTransactionDate,
        cachedAt,
        plannedSpendRecordedAt,
        userConfirmedAt,
        catalogReviewedAt,
        effectiveStartDate,
      ].filter((value): value is string => Boolean(value)).sort().at(-1) || null;
      if (!observedAt || (ageInDays(observedAt, referenceDate) ?? -1) < 0) return null;
      const evidenceFingerprint = stableFingerprint([
        bonusId,
        endDate,
        Math.floor(remainingSpendCents / 5000),
        Math.floor(rewardValueCents / 2500),
        progress?.rewardValueSource || "cash",
        status,
        dataStatus,
        approvedTermsFingerprint,
        progress?.bonus?.catalogTermsFingerprint || "manual-reference",
        plannedSpendEvidenceStatus || "no-plan-status",
        plannedSpendValidThrough || "no-plan-expiry",
        Math.floor(remainingPlannedSpendCents / 5000),
        spendGuidanceAllowed ? "planned" : "unconfirmed-plan",
      ]);
      const itemId = `welcome-bonus:${bonusId}:${evidenceFingerprint}`;
      const sourceKey = `welcome-bonus:${bonusId}`;
      const observedAgeDays = ageInDays(observedAt, referenceDate) || 0;
      const bonusFreshness = Math.max(0, 1 - observedAgeDays / 30);
      const bonusConfidence = dataStatus === "live" ? 0.86 : dataStatus === "cached" ? 0.68 : 0.5;
      const bonusUrgency = Math.max(0, Math.min(1, 1 - (daysLeft - 1) / maxLeadDays));
      const decisionValue = buildWelcomeBonusDecisionValue({
        rewardValueCents,
        remainingSpendCents,
        dataStatus,
        status,
        remainingPlannedSpendCents,
        spendGuidanceAllowed,
      });
      const bonusDecision = buildDecisionRank({
        valueCents: decisionValue.expectedValueCents,
        horizonDays: daysLeft,
        basis: "probability_adjusted_net",
        confidence: bonusConfidence,
        controllability: spendGuidanceAllowed ? 0.8 : 0.15,
        urgency: bonusUrgency,
        freshness: bonusFreshness,
        effort: spendGuidanceAllowed ? 0.25 : 0.1,
        reversibility: 0.9,
      });
      if (!spendGuidanceAllowed) {
        const safetyDetail = guidance.denialReason === "unsafe_spending" && cardSpendSuitability === "unsafe"
          ? "Current debt or liquidity signals make additional card spending unsuitable."
          : guidance.denialReason === "unsafe_spending"
            ? "Pay-in-full and liquidity safety are not verified."
            : guidance.denialReason === "incomplete_transactions"
              ? "Live transaction coverage is incomplete, so remaining progress and the purchase plan cannot be verified."
            : plannedSpendEvidenceStatus === "expired"
              ? "The remaining-purchase confirmation expired."
              : plannedSpendEvidenceStatus === "data_incomplete"
                ? "Live transaction coverage is incomplete, so the remaining plan cannot be verified."
                : "Remaining planned purchases covering the requirement are not freshly confirmed.";
        return {
          id: itemId,
          sourceKey,
          sourceType: "welcome_bonus",
          title: `Review the ${cardName} Bonus Status`,
          detail: `${progressPrefix}${deadlineDetail}. Confirm progress in the issuer app. ${safetyDetail} Catalyst is not recommending extra spending.`,
          actionLabel: "Review bonus status",
          action: "review_bonus_plan",
          observedAt,
          expiresAt: endDate,
          targetId: bonusId,
          ...(evidenceLinks.length > 0 ? { evidenceLinks } : {}),
          ...bonusDecision,
        };
      }
      return {
        id: itemId,
        sourceKey,
        sourceType: "welcome_bonus",
        title: atRisk
          ? `Bonus Deadline at Risk: ${cardName}`
          : paceUnknown
            ? `Review the ${cardName} Bonus Pace`
            : `Review the ${cardName} Bonus Deadline`,
        detail: `${progressPrefix}${deadlineDetail} and $${roundedDollar(remainingSpendCents)} remaining.${paceDetail}${valuationDetail} Priority uses a ${Math.round(decisionValue.completionProbability * 100)}% modeled completion likelihood and a 2% baseline card-reward offset; the displayed reward is gross. Do not spend extra just to chase the bonus.`,
        actionLabel: "Review this bonus",
        action: "review_bonus_plan",
        amountCents: rewardValueCents,
        amountLabel: isNonCashReward ? "Estimated reward value" : "Estimated bonus value",
        observedAt,
        expiresAt: endDate,
        targetId: bonusId,
        ...(evidenceLinks.length > 0 ? { evidenceLinks } : {}),
        ...bonusDecision,
      };
    })
    .filter((item): item is PotentialOpportunityItem => Boolean(item))
    .sort((left, right) => right.rankScore - left.rankScore || left.id.localeCompare(right.id));
}
