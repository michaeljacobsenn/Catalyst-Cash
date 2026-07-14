export const EARNED_NOW_LABEL = "Earned now";
export const PROJECTED_MATCH_LABEL = "Projected first-year match";
export const ISSUER_REPORTED_LABEL = "Issuer-reported";
export const CONFIRMED_RECEIVED_LABEL = "Confirmed received";
export const PROJECTED_MATCH_CAVEAT =
  "Estimate only. The issuer reports the final match after the earning window; it is not realized until you confirm the posting.";

export interface CardIncentivePurchaseProjection {
  incentiveId: string;
  definitionId: string;
  cardId: string;
  cardName: string;
  earnedRewardValueUsd: number;
  projectedMatchValueUsd: number;
  projectedTotalValueUsd: number;
  earnedYield: number;
  projectedMatchYield: number;
  guidanceYield: number;
  earnedLabel: typeof EARNED_NOW_LABEL;
  projectedLabel: typeof PROJECTED_MATCH_LABEL;
  issuerReportedLabel: typeof ISSUER_REPORTED_LABEL;
  caveat: typeof PROJECTED_MATCH_CAVEAT;
}
