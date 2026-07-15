import type { Card as PortfolioCard, CustomValuations } from "../types/index.js";

import {
  CONFIRMED_RECEIVED_LABEL,
  EARNED_NOW_LABEL,
  ISSUER_REPORTED_LABEL,
  PROJECTED_MATCH_CAVEAT,
  PROJECTED_MATCH_LABEL,
} from "./cardIncentiveRecommendation.js";
import { loadCardIncentives, normalizeCardIncentives } from "./cardIncentives.js";
import { buildDemoRewardArtifacts, buildDemoTransactions, DEMO_SCENARIO_ORDER } from "./demoScenario.js";
import {
  getEffectiveRewardOfferUsedValue,
  getRewardOfferPeriod,
  getRewardOfferUtilizationTarget,
  hydrateRewardOffersWithTransactions,
  isRewardOfferActionable,
  normalizeRewardOffers,
} from "./rewardOffers.js";
import type { RewardOffer } from "./rewardOffers.js";
import {
  SIGNUP_BONUS_PROGRESS_CACHE_KEY,
  buildSignupBonusProgressList,
  normalizeSignupBonusProgressCache,
  normalizeSignupBonuses,
} from "./signupBonuses.js";
import type { SignupBonusProgress } from "./signupBonuses.js";
import { normalizeMerchantName } from "../../shared/merchantIdentity.js";
import { getHydratedStoredTransactions } from "./storedTransactions.js";
import { analyzeTransactionRewards, buildRewardReviewTransactions } from "./tabs/transactionFeed/derived";
import { loadMerchantCategoryRules } from "./tabs/transactionFeed/merchantCategoryRules";
import type { TransactionRecord } from "./tabs/transactionFeed/types";
import { db } from "./utils.js";

export const ACTIVE_OFFERS_KEY = "cw-active-offers";
export const SIGNUP_BONUSES_KEY = "cw-signup-bonuses";

type RewardDecisionTransaction = TransactionRecord & {
  merchantName?: string | null;
  optimalCard?: TransactionRecord["optimalCard"] & { cardName?: string | null };
};

function money(value: unknown) {
  const number = Number(value) || 0;
  return Math.round(number * 100) / 100;
}

function offerBenefit(offer: RewardOffer) {
  const percentBack = Number(offer.percentBack) || 0;
  const fixedValue = Number(offer.fixedValue) || 0;
  if (percentBack > 0 && fixedValue > 0) return `${percentBack}% back plus $${money(fixedValue)}`;
  if (percentBack > 0) return `${percentBack}% back`;
  if (fixedValue > 0) return `$${money(fixedValue)} back`;
  return "tracked offer";
}

function normalizeReviewMerchantKey(merchantName: string) {
  const descriptor = merchantName.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
  if (/^nys dtf\b/.test(descriptor)) return "nys dtf";
  return normalizeMerchantName(merchantName) || descriptor;
}

// A "reviewable decision" is a merchant, not a transaction: 261 raw missed
// transactions is noise, but "Starbucks keeps landing on the wrong card" is
// one decision. Dedupe across the full lookback set (not the capped details).
export function aggregateReviewMerchants(
  missedTransactions: Array<{ merchantName?: string | null; delta?: number | null }>
): Array<{ merchantName: string; totalDelta: number; txnCount: number }> {
  const merchantAggregates = new Map<string, { merchantName: string; totalDelta: number; txnCount: number }>();
  for (const transaction of missedTransactions) {
    const merchantName = String(transaction.merchantName || "").trim() || "Other merchants";
    const key = normalizeReviewMerchantKey(merchantName);
    const existing = merchantAggregates.get(key) || { merchantName, totalDelta: 0, txnCount: 0 };
    existing.totalDelta = money(existing.totalDelta + (Number(transaction.delta) || 0));
    existing.txnCount += 1;
    merchantAggregates.set(key, existing);
  }
  return [...merchantAggregates.values()].sort((left, right) => right.totalDelta - left.totalDelta);
}

export async function loadRewardDecisionContext({
  cards,
  customValuations = {},
  includeLoyaltyPointsEstimate = false,
}: {
  cards?: PortfolioCard[] | null;
  customValuations?: CustomValuations | null;
  includeLoyaltyPointsEstimate?: boolean;
}) {
  const cardList = Array.isArray(cards) ? cards : [];
  const demoScenarioId = DEMO_SCENARIO_ORDER.find((scenarioId) =>
    cardList.some((card) => String(card?.id || "").startsWith(`demo-${scenarioId.replaceAll("_", "-")}-`))
  );
  const demoArtifacts = demoScenarioId ? buildDemoRewardArtifacts(new Date(), demoScenarioId) : null;
  const [storedOffers, storedBonuses, storedTransactions, storedProgressCache, merchantCategoryRules, cardIncentives] = demoArtifacts
    ? [
        demoArtifacts.activeOffers,
        demoArtifacts.signupBonuses,
        { data: buildDemoTransactions(new Date(), demoScenarioId) },
        null,
        [],
        demoArtifacts.cardIncentives,
      ]
    : await Promise.all([
        db.get(ACTIVE_OFFERS_KEY),
        db.get(SIGNUP_BONUSES_KEY),
        getHydratedStoredTransactions().catch(() => ({ data: [] })),
        db.get(SIGNUP_BONUS_PROGRESS_CACHE_KEY).catch(() => null),
        loadMerchantCategoryRules().catch(() => []),
        loadCardIncentives().catch(() => []),
      ]);
  const signupBonuses = normalizeSignupBonuses(storedBonuses);
  const transactions = Array.isArray(storedTransactions?.data) ? storedTransactions.data : [];
  const activeOffers = hydrateRewardOffersWithTransactions(normalizeRewardOffers(storedOffers), transactions as never[])
    .filter((offer) => isRewardOfferActionable(offer));
  const signupBonusProgress = buildSignupBonusProgressList({
    bonuses: signupBonuses,
    cards: cardList,
    transactions: transactions as never[],
    customValuations: customValuations || {},
    progressCache: normalizeSignupBonusProgressCache(storedProgressCache),
  }).filter((item) => item.status !== "completed" && item.status !== "expired");
  const rewardAnalysis = analyzeTransactionRewards(
    transactions as never[],
    cardList,
    customValuations || {},
    activeOffers,
    { lookbackDays: 90, merchantCategoryRules, cardIncentives }
  );
  const missedTransactions = buildRewardReviewTransactions(rewardAnalysis.transactions as RewardDecisionTransaction[])
    .map((transaction) => ({
      id: transaction.id || null,
      date: transaction.date,
      merchantName: transaction.merchantName || transaction.description || transaction.name || "Transaction",
      amount: money(transaction.amount),
      usedCard: transaction.rewardComparison?.usedDisplayName || transaction.accountName || null,
      actualRewardValue: money(transaction.rewardComparison?.actualRewardValue),
      optimalCard: transaction.optimalCard?.name || (transaction.optimalCard as { cardName?: string | null } | null | undefined)?.cardName || null,
      optimalRewardValue: money(transaction.rewardComparison?.optimalRewardValue),
      delta: money(transaction.rewardComparison?.incrementalRewardValue),
      reasoning: transaction.rewardComparison?.recommendationReasoning || transaction.optimalCard?.rewardReasoning || null,
    }));
  const missedRewardsByMonth = new Map<string, number>();
  for (const transaction of missedTransactions) {
    const month = String(transaction.date || "").slice(0, 7);
    if (!/^\d{4}-\d{2}$/.test(month)) continue;
    missedRewardsByMonth.set(month, money((missedRewardsByMonth.get(month) || 0) + transaction.delta));
  }

  const reviewMerchants = aggregateReviewMerchants(missedTransactions);
  const totalMissedValue = money(missedTransactions.reduce((sum, transaction) => sum + transaction.delta, 0));
  const loyaltyEstimate = includeLoyaltyPointsEstimate
    ? await (await import("./loyaltyPrograms.js")).loadLoyaltyProgramsEstimatedValue(db, customValuations || {})
    : 0;

  return {
    activeOffers,
    signupBonusProgress,
    loyaltyEstimate,
    cardIncentives,
    missedRewards: {
      lookbackDays: 90,
      totalMissedValue,
      totalTransactionsEvaluated: rewardAnalysis.summary.totalTxns,
      missedTransactionCount: missedTransactions.length,
      reviewMerchantCount: reviewMerchants.length,
      topReviewMerchants: reviewMerchants.slice(0, 8),
      monthlyTotals: [...missedRewardsByMonth.entries()].map(([month, missedValue]) => ({ month, missedValue })),
      details: missedTransactions.slice(0, 50),
    },
  };
}

export function buildRewardDecisionPromptContext({
  activeOffers,
  signupBonusProgress,
  missedRewards,
  cardIncentives,
  referenceDate = new Date(),
}: {
  activeOffers?: RewardOffer[] | null;
  signupBonusProgress?: SignupBonusProgress[] | null;
  cardIncentives?: unknown;
  missedRewards?: {
    lookbackDays?: number;
    totalMissedValue?: number;
    totalTransactionsEvaluated?: number;
    missedTransactionCount?: number;
    monthlyTotals?: Array<{ month: string; missedValue: number }>;
    details?: unknown[];
  } | null;
  referenceDate?: Date;
}) {
  const offers = (Array.isArray(activeOffers) ? activeOffers : []).filter((offer) => isRewardOfferActionable(offer, referenceDate)).slice(0, 12).map((offer) => {
    const utilizationTarget = getRewardOfferUtilizationTarget(offer);
    const usedValue = getEffectiveRewardOfferUsedValue(offer, referenceDate);
    return {
      cardId: offer.cardId || null,
      cardName: offer.cardName || null,
      target: offer.merchantName || offer.category || "eligible purchase",
      category: offer.category || null,
      benefit: offerBenefit(offer),
      minSpend: money(offer.minSpend),
      maxReward: money(offer.maxReward),
      period: getRewardOfferPeriod(offer),
      periodLimit: money(offer.periodLimit),
      usedValue: money(usedValue),
      remainingValue: utilizationTarget > 0 ? money(Math.max(0, utilizationTarget - usedValue)) : null,
      startsAt: offer.startsAt || null,
      expiresAt: offer.expiresAt || null,
      note: offer.notes || null,
    };
  });

  const progressItems = Array.isArray(signupBonusProgress) ? signupBonusProgress : [];
  const isRetiredBonus = (progress: { status?: unknown }) => {
    const status = String(progress?.status || "").toLowerCase();
    return status === "completed" || status === "expired";
  };
  const mapWelcomeBonus = (progress: typeof progressItems[number]) => ({
    cardId: progress.bonus.cardId,
    cardName: progress.card?.name || progress.bonus.cardName || "Card",
    reward: `${Math.round(progress.bonus.rewardAmount).toLocaleString("en-US")} ${progress.bonus.rewardCurrency}`,
    rewardValue: money(progress.rewardValue),
    spendRequired: money(progress.bonus.spendRequired),
    spendRemaining: money(progress.remainingSpend),
    progressPct: progress.progressPct,
    daysLeft: progress.daysLeft,
    requiredDailySpend: money(progress.requiredDailySpend),
    effectiveBonusYield: progress.bonusYield,
    status: progress.status,
    dataStatus: progress.dataStatus,
    deadline: progress.bonus.endDate || null,
  });
  const welcomeBonuses = progressItems.filter((progress) => !isRetiredBonus(progress)).slice(0, 8).map(mapWelcomeBonus);
  const retiredWelcomeBonuses = progressItems.filter(isRetiredBonus).slice(0, 6).map(mapWelcomeBonus);

  const incentiveItems = normalizeCardIncentives(cardIncentives)
    .filter((incentive) => !incentive.archivedAt)
    .slice(0, 12)
    .map((incentive) => {
      const confirmedValue =
        incentive.status === "received" ? money(incentive.confirmedPayout?.valueUsd) : 0;
      const projectedValue =
        confirmedValue > 0 || incentive.status === "cancelled" || incentive.status === "missed"
          ? 0
          : money(incentive.projection?.estimatedValueUsd);
      const projectedLabel =
        incentive.kind === "earnings_match"
          ? PROJECTED_MATCH_LABEL
          : "Projected checklist credit — not realized";
      return {
        kind: incentive.kind,
        cardId: incentive.cardId,
        cardName: incentive.cardName,
        issuer: incentive.issuer,
        status: incentive.status,
        accountOpenedAt: incentive.accountOpenedAt || null,
        matchEndsAt: incentive.matchEndsAt || null,
        earnedNowLabel: EARNED_NOW_LABEL,
        projectedLabel,
        issuerReportedLabel: ISSUER_REPORTED_LABEL,
        confirmedLabel: CONFIRMED_RECEIVED_LABEL,
        projectedValue,
        confirmedValue,
        valueStatus:
          confirmedValue > 0
            ? CONFIRMED_RECEIVED_LABEL
            : incentive.status === "awaiting_post"
              ? ISSUER_REPORTED_LABEL
              : projectedValue > 0
                ? projectedLabel
                : "Tracking only",
        purchaseProjectionEligible: Boolean(
          incentive.kind === "earnings_match" &&
          incentive.eligibilityConfirmedAt &&
          incentive.accountOpenedAt &&
          incentive.matchEndsAt &&
          !incentive.archivedAt &&
          incentive.status !== "received" &&
          incentive.status !== "cancelled" &&
          incentive.status !== "missed"
        ),
        delayedPostingCaveat: PROJECTED_MATCH_CAVEAT,
      };
    });

  const hasMissedRewards = Number(missedRewards?.totalMissedValue || 0) > 0;
  if (offers.length === 0 && welcomeBonuses.length === 0 && retiredWelcomeBonuses.length === 0 && incentiveItems.length === 0 && !hasMissedRewards) return null;
  return {
    activeOfferCount: offers.length,
    activeWelcomeBonusCount: welcomeBonuses.length,
    retiredWelcomeBonusCount: retiredWelcomeBonuses.length,
    activeCardIncentiveCount: incentiveItems.length,
    rankingInstruction:
      "When recommending card use, include activated offers and active welcome bonus spend only when the purchase is eligible, practical, and does not encourage unnecessary spending. Apply an eligible earnings-match projection only after normal catalog, cap, and activated-offer math. Label base purchase rewards Earned now and the delayed estimate Projected first-year match. Projected value is never realized; issuer-reported value remains uncounted until the user marks it Confirmed received. Never turn a fixed checklist credit into per-purchase yield. Expired or fully used activated offers are hidden from active ranking value. Completed or expired welcome bonuses are follow-up cleanup items, not active ranking value.",
    offers,
    welcomeBonuses,
    retiredWelcomeBonuses,
    cardIncentives: incentiveItems,
    missedRewards: hasMissedRewards
      ? {
          lookbackDays: missedRewards?.lookbackDays || 90,
          totalMissedValue: money(missedRewards?.totalMissedValue),
          totalTransactionsEvaluated: Number(missedRewards?.totalTransactionsEvaluated) || 0,
          missedTransactionCount: Number(missedRewards?.missedTransactionCount) || 0,
          monthlyTotals: Array.isArray(missedRewards?.monthlyTotals) ? missedRewards.monthlyTotals : [],
          details: Array.isArray(missedRewards?.details) ? missedRewards.details.slice(0, 25) : [],
        }
      : null,
  };
}
