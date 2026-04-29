import type { Card as PortfolioCard, CustomValuations } from "../types/index.js";

import { normalizeRewardOffers } from "./rewardOffers.js";
import type { RewardOffer } from "./rewardOffers.js";
import {
  SIGNUP_BONUS_PROGRESS_CACHE_KEY,
  buildSignupBonusProgressList,
  normalizeSignupBonusProgressCache,
  normalizeSignupBonuses,
} from "./signupBonuses.js";
import type { SignupBonusProgress } from "./signupBonuses.js";
import { getHydratedStoredTransactions } from "./storedTransactions.js";
import { db } from "./utils.js";

export const ACTIVE_OFFERS_KEY = "cw-active-offers";
export const SIGNUP_BONUSES_KEY = "cw-signup-bonuses";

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

export async function loadRewardDecisionContext({
  cards,
  customValuations = {},
}: {
  cards?: PortfolioCard[] | null;
  customValuations?: CustomValuations | null;
}) {
  const [storedOffers, storedBonuses, storedTransactions, storedProgressCache] = await Promise.all([
    db.get(ACTIVE_OFFERS_KEY),
    db.get(SIGNUP_BONUSES_KEY),
    getHydratedStoredTransactions().catch(() => ({ data: [] })),
    db.get(SIGNUP_BONUS_PROGRESS_CACHE_KEY).catch(() => null),
  ]);
  const activeOffers = normalizeRewardOffers(storedOffers);
  const signupBonuses = normalizeSignupBonuses(storedBonuses);
  const transactions = Array.isArray(storedTransactions?.data) ? storedTransactions.data : [];
  const signupBonusProgress = buildSignupBonusProgressList({
    bonuses: signupBonuses,
    cards: Array.isArray(cards) ? cards : [],
    transactions: transactions as never[],
    customValuations: customValuations || {},
    progressCache: normalizeSignupBonusProgressCache(storedProgressCache),
  }).filter((item) => item.status !== "completed" && item.status !== "expired");

  return {
    activeOffers,
    signupBonusProgress,
  };
}

export function buildRewardDecisionPromptContext({
  activeOffers,
  signupBonusProgress,
}: {
  activeOffers?: RewardOffer[] | null;
  signupBonusProgress?: SignupBonusProgress[] | null;
}) {
  const offers = (Array.isArray(activeOffers) ? activeOffers : []).slice(0, 12).map((offer) => ({
    cardId: offer.cardId || null,
    cardName: offer.cardName || null,
    target: offer.merchantName || offer.category || "eligible purchase",
    category: offer.category || null,
    benefit: offerBenefit(offer),
    minSpend: money(offer.minSpend),
    maxReward: money(offer.maxReward),
    expiresAt: offer.expiresAt || null,
    note: offer.notes || null,
  }));

  const welcomeBonuses = (Array.isArray(signupBonusProgress) ? signupBonusProgress : []).slice(0, 8).map((progress) => ({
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
  }));

  if (offers.length === 0 && welcomeBonuses.length === 0) return null;
  return {
    activeOfferCount: offers.length,
    activeWelcomeBonusCount: welcomeBonuses.length,
    rankingInstruction:
      "When recommending card use, include activated offers and active welcome bonus spend only when the purchase is eligible, practical, and does not encourage unnecessary spending.",
    offers,
    welcomeBonuses,
  };
}
