import type { Card as PortfolioCard, CustomValuations } from "../types/index.js";
import {
  buildSignupBonusTermsFingerprint,
  isSignupBonusFingerprint,
  normalizeSignupBonusCatalogVersion,
  normalizeSignupBonusEvidenceDate,
  normalizeSignupBonusManualSpendEvidence,
  normalizeSignupBonusPlannedSpendEvidence,
  normalizeSignupBonusSourceUrl,
  signupBonusDateKey,
} from "./signupBonusEvidence.js";
import {
  aggregateSignupBonusTransactions,
  reconcileSignupBonusManualSpend,
} from "./signupBonusProgressReconciliation.js";
import { calculateSignupBonusPlannedSpendState } from "./signupBonusPlannedSpend.js";
import { normalizeSignupBonusPayoutEvidence } from "./signupBonusPayoutEvidence.js";
import { getSignupBonusRewardValueEvidence } from "./signupBonusRewardValue.js";
import type {
  SignupBonus,
  SignupBonusProgress,
  SignupBonusProgressCache,
  SignupBonusProgressCacheEntry,
  SignupBonusTransaction,
} from "./signupBonusTypes.js";
export type {
  SignupBonus,
  SignupBonusManualSpendEvidence,
  SignupBonusManualSpendReconciliation,
  SignupBonusPlannedSpendEvidence,
  SignupBonusPlannedSpendEvidenceStatus,
  SignupBonusPayoutEvidence,
  SignupBonusPayoutValuationSnapshot,
  SignupBonusPayoutValuationSource,
  SignupBonusOfferTermsSource,
  SignupBonusProgress,
  SignupBonusProgressCache,
  SignupBonusProgressCacheEntry,
  SignupBonusTransaction,
} from "./signupBonusTypes.js";
export const SIGNUP_BONUSES_UPDATED_EVENT = "catalyst-signup-bonuses-updated";
export const SIGNUP_BONUS_PROGRESS_CACHE_KEY = "cw-signup-bonus-progress-cache";
export const SIGNUP_BONUS_ARCHIVE_KEY = "cw-signup-bonus-archive";
export { PLANNED_SPEND_CONFIRMATION_MAX_AGE_DAYS } from "./signupBonusPlannedSpend.js";
export { SIGNUP_BONUS_VALUATION_MAX_AGE_DAYS, getSignupBonusRewardValue, getSignupBonusRewardValueEvidence } from "./signupBonusRewardValue.js";
function toNumber(value: unknown) {
  const number = typeof value === "string" ? Number(value.replace(/[^0-9.-]/g, "")) : Number(value);
  return Number.isFinite(number) ? number : 0;
}

const normalizeDate = normalizeSignupBonusEvidenceDate;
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

function transactionMatchesBonusCard(transaction: SignupBonusTransaction, bonus: SignupBonus, card?: PortfolioCard | null) {
  const cardIds = new Set([bonus.cardId, card?.id].map(normalizeId).filter(Boolean));
  const linkedCardId = normalizeId(transaction.linkedCardId);
  if (linkedCardId) return cardIds.has(linkedCardId);

  const cardAccountId = normalizeId(card?._plaidAccountId);
  const transactionAccountId = normalizeId(transaction.accountId);
  if (cardAccountId && transactionAccountId) return cardAccountId === transactionAccountId;

  const transactionInstitution = compactText(transaction.institution);
  const cardInstitution = compactText(card?.institution || card?.issuer || "");
  const transactionAccountName = compactText(transaction.accountName);
  const cardNames = getCardNames(card, bonus);
  if (transactionAccountName && cardNames.some((name) => weakTextMatch(transactionAccountName, name))) {
    if (!cardInstitution || !transactionInstitution || weakTextMatch(transactionInstitution, cardInstitution)) return true;
  }

  return false;
}

export type SignupBonusTransactionEligibility =
  | { status: "eligible"; reason: "purchase"; amount: number }
  | { status: "ineligible"; reason: "refund" | "payment" | "transfer" | "fee" | "interest" | "cash_advance" | "balance_transfer" | "nonpositive"; amount: number }
  | { status: "unknown"; reason: "pending" | "cash_equivalent" | "issuer_rule_unknown"; amount: number };

export function classifySignupBonusTransaction(transaction: SignupBonusTransaction): SignupBonusTransactionEligibility {
  const amount = Math.abs(toNumber(transaction?.amount));
  if (!transaction || amount <= 0) return { status: "ineligible", reason: "nonpositive", amount: 0 };
  if (transaction.pending === true) return { status: "unknown", reason: "pending", amount };
  const text = normalizeText(`${transaction.category || ""} ${transaction.description || ""} ${transaction.name || ""} ${transaction.merchantName || ""}`);
  if (transaction.isCredit || toNumber(transaction.amount) < 0 || /\b(refund|return|chargeback|reversal)\b/.test(text)) {
    return { status: "ineligible", reason: "refund", amount };
  }
  if (/\b(balance transfer)\b/.test(text)) return { status: "ineligible", reason: "balance_transfer", amount };
  if (/\b(cash advance)\b/.test(text)) return { status: "ineligible", reason: "cash_advance", amount };
  if (/\b(payment|autopay|bill pay)\b/.test(text)) return { status: "ineligible", reason: "payment", amount };
  if (/\b(transfer|peer to peer|p2p|venmo|cash app|zelle)\b/.test(text)) return { status: "ineligible", reason: "transfer", amount };
  if (/\b(fee|annual fee|late fee)\b/.test(text)) return { status: "ineligible", reason: "fee", amount };
  if (/\b(interest|finance charge)\b/.test(text)) return { status: "ineligible", reason: "interest", amount };
  if (/\b(gift card|money order|cryptocurrency|casino|cash equivalent)\b/.test(text)) {
    return { status: "unknown", reason: "cash_equivalent", amount };
  }
  const category = normalizeText(transaction.category || transaction.description);
  if (["payment", "payments", "transfer", "income", "interest"].includes(category)) {
    return { status: "ineligible", reason: category === "interest" ? "interest" : category.startsWith("transfer") ? "transfer" : "payment", amount };
  }
  if (!text) return { status: "unknown", reason: "issuer_rule_unknown", amount };
  return { status: "eligible", reason: "purchase", amount };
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
      ...(isSignupBonusFingerprint(data.termsFingerprint) ? { termsFingerprint: String(data.termsFingerprint) } : {}),
      rewardAmount: Math.max(0, toNumber(data.rewardAmount)),
      rewardCurrency: normalizeId(data.rewardCurrency).toUpperCase(),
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
    ...(progress.bonus.approvedTermsFingerprint ? { termsFingerprint: progress.bonus.approvedTermsFingerprint } : {}),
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
      const legacyVerifiedAt = normalizeDate(raw.verifiedAt);
      const reviewedAt = normalizeDate(raw.reviewedAt ?? raw.lastReviewed ?? raw.verifiedAt);
      const startDate = normalizeDate(raw.startDate);
      const endDate = normalizeDate(raw.endDate);
      const id = String(raw.id || `signup-bonus-${index + 1}`).trim();
      const cardId = String(raw.cardId || "").trim();
      const rewardAmount = Math.max(0, toNumber(raw.rewardAmount));
      const rewardCurrency = String(raw.rewardCurrency || "").trim().toUpperCase();
      const spendRequired = Math.max(0, toNumber(raw.spendRequired));
      const manualSpent = Math.max(0, toNumber(raw.manualSpent));
      const explicitSourceKind = raw.sourceKind === "catalog" || raw.sourceKind === "manual"
        ? raw.sourceKind
        : null;
      const sourceKind: NonNullable<SignupBonus["sourceKind"]> = explicitSourceKind || (legacyVerifiedAt || reviewedAt ? "catalog" : "manual");
      const userConfirmedAt = normalizeDate(raw.userConfirmedAt);
      const currentTermsFingerprint = buildSignupBonusTermsFingerprint({
        cardId,
        rewardAmount,
        rewardCurrency,
        spendRequired,
        startDate,
        endDate,
      });
      const attestationValid = Boolean(rewardCurrency) &&
        raw.offerTermsSource === "user_approved" &&
        raw.deadlineSource === "user_confirmed" &&
        Boolean(endDate && userConfirmedAt) &&
        raw.approvedTermsFingerprint === currentTermsFingerprint;
      const catalogSourceUrl = normalizeSignupBonusSourceUrl(raw.catalogSourceUrl);
      const catalogVersion = normalizeSignupBonusCatalogVersion(raw.catalogVersion);
      const catalogTermsFingerprint = isSignupBonusFingerprint(raw.catalogTermsFingerprint)
        ? String(raw.catalogTermsFingerprint)
        : null;
      const catalogDefinitionId = sourceKind === "catalog"
        ? normalizeId(raw.catalogDefinitionId)
        : null;
      const manualSpendEvidence = normalizeSignupBonusManualSpendEvidence(raw.manualSpendEvidence, { cardId, manualSpent });
      const offerTermsSource: NonNullable<SignupBonus["offerTermsSource"]> = attestationValid
        ? "user_approved"
        : sourceKind === "catalog" && catalogSourceUrl && catalogVersion && catalogTermsFingerprint
          ? "catalog_reference"
          : "unknown";
      const deadlineSource: NonNullable<SignupBonus["deadlineSource"]> = attestationValid
        ? "user_confirmed"
        : "unknown";
      const plannedEligibleSpend = raw.plannedEligibleSpend == null || String(raw.plannedEligibleSpend).trim() === ""
        ? null
        : Math.max(0, toNumber(raw.plannedEligibleSpend));
      const plannedSpendEvidence = normalizeSignupBonusPlannedSpendEvidence(raw.plannedSpendEvidence, {
        cardId,
        plannedEligibleSpend,
        spendRequired,
        approvedTermsFingerprint: attestationValid ? currentTermsFingerprint : null,
        manualSpendEvidence,
      });
      const payoutEvidence = normalizeSignupBonusPayoutEvidence(raw.payoutEvidence, {
        bonusId: id,
        cardId,
        rewardCurrency,
        startDate,
      });
      return [{
        id,
        cardId,
        cardName: raw.cardName == null ? null : String(raw.cardName),
        rewardAmount,
        rewardCurrency,
        spendRequired,
        startDate,
        endDate,
        manualSpent,
        ...(manualSpendEvidence ? { manualSpendEvidence } : {}),
        plannedEligibleSpend,
        ...(plannedSpendEvidence ? { plannedSpendEvidence } : {}),
        ...(payoutEvidence ? { payoutEvidence } : {}),
        sourceKind,
        ...(catalogDefinitionId ? { catalogDefinitionId } : {}),
        offerTermsSource,
        deadlineSource,
        ...(attestationValid && userConfirmedAt ? { userConfirmedAt } : {}),
        ...(attestationValid ? { approvedTermsFingerprint: currentTermsFingerprint } : {}),
        ...(catalogSourceUrl ? { catalogSourceUrl } : {}),
        ...(catalogVersion ? { catalogVersion } : {}),
        ...(catalogTermsFingerprint ? { catalogTermsFingerprint } : {}),
        // Legacy catalog verification dates are review metadata, not proof of the terms.
        ...(reviewedAt ? { reviewedAt } : {}),
        notes: raw.notes == null ? null : String(raw.notes),
      }];
    })
    .filter((bonus) => bonus.id && bonus.cardId && bonus.rewardAmount > 0 && bonus.spendRequired > 0);
}

export function calculateSignupBonusProgress({
  bonus,
  card,
  transactions = [],
  customValuations = {},
  referenceDate = new Date(),
  progressCache = {},
  transactionScopeComplete = false,
  transactionScopeIncomplete = false,
}: {
  bonus: SignupBonus;
  card?: PortfolioCard | null;
  transactions?: SignupBonusTransaction[];
  customValuations?: CustomValuations;
  referenceDate?: Date;
  progressCache?: SignupBonusProgressCache | null;
  transactionScopeComplete?: boolean;
  transactionScopeIncomplete?: boolean;
}): SignupBonusProgress {
  const normalized = normalizeSignupBonuses([bonus])[0] || bonus;
  const startDate = normalized.startDate || null;
  const endDate = normalized.endDate || null;
  const cardRef = card || null;
  const referenceDateKey = signupBonusDateKey(referenceDate);
  const matchesCard = (transaction: SignupBonusTransaction) => transactionMatchesBonusCard(transaction, normalized, cardRef);
  const live = aggregateSignupBonusTransactions({
    transactions: startDate ? transactions : [],
    startDate,
    endDate,
    referenceDateKey,
    matchesCard,
    classify: classifySignupBonusTransaction,
  });
  const liveTrackedSpend = Math.max(0, Math.round(live.trackedSpend * 100) / 100);
  const normalizedCache = normalizeSignupBonusProgressCache(progressCache);
  const cached = normalizedCache[normalized.id];
  const cardFingerprint = getCardFingerprint(cardRef, normalized);
  const cacheMatchesBonus =
    cached &&
    cached.spendRequired === normalized.spendRequired &&
    cached.rewardAmount === normalized.rewardAmount &&
    cached.rewardCurrency === normalized.rewardCurrency &&
    (!normalized.approvedTermsFingerprint || cached.termsFingerprint === normalized.approvedTermsFingerprint) &&
    (cached.cardFingerprint === cardFingerprint || cached.cardId === normalized.cardId || cached.cardId === cardRef?.id);
  const useCachedTrackedSpend = Boolean(
    startDate &&
    !transactionScopeComplete &&
    cacheMatchesBonus &&
    live.refundAmount <= 0 &&
    cached.trackedSpend > liveTrackedSpend
  );
  const trackedSpend = useCachedTrackedSpend && cached ? cached.trackedSpend : liveTrackedSpend;
  const matchedTransactionCount = useCachedTrackedSpend && cached ? cached.matchedTransactionCount : live.matchedTransactionCount;
  const effectiveStartDate = startDate;
  const transactionDataAvailable = Boolean(startDate) && (live.transactionDataAvailable || transactionScopeComplete);
  let dataStatus: SignupBonusProgress["dataStatus"] = useCachedTrackedSpend
    ? live.transactionDataAvailable ? "partial" : "cached"
    : transactionDataAvailable && live.unknownTransactionCount > 0
      ? "partial"
      : transactionDataAvailable ? "live" : "missing";
  if (transactionScopeIncomplete && dataStatus === "live") dataStatus = "partial";
  const recordedManualSpent = Math.max(0, toNumber(normalized.manualSpent));
  const evidence = normalized.manualSpendEvidence || null;
  const manualReconciliation = reconcileSignupBonusManualSpend({
    transactions,
    startDate,
    endDate,
    referenceDateKey,
    matchesCard,
    classify: classifySignupBonusTransaction,
    recordedManualSpent,
    evidence,
    useCachedTrackedSpend,
    cachedUpdatedAt: cached?.updatedAt || null,
  });
  const { manualSpent, reconciliation: manualSpendReconciliation } = manualReconciliation;
  if (recordedManualSpent > 0 && (dataStatus === "missing" || manualSpendReconciliation === "unverified" || manualSpendReconciliation === "cached_overlap_unknown")) {
    dataStatus = "partial";
  }
  const totalSpend = Math.min(normalized.spendRequired, Math.round((trackedSpend + manualSpent) * 100) / 100);
  const remainingSpend = Math.max(0, Math.round((normalized.spendRequired - totalSpend) * 100) / 100);
  const progressPct = normalized.spendRequired > 0 ? Math.min(100, (totalSpend / normalized.spendRequired) * 100) : 0;
  const rewardValueEvidence = getSignupBonusRewardValueEvidence(normalized, customValuations, referenceDate);
  const rewardValue = rewardValueEvidence.value;
  const {
    plannedEligibleSpend,
    remainingPlannedEligibleSpend,
    plannedSpendEvidenceStatus,
    plannedSpendRecordedAt,
    plannedSpendValidThrough,
    plannedSpendCoversRequirement,
  } = calculateSignupBonusPlannedSpendState({
    plannedEligibleSpend: normalized.plannedEligibleSpend,
    evidence: normalized.plannedSpendEvidence,
    totalSpend,
    remainingSpend,
    latestRefundDate: live.latestRefundDate,
    referenceDateKey,
    dataStatus,
    endDate,
  });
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
  if (normalized.payoutEvidence) status = "target_reached";
  else if (parsedStart && today < parsedStart) status = "not-started";
  else if (remainingSpend <= 0.01) status = "target_reached";
  else if (parsedEnd && today > parsedEnd) status = "expired";
  else if (expectedPct > 0 && progressPct / 100 + 0.05 < expectedPct) status = "behind";

  return {
    bonus: normalized,
    card: cardRef,
    trackedSpend: Math.round(trackedSpend * 100) / 100,
    manualSpent,
    manualSpendReconciliation,
    postWindowRefundAmount: Math.round(live.postWindowRefundAmount * 100) / 100,
    plannedEligibleSpend,
    remainingPlannedEligibleSpend,
    plannedSpendEvidenceStatus,
    plannedSpendRecordedAt,
    plannedSpendValidThrough,
    plannedSpendCoversRequirement,
    totalSpend,
    remainingSpend,
    progressPct: Math.round(progressPct * 10) / 10,
    effectiveStartDate,
    daysLeft,
    requiredDailySpend,
    rewardValue,
    rewardValueEvidenceVerified: rewardValueEvidence.verified,
    rewardValueSource: rewardValueEvidence.source,
    rewardValueSourceUrl: rewardValueEvidence.sourceUrl,
    rewardValueReviewedAt: rewardValueEvidence.reviewedAt,
    bonusYield,
    matchedTransactionCount,
    latestEligibleTransactionDate: live.latestEligibleTransactionDate,
    transactionScopeComplete: transactionScopeComplete === true && transactionScopeIncomplete !== true,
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
  getTransactionScopeCompleteness,
}: {
  bonuses?: SignupBonus[];
  cards?: PortfolioCard[];
  transactions?: SignupBonusTransaction[];
  customValuations?: CustomValuations;
  referenceDate?: Date;
  progressCache?: SignupBonusProgressCache | null;
  getTransactionScopeCompleteness?: (card: PortfolioCard | null, bonus: SignupBonus) => boolean | null;
}) {
  return normalizeSignupBonuses(bonuses)
    .map((bonus) => {
      const card = findSignupBonusCard(cards, bonus);
      const transactionScopeComplete = getTransactionScopeCompleteness?.(card, bonus);
      return calculateSignupBonusProgress({
        bonus,
        card,
        transactions,
        customValuations,
        referenceDate,
        progressCache,
        transactionScopeComplete: transactionScopeComplete === true,
        transactionScopeIncomplete: transactionScopeComplete === false,
      });
    })
    .sort((left, right) => {
      const leftActive = left.status !== "target_reached" && left.status !== "expired";
      const rightActive = right.status !== "target_reached" && right.status !== "expired";
      if (leftActive !== rightActive) return leftActive ? -1 : 1;
      if ((left.daysLeft ?? 9999) !== (right.daysLeft ?? 9999)) return (left.daysLeft ?? 9999) - (right.daysLeft ?? 9999);
      return right.bonusYield - left.bonusYield;
    });
}
