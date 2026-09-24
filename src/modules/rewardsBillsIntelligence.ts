import type { Card, CustomValuations, MerchantCategory } from "../types/index.js";

import { inferMerchantIdentity } from "../../shared/merchantIdentity.js";
import { rankCardsWithProjectedIncentives, type CardIncentivePurchaseProjection } from "./cardIncentiveRecommendation.js";
import { categoryEvidenceQualifies, type CategoryEvidenceProvenance, type NearbyMerchantCandidate } from "./nearbyMerchants.js";
import { getRewardsCatalogMetadata, rankOptimalCards } from "./rewardsCatalog.js";
import type { RewardOffer } from "./rewardOffers.js";
import type { SignupBonusProgress } from "./signupBonuses.js";
import { formatRestrictedRewardRate } from "./restrictedRewardCurrencies.js";

export type RewardCatalogFreshnessStatus = "fresh" | "current" | "stale" | "expired" | "offline" | "unknown";

export interface RewardCatalogFreshness {
  status: RewardCatalogFreshnessStatus;
  version: string | null;
  syncedAt: string | null;
  reviewedAt: string | null;
  ageDays: number | null;
  rotatingGaps?: string[];
  label: string;
  detail: string;
}

export type RankedRewardCard = Card & {
  cardName?: string;
  multiplier: number;
  currency: string;
  effectiveYield: number;
  yield?: number;
  rewardNotes?: string | null;
  rewardOffer?: RewardOffer | null;
  rewardOfferValue?: number;
  rewardOfferYieldBoost?: number;
  signupBonusYieldBoost?: number;
  cardIncentiveProjection?: CardIncentivePurchaseProjection | null;
  guidanceYield?: number;
};

export interface NearbyRewardIntelligence {
  merchantName: string;
  rewardCategory: MerchantCategory;
  categoryConfidence: "high" | "medium" | "low";
  categoryEvidenceQualified: boolean;
  bestCard: RankedRewardCard | null;
  runnerUp: RankedRewardCard | null;
  reason: string;
  edgeLabel: string | null;
  activeOfferLabel: string | null;
  signupBonusLabel: string | null;
  incentiveLabel: string | null;
  incentiveCaveat: string | null;
  confidenceLabel: string;
  confidenceReasons: string[];
  freshness: RewardCatalogFreshness;
  recommendationScore: number;
}

export interface BillRewardCandidate {
  id?: string | null;
  name: string;
  amount?: number | string | null;
  category?: string | null;
  categoryEvidence?: CategoryEvidenceProvenance | null;
  chargedTo?: string | null;
  chargedToId?: string | null;
  nextDue?: string | null;
}

export interface BillRewardRecommendation {
  billName: string;
  rewardCategory: MerchantCategory;
  categoryEvidenceQualified: boolean;
  bestCard: RankedRewardCard | null;
  currentCard: RankedRewardCard | Card | null;
  runnerUp: RankedRewardCard | null;
  action: "move" | "keep" | "choose" | "review";
  headline: string;
  detail: string;
  valueEstimate: number;
  projectedValueEstimate: number;
  activeOfferLabel: string | null;
  signupBonusLabel: string | null;
  incentiveLabel: string | null;
  incentiveCaveat: string | null;
  confidenceLabel: string;
  confidenceReasons: string[];
  freshness: RewardCatalogFreshness;
}

function formatCategoryLabel(category: string) {
  if (category === "catch-all") return "Everyday Spend";
  return String(category || "catch-all").replace(/_/g, " ").replace(/\b\w/g, (char) => char.toUpperCase());
}

function formatCategoryPhrase(category: string) {
  return formatCategoryLabel(category).toLowerCase();
}

const REWARD_CATEGORY_ALIASES: Record<string, MerchantCategory> = {
  "food and drink": "dining",
  "food drink": "dining",
  restaurants: "dining",
  restaurant: "dining",
  coffee: "dining",
  groceries: "groceries",
  grocery: "groceries",
  supermarkets: "groceries",
  pharmacy: "drugstores",
  pharmacies: "drugstores",
  drugstore: "drugstores",
  "gas stations": "gas",
  fuel: "gas",
  transportation: "transit",
  rideshare: "transit",
  "ride share": "transit",
  "public transportation": "transit",
  "online shopping": "online_shopping",
  online: "online_shopping",
  "home improvement": "home_improvement",
  hardware: "home_improvement",
  "wholesale clubs": "wholesale_clubs",
  subscription: "catch-all",
  subscriptions: "catch-all",
  streaming: "streaming",
  utilities: "utilities",
  utility: "utilities",
  shipping: "shipping",
};

const VALID_REWARD_CATEGORIES = new Set<MerchantCategory>([
  "dining",
  "groceries",
  "gas",
  "travel",
  "transit",
  "online_shopping",
  "home_improvement",
  "wholesale_clubs",
  "streaming",
  "drugstores",
  "utilities",
  "shipping",
  "catch-all",
]);

const NON_REWARDABLE_BILL_CATEGORY_PATTERNS = [
  /\b(?:auto|automotive|car|vehicle)\b/i,
  /\b(?:loan|loans|debt|mortgage|financing|lease)\b/i,
  /\b(?:payment|payments|transfer|investment|contribution)\b/i,
];

const NON_REWARDABLE_BILL_NAME_PATTERNS = [
  /\b(?:auto|car|vehicle)\s+(?:loan|lease|payment|financ(?:e|ial|ing))\b/i,
  /\b(?:loan|mortgage|lease|debt)\s+(?:payment|autopay|auto pay)\b/i,
  /\b(?:acura|honda|toyota|ford|ally|gm|hyundai|kia|nissan|mazda|subaru|tesla)\s+(?:financial|finance|credit|payment|lease|loan)\b/i,
  /\b(?:student loan|mortgage|personal loan|auto loan)\b/i,
];

const VEHICLE_FINANCE_BRANDS = new Set(["acura", "honda", "toyota", "ford", "tesla"]);

function normalizeCategory(value: unknown): MerchantCategory {
  const raw = String(value || "").trim().toLowerCase().replace(/[_-]+/g, " ").replace(/\s+/g, " ");
  if (!raw) return "catch-all";
  const direct = raw.replace(/\s+/g, "_") as MerchantCategory;
  const alias = REWARD_CATEGORY_ALIASES[raw] || REWARD_CATEGORY_ALIASES[direct];
  if (alias && VALID_REWARD_CATEGORIES.has(alias)) return alias;
  if (VALID_REWARD_CATEGORIES.has(direct)) return direct;
  return "catch-all";
}

function isNonRewardableBill(bill: BillRewardCandidate, merchantIdentity: ReturnType<typeof inferMerchantIdentity>) {
  const name = String(bill?.name || "").trim();
  const rawCategory = String(bill?.category || "").trim();
  const rawSource = `${rawCategory} ${name}`.trim();
  if (NON_REWARDABLE_BILL_CATEGORY_PATTERNS.some((pattern) => pattern.test(rawCategory))) return true;
  if (NON_REWARDABLE_BILL_NAME_PATTERNS.some((pattern) => pattern.test(rawSource))) return true;
  const brand = String(merchantIdentity?.merchantBrand || "").trim();
  if (VEHICLE_FINANCE_BRANDS.has(brand)) return true;
  return false;
}

function hasSpecificRewardContext(merchantIdentity: ReturnType<typeof inferMerchantIdentity>, rawCategory: unknown, rewardCategory: MerchantCategory) {
  if (rewardCategory !== "catch-all") return true;
  const merchantCategoryText = String(merchantIdentity?.rewardCategory || "").trim();
  if (merchantCategoryText) {
    return normalizeCategory(merchantCategoryText) !== "catch-all" || Boolean(merchantIdentity?.merchantBrand);
  }
  const normalizedRaw = normalizeCategory(rawCategory);
  return normalizedRaw !== "catch-all";
}

function normalizeConfidence(value: unknown): "high" | "medium" | "low" {
  return value === "high" || value === "medium" || value === "low" ? value : "low";
}

function constrainMerchantIdentityToQualifiedCategory(
  merchantIdentity: ReturnType<typeof inferMerchantIdentity>,
  rewardCategory: MerchantCategory
) {
  return {
    ...merchantIdentity,
    merchantId: null,
    merchantKey: null,
    merchantBrand: null,
    merchantType: null,
    merchantMcc: null,
    rewardCategory,
    isTravelPortal: false,
    travelPortalBrand: null,
    isDirectTravelMerchant: false,
  };
}

function formatReward(card: RankedRewardCard | null) {
  if (!card) return "best available return";
  const multiplier = Number(card.multiplier || 0);
  const restricted = formatRestrictedRewardRate(multiplier, card.currency);
  if (restricted) return restricted;
  if (card.currency === "CASH") return `${multiplier}% cash back`;
  return `${multiplier}x`;
}

function getCardDisplayName(card?: (RankedRewardCard | Card | null)) {
  const ranked = card as RankedRewardCard | null | undefined;
  return String(card?.nickname || card?.name || ranked?.cardName || "this card").trim() || "this card";
}

function getYieldEdgeLabel(best: RankedRewardCard | null, runnerUp: RankedRewardCard | null) {
  if (!best || !runnerUp) return null;
  const edge = Number(best.effectiveYield || 0) - Number(runnerUp.effectiveYield || 0);
  if (!Number.isFinite(edge) || edge < 0.25) return null;
  const suffix = best.currency === "CASH" && runnerUp.currency === "CASH" ? "pts" : "yield";
  return `+${edge.toFixed(edge >= 1 ? 1 : 2)} ${suffix} vs next card`;
}

export function getRewardCatalogFreshness(referenceDate = new Date(), options: { cards?: Card[] } = {}): RewardCatalogFreshness {
  const metadata = getRewardsCatalogMetadata(referenceDate, options);
  return {
    status: metadata.status as RewardCatalogFreshnessStatus,
    version: metadata.version,
    syncedAt: metadata.syncedAt,
    reviewedAt: metadata.reviewedAt,
    ageDays: metadata.ageDays,
    rotatingGaps: metadata.rotatingGaps,
    label: metadata.label,
    detail: metadata.detail,
  };
}

function findActiveSignupBonus(card: RankedRewardCard | null, signupBonusProgress: SignupBonusProgress[] = []) {
  if (!card) return null;
  return signupBonusProgress.find((progress) => {
    if (!progress || progress.status === "target_reached" || progress.status === "expired") return false;
    const progressCardId = progress.card?.id || progress.bonus.cardId;
    return progressCardId === card.id && progress.remainingSpend > 0;
  }) || null;
}

function getSignupBonusYieldBoost(card: RankedRewardCard, signupBonusProgress: SignupBonusProgress[] = [], spendAmount = 0) {
  const progress = findActiveSignupBonus(card, signupBonusProgress);
  const spend = Math.max(0, Number(spendAmount) || 0);
  if (!progress || spend <= 0) return 0;
  const remainingSpend = Math.max(0, Number(progress.remainingSpend) || 0);
  const bonusYield = Math.max(0, Number(progress.bonusYield) || 0);
  if (remainingSpend <= 0 || bonusYield <= 0) return 0;
  const eligibleSpend = Math.min(spend, remainingSpend);
  return Math.round(((eligibleSpend / spend) * bonusYield) * 100) / 100;
}

function sortRankedRewardCards(cards: RankedRewardCard[], spendAmount = 0) {
  const spend = Math.max(0, Number(spendAmount) || 0);
  return [...cards].sort((left, right) => {
    const leftCredit = Number(left?.limit ?? left?.creditLimit);
    const rightCredit = Number(right?.limit ?? right?.creditLimit);
    const leftBalance = Number(left?.balance) || 0;
    const rightBalance = Number(right?.balance) || 0;
    const leftAvailable = leftCredit > 0 ? Math.max(0, leftCredit - leftBalance) : null;
    const rightAvailable = rightCredit > 0 ? Math.max(0, rightCredit - rightBalance) : null;
    const leftCanCover = leftAvailable == null || spend <= 0 || leftAvailable >= spend;
    const rightCanCover = rightAvailable == null || spend <= 0 || rightAvailable >= spend;
    if (leftCanCover !== rightCanCover) return leftCanCover ? -1 : 1;
    const leftGuidanceYield = Number(left.guidanceYield || left.effectiveYield);
    const rightGuidanceYield = Number(right.guidanceYield || right.effectiveYield);
    if (rightGuidanceYield !== leftGuidanceYield) return rightGuidanceYield - leftGuidanceYield;
    const leftUtilization = leftCredit > 0 ? leftBalance / leftCredit : 0;
    const rightUtilization = rightCredit > 0 ? rightBalance / rightCredit : 0;
    if (leftUtilization !== rightUtilization) return leftUtilization - rightUtilization;
    return String(left.cardName || left.name || "").localeCompare(String(right.cardName || right.name || ""));
  });
}

function includeSignupBonusYield(cards: RankedRewardCard[], signupBonusProgress: SignupBonusProgress[] = [], spendAmount = 0) {
  if (!Array.isArray(cards) || cards.length === 0 || !Array.isArray(signupBonusProgress) || signupBonusProgress.length === 0) {
    return cards;
  }
  const enriched = cards.map((card) => {
    const boost = getSignupBonusYieldBoost(card, signupBonusProgress, spendAmount);
    if (boost <= 0) return card;
    const effectiveYield = Math.round((Number(card.effectiveYield || 0) + boost) * 100) / 100;
    return {
      ...card,
      effectiveYield,
      yield: effectiveYield,
      signupBonusYieldBoost: boost,
      guidanceYield: Math.round((effectiveYield + Number(card.cardIncentiveProjection?.projectedMatchYield || 0)) * 100) / 100,
    };
  });
  return sortRankedRewardCards(enriched, spendAmount);
}

export function buildNearbyRewardIntelligence({
  candidate,
  cards,
  customValuations = {},
  activeOffers = [],
  signupBonusProgress = [],
  cardIncentives = [],
  usedCaps,
  spendAmount,
  referenceDate = new Date(),
  evidenceMode,
}: {
  candidate: NearbyMerchantCandidate;
  cards: Card[];
  customValuations?: CustomValuations;
  activeOffers?: RewardOffer[];
  signupBonusProgress?: SignupBonusProgress[];
  cardIncentives?: unknown;
  usedCaps?: Record<string, unknown>;
  spendAmount?: number;
  referenceDate?: Date;
  evidenceMode?: "verified" | "manual-preview";
}): NearbyRewardIntelligence {
  const manualPreview = evidenceMode === "manual-preview";
  const merchantIdentity = inferMerchantIdentity({
    merchantName: candidate.name,
    category: candidate.category,
  });
  const candidateCategory = normalizeCategory(candidate.category);
  const categoryEvidenceQualified = categoryEvidenceQualifies(candidate.categoryEvidence, {
    category: candidateCategory,
    recordId: candidate.id,
  });
  const rewardCategory = manualPreview
    ? normalizeCategory(merchantIdentity.rewardCategory || candidate.category)
    : candidateCategory;
  const categoryConfidence = manualPreview
    ? normalizeConfidence(merchantIdentity.confidence || candidate.confidence)
    : normalizeConfidence(candidate.confidence);
  const rankingMerchantIdentity = manualPreview
    ? merchantIdentity
    : constrainMerchantIdentityToQualifiedCategory(merchantIdentity, rewardCategory);
  const freshness = getRewardCatalogFreshness(referenceDate, { cards });
  if (!manualPreview && !categoryEvidenceQualified) {
    return {
      merchantName: candidate.name,
      rewardCategory,
      categoryConfidence,
      categoryEvidenceQualified,
      bestCard: null,
      runnerUp: null,
      reason: "Verify merchant category before choosing a card",
      edgeLabel: null,
      activeOfferLabel: null,
      signupBonusLabel: null,
      incentiveLabel: null,
      incentiveCaveat: null,
      confidenceLabel: "Verify category",
      confidenceReasons: [
        "Merchant or category inference is not qualified for automatic rewards guidance.",
        freshness.status === "stale" || freshness.status === "expired" ? "Catalog refresh recommended" : freshness.label,
      ],
      freshness,
      recommendationScore: 0,
    };
  }
  const baseRanked = (rankOptimalCards(cards, rewardCategory, customValuations, {
    activeOffers: manualPreview ? activeOffers : [],
    evidenceMode,
    capMode: "conservative",
    merchantIdentity: rankingMerchantIdentity,
    merchantName: candidate.name,
    referenceDate,
    spendAmount,
    usedCaps,
  }) || []) as RankedRewardCard[];
  const ranked = includeSignupBonusYield(rankCardsWithProjectedIncentives({
    cards: baseRanked,
    cardIncentives: manualPreview ? cardIncentives : [],
    ...(spendAmount !== undefined ? { spendAmountUsd: spendAmount } : {}),
    transactionDate: referenceDate,
  }), manualPreview ? signupBonusProgress : [], spendAmount);
  const bestCard = ranked[0] || null;
  const runnerUp = ranked[1] || null;
  const activeOfferLabel = bestCard?.rewardOffer
    ? `Activated offer${bestCard.rewardOfferValue ? `: about $${Number(bestCard.rewardOfferValue).toFixed(2)} back` : ""}`
    : null;
  const activeSignupBonus = findActiveSignupBonus(bestCard, manualPreview ? signupBonusProgress : []);
  const signupBonusLabel = activeSignupBonus
    ? `Welcome bonus in progress: $${Math.round(activeSignupBonus.remainingSpend).toLocaleString()} remaining`
    : null;
  const incentiveProjection = bestCard?.cardIncentiveProjection || null;
  const incentiveLabel = incentiveProjection
    ? `Earned now: ${Number(bestCard?.effectiveYield || 0).toFixed(1)}% · Projected first-year match: +${incentiveProjection.projectedMatchYield.toFixed(1)}%`
    : null;
  const incentiveCaveat = incentiveProjection
    ? "Issuer-reported later; not realized until Confirmed received."
    : null;
  const edgeLabel = getYieldEdgeLabel(bestCard, runnerUp);
  const isCatchAll = rewardCategory === "catch-all";
  const reason =
    incentiveLabel ||
    activeOfferLabel ||
    signupBonusLabel ||
    (bestCard
      ? `${formatCategoryLabel(rewardCategory)} match at ${formatReward(bestCard)}`
      : "Open rewards ranking");
  const confidenceReasons = [
    categoryConfidence === "high"
      ? "High merchant-category confidence"
      : categoryConfidence === "medium"
        ? "Likely merchant-category match"
        : "Verify category at checkout",
    activeOfferLabel ? "Activated offer included" : null,
    signupBonusLabel ? "Welcome bonus progress included" : null,
    incentiveLabel ? "Delayed projection shown separately" : null,
    edgeLabel ? "Meaningful edge over runner-up" : null,
    freshness.status === "stale" || freshness.status === "expired" ? "Catalog refresh recommended" : `${freshness.label}`,
  ].filter(Boolean) as string[];
  const confidenceLabel =
    freshness.status === "stale" || freshness.status === "expired"
      ? "Check catalog"
      : categoryConfidence === "high" && (activeOfferLabel || edgeLabel)
        ? "High confidence"
        : categoryConfidence === "high" || categoryConfidence === "medium"
          ? "Good match"
          : "Verify category";
  const recommendationScore =
    Number(bestCard?.guidanceYield || bestCard?.effectiveYield || 0) * 100 +
    (categoryConfidence === "high" ? 45 : categoryConfidence === "medium" ? 24 : 0) +
    (isCatchAll ? 0 : 120) +
    (activeOfferLabel ? 70 : 0) +
    (signupBonusLabel ? 45 : 0) +
    (freshness.status === "stale" ? -40 : freshness.status === "expired" ? -80 : 0);

  return {
    merchantName: candidate.name,
    rewardCategory,
    categoryConfidence,
    categoryEvidenceQualified,
    bestCard,
    runnerUp,
    reason,
    edgeLabel,
    activeOfferLabel,
    signupBonusLabel,
    incentiveLabel,
    incentiveCaveat,
    confidenceLabel,
    confidenceReasons,
    freshness,
    recommendationScore,
  };
}

function findCurrentCard(cards: Card[], bill: BillRewardCandidate) {
  const chargedToId = String(bill.chargedToId || "").trim();
  if (chargedToId) {
    const byId = cards.find((card) => String(card.id || "").trim() === chargedToId);
    if (byId) return byId;
  }

  const chargedTo = String(bill.chargedTo || "").toLowerCase().trim();
  if (!chargedTo) return null;
  return cards.find((card) => {
    const names = [card.name, card.nickname, card.institution].map((value) => String(value || "").toLowerCase()).filter(Boolean);
    return names.some((name) => name.includes(chargedTo) || chargedTo.includes(name));
  }) || null;
}

function formatBillValue(value: number) {
  if (!Number.isFinite(value) || value <= 0) return "$0.00";
  return `$${value.toFixed(2)}`;
}

export function buildBillRewardRecommendation({
  bill,
  cards,
  customValuations = {},
  activeOffers = [],
  signupBonusProgress = [],
  cardIncentives = [],
  usedCaps,
  referenceDate = new Date(),
  evidenceMode,
}: {
  bill: BillRewardCandidate;
  cards: Card[];
  customValuations?: CustomValuations;
  activeOffers?: RewardOffer[];
  signupBonusProgress?: SignupBonusProgress[];
  cardIncentives?: unknown;
  usedCaps?: Record<string, unknown>;
  referenceDate?: Date;
  evidenceMode?: "verified" | "manual-preview";
}): BillRewardRecommendation {
  const billName = String(bill?.name || "Recurring bill").trim() || "Recurring bill";
  const spendAmount = Math.max(0, Number(String(bill?.amount ?? 0).replace(/[^0-9.-]/g, "")) || 0);
  const manualPreview = evidenceMode === "manual-preview";
  const merchantIdentity = inferMerchantIdentity({
    merchantName: billName,
    category: bill?.category,
  });
  const currentRaw = findCurrentCard(cards, bill);
  const freshness = getRewardCatalogFreshness(referenceDate, { cards });
  const billCategory = normalizeCategory(bill?.category);
  const categoryEvidenceQualified = categoryEvidenceQualifies(bill.categoryEvidence, {
    category: billCategory,
    recordId: bill.id,
  });
  const rewardCategory = manualPreview
    ? normalizeCategory(merchantIdentity.rewardCategory || bill?.category)
    : billCategory;
  const rankingMerchantIdentity = manualPreview
    ? merchantIdentity
    : constrainMerchantIdentityToQualifiedCategory(merchantIdentity, rewardCategory);
  if (isNonRewardableBill(bill, merchantIdentity)) {
    return {
      billName,
      rewardCategory: "catch-all",
      categoryEvidenceQualified,
      bestCard: null,
      currentCard: currentRaw,
      runnerUp: null,
      action: "review",
      headline: "Review before paying",
      detail: "",
      valueEstimate: 0,
      projectedValueEstimate: 0,
      activeOfferLabel: null,
      signupBonusLabel: null,
      incentiveLabel: null,
      incentiveCaveat: null,
      confidenceLabel: "Not reward eligible",
      confidenceReasons: ["This looks like a loan, transfer, or vehicle payment, so Catalyst will not suggest a rewards-card switch."],
      freshness,
    };
  }
  if (!manualPreview && !categoryEvidenceQualified) {
    return {
      billName,
      rewardCategory,
      categoryEvidenceQualified,
      bestCard: null,
      currentCard: currentRaw,
      runnerUp: null,
      action: "review",
      headline: "Verify category before changing payment",
      detail: "",
      valueEstimate: 0,
      projectedValueEstimate: 0,
      activeOfferLabel: null,
      signupBonusLabel: null,
      incentiveLabel: null,
      incentiveCaveat: null,
      confidenceLabel: "Verify category",
      confidenceReasons: [
        "Merchant or category inference is not qualified for automatic dollar guidance.",
        freshness.status === "stale" || freshness.status === "expired" ? "Catalog refresh recommended" : freshness.label,
      ],
      freshness,
    };
  }
  const hasCategoryReasoningContext = hasSpecificRewardContext(rankingMerchantIdentity, bill?.category, rewardCategory);
  const baseRanked = (rankOptimalCards(cards, rewardCategory, customValuations, {
    activeOffers: manualPreview ? activeOffers : [],
    evidenceMode,
    capMode: "conservative",
    merchantIdentity: rankingMerchantIdentity,
    merchantName: billName,
    referenceDate,
    spendAmount,
    usedCaps,
  }) || []) as RankedRewardCard[];
  const ranked = includeSignupBonusYield(rankCardsWithProjectedIncentives({
    cards: baseRanked,
    cardIncentives: manualPreview ? cardIncentives : [],
    spendAmountUsd: spendAmount,
    transactionDate: referenceDate,
  }), manualPreview ? signupBonusProgress : [], spendAmount);
  const bestCard = ranked[0] || null;
  const runnerUp = ranked[1] || null;
  const currentCard = currentRaw ? ranked.find((card) => card.id === currentRaw.id) || currentRaw : null;
  const activeOfferLabel = bestCard?.rewardOffer
    ? `Activated offer${bestCard.rewardOfferValue ? `: about ${formatBillValue(Number(bestCard.rewardOfferValue))} back` : ""}`
    : null;
  const activeSignupBonus = findActiveSignupBonus(bestCard, manualPreview ? signupBonusProgress : []);
  const signupBonusLabel = activeSignupBonus
    ? `Welcome bonus: $${Math.round(activeSignupBonus.remainingSpend).toLocaleString()} remaining`
    : null;
  const incentiveProjection = bestCard?.cardIncentiveProjection || null;
  const incentiveLabel = incentiveProjection
    ? `Earned now: ${formatBillValue((spendAmount * Number(bestCard?.effectiveYield || 0)) / 100)} · Projected first-year match: +${formatBillValue(incentiveProjection.projectedMatchValueUsd)}`
    : null;
  const incentiveCaveat = incentiveProjection
    ? "Issuer-reported later; not realized until Confirmed received."
    : null;
  const currentYield = "effectiveYield" in (currentCard || {}) ? Number((currentCard as RankedRewardCard).effectiveYield || 0) : 0;
  const bestYield = Number(bestCard?.effectiveYield || 0);
  const yieldEdge = Math.max(0, bestYield - currentYield);
  const bestGuidanceYield = Number(bestCard?.guidanceYield || bestYield);
  const currentGuidanceYield = Number((currentCard as RankedRewardCard | null)?.guidanceYield || currentYield);
  const guidanceYieldEdge = Math.max(0, bestGuidanceYield - currentGuidanceYield);
  const valueEstimate = spendAmount > 0 ? Math.round(((yieldEdge / 100) * spendAmount) * 100) / 100 : 0;
  const projectedValueEstimate = spendAmount > 0
    ? Math.round((Math.max(0, guidanceYieldEdge - yieldEdge) / 100) * spendAmount * 100) / 100
    : 0;
  const sameCard = Boolean(bestCard && currentCard && bestCard.id === currentCard.id);
  const action: BillRewardRecommendation["action"] =
    !bestCard ? "review" : !currentCard ? "choose" : sameCard || guidanceYieldEdge < 0.25 ? "keep" : "move";
  const headline =
    action === "move"
      ? `Move to ${getCardDisplayName(bestCard)}`
      : action === "keep"
        ? `Keep on ${getCardDisplayName(bestCard || currentCard)}`
        : action === "choose"
          ? `Use ${getCardDisplayName(bestCard)}`
          : "Review before paying";
  const bestCardName = getCardDisplayName(bestCard);
  const rewardLabel = formatReward(bestCard);
  const categoryLabel = formatCategoryPhrase(rewardCategory);
  const detail = !hasCategoryReasoningContext
    ? ""
    : action === "move"
      ? `Switch to ${bestCardName} to earn ${rewardLabel} on ${categoryLabel}${valueEstimate > 0 ? `, about ${formatBillValue(valueEstimate)} more on this bill` : ""}.`
      : action === "keep"
        ? `Earning ${rewardLabel} with ${bestCardName} on ${categoryLabel}.`
        : action === "choose"
          ? `Use ${bestCardName} to earn ${rewardLabel} on ${categoryLabel}.`
          : "No eligible rewards card was found for this bill.";
  const detailedRecommendation = incentiveLabel && detail
    ? `${detail} ${incentiveLabel}. ${incentiveCaveat}`
    : detail;
  const categoryConfidence = manualPreview ? normalizeConfidence(merchantIdentity.confidence) : "high";
  const confidenceReasons = [
    categoryConfidence === "high"
      ? "High merchant-category confidence"
      : categoryConfidence === "medium"
        ? "Likely recurring merchant match"
        : "Verify bill category before changing autopay",
    activeOfferLabel,
    signupBonusLabel,
    valueEstimate > 0 ? `${formatBillValue(valueEstimate)} earned-now incremental value` : null,
    projectedValueEstimate > 0 ? `${formatBillValue(projectedValueEstimate)} projected first-year match` : null,
    freshness.status === "stale" || freshness.status === "expired" ? "Catalog refresh recommended" : freshness.label,
  ].filter(Boolean) as string[];

  return {
    billName,
    rewardCategory,
    categoryEvidenceQualified,
    bestCard,
    currentCard,
    runnerUp,
    action,
    headline,
    detail: detailedRecommendation,
    valueEstimate,
    projectedValueEstimate,
    activeOfferLabel,
    signupBonusLabel,
    incentiveLabel,
    incentiveCaveat,
    confidenceLabel: freshness.status === "stale" || freshness.status === "expired" ? "Check catalog" : categoryConfidence === "low" ? "Verify category" : "Ready",
    confidenceReasons,
    freshness,
  };
}
