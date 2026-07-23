import type { Card } from "../../types/index.js";
import { localIsoDate } from "../dateHelpers.js";
import { isRewardReviewCardActive } from "../rewardReviewEligibility.js";
import type { loadRewardDecisionContext } from "../rewardsDecisionContext.js";

type RewardDecisionContext = Awaited<ReturnType<typeof loadRewardDecisionContext>>;

export function isPotentialOpportunityCardActive(
  card: Card | null | undefined
): card is Card {
  return isRewardReviewCardActive(card);
}

export function independentSignupBonusProgress(context: RewardDecisionContext | null) {
  return (Array.isArray(context?.signupBonusProgress) ? context.signupBonusProgress : []).filter(
    (progress) => progress.dataStatus === "cached" || progress.dataStatus === "missing"
  );
}

export function signupBonusFollowUpProgress(context: RewardDecisionContext | null) {
  return Array.isArray(context?.signupBonusFollowUpProgress)
    ? context.signupBonusFollowUpProgress
    : [];
}

export function potentialOpportunityReferenceClock() {
  const now = new Date();
  return { referenceDate: localIsoDate(now), referenceTime: now.toISOString() };
}

export function emptyPotentialOpportunityResult() {
  return {
    items: [],
    dismissedItems: [],
    notRelevantItems: [],
    excludedDemo: false,
    sourceTypes: [],
    sourceCountBucket: "0" as const,
    dismissedCount: 0,
    notRelevantCount: 0,
  };
}
