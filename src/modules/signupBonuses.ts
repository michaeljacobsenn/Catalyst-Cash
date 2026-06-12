import type { Card as PortfolioCard, CustomValuations } from "../types/index.js";

import { VALUATIONS } from "./rewardsCatalog.js";

export interface SignupBonus {
  id: string;
  cardId: string;
  cardName?: string | null;
  rewardAmount: number;
  rewardCurrency: string;
  spendRequired: number;
  startDate?: string | null;
  endDate?: string | null;
  manualSpent?: number;
  verifiedAt?: string | null;
  reviewedAt?: string | null;
  notes?: string | null;
}

export interface SignupBonusProgress {
  bonus: SignupBonus;
  card: PortfolioCard | null;
  trackedSpend: number;
  manualSpent: number;
  totalSpend: number;
  remainingSpend: number;
  progressPct: number;
  effectiveStartDate: string | null;
  daysLeft: number | null;
  requiredDailySpend: number;
  rewardValue: number;
  bonusYield: number;
  matchedTransactionCount: number;
  dataStatus: "live" | "cached" | "missing";
  cachedAt?: string | null;
  status: "not-started" | "on-track" | "behind" | "completed" | "expired";
}

interface BonusTransaction {
  amount?: number | string | null;
  date?: string | null;
  isCredit?: boolean;
  category?: string | null;
  description?: string | null;
  name?: string | null;
  merchantName?: string | null;
  institution?: string | null;
  accountId?: string | null;
  accountName?: string | null;
  linkedCardId?: string | null;
}

export interface SignupBonusProgressCacheEntry {
  bonusId: string;
  cardId: string;
  cardFingerprint: string;
  rewardAmount: number;
  rewardCurrency: string;
  spendRequired: number;
  trackedSpend: number;
  effectiveStartDate: string | null;
  matchedTransactionCount: number;
  updatedAt: string;
}

export type SignupBonusProgressCache = Record<string, SignupBonusProgressCacheEntry>;

export const SIGNUP_BONUS_PROGRESS_CACHE_KEY = "cw-signup-bonus-progress-cache";
export const SIGNUP_BONUS_ARCHIVE_KEY = "cw-signup-bonus-archive";

function toNumber(value: unknown) {
  const number = typeof value === "string" ? Number(value.replace(/[^0-9.-]/g, "")) : Number(value);
  return Number.isFinite(number) ? number : 0;
}

function normalizeDate(value: unknown) {
  const text = String(value || "").trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) return null;
  const date = new Date(`${text}T00:00:00`);
  return Number.isFinite(date.getTime()) ? text : null;
}

function dayDiff(startDate: Date, endDate: Date) {
  const ms = 24 * 60 * 60 * 1000;
  const start = new Date(startDate);
  const end = new Date(endDate);
  start.setHours(0, 0, 0, 0);
  end.setHours(0, 0, 0, 0);
  return Math.ceil((end.getTime() - start.getTime()) / ms);
}

function normalizeText(value: unknown) {
  return String(value || "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
}

function compactText(value: unknown) {
  return normalizeText(value).replace(/\b(american express|amex|visa signature|world elite mastercard|visa|mastercard|credit|card|rewards)\b/g, " ").replace(/\s+/g, " ").trim();
}

function normalizeId(value: unknown) {
  return String(value || "").trim();
}

function getCardFingerprint(card?: PortfolioCard | null, bonus?: SignupBonus | null) {
  const accountId = normalizeId(card?._plaidAccountId);
  if (accountId) return `acct:${accountId}`;
  const institution = compactText(card?.institution || card?.issuer || "");
  const last4 = normalizeId(card?.last4 || card?.mask);
  if (institution && last4) return `inst-last4:${institution}:${last4}`;
  const name = compactText(card?.name || card?.nickname || bonus?.cardName || "");
  if (institution && name) return `inst-name:${institution}:${name}`;
  return `bonus-card:${normalizeId(bonus?.cardId)}`;
}

function getCardNames(card?: PortfolioCard | null, bonus?: SignupBonus | null) {
  return [card?.name, card?.nickname, bonus?.cardName].map(compactText).filter(Boolean);
}

function weakTextMatch(left: string, right: string) {
  if (!left || !right) return false;
  if (left === right) return true;
  const shorter = left.length <= right.length ? left : right;
  const longer = left.length <= right.length ? right : left;
  if (shorter.length >= 8 && longer.includes(shorter)) return true;
  const leftTokens = new Set(left.split(" ").filter((token) => token.length >= 4));
  const rightTokens = right.split(" ").filter((token) => token.length >= 4);
  if (leftTokens.size < 2 || rightTokens.length < 2) return false;
  const overlap = rightTokens.filter((token) => leftTokens.has(token)).length;
  return overlap >= 2;
}

function findSignupBonusCard(cards: PortfolioCard[], bonus: SignupBonus) {
  const bonusCardId = normalizeId(bonus.cardId);
  const exact = cards.find((card) => normalizeId(card.id) === bonusCardId);

  const bonusName = compactText(bonus.cardName);
  const isPlaidSynced = (card?: PortfolioCard | null) => Boolean(normalizeId(card?._plaidAccountId) && card?._plaidManualFallback !== true);
  if (exact && (isPlaidSynced(exact) || !bonusName)) return exact;
  if (!bonusName) return exact || null;

  const matchingCards = cards.filter((card) => getCardNames(card, null).some((name) => weakTextMatch(name, bonusName)));
  const linkedMatches = matchingCards.filter(isPlaidSynced);
  if (exact && exact._plaidManualFallback === true && linkedMatches.length === 1) return linkedMatches[0] || exact;
  if (exact) return exact;
  if (matchingCards.length === 1) return matchingCards[0] || null;

  return linkedMatches.length === 1 ? linkedMatches[0] || null : null;
}

function transactionMatchesBonusCard(transaction: BonusTransaction, bonus: SignupBonus, card?: PortfolioCard | null) {
  const cardIds = new Set([bonus.cardId, card?.id].map(normalizeId).filter(Boolean));
  const linkedCardId = normalizeId(transaction.linkedCardId);
  if (linkedCardId && cardIds.has(linkedCardId)) return true;

  const cardAccountId = normalizeId(card?._plaidAccountId);
  const transactionAccountId = normalizeId(transaction.accountId);
  if (cardAccountId && transactionAccountId && cardAccountId === transactionAccountId) return true;

  const transactionInstitution = compactText(transaction.institution);
  const cardInstitution = compactText(card?.institution || card?.issuer || "");
  const transactionAccountName = compactText(transaction.accountName);
  const cardNames = getCardNames(card, bonus);
  if (transactionAccountName && cardNames.some((name) => weakTextMatch(transactionAccountName, name))) {
    if (!cardInstitution || !transactionInstitution || weakTextMatch(transactionInstitution, cardInstitution)) return true;
  }

  return false;
}

function isBonusSpendTransaction(transaction: BonusTransaction) {
  if (!transaction || transaction.isCredit || !(toNumber(transaction.amount) > 0)) return false;
  const category = normalizeText(transaction.category || transaction.description);
  return !["payment", "payments", "transfer", "income", "interest"].includes(category);
}

function getEarliestLinkedSpendDate(transactions: BonusTransaction[], bonus: SignupBonus, card: PortfolioCard | null, endDate: string | null) {
  return (transactions || []).reduce<string | null>((earliest, transaction) => {
    if (!isBonusSpendTransaction(transaction)) return earliest;
    if (!transactionMatchesBonusCard(transaction, bonus, card)) return earliest;
    const date = normalizeDate(transaction.date);
    if (!date) return earliest;
    if (endDate && date > endDate) return earliest;
    return !earliest || date < earliest ? date : earliest;
  }, null);
}

export function normalizeSignupBonusProgressCache(value: unknown): SignupBonusProgressCache {
  const raw = value && typeof value === "object" ? value as Record<string, unknown> : {};
  const entries = Object.entries(raw).flatMap(([key, entry]) => {
    if (!entry || typeof entry !== "object") return [];
    const data = entry as Record<string, unknown>;
    const bonusId = normalizeId(data.bonusId || key);
    if (!bonusId) return [];
    const normalized: SignupBonusProgressCacheEntry = {
      bonusId,
      cardId: normalizeId(data.cardId),
      cardFingerprint: normalizeId(data.cardFingerprint),
      rewardAmount: Math.max(0, toNumber(data.rewardAmount)),
      rewardCurrency: normalizeId(data.rewardCurrency || "CASH").toUpperCase(),
      spendRequired: Math.max(0, toNumber(data.spendRequired)),
      trackedSpend: Math.max(0, toNumber(data.trackedSpend)),
      effectiveStartDate: normalizeDate(data.effectiveStartDate),
      matchedTransactionCount: Math.max(0, Math.round(toNumber(data.matchedTransactionCount))),
      updatedAt: normalizeId(data.updatedAt),
    };
    return normalized.trackedSpend > 0 ? [[bonusId, normalized] as const] : [];
  });
  return Object.fromEntries(entries);
}

export function buildSignupBonusProgressCacheEntry(progress: SignupBonusProgress): SignupBonusProgressCacheEntry | null {
  if (!progress || progress.trackedSpend <= 0) return null;
  return {
    bonusId: progress.bonus.id,
    cardId: progress.card?.id || progress.bonus.cardId,
    cardFingerprint: getCardFingerprint(progress.card, progress.bonus),
    rewardAmount: progress.bonus.rewardAmount,
    rewardCurrency: progress.bonus.rewardCurrency,
    spendRequired: progress.bonus.spendRequired,
    trackedSpend: progress.trackedSpend,
    effectiveStartDate: progress.effectiveStartDate,
    matchedTransactionCount: progress.matchedTransactionCount,
    updatedAt: new Date().toISOString(),
  };
}

export function normalizeSignupBonuses(value: unknown): SignupBonus[] {
  if (!Array.isArray(value)) return [];
  return value
    .flatMap((bonus, index) => {
      if (!bonus || typeof bonus !== "object") return [];
      const raw = bonus as Record<string, unknown>;
      const verifiedAt = normalizeDate(raw.verifiedAt);
      const reviewedAt = normalizeDate(raw.reviewedAt ?? raw.lastReviewed);
      return [{
        id: String(raw.id || `signup-bonus-${index + 1}`).trim(),
        cardId: String(raw.cardId || "").trim(),
        cardName: raw.cardName == null ? null : String(raw.cardName),
        rewardAmount: Math.max(0, toNumber(raw.rewardAmount)),
        rewardCurrency: String(raw.rewardCurrency || "CASH").trim().toUpperCase(),
        spendRequired: Math.max(0, toNumber(raw.spendRequired)),
        startDate: normalizeDate(raw.startDate),
        endDate: normalizeDate(raw.endDate),
        manualSpent: Math.max(0, toNumber(raw.manualSpent)),
        ...(verifiedAt ? { verifiedAt } : {}),
        ...(reviewedAt ? { reviewedAt } : {}),
        notes: raw.notes == null ? null : String(raw.notes),
      }];
    })
    .filter((bonus) => bonus.id && bonus.cardId && bonus.rewardAmount > 0 && bonus.spendRequired > 0);
}

export function getSignupBonusRewardValue(bonus: SignupBonus, customValuations: CustomValuations = {}) {
  const amount = Math.max(0, toNumber(bonus?.rewardAmount));
  const currency = String(bonus?.rewardCurrency || "CASH").toUpperCase();
  if (currency === "CASH") return amount;
  const centsPerPoint = toNumber(customValuations[currency]) || toNumber(VALUATIONS[currency]) || 1;
  return Math.round(((amount * centsPerPoint) / 100) * 100) / 100;
}

export function calculateSignupBonusProgress({
  bonus,
  card,
  transactions = [],
  customValuations = {},
  referenceDate = new Date(),
  progressCache = {},
}: {
  bonus: SignupBonus;
  card?: PortfolioCard | null;
  transactions?: BonusTransaction[];
  customValuations?: CustomValuations;
  referenceDate?: Date;
  progressCache?: SignupBonusProgressCache | null;
}): SignupBonusProgress {
  const normalized = normalizeSignupBonuses([bonus])[0] || bonus;
  const startDate = normalized.startDate || null;
  const endDate = normalized.endDate || null;
  const cardRef = card || null;
  const transactionDataAvailable = (transactions || []).length > 0;
  const live = (transactions || []).reduce((state, transaction) => {
    if (!isBonusSpendTransaction(transaction)) return state;
    if (!transactionMatchesBonusCard(transaction, normalized, cardRef)) return state;
    const date = normalizeDate(transaction.date);
    if (!date) return state;
    if (startDate && date < startDate) return state;
    if (endDate && date > endDate) return state;
    return {
      trackedSpend: state.trackedSpend + toNumber(transaction.amount),
      matchedTransactionCount: state.matchedTransactionCount + 1,
      earliestDate: !state.earliestDate || date < state.earliestDate ? date : state.earliestDate,
    };
  }, { trackedSpend: 0, matchedTransactionCount: 0, earliestDate: null as string | null });
  const normalizedCache = normalizeSignupBonusProgressCache(progressCache);
  const cached = normalizedCache[normalized.id];
  const cardFingerprint = getCardFingerprint(cardRef, normalized);
  const cacheMatchesBonus =
    cached &&
    cached.spendRequired === normalized.spendRequired &&
    cached.rewardAmount === normalized.rewardAmount &&
    cached.rewardCurrency === normalized.rewardCurrency &&
    (cached.cardFingerprint === cardFingerprint || cached.cardId === normalized.cardId || cached.cardId === cardRef?.id);
  const useCachedTrackedSpend = Boolean(
    cacheMatchesBonus &&
    cached.trackedSpend > live.trackedSpend &&
    (live.matchedTransactionCount === 0 || !transactionDataAvailable)
  );
  const trackedSpend = useCachedTrackedSpend && cached ? cached.trackedSpend : live.trackedSpend;
  const matchedTransactionCount = useCachedTrackedSpend && cached ? cached.matchedTransactionCount : live.matchedTransactionCount;
  const effectiveStartDate = startDate || (useCachedTrackedSpend ? cached?.effectiveStartDate || live.earliestDate : live.earliestDate) || getEarliestLinkedSpendDate(transactions || [], normalized, cardRef, endDate);
  const dataStatus: SignupBonusProgress["dataStatus"] = useCachedTrackedSpend ? "cached" : transactionDataAvailable ? "live" : "missing";
  const manualSpent = Math.max(0, toNumber(normalized.manualSpent));
  const totalSpend = Math.min(normalized.spendRequired, Math.round((trackedSpend + manualSpent) * 100) / 100);
  const remainingSpend = Math.max(0, Math.round((normalized.spendRequired - totalSpend) * 100) / 100);
  const progressPct = normalized.spendRequired > 0 ? Math.min(100, (totalSpend / normalized.spendRequired) * 100) : 0;
  const rewardValue = getSignupBonusRewardValue(normalized, customValuations);
  const bonusYield = normalized.spendRequired > 0 ? Math.round((rewardValue / normalized.spendRequired) * 10000) / 100 : 0;
  const today = new Date(referenceDate);
  today.setHours(0, 0, 0, 0);
  const parsedEnd = endDate ? new Date(`${endDate}T00:00:00`) : null;
  const parsedStart = effectiveStartDate ? new Date(`${effectiveStartDate}T00:00:00`) : null;
  const daysLeft = parsedEnd ? Math.max(0, dayDiff(today, parsedEnd) + 1) : null;
  const requiredDailySpend = daysLeft && daysLeft > 0 ? Math.round((remainingSpend / daysLeft) * 100) / 100 : remainingSpend;
  const totalWindowDays = parsedStart && parsedEnd ? Math.max(1, dayDiff(parsedStart, parsedEnd) + 1) : null;
  const elapsedDays = parsedStart ? Math.max(0, dayDiff(parsedStart, today) + 1) : 0;
  const expectedPct = totalWindowDays ? Math.min(1, elapsedDays / totalWindowDays) : 0;

  let status: SignupBonusProgress["status"] = "on-track";
  if (parsedStart && today < parsedStart) status = "not-started";
  else if (remainingSpend <= 0.01) status = "completed";
  else if (parsedEnd && today > parsedEnd) status = "expired";
  else if (expectedPct > 0 && progressPct / 100 + 0.05 < expectedPct) status = "behind";

  return {
    bonus: normalized,
    card: cardRef,
    trackedSpend: Math.round(trackedSpend * 100) / 100,
    manualSpent,
    totalSpend,
    remainingSpend,
    progressPct: Math.round(progressPct * 10) / 10,
    effectiveStartDate,
    daysLeft,
    requiredDailySpend,
    rewardValue,
    bonusYield,
    matchedTransactionCount,
    dataStatus,
    cachedAt: useCachedTrackedSpend ? cached?.updatedAt || null : null,
    status,
  };
}

export function buildSignupBonusProgressList({
  bonuses = [],
  cards = [],
  transactions = [],
  customValuations = {},
  referenceDate = new Date(),
  progressCache = {},
}: {
  bonuses?: SignupBonus[];
  cards?: PortfolioCard[];
  transactions?: BonusTransaction[];
  customValuations?: CustomValuations;
  referenceDate?: Date;
  progressCache?: SignupBonusProgressCache | null;
}) {
  return normalizeSignupBonuses(bonuses)
    .map((bonus) => {
      const card = findSignupBonusCard(cards, bonus);
      return calculateSignupBonusProgress({
        bonus,
        card,
        transactions,
        customValuations,
        referenceDate,
        progressCache,
      });
    })
    .sort((left, right) => {
      const leftActive = left.status !== "completed" && left.status !== "expired";
      const rightActive = right.status !== "completed" && right.status !== "expired";
      if (leftActive !== rightActive) return leftActive ? -1 : 1;
      if ((left.daysLeft ?? 9999) !== (right.daysLeft ?? 9999)) return (left.daysLeft ?? 9999) - (right.daysLeft ?? 9999);
      return right.bonusYield - left.bonusYield;
    });
}
