import type { Card as PortfolioCard, CustomValuations } from "../types/index.js";

import {
  CONFIRMED_RECEIVED_LABEL,
  ISSUER_REPORTED_LABEL,
} from "./cardIncentiveRecommendation.js";
import { loadCardIncentives, normalizeCardIncentives } from "./cardIncentives.js";
import { buildDemoRewardArtifacts, buildDemoTransactions, DEMO_SCENARIO_ORDER } from "./demoScenario.js";
import {
  buildHomeRewardOpportunityEvidence,
  isHomeRewardSourceFresh,
} from "./homeRewardOpportunityEvidence.js";
import {
  hydrateRewardOffersWithTransactions,
  isRewardOfferActionable,
  isTrackedRewardOfferEvidenceCurrent,
  normalizeRewardOffers,
} from "./rewardOffers.js";
import type { RewardOffer } from "./rewardOffers.js";
import { SIGNUP_BONUSES_KEY } from "./signupBonusCleanup.js";
import {
  SIGNUP_BONUS_PROGRESS_CACHE_KEY,
  buildSignupBonusProgressList,
  normalizeSignupBonusProgressCache,
  normalizeSignupBonuses,
} from "./signupBonuses.js";
import type { SignupBonusProgress } from "./signupBonuses.js";
import {
  resolveSignupBonusTransactionScopeCompleteness,
} from "./signupBonusTransactionScope.js";
import type { SignupBonusTransactionSnapshotStatus } from "./signupBonusTransactionScope.js";
import { isRewardReviewCardActive } from "./rewardReviewEligibility.js";
import { getHydratedStoredTransactions } from "./storedTransactions.js";
import { analyzeTransactionRewards, buildRewardReviewTransactions } from "./tabs/transactionFeed/derived";
import { applyMerchantCategoryRules, loadMerchantCategoryRules } from "./tabs/transactionFeed/merchantCategoryRules";
import type { MerchantCategoryRule } from "./tabs/transactionFeed/merchantCategoryRules";
import type { TransactionRecord } from "./tabs/transactionFeed/types";
import { db } from "./utils.js";

export const ACTIVE_OFFERS_KEY = "cw-active-offers";

export {
  MAX_HOME_REWARD_SOURCE_AGE_MS,
  aggregateReviewMerchants,
  buildHomeRewardOpportunityEvidence,
  isHomeRewardSourceFresh,
  normalizeReviewMerchantKey,
} from "./homeRewardOpportunityEvidence.js";
export type { ReviewMerchantAggregate } from "./homeRewardOpportunityEvidence.js";
export { SIGNUP_BONUSES_KEY };
export { isSignupBonusTransactionScopeComplete } from "./signupBonusTransactionScope.js";

type RewardDecisionTransaction = TransactionRecord & {
  itemId?: string | null;
  merchantName?: string | null;
  optimalCard?: TransactionRecord["optimalCard"] & { cardName?: string | null };
};

export function partitionSignupBonusProgressForDecisions(progress: SignupBonusProgress[] | null | undefined) {
  const items = Array.isArray(progress) ? progress : [];
  return {
    active: items.filter((item) => !item.bonus.payoutEvidence && item.status !== "target_reached" && item.status !== "expired"),
    payoutFollowUp: items.filter((item) => item.status === "target_reached" && !item.bonus.payoutEvidence),
  };
}

function completeTransactionItemIds(snapshot: SignupBonusTransactionSnapshotStatus | null | undefined) {
  return new Set(
    snapshot?.kind === "full" && Array.isArray(snapshot.completeItemIds)
      ? snapshot.completeItemIds.map((itemId) => String(itemId || "").trim()).filter(Boolean)
      : []
  );
}

function transactionItemId(transaction: unknown) {
  const record = transaction && typeof transaction === "object"
    ? transaction as Record<string, unknown>
    : {};
  return String(record.itemId || record.item_id || record._plaidConnectionId || "").trim();
}

export function prepareHomeRewardAnalysisScope({
  transactions = [],
  cards = [],
  merchantCategoryRules = [],
}: {
  transactions?: TransactionRecord[];
  cards?: PortfolioCard[];
  merchantCategoryRules?: MerchantCategoryRule[];
}) {
  return {
    transactions: applyMerchantCategoryRules(transactions, merchantCategoryRules),
    cards: cards.filter(isRewardReviewCardActive),
  };
}

function money(value: unknown) {
  const number = Number(value) || 0;
  return Math.round(number * 100) / 100;
}

function mapMissedRewardTransactions({
  analysisTransactions,
  transactionSnapshot,
  sourceScopeOverride = false,
}: {
  analysisTransactions: RewardDecisionTransaction[];
  transactionSnapshot?: SignupBonusTransactionSnapshotStatus | null;
  sourceScopeOverride?: boolean;
}) {
  return buildRewardReviewTransactions(analysisTransactions).map((transaction) => ({
    id: transaction.id || null,
    date: transaction.date,
    merchantName: String(transaction.merchantName || transaction.description || transaction.name || "").trim(),
    amount: money(transaction.amount),
    usedCard: transaction.rewardComparison?.usedDisplayName || transaction.accountName || null,
    usedCardMatched: transaction.rewardComparison?.usedCardMatched === true,
    usedCardMatchConfidence: transaction.rewardComparison?.usedCardMatchConfidence || "none",
    sourceScopeComplete: Boolean(
      sourceScopeOverride || completeTransactionItemIds(transactionSnapshot).has(transactionItemId(transaction))
    ),
    ruleEvidenceVerified: transaction.rewardComparison?.homeEvidenceQualified === true,
    actualRewardValue: money(transaction.rewardComparison?.actualRewardValue),
    optimalCard: transaction.optimalCard?.name || (transaction.optimalCard as { cardName?: string | null } | null | undefined)?.cardName || null,
    optimalRewardValue: money(transaction.rewardComparison?.optimalRewardValue),
    delta: money(transaction.rewardComparison?.incrementalRewardValue),
    reasoning: transaction.rewardComparison?.recommendationReasoning || transaction.optimalCard?.rewardReasoning || null,
  }));
}

export async function loadRewardDecisionContext({
  cards,
  customValuations = {},
  includeLoyaltyPointsEstimate = false,
  includeLinkedSignupBonusProgress = true,
}: {
  cards?: PortfolioCard[] | null;
  customValuations?: CustomValuations | null;
  includeLoyaltyPointsEstimate?: boolean;
  includeLinkedSignupBonusProgress?: boolean;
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
        {
          data: buildDemoTransactions(new Date(), demoScenarioId),
          fetchedAt: new Date().toISOString(),
          stale: false,
        },
        null,
        [],
        demoArtifacts.cardIncentives,
      ]
    : await Promise.all([
        db.get(ACTIVE_OFFERS_KEY),
        db.get(SIGNUP_BONUSES_KEY),
        getHydratedStoredTransactions().catch(() => ({
          data: [],
          fetchedAt: "",
          stale: true,
          readFailed: true,
        })),
        db.get(SIGNUP_BONUS_PROGRESS_CACHE_KEY).catch(() => null),
        loadMerchantCategoryRules().catch(() => []),
        loadCardIncentives().catch(() => []),
      ]);
  const signupBonuses = normalizeSignupBonuses(storedBonuses);
  const transactions = Array.isArray(storedTransactions?.data) ? storedTransactions.data : [];
  const homeRewardScope = prepareHomeRewardAnalysisScope({
    transactions: transactions as TransactionRecord[],
    cards: cardList,
    merchantCategoryRules,
  });
  const categorizedTransactions = homeRewardScope.transactions;
  const rewardCards = homeRewardScope.cards;
  const storedTransactionReadFailed = Boolean(
    (storedTransactions as { readFailed?: boolean }).readFailed
  );
  const transactionSourceUnavailable =
    !storedTransactionReadFailed &&
    !storedTransactions.stale &&
    transactions.length === 0 &&
    !String(storedTransactions.fetchedAt || "").trim();
  const transactionSourceFresh = isHomeRewardSourceFresh({
    sourceStale: Boolean(storedTransactions.stale),
    sourceFetchedAt: storedTransactions.fetchedAt,
  });
  const transactionSnapshot = (storedTransactions as { transactionSnapshot?: SignupBonusTransactionSnapshotStatus | null })
    .transactionSnapshot || null;
  const activeOffers = hydrateRewardOffersWithTransactions(normalizeRewardOffers(storedOffers), categorizedTransactions as never[])
    .filter((offer) => isRewardOfferActionable(offer));
  const progressReferenceDate = new Date();
  const allSignupBonusProgress = buildSignupBonusProgressList({
    bonuses: signupBonuses,
    cards: cardList,
    transactions:
      transactionSourceFresh && includeLinkedSignupBonusProgress
        ? transactions as never[]
        : [],
    customValuations: customValuations || {},
    referenceDate: progressReferenceDate,
    progressCache: includeLinkedSignupBonusProgress
      ? normalizeSignupBonusProgressCache(storedProgressCache)
      : {},
    getTransactionScopeCompleteness: (card) => resolveSignupBonusTransactionScopeCompleteness({
      card,
      transactions,
      snapshot: transactionSnapshot,
      sourceFresh: includeLinkedSignupBonusProgress && transactionSourceFresh,
      sourceScopeOverride: Boolean(demoArtifacts),
    }),
  });
  const signupBonusPartitions = partitionSignupBonusProgressForDecisions(allSignupBonusProgress);
  const signupBonusProgress = signupBonusPartitions.active;
  const signupBonusFollowUpProgress = signupBonusPartitions.payoutFollowUp;
  const rewardAnalysis = analyzeTransactionRewards(
    categorizedTransactions as never[],
    rewardCards,
    customValuations || {},
    activeOffers,
    { lookbackDays: 90, merchantCategoryRules, cardIncentives }
  );
  const missedTransactions = mapMissedRewardTransactions({
    analysisTransactions: rewardAnalysis.transactions as RewardDecisionTransaction[],
    transactionSnapshot,
    sourceScopeOverride: Boolean(demoArtifacts),
  });
  const missedRewardsByMonth = new Map<string, number>();
  for (const transaction of missedTransactions) {
    const month = String(transaction.date || "").slice(0, 7);
    if (!/^\d{4}-\d{2}$/.test(month)) continue;
    missedRewardsByMonth.set(month, money((missedRewardsByMonth.get(month) || 0) + transaction.delta));
  }

  const homeRewardEvidence = buildHomeRewardOpportunityEvidence({
    missedTransactions,
    sourceStale: Boolean(storedTransactions.stale),
    sourceFetchedAt: storedTransactions.fetchedAt,
  });
  const totalMissedValue = money(missedTransactions.reduce((sum, transaction) => sum + transaction.delta, 0));
  const loyaltyEstimate = includeLoyaltyPointsEstimate
    ? await (await import("./loyaltyPrograms.js")).loadLoyaltyProgramsEstimatedValue(db, customValuations || {})
    : 0;

  return {
    activeOffers,
    signupBonusProgress,
    signupBonusFollowUpProgress,
    loyaltyEstimate,
    cardIncentives,
    missedRewards: {
      lookbackDays: 90,
      totalMissedValue,
      totalTransactionsEvaluated: rewardAnalysis.summary.totalTxns,
      missedTransactionCount: missedTransactions.length,
      sourceStale: homeRewardEvidence.sourceStale,
      sourceStatus: transactionSourceUnavailable
        ? "unavailable"
        : homeRewardEvidence.sourceStale
          ? "stale"
          : "fresh",
      sourceFetchedAt: homeRewardEvidence.sourceFetchedAt,
      latestEvidenceAt: homeRewardEvidence.latestEvidenceAt,
      ruleEvidenceVerified: !homeRewardEvidence.sourceStale && homeRewardEvidence.homeEligibleTransactionCount > 0,
      homeEligibleTransactionCount: homeRewardEvidence.homeEligibleTransactionCount,
      reviewMerchantCount: homeRewardEvidence.reviewMerchantCount,
      topReviewMerchants: homeRewardEvidence.topReviewMerchants,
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
    ruleEvidenceVerified?: boolean;
    monthlyTotals?: Array<{ month: string; missedValue: number }>;
    details?: unknown[];
  } | null;
  referenceDate?: Date;
}) {
  const offers = (Array.isArray(activeOffers) ? activeOffers : [])
    .filter((offer) => isRewardOfferActionable(offer, referenceDate))
    .slice(0, 12)
    .map((offer) => ({
      cardId: offer.cardId || null,
      cardName: offer.cardName || null,
      target: offer.merchantName || offer.category || "eligible purchase",
      category: offer.category || null,
      startsAt: offer.startsAt || null,
      expiresAt: offer.expiresAt || null,
      termsEvidenceVerified: isTrackedRewardOfferEvidenceCurrent(offer, referenceDate),
      valueStatus: "tracking_only",
    }));

  const progressItems = Array.isArray(signupBonusProgress) ? signupBonusProgress : [];
  const isRetiredBonus = (progress: { status?: unknown }) => {
    const status = String(progress?.status || "").toLowerCase();
    return status === "target_reached" || status === "expired";
  };
  const mapWelcomeBonus = (progress: typeof progressItems[number]) => ({
    cardId: progress.bonus.cardId,
    cardName: progress.card?.name || progress.bonus.cardName || "Card",
    status: progress.status,
    dataStatus: progress.dataStatus,
    deadline: progress.bonus.endDate || null,
    termsEvidenceVerified: false,
    valueStatus: "tracking_only",
  });
  const welcomeBonuses = progressItems.filter((progress) => !isRetiredBonus(progress)).slice(0, 8).map(mapWelcomeBonus);
  const retiredWelcomeBonuses = progressItems.filter(isRetiredBonus).slice(0, 6).map(mapWelcomeBonus);

  const incentiveItems = normalizeCardIncentives(cardIncentives)
    .filter((incentive) => !incentive.archivedAt)
    .slice(0, 12)
    .map((incentive) => {
      const confirmedPayout =
        incentive.status === "received" ? incentive.confirmedPayout : undefined;
      return {
        kind: incentive.kind,
        cardId: incentive.cardId,
        cardName: incentive.cardName,
        issuer: incentive.issuer,
        status: incentive.status,
        accountOpenedAt: incentive.accountOpenedAt || null,
        matchEndsAt: incentive.matchEndsAt || null,
        issuerReportedLabel: ISSUER_REPORTED_LABEL,
        confirmedLabel: CONFIRMED_RECEIVED_LABEL,
        ...(confirmedPayout ? { confirmedPayout } : {}),
        valueStatus:
          confirmedPayout
            ? CONFIRMED_RECEIVED_LABEL
            : incentive.status === "awaiting_post"
              ? ISSUER_REPORTED_LABEL + " — uncounted"
              : "Tracking only",
        termsEvidenceVerified: false,
        purchaseProjectionEligible: false,
      };
    });

  const hasMissedRewards =
    missedRewards?.ruleEvidenceVerified === true &&
    Number(missedRewards.totalMissedValue || 0) > 0;
  if (offers.length === 0 && welcomeBonuses.length === 0 && retiredWelcomeBonuses.length === 0 && incentiveItems.length === 0 && !hasMissedRewards) return null;
  return {
    activeOfferCount: offers.length,
    activeWelcomeBonusCount: welcomeBonuses.length,
    retiredWelcomeBonusCount: retiredWelcomeBonuses.length,
    activeCardIncentiveCount: incentiveItems.length,
    rankingInstruction:
      "Offer, welcome-bonus, and card-incentive entries are tracking state only. Their terms and projected values are not receipt-backed and must never change card ranking, purchase choice, or spending. Only a user-confirmed received incentive payout may be described as received. Expired or fully used offers and spend-target-reached or expired welcome bonuses are cleanup items. Missed-reward dollars may be used only when ruleEvidenceVerified is true.",
    offers,
    welcomeBonuses,
    retiredWelcomeBonuses,
    cardIncentives: incentiveItems,
    missedRewards: hasMissedRewards
      ? {
          lookbackDays: missedRewards.lookbackDays || 90,
          totalMissedValue: money(missedRewards.totalMissedValue),
          totalTransactionsEvaluated: Number(missedRewards.totalTransactionsEvaluated) || 0,
          missedTransactionCount: Number(missedRewards.missedTransactionCount) || 0,
          ruleEvidenceVerified: true,
          monthlyTotals: Array.isArray(missedRewards.monthlyTotals) ? missedRewards.monthlyTotals : [],
          details: Array.isArray(missedRewards.details)
            ? missedRewards.details.filter((detail) =>
                Boolean(detail && typeof detail === "object" && (detail as { ruleEvidenceVerified?: unknown }).ruleEvidenceVerified === true)
              ).slice(0, 25)
            : [],
        }
      : null,
  };
}
