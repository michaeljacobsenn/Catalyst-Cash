import type { Card as PortfolioCard } from "../types/index.js";
import { isPublicOfferEvidenceCurrent } from "./publicOfferEvidencePolicy.js";

export type RewardOfferPeriod = "once" | "weekly" | "monthly" | "quarterly" | "semiannual" | "annual";
export type RewardOfferTermsSource = "user_confirmed" | "record_bound" | "catalog_reference" | "legacy_unknown";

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
  usedAt?: string | null;
  autoTrackedValue?: number | string | null;
  autoTrackedTransactionCount?: number | string | null;
  autoTrackedTransactionIds?: string[] | null;
  startsAt?: string | null;
  expiresAt?: string | null;
  period?: RewardOfferPeriod | string | null;
  periodLimit?: number | string | null;
  usageWindowStartsAt?: string | null;
  usageWindowEndsAt?: string | null;
  verifiedAt?: string | null;
  reviewedAt?: string | null;
  evidenceStatus?: "VERIFIED" | "EVIDENCE_DEBT" | null;
  evidenceScope?: string | null;
  source?: string | null;
  secondarySource?: string | null;
  termsSource?: RewardOfferTermsSource | null;
  termsConfirmedAt?: string | null;
  termsFingerprint?: string | null;
  notes?: string | null;
}

export interface RewardOfferBoost {
  offer: RewardOffer | null;
  value: number;
  yieldBoost: number;
}

export interface RewardOfferTransactionLike {
  id?: unknown;
  date?: unknown;
  amount?: unknown;
  isCredit?: unknown;
  pending?: unknown;
  description?: unknown;
  name?: unknown;
  merchantName?: unknown;
  merchantBrand?: unknown;
  merchantKey?: unknown;
  merchantWebsite?: unknown;
  category?: unknown;
  subcategory?: unknown;
  linkedCardId?: unknown;
  accountId?: unknown;
  accountName?: unknown;
}

export interface RewardOfferTransactionUsage {
  usedValue: number;
  remainingValue: number | null;
  targetValue: number;
  matchedTransactionCount: number;
  matchedTransactionIds: string[];
  windowStartsAt: string | null;
  windowEndsAt: string | null;
}

const REWARD_OFFER_PERIODS = new Set<RewardOfferPeriod>(["once", "weekly", "monthly", "quarterly", "semiannual", "annual"]);
const REWARD_OFFER_TERMS_FINGERPRINT_PATTERN = /^ro1-[0-9a-f]{16}$/;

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

function compactNormalize(value: unknown) {
  return normalize(value).replace(/\s+/g, "");
}

function normalizeCategory(value: unknown) {
  const key = normalize(value);
  if (!key) return "";
  if (/(food drink|food and drink|dining|restaurant|restaurants|coffee|cafe|bar)/.test(key)) return "dining";
  if (/(grocery|groceries|supermarket|market)/.test(key)) return "groceries";
  if (/(gas|gasoline|fuel|service station)/.test(key)) return "gas";
  if (/(travel|flight|hotel|lodging|airline|rental car|rideshare|transit)/.test(key)) return "travel";
  if (/(shopping|retail|department store|online shopping|online)/.test(key)) return "online_shopping";
  if (/(streaming|subscription|subscriptions|entertainment)/.test(key)) return "streaming";
  if (/(drugstore|pharmacy)/.test(key)) return "drugstores";
  if (/(shipping|delivery|courier)/.test(key)) return "shipping";
  if (/(utility|utilities|electric|gas bill|water bill|internet|phone bill)/.test(key)) return "utilities";
  if (/(catch all|everywhere|other)/.test(key)) return "catch-all";
  return key;
}

function normalizeHttpsUrl(value: unknown): string | null {
  const text = String(value || "").trim();
  if (!text) return null;
  try {
    const url = new URL(text);
    return url.protocol === "https:" && !url.username && !url.password ? url.toString() : null;
  } catch {
    return null;
  }
}

function normalizeDate(value: unknown): string | null {
  const text = String(value || "").trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) return null;
  const date = new Date(`${text}T00:00:00`);
  return Number.isFinite(date.getTime()) ? text : null;
}

function canonicalOfferNumber(value: unknown) {
  if (value == null || String(value).trim() === "") return "";
  const number = typeof value === "string" ? Number(value.replace(/[^0-9.-]/g, "")) : Number(value);
  if (!Number.isFinite(number)) return "invalid";
  return String(Math.round(Math.max(0, number) * 1_000_000) / 1_000_000);
}

function stableOfferTermsFingerprint(parts: unknown[]) {
  const text = parts.map((part) => String(part ?? "").trim()).join("\u001f");
  let hash = 0xcbf29ce484222325n;
  for (let index = 0; index < text.length; index += 1) {
    hash ^= BigInt(text.charCodeAt(index));
    hash = BigInt.asUintN(64, hash * 0x100000001b3n);
  }
  return `ro1-${hash.toString(16).padStart(16, "0")}`;
}

export function buildRewardOfferTermsFingerprint(offer: RewardOffer) {
  return stableOfferTermsFingerprint([
    "user-confirmed-offer-terms",
    String(offer?.id || "").trim(),
    String(offer?.cardId || "").trim(),
    normalize(offer?.cardName),
    normalize(offer?.merchantName),
    normalizeCategory(offer?.category),
    canonicalOfferNumber(offer?.percentBack),
    canonicalOfferNumber(offer?.fixedValue),
    canonicalOfferNumber(offer?.minSpend),
    canonicalOfferNumber(offer?.maxReward),
    normalizeDate(offer?.startsAt) || "",
    normalizeDate(offer?.expiresAt) || "",
    normalizeRewardOfferPeriod(offer?.period) || "",
    canonicalOfferNumber(offer?.periodLimit),
  ]);
}

export function isRewardOfferTermsDecisionReady(offer: RewardOffer, referenceDate = new Date()) {
  if (offer?.termsSource !== "user_confirmed") return false;
  const confirmedAt = normalizeDate(offer?.termsConfirmedAt);
  const fingerprint = String(offer?.termsFingerprint || "").trim();
  if (!confirmedAt || !REWARD_OFFER_TERMS_FINGERPRINT_PATTERN.test(fingerprint)) return false;
  const reference = referenceDate instanceof Date ? referenceDate : new Date(referenceDate);
  if (!Number.isFinite(reference.getTime())) return false;
  const referenceKey = [
    reference.getFullYear(),
    String(reference.getMonth() + 1).padStart(2, "0"),
    String(reference.getDate()).padStart(2, "0"),
  ].join("-");
  return confirmedAt <= referenceKey && fingerprint === buildRewardOfferTermsFingerprint(offer);
}

function parseDateKey(value: string | null) {
  if (!value) return null;
  const parsed = new Date(`${value}T00:00:00`);
  return Number.isFinite(parsed.getTime()) ? parsed : null;
}

function normalizeTransactionDate(value: unknown): string | null {
  if (value instanceof Date && Number.isFinite(value.getTime())) return formatDateKey(value);
  const raw = String(value || "").trim();
  if (!raw) return null;
  if (/^\d{4}-\d{2}-\d{2}/.test(raw)) return normalizeDate(raw.slice(0, 10));
  const parsed = new Date(raw);
  return Number.isFinite(parsed.getTime()) ? formatDateKey(parsed) : null;
}

function formatDateKey(date: Date) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function addDays(date: Date, days: number) {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate() + days);
}

function dateKeyToUtcDay(value: string | null) {
  const parsed = parseDateKey(value);
  if (!parsed) return null;
  return Math.floor(Date.UTC(parsed.getFullYear(), parsed.getMonth(), parsed.getDate()) / 86_400_000);
}

function compareDateKeys(left: string | null, right: string | null) {
  if (!left && !right) return 0;
  if (!left) return -1;
  if (!right) return 1;
  return left.localeCompare(right);
}

function maxDateKey(left: string | null, right: string | null) {
  if (!left) return right;
  if (!right) return left;
  return compareDateKeys(left, right) >= 0 ? left : right;
}

function minDateKey(left: string | null, right: string | null) {
  if (!left) return right;
  if (!right) return left;
  return compareDateKeys(left, right) <= 0 ? left : right;
}

function normalizeRewardOfferPeriod(value: unknown): RewardOfferPeriod | null {
  const key = normalize(value).replace(/\s+/g, "_").replace(/-/g, "_");
  if (!key) return null;
  if (key === "none" || key === "one_time" || key === "one_use" || key === "single_use") return "once";
  if (key === "once") return "once";
  if (key === "week" || key === "weekly") return "weekly";
  if (key === "month" || key === "monthly") return "monthly";
  if (key === "quarter" || key === "quarterly") return "quarterly";
  if (key === "semiannual" || key === "semi_annually" || key === "semi_annual" || key === "semi_annualy" || key === "half_year" || key === "twice_yearly") {
    return "semiannual";
  }
  if (key === "year" || key === "yearly" || key === "annual" || key === "annually") return "annual";
  return REWARD_OFFER_PERIODS.has(key as RewardOfferPeriod) ? (key as RewardOfferPeriod) : null;
}

export function getRewardOfferPeriod(offer: RewardOffer): RewardOfferPeriod {
  return normalizeRewardOfferPeriod(offer?.period) || "once";
}

export function getRewardOfferPeriodLabel(offer: RewardOffer) {
  switch (getRewardOfferPeriod(offer)) {
    case "weekly":
      return "Weekly";
    case "monthly":
      return "Monthly";
    case "quarterly":
      return "Quarterly";
    case "semiannual":
      return "Semiannual";
    case "annual":
      return "Annual";
    case "once":
    default:
      return "One-time";
  }
}

export function getRewardOfferUsageWindow(offer: RewardOffer, referenceDate = new Date()) {
  const period = getRewardOfferPeriod(offer);
  const startsAt = normalizeDate(offer?.startsAt);
  const expiresAt = normalizeDate(offer?.expiresAt);
  let periodStart: string | null = null;
  let periodEnd: string | null = null;

  if (period !== "once") {
    const year = referenceDate.getFullYear();
    const month = referenceDate.getMonth();
    if (period === "weekly") {
      const referenceKey = formatDateKey(referenceDate);
      const anchorKey = startsAt && compareDateKeys(startsAt, referenceKey) <= 0 ? startsAt : null;
      if (anchorKey) {
        const anchorDay = dateKeyToUtcDay(anchorKey);
        const referenceDay = dateKeyToUtcDay(referenceKey);
        const anchorDate = parseDateKey(anchorKey);
        if (anchorDay != null && referenceDay != null && anchorDate) {
          const weeksSinceStart = Math.max(0, Math.floor((referenceDay - anchorDay) / 7));
          const startDate = addDays(anchorDate, weeksSinceStart * 7);
          periodStart = formatDateKey(startDate);
          periodEnd = formatDateKey(addDays(startDate, 6));
        }
      }
      if (!periodStart || !periodEnd) {
        const weekStart = addDays(referenceDate, -referenceDate.getDay());
        periodStart = formatDateKey(weekStart);
        periodEnd = formatDateKey(addDays(weekStart, 6));
      }
    } else if (period === "monthly") {
      periodStart = formatDateKey(new Date(year, month, 1));
      periodEnd = formatDateKey(new Date(year, month + 1, 0));
    } else if (period === "quarterly") {
      const quarterStartMonth = Math.floor(month / 3) * 3;
      periodStart = formatDateKey(new Date(year, quarterStartMonth, 1));
      periodEnd = formatDateKey(new Date(year, quarterStartMonth + 3, 0));
    } else if (period === "semiannual") {
      const semiStartMonth = month < 6 ? 0 : 6;
      periodStart = formatDateKey(new Date(year, semiStartMonth, 1));
      periodEnd = formatDateKey(new Date(year, semiStartMonth + 6, 0));
    } else if (period === "annual") {
      periodStart = formatDateKey(new Date(year, 0, 1));
      periodEnd = formatDateKey(new Date(year, 11, 31));
    }
  }

  return {
    startsAt: maxDateKey(periodStart, startsAt),
    endsAt: minDateKey(periodEnd, expiresAt),
  };
}

export function isRewardOfferStarted(offer: RewardOffer, referenceDate = new Date()) {
  const startsAt = normalizeDate(offer?.startsAt);
  if (!startsAt) return true;
  const parsed = new Date(`${startsAt}T00:00:00`);
  return Number.isFinite(parsed.getTime()) && parsed.getTime() <= referenceDate.getTime();
}

export function isRewardOfferExpired(offer: RewardOffer, referenceDate = new Date()) {
  if (!offer.expiresAt) return false;
  const parsed = new Date(`${offer.expiresAt}T23:59:59`);
  return Number.isFinite(parsed.getTime()) && parsed.getTime() < referenceDate.getTime();
}

export function getRewardOfferUtilizationTarget(offer: RewardOffer) {
  const periodLimit = Math.max(0, toNumber(offer.periodLimit));
  if (periodLimit > 0) return periodLimit;
  const maxReward = Math.max(0, toNumber(offer.maxReward));
  if (maxReward > 0) return maxReward;
  const fixedValue = Math.max(0, toNumber(offer.fixedValue));
  return fixedValue > 0 ? fixedValue : 0;
}

function isDateKeyInsideWindow(dateKey: string | null, window: { startsAt: string | null; endsAt: string | null }) {
  if (!dateKey) return false;
  if (window.startsAt && compareDateKeys(dateKey, window.startsAt) < 0) return false;
  if (window.endsAt && compareDateKeys(dateKey, window.endsAt) > 0) return false;
  return true;
}

export function getManualRewardOfferUsedValue(offer: RewardOffer, referenceDate = new Date()) {
  const usedValue = Math.max(0, toNumber(offer.usedValue));
  if (usedValue <= 0) return 0;
  if (getRewardOfferPeriod(offer) === "once") return usedValue;
  const usedAt = normalizeDate(offer.usedAt);
  return isDateKeyInsideWindow(usedAt, getRewardOfferUsageWindow(offer, referenceDate)) ? usedValue : 0;
}

export function getEffectiveRewardOfferUsedValue(offer: RewardOffer, referenceDate = new Date()) {
  return Math.max(0, getManualRewardOfferUsedValue(offer, referenceDate), toNumber(offer.autoTrackedValue));
}

export function isRewardOfferUtilized(offer: RewardOffer, referenceDate = new Date()) {
  const target = getRewardOfferUtilizationTarget(offer);
  const used = getEffectiveRewardOfferUsedValue(offer, referenceDate);
  return target > 0 ? used >= target : used > 0;
}

export function isRewardOfferActionable(offer: RewardOffer, referenceDate = new Date()) {
  return isRewardOfferStarted(offer, referenceDate) && !isRewardOfferExpired(offer, referenceDate) && !isRewardOfferUtilized(offer, referenceDate);
}

export function normalizeRewardOffers(value: unknown): RewardOffer[] {
  if (!Array.isArray(value)) return [];
  return value
    .flatMap((offer, index) => {
      if (!offer || typeof offer !== "object") return [];
      const raw = offer as Record<string, unknown>;
      const id = String(raw.id || `offer-${index + 1}`).trim();
      const verifiedAt = normalizeDate(raw.verifiedAt);
      const reviewedAt = normalizeDate(raw.reviewedAt ?? raw.lastReviewed);
      const evidenceStatus: RewardOffer["evidenceStatus"] =
        raw.evidenceStatus === "VERIFIED" || raw.evidenceStatus === "EVIDENCE_DEBT"
          ? raw.evidenceStatus
          : null;
      const termsSource: RewardOfferTermsSource =
        raw.termsSource === "user_confirmed" || raw.termsSource === "record_bound" || raw.termsSource === "catalog_reference"
          ? raw.termsSource
          : "legacy_unknown";
      const termsConfirmedAt = normalizeDate(raw.termsConfirmedAt);
      const termsFingerprint = REWARD_OFFER_TERMS_FINGERPRINT_PATTERN.test(String(raw.termsFingerprint || "").trim())
        ? String(raw.termsFingerprint).trim()
        : null;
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
        usedAt: normalizeDate(raw.usedAt),
        startsAt: normalizeDate(raw.startsAt),
        expiresAt: normalizeDate(raw.expiresAt),
        period: normalizeRewardOfferPeriod(raw.period),
        periodLimit: raw.periodLimit == null ? null : toNumber(raw.periodLimit),
        ...(verifiedAt ? { verifiedAt } : {}),
        ...(reviewedAt ? { reviewedAt } : {}),
        evidenceStatus,
        evidenceScope: raw.evidenceScope == null ? null : String(raw.evidenceScope).trim().slice(0, 200),
        source: normalizeHttpsUrl(raw.source),
        secondarySource: normalizeHttpsUrl(raw.secondarySource),
        termsSource,
        termsConfirmedAt,
        termsFingerprint,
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

export function isTrackedRewardOfferEvidenceCurrent(offer: RewardOffer, referenceDate = new Date()) {
  return isRewardOfferTermsDecisionReady(offer, referenceDate)
    || (String(offer?.id || "").startsWith("pub:") && isPublicOfferEvidenceCurrent(offer, referenceDate));
}

function cardMatchesOffer(card: PortfolioCard, offer: RewardOffer) {
  const offerCardId = String(offer.cardId || "").trim();
  const offerCardName = normalize(offer.cardName);
  const cardId = String(card.id || "").trim();
  const cardNames = [card.name, card.nickname].map(normalize).filter(Boolean);
  return !offerCardId && !offerCardName
    ? true
    : Boolean((offerCardId && offerCardId === cardId) || (offerCardName && cardNames.some((name) => name.includes(offerCardName) || offerCardName.includes(name))));
}

function categoryMatchesOffer(offer: RewardOffer, category: unknown) {
  const offerCategory = normalizeCategory(offer.category);
  const categoryKey = normalizeCategory(category);
  return offerCategory ? Boolean(categoryKey && (categoryKey === offerCategory || categoryKey.includes(offerCategory))) : false;
}

function merchantMatchesOffer(offer: RewardOffer, merchantName: unknown, extraCandidates: unknown[] = []) {
  const offerMerchant = normalize(offer.merchantName);
  if (!offerMerchant) return false;
  const offerCompact = compactNormalize(offer.merchantName);
  const candidates = [merchantName, ...extraCandidates]
    .flatMap((candidate) => [normalize(candidate), compactNormalize(candidate)])
    .filter(Boolean);
  return candidates.some((candidate) => {
    if (!candidate) return false;
    if (candidate === offerMerchant || candidate === offerCompact) return true;
    if (candidate.includes(offerMerchant) || candidate.includes(offerCompact)) return true;
    return false;
  });
}

function isBroadMerchantTarget(offer: RewardOffer) {
  const merchant = normalize(offer.merchantName);
  if (!merchant) return false;
  const category = normalizeCategory(offer.category);
  return Boolean(
    merchant === category ||
    /^(travel|airline|airlines|airline fees|rideshare|taxi and rideshare|streaming|software subscription|software subscriptions)$/.test(merchant)
  );
}

function transactionCardMatchesOffer(offer: RewardOffer, transaction: RewardOfferTransactionLike) {
  const offerCardId = String(offer.cardId || "").trim();
  if (offerCardId) return String(transaction.linkedCardId || "").trim() === offerCardId;

  const offerCardName = normalize(offer.cardName);
  if (!offerCardName) return true;
  const accountName = normalize(transaction.accountName);
  return Boolean(accountName && (accountName.includes(offerCardName) || offerCardName.includes(accountName)));
}

export function rewardOfferTransactionMatches(offer: RewardOffer, transaction: RewardOfferTransactionLike, referenceDate = new Date()) {
  if (!offer || !transaction || !normalizeDate(offer.startsAt) || !isRewardOfferStarted(offer, referenceDate) || isRewardOfferExpired(offer, referenceDate)) return false;
  if (transaction.pending || transaction.isCredit) return false;
  if (!transactionCardMatchesOffer(offer, transaction)) return false;

  const transactionDate = normalizeTransactionDate(transaction.date);
  if (!transactionDate) return false;
  const window = getRewardOfferUsageWindow(offer, referenceDate);
  if (window.startsAt && compareDateKeys(transactionDate, window.startsAt) < 0) return false;
  if (window.endsAt && compareDateKeys(transactionDate, window.endsAt) > 0) return false;

  const merchantMatches = merchantMatchesOffer(offer, transaction.merchantName || transaction.description || transaction.name, [
    transaction.description,
    transaction.name,
    transaction.merchantBrand,
    transaction.merchantKey,
    transaction.merchantWebsite,
  ]);
  if (normalize(offer.merchantName) && !isBroadMerchantTarget(offer)) return merchantMatches;

  return merchantMatches || categoryMatchesOffer(offer, transaction.category) || categoryMatchesOffer(offer, transaction.subcategory);
}

export function calculateRewardOfferTransactionUsage(
  offer: RewardOffer,
  transactions: RewardOfferTransactionLike[] = [],
  referenceDate = new Date()
): RewardOfferTransactionUsage {
  if (!isRewardOfferTermsDecisionReady(offer, referenceDate)) {
    return {
      usedValue: 0,
      remainingValue: null,
      targetValue: 0,
      matchedTransactionCount: 0,
      matchedTransactionIds: [],
      windowStartsAt: null,
      windowEndsAt: null,
    };
  }
  const window = getRewardOfferUsageWindow(offer, referenceDate);
  const targetValue = getRewardOfferUtilizationTarget(offer);
  const matchedTransactionIds: string[] = [];
  let usedValue = 0;

  if (!Array.isArray(transactions) || transactions.length === 0) {
    return {
      usedValue: 0,
      remainingValue: targetValue > 0 ? targetValue : null,
      targetValue,
      matchedTransactionCount: 0,
      matchedTransactionIds,
      windowStartsAt: window.startsAt,
      windowEndsAt: window.endsAt,
    };
  }

  const fixedValue = Math.max(0, toNumber(offer.fixedValue));
  const percentBack = Math.max(0, toNumber(offer.percentBack));
  const minSpend = Math.max(0, toNumber(offer.minSpend));

  for (const transaction of transactions) {
    if (!rewardOfferTransactionMatches(offer, transaction, referenceDate)) continue;
    const amount = Math.max(0, toNumber(transaction.amount));
    if (amount <= 0) continue;
    if (minSpend > 0 && amount < minSpend) continue;

    let transactionValue = 0;
    if (fixedValue > 0) {
      transactionValue += minSpend > 0 ? fixedValue : Math.min(amount, fixedValue);
    }
    if (percentBack > 0) {
      transactionValue += (amount * percentBack) / 100;
    }
    if (transactionValue <= 0) continue;

    usedValue += transactionValue;
    matchedTransactionIds.push(String(transaction.id || transaction.date || matchedTransactionIds.length + 1));
    if (targetValue > 0 && usedValue >= targetValue) {
      usedValue = targetValue;
      break;
    }
  }

  const roundedUsedValue = Math.round(usedValue * 100) / 100;
  return {
    usedValue: roundedUsedValue,
    remainingValue: targetValue > 0 ? Math.max(0, Math.round((targetValue - roundedUsedValue) * 100) / 100) : null,
    targetValue,
    matchedTransactionCount: matchedTransactionIds.length,
    matchedTransactionIds,
    windowStartsAt: window.startsAt,
    windowEndsAt: window.endsAt,
  };
}

export function hydrateRewardOffersWithTransactions(
  offers: unknown,
  transactions: RewardOfferTransactionLike[] = [],
  referenceDate = new Date()
): RewardOffer[] {
  return normalizeRewardOffers(offers).map((offer) => {
    const usage = calculateRewardOfferTransactionUsage(offer, transactions, referenceDate);
    return {
      ...offer,
      autoTrackedValue: usage.usedValue > 0 ? usage.usedValue : null,
      autoTrackedTransactionCount: usage.matchedTransactionCount > 0 ? usage.matchedTransactionCount : null,
      autoTrackedTransactionIds: usage.matchedTransactionIds.length > 0 ? usage.matchedTransactionIds : null,
      usageWindowStartsAt: usage.windowStartsAt,
      usageWindowEndsAt: usage.windowEndsAt,
    };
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

  if (!cardMatchesOffer(card, offer)) return false;

  const merchantMatches = merchantMatchesOffer(offer, merchantName);
  if (normalize(offer.merchantName) && !isBroadMerchantTarget(offer)) return merchantMatches;
  return merchantMatches || categoryMatchesOffer(offer, category);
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
    if (!isRewardOfferTermsDecisionReady(offer, referenceDate)) continue;
    if (!rewardOfferMatches({ offer, card, category, merchantName, referenceDate })) continue;
    const minSpend = Math.max(0, toNumber(offer.minSpend));
    if (spend > 0 && minSpend > 0 && spend < minSpend) continue;

    const fixedValue = Math.max(0, toNumber(offer.fixedValue));
    const percentBack = Math.max(0, toNumber(offer.percentBack));
    let value = fixedValue > 0 ? fixedValue : spend > 0 ? (spend * percentBack) / 100 : 0;
    const utilizationTarget = getRewardOfferUtilizationTarget(offer);
    const usedValue = getEffectiveRewardOfferUsedValue(offer, referenceDate);
    if (utilizationTarget > 0) value = Math.min(value, Math.max(0, utilizationTarget - usedValue));
    if (value <= 0) continue;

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
