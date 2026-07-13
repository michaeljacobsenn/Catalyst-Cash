import type { Card as PortfolioCard } from "../types/index.js";
import {
  calculateEarningsMatchProjection,
  isEligibleEarningsMatchTransaction,
} from "./cardIncentiveEarningsMatch.js";
import {
  getEffectiveCardIncentiveStatus,
  normalizeCardIncentives,
  type TrackedCardIncentive,
} from "./cardIncentives.js";
import { getActivePublicCardIncentives } from "./publicCardIncentiveCatalog.js";
import type { TransactionRecord } from "./tabs/transactionFeed/types.js";

export const EARNED_NOW_LABEL = "Earned now";
export const PROJECTED_MATCH_LABEL = "Projected first-year match";
export const ISSUER_REPORTED_LABEL = "Issuer-reported";
export const CONFIRMED_RECEIVED_LABEL = "Confirmed received";
export const PROJECTED_MATCH_CAVEAT =
  "Estimate only. The issuer reports the final match after the earning window; it is not realized until you confirm the posting.";

type IncentiveDefinition = {
  id?: string;
  kind?: string;
  reward?: {
    type?: string;
    rate?: number;
    capAmount?: number | null;
  };
};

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

export type IncentiveRankedCard = PortfolioCard & {
  effectiveYield: number;
  availableCredit?: number | null;
  utilization?: number;
  cardIncentiveProjection?: CardIncentivePurchaseProjection | null;
  guidanceYield?: number;
};

export type IncentiveGuidedCard<T extends IncentiveRankedCard = IncentiveRankedCard> = T & {
  cardIncentiveProjection: CardIncentivePurchaseProjection | null;
  guidanceYield: number;
};

interface BuildPurchaseProjectionOptions {
  card: Pick<PortfolioCard, "id" | "name" | "nickname">;
  earnedRewardValueUsd: number;
  spendAmountUsd: number;
  transactionDate?: string | Date | null;
  transaction?: TransactionRecord | null;
  cardIncentives?: unknown;
  definitions?: IncentiveDefinition[];
}

function money(value: unknown) {
  return Math.round(Math.max(0, Number(value) || 0) * 100) / 100;
}

function yieldRate(value: unknown) {
  return Math.round(Math.max(0, Number(value) || 0) * 100) / 100;
}

function dateKey(value: string | Date | null | undefined) {
  const date = value instanceof Date ? value : new Date(String(value || ""));
  if (!Number.isFinite(date.getTime())) return "";
  return date.toISOString().slice(0, 10);
}

function isProjectionStatusEligible(incentive: TrackedCardIncentive) {
  return (
    !incentive.archivedAt &&
    incentive.status !== "received" &&
    incentive.status !== "cancelled" &&
    incentive.status !== "missed"
  );
}

function findEligibleEarningsMatch({
  cardId,
  purchaseDate,
  cardIncentives,
  definitions,
}: {
  cardId: string;
  purchaseDate: string;
  cardIncentives: unknown;
  definitions: IncentiveDefinition[];
}) {
  const definitionsById = new Map(definitions.map((definition) => [String(definition.id || ""), definition]));
  for (const incentive of normalizeCardIncentives(cardIncentives)) {
    if (
      incentive.kind !== "earnings_match" ||
      incentive.cardId !== cardId ||
      !incentive.eligibilityConfirmedAt ||
      !incentive.accountOpenedAt ||
      !incentive.matchEndsAt ||
      !isProjectionStatusEligible(incentive) ||
      purchaseDate < incentive.accountOpenedAt ||
      purchaseDate > incentive.matchEndsAt
    ) {
      continue;
    }
    const statusAtPurchase = getEffectiveCardIncentiveStatus(
      incentive,
      `${purchaseDate}T12:00:00.000Z`
    );
    if (statusAtPurchase !== "tracking") continue;
    const definition = definitionsById.get(incentive.definitionId);
    if (
      definition?.kind !== "earnings_match" ||
      definition.reward?.type !== "match" ||
      !Number.isFinite(Number(definition.reward.rate)) ||
      Number(definition.reward.rate) <= 0
    ) {
      continue;
    }
    return { incentive, definition };
  }
  return null;
}

export function buildCardIncentivePurchaseProjection({
  card,
  earnedRewardValueUsd,
  spendAmountUsd,
  transactionDate,
  transaction,
  cardIncentives = [],
  definitions = getActivePublicCardIncentives() as IncentiveDefinition[],
}: BuildPurchaseProjectionOptions): CardIncentivePurchaseProjection | null {
  const cardId = String(card?.id || "").trim();
  const spend = money(spendAmountUsd);
  const earned = money(earnedRewardValueUsd);
  const purchaseDate = dateKey(transactionDate || transaction?.date || new Date());
  if (!cardId || spend <= 0 || earned <= 0 || !purchaseDate) return null;
  if (transaction && !isEligibleEarningsMatchTransaction(transaction)) return null;

  const eligible = findEligibleEarningsMatch({
    cardId,
    purchaseDate,
    cardIncentives,
    definitions,
  });
  if (!eligible) return null;

  const rewardLine: TransactionRecord =
    transaction ||
    {
      id: `incentive-preview:${cardId}`,
      date: purchaseDate,
      amount: spend,
      category: "shopping",
      description: "Eligible purchase preview",
    };
  const projection = calculateEarningsMatchProjection(
    [{
      transaction: rewardLine,
      eligibleRewardValueUsd: earned,
      matchesTrackedCard: true,
    }],
    {
      matchRate: Number(eligible.definition.reward?.rate) || 1,
      capAmount: eligible.definition.reward?.capAmount,
    }
  );
  if (projection.estimatedMatchValueUsd <= 0) return null;

  const earnedYield = yieldRate((earned / spend) * 100);
  const projectedMatchYield = yieldRate((projection.estimatedMatchValueUsd / spend) * 100);
  return {
    incentiveId: eligible.incentive.id,
    definitionId: eligible.incentive.definitionId,
    cardId,
    cardName: String(card.nickname || card.name || eligible.incentive.cardName || "Card"),
    earnedRewardValueUsd: earned,
    projectedMatchValueUsd: projection.estimatedMatchValueUsd,
    projectedTotalValueUsd: money(earned + projection.estimatedMatchValueUsd),
    earnedYield,
    projectedMatchYield,
    guidanceYield: yieldRate(earnedYield + projectedMatchYield),
    earnedLabel: EARNED_NOW_LABEL,
    projectedLabel: PROJECTED_MATCH_LABEL,
    issuerReportedLabel: ISSUER_REPORTED_LABEL,
    caveat: PROJECTED_MATCH_CAVEAT,
  };
}

export function rankCardsWithProjectedIncentives<T extends IncentiveRankedCard>({
  cards,
  cardIncentives = [],
  spendAmountUsd,
  transactionDate,
  transaction,
  definitions,
}: {
  cards: T[];
  cardIncentives?: unknown;
  spendAmountUsd?: number;
  transactionDate?: string | Date | null;
  transaction?: TransactionRecord | null;
  definitions?: IncentiveDefinition[];
}): IncentiveGuidedCard<T>[] {
  const spend = money(spendAmountUsd) || 100;
  return cards
    .map((card, originalIndex) => {
      const earnedYield = yieldRate(card.effectiveYield);
      const projection = buildCardIncentivePurchaseProjection({
        card,
        earnedRewardValueUsd: money((spend * earnedYield) / 100),
        spendAmountUsd: spend,
        ...(transactionDate !== undefined ? { transactionDate } : {}),
        ...(transaction !== undefined ? { transaction } : {}),
        cardIncentives,
        ...(definitions ? { definitions } : {}),
      });
      return {
        card: {
          ...card,
          cardIncentiveProjection: projection,
          guidanceYield: projection?.guidanceYield || earnedYield,
        } as IncentiveGuidedCard<T>,
        originalIndex,
      };
    })
    .sort((left, right) => {
      const leftCard = left.card;
      const rightCard = right.card;
      const leftAvailable = Number(leftCard.availableCredit);
      const rightAvailable = Number(rightCard.availableCredit);
      const leftCanCover = !Number.isFinite(leftAvailable) || leftAvailable < 0 || leftAvailable >= spend;
      const rightCanCover = !Number.isFinite(rightAvailable) || rightAvailable < 0 || rightAvailable >= spend;
      if (leftCanCover !== rightCanCover) return leftCanCover ? -1 : 1;
      const guidanceDifference =
        Number(rightCard.guidanceYield || rightCard.effectiveYield || 0) -
        Number(leftCard.guidanceYield || leftCard.effectiveYield || 0);
      if (guidanceDifference !== 0) return guidanceDifference;
      const utilizationDifference =
        Number(leftCard.utilization || 0) - Number(rightCard.utilization || 0);
      if (utilizationDifference !== 0) return utilizationDifference;
      return left.originalIndex - right.originalIndex;
    })
    .map((entry) => entry.card);
}

export function getProjectedIncentiveValue(
  projection: CardIncentivePurchaseProjection | null | undefined
) {
  return money(projection?.projectedMatchValueUsd);
}
