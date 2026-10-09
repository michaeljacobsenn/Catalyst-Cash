import type { Card as PortfolioCard, CustomValuations } from "../../../types/index.js";

import { getHomeRewardRuleEvidence } from "../../rewardsCatalog.js";

export type RewardComparisonEvidenceMode = "verified" | "manual-preview";

interface RewardEvaluationCard {
  name: string;
  currency?: string | null;
  rewardOffer?: unknown;
  cardIncentiveProjection?: unknown;
  issuerBoostApplied?: boolean;
  rateOverrideApplied?: boolean;
  rotating?: boolean;
  choiceBonus?: boolean;
  highestSpendActive?: boolean;
  rewardCap?: unknown;
}

interface RewardComparisonEvidenceInput {
  manualPreview: boolean;
  categoryEvidenceQualified: boolean;
  evidenceReferenceDate?: string | Date;
  transactionDate?: string;
  bestCard: RewardEvaluationCard;
  usedCard: PortfolioCard | null;
  usedCardData: RewardEvaluationCard | null;
  rankedUsedCard: RewardEvaluationCard | null;
  isKnownBankAccount: boolean;
  customValuations?: CustomValuations;
}

export function evaluateRewardComparisonEvidence({
  manualPreview,
  categoryEvidenceQualified,
  evidenceReferenceDate: evidenceReferenceDateInput,
  transactionDate,
  bestCard,
  usedCard,
  usedCardData,
  rankedUsedCard,
  isKnownBankAccount,
  customValuations,
}: RewardComparisonEvidenceInput) {
  const parsedEvidenceReferenceDate = evidenceReferenceDateInput instanceof Date
    ? evidenceReferenceDateInput
    : new Date(String(evidenceReferenceDateInput || ""));
  const evidenceReferenceDate = Number.isFinite(parsedEvidenceReferenceDate.getTime())
    ? parsedEvidenceReferenceDate
    : new Date();
  const bestRuleEvidence = getHomeRewardRuleEvidence(bestCard.name, evidenceReferenceDate, { transactionDate });
  const usedRuleEvidence = usedCard
    ? getHomeRewardRuleEvidence(usedCard.name, evidenceReferenceDate, { transactionDate })
    : { eligible: isKnownBankAccount, ruleReviewedAt: null, valuationReviewedAt: null };
  const customValuationApplied = [bestCard.currency, usedCardData?.currency]
    .filter(Boolean)
    .some((currency) => Object.prototype.hasOwnProperty.call(customValuations || {}, String(currency)));
  const transactionDateKey = /^\d{4}-\d{2}-\d{2}$/.test(String(transactionDate || "").slice(0, 10))
    ? String(transactionDate).slice(0, 10)
    : null;
  const evidenceReviewedDates = [
    bestRuleEvidence.ruleReviewedAt,
    bestRuleEvidence.valuationReviewedAt,
    usedCard ? usedRuleEvidence.ruleReviewedAt : null,
    usedCard ? usedRuleEvidence.valuationReviewedAt : null,
  ].filter((value): value is string => Boolean(value));
  const rateEvidencePredatesTransaction = Boolean(
    transactionDateKey &&
    evidenceReviewedDates.length >= (usedCard ? 2 : 1) &&
    evidenceReviewedDates.every((reviewedAt) => reviewedAt <= transactionDateKey)
  );
  const usedEvidenceReviewedDates = [
    usedCard ? usedRuleEvidence.ruleReviewedAt : null,
    usedCard ? usedRuleEvidence.valuationReviewedAt : null,
  ].filter((value): value is string => Boolean(value));
  const usedRateEvidencePredatesTransaction = Boolean(
    isKnownBankAccount || (
      transactionDateKey &&
      usedEvidenceReviewedDates.length >= 1 &&
      usedEvidenceReviewedDates.every((reviewedAt) => reviewedAt <= transactionDateKey)
    )
  );
  const usedCardEvidenceQualified = Boolean(
    !manualPreview && (
      isKnownBankAccount || (
        categoryEvidenceQualified &&
        usedCard &&
        usedRuleEvidence.eligible &&
        usedRateEvidencePredatesTransaction &&
        !usedCardData?.rewardOffer &&
        !rankedUsedCard?.cardIncentiveProjection &&
        !usedCardData?.issuerBoostApplied &&
        !usedCardData?.rateOverrideApplied &&
        !usedCardData?.rotating &&
        !usedCardData?.choiceBonus &&
        !usedCardData?.highestSpendActive &&
        usedCardData?.rewardCap == null &&
        !customValuationApplied
      )
    )
  );
  const homeEvidenceQualified = Boolean(
    !manualPreview &&
    categoryEvidenceQualified &&
    bestRuleEvidence.eligible &&
    usedCardEvidenceQualified &&
    rateEvidencePredatesTransaction &&
    !bestCard.rewardOffer &&
    !usedCardData?.rewardOffer &&
    !bestCard.cardIncentiveProjection &&
    !rankedUsedCard?.cardIncentiveProjection &&
    !bestCard.issuerBoostApplied &&
    !usedCardData?.issuerBoostApplied &&
    !bestCard.rateOverrideApplied &&
    !usedCardData?.rateOverrideApplied &&
    !bestCard.rotating &&
    !usedCardData?.rotating &&
    !bestCard.choiceBonus &&
    !usedCardData?.choiceBonus &&
    !bestCard.highestSpendActive &&
    !usedCardData?.highestSpendActive &&
    bestCard.rewardCap == null &&
    usedCardData?.rewardCap == null &&
    !customValuationApplied
  );

  return {
    evidenceMode: (manualPreview ? "manual-preview" : "verified") as RewardComparisonEvidenceMode,
    categoryEvidenceQualified,
    homeEvidenceQualified,
    usedCardEvidenceQualified,
  };
}
