import type { CardSpendSuitability } from "../../potentialOpportunities/model.js";
import type { CardIncentivePurchaseProjection } from "../../cardIncentiveRecommendationTypes.js";
import {
  assessSignupBonusSpendGuidance,
  buildSignupBonusPurchaseProjection,
  type SignupBonusPurchaseProjection,
} from "../../signupBonusSpendGuidance.js";
import type { SignupBonusProgress } from "../../signupBonusTypes.js";

export function buildEligibleSignupBonusProgressByCard({
  progressList,
  cardSpendSuitability,
  referenceDate,
}: {
  progressList: SignupBonusProgress[];
  cardSpendSuitability: CardSpendSuitability;
  referenceDate: Date | string;
}) {
  const eligible = progressList
    .flatMap((progress) => {
      const assessment = assessSignupBonusSpendGuidance({
        progress,
        cardSpendSuitability,
        referenceDate,
      });
      const cardId = String(progress.card?.id || progress.bonus.cardId || "").trim();
      return assessment.allowed && cardId ? [{ progress, assessment, cardId }] : [];
    })
    .sort((left, right) =>
      (left.assessment.daysLeft || Number.MAX_SAFE_INTEGER) -
        (right.assessment.daysLeft || Number.MAX_SAFE_INTEGER) ||
      (right.progress.rewardValue / Math.max(1, right.progress.bonus.spendRequired)) -
        (left.progress.rewardValue / Math.max(1, left.progress.bonus.spendRequired)) ||
      left.progress.bonus.id.localeCompare(right.progress.bonus.id)
    );
  const byCard = new Map<string, SignupBonusProgress>();
  eligible.forEach(({ cardId, progress }) => {
    if (!byCard.has(cardId)) byCard.set(cardId, progress);
  });
  return byCard;
}

export function buildBestCardSignupBonusProjection({
  progress,
  cardSpendSuitability,
  referenceDate,
  spendAmountUsd,
  category,
  merchantName,
}: {
  progress: SignupBonusProgress | null | undefined;
  cardSpendSuitability: CardSpendSuitability;
  referenceDate: Date | string;
  spendAmountUsd: number;
  category?: string | null;
  merchantName?: string | null;
}): SignupBonusPurchaseProjection | null {
  if (!progress) return null;
  return buildSignupBonusPurchaseProjection({
    progress,
    cardSpendSuitability,
    referenceDate,
    spendAmountUsd,
    ...(category !== undefined ? { category } : {}),
    ...(merchantName !== undefined ? { merchantName } : {}),
  });
}

export type { SignupBonusPurchaseProjection };

export function buildBestCardYieldSemantics({
  earnedYield,
  cardIncentiveProjection,
  signupBonusProjection,
}: {
  earnedYield: number;
  cardIncentiveProjection?: CardIncentivePurchaseProjection | null;
  signupBonusProjection?: SignupBonusPurchaseProjection | null;
}) {
  const effectiveYield = Math.round(Math.max(0, Number(earnedYield) || 0) * 100) / 100;
  const guidanceYield = Math.round((
    effectiveYield +
    Number(cardIncentiveProjection?.projectedMatchYield || 0) +
    Number(signupBonusProjection?.projectedBonusYield || 0)
  ) * 100) / 100;
  return { effectiveYield, guidanceYield };
}
