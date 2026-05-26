import type { Card as PortfolioCard } from "../types/index.js";

export interface RewardOffer {
  id: string;
  cardId?: string | null;
  cardName?: string | null;
  merchantName?: string | null | undefined;
  category?: string | null | undefined;
  percentBack?: number | string | null;
  fixedValue?: number | string | null;
  minSpend?: number | string | null;
  maxReward?: number | string | null;
  usedValue?: number | string | null;
  expiresAt?: string | null;
  notes?: string | null;
}

export interface RewardOfferBoost {
  offer: RewardOffer | null;
  value: number;
  yieldBoost: number;
}

function toNumber(value: unknown) {
  const number = typeof value === "string" ? Number(value.replace(/[^0-9.-]/g, "")) : Number(value);
  return Number.isFinite(number) ? number : 0;
}

function normalize(value: unknown) {
  return String(value || "")
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

function normalizeCategory(value: unknown) {
  const key = normalize(value);
  if (!key) return "";
  if (/(food drink|food and drink|dining|restaurant|restaurants|coffee|cafe|bar)/.test(key)) return "dining";
  if (/(grocery|groceries|supermarket|market)/.test(key)) return "groceries";
  if (/(gas|gasoline|fuel|service station)/.test(key)) return "gas";
  if (/(travel|flight|hotel|lodging|airline|rental car|rideshare|transit)/.test(key)) return "travel";
  if (/(shopping|retail|department store|online shopping)/.test(key)) return "shopping";
  if (/(streaming|subscription|subscriptions|entertainment)/.test(key)) return "streaming";
  if (/(drugstore|pharmacy)/.test(key)) return "drugstores";
  return key;
}

function normalizeDate(value: unknown) {
  const text = String(value || "").trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) return null;
  const date = new Date(`${text}T00:00:00`);
  return Number.isFinite(date.getTime()) ? text : null;
}

export function isRewardOfferExpired(offer: RewardOffer, referenceDate = new Date()) {
  if (!offer.expiresAt) return false;
  const parsed = new Date(`${offer.expiresAt}T23:59:59`);
  return Number.isFinite(parsed.getTime()) && parsed.getTime() < referenceDate.getTime();
}

export function getRewardOfferUtilizationTarget(offer: RewardOffer) {
  const maxReward = Math.max(0, toNumber(offer.maxReward));
  if (maxReward > 0) return maxReward;
  const fixedValue = Math.max(0, toNumber(offer.fixedValue));
  return fixedValue > 0 ? fixedValue : 0;
}

export function isRewardOfferUtilized(offer: RewardOffer) {
  const target = getRewardOfferUtilizationTarget(offer);
  const used = Math.max(0, toNumber(offer.usedValue));
  return target > 0 ? used >= target : used > 0;
}

export function isRewardOfferActionable(offer: RewardOffer, referenceDate = new Date()) {
  return !isRewardOfferExpired(offer, referenceDate) && !isRewardOfferUtilized(offer);
}

export function normalizeRewardOffers(value: unknown): RewardOffer[] {
  if (!Array.isArray(value)) return [];
  return value
    .flatMap((offer, index) => {
      if (!offer || typeof offer !== "object") return [];
      const raw = offer as Record<string, unknown>;
      const id = String(raw.id || `offer-${index + 1}`).trim();
      return [{
        id,
        cardId: raw.cardId == null ? null : String(raw.cardId),
        cardName: raw.cardName == null ? null : String(raw.cardName),
        merchantName: raw.merchantName == null ? null : String(raw.merchantName),
        category: raw.category == null ? null : String(raw.category),
        percentBack: raw.percentBack == null ? null : toNumber(raw.percentBack),
        fixedValue: raw.fixedValue == null ? null : toNumber(raw.fixedValue),
        minSpend: raw.minSpend == null ? null : toNumber(raw.minSpend),
        maxReward: raw.maxReward == null ? null : toNumber(raw.maxReward),
        usedValue: raw.usedValue == null ? null : Math.max(0, toNumber(raw.usedValue)),
        expiresAt: normalizeDate(raw.expiresAt),
        notes: raw.notes == null ? null : String(raw.notes),
      }];
    })
    .filter((offer) => {
      if (!offer?.id) return false;
      const hasTarget = Boolean(normalize(offer.merchantName) || normalize(offer.category));
      const hasValue = toNumber(offer.percentBack) > 0 || toNumber(offer.fixedValue) > 0;
      return hasTarget && hasValue;
    });
}

export function rewardOfferMatches({
  offer,
  card,
  category,
  merchantName,
  referenceDate = new Date(),
}: {
  offer: RewardOffer;
  card: PortfolioCard;
  category?: string | null | undefined;
  merchantName?: string | null | undefined;
  referenceDate?: Date;
}) {
  if (!offer || !card || !isRewardOfferActionable(offer, referenceDate)) return false;

  const offerCardId = String(offer.cardId || "").trim();
  const offerCardName = normalize(offer.cardName);
  const cardId = String(card.id || "").trim();
  const cardNames = [card.name, card.nickname].map(normalize).filter(Boolean);
  const cardMatches =
    !offerCardId && !offerCardName
      ? true
      : Boolean((offerCardId && offerCardId === cardId) || (offerCardName && cardNames.some((name) => name.includes(offerCardName) || offerCardName.includes(name))));
  if (!cardMatches) return false;

  const offerMerchant = normalize(offer.merchantName);
  const offerCategory = normalizeCategory(offer.category);
  const merchant = normalize(merchantName);
  const categoryKey = normalizeCategory(category);
  const merchantMatches = offerMerchant ? Boolean(merchant && (merchant.includes(offerMerchant) || offerMerchant.includes(merchant))) : false;
  const categoryMatches = offerCategory ? Boolean(categoryKey && (categoryKey === offerCategory || categoryKey.includes(offerCategory))) : false;

  return merchantMatches || categoryMatches;
}

export function getBestRewardOfferBoost({
  offers,
  card,
  category,
  merchantName,
  spendAmount,
  referenceDate = new Date(),
}: {
  offers?: RewardOffer[];
  card: PortfolioCard;
  category?: string | null | undefined;
  merchantName?: string | null | undefined;
  spendAmount?: number;
  referenceDate?: Date;
}): RewardOfferBoost {
  const spend = Math.max(0, Number(spendAmount) || 0);
  if (!Array.isArray(offers) || offers.length === 0 || !card) return { offer: null, value: 0, yieldBoost: 0 };

  let best: RewardOfferBoost = { offer: null, value: 0, yieldBoost: 0 };
  for (const offer of offers) {
    if (!rewardOfferMatches({ offer, card, category, merchantName, referenceDate })) continue;
    const minSpend = Math.max(0, toNumber(offer.minSpend));
    if (spend > 0 && minSpend > 0 && spend < minSpend) continue;

    const fixedValue = Math.max(0, toNumber(offer.fixedValue));
    const percentBack = Math.max(0, toNumber(offer.percentBack));
    let value = fixedValue > 0 ? fixedValue : spend > 0 ? (spend * percentBack) / 100 : 0;
    const maxReward = Math.max(0, toNumber(offer.maxReward));
    if (maxReward > 0) value = Math.min(value, maxReward);

    const yieldBoost = spend > 0 ? (value / spend) * 100 : percentBack;
    if (yieldBoost > best.yieldBoost || (yieldBoost === best.yieldBoost && value > best.value)) {
      best = {
        offer,
        value: Math.round(value * 100) / 100,
        yieldBoost: Math.round(yieldBoost * 100) / 100,
      };
    }
  }

  return best;
}
