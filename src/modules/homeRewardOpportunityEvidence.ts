import {
  isConfirmedRewardReviewUsedCardMatch,
  normalizeRewardReviewMerchantKey,
} from "./rewardReviewEligibility.js";

export const MAX_HOME_REWARD_SOURCE_AGE_MS = 8 * 24 * 60 * 60 * 1000;
const MAX_HOME_REWARD_SOURCE_FUTURE_SKEW_MS = 5 * 60 * 1000;
const MAX_HOME_REWARD_REVIEW_ROWS = 50;

interface ReviewMerchantInput {
  id?: string | null;
  merchantName?: string | null;
  delta?: number | null;
  date?: string | null;
}

export interface ReviewMerchantAggregate {
  merchantKey: string;
  merchantName: string;
  totalDelta: number;
  txnCount: number;
  latestTransactionDate: string | null;
  transactionIds: string[];
}

interface HomeRewardEvidenceInput {
  missedTransactions?: Array<ReviewMerchantInput & {
    usedCardMatched?: boolean | null;
    usedCardMatchConfidence?: string | null;
    sourceScopeComplete?: boolean | null;
    ruleEvidenceVerified?: boolean | null;
  }> | null;
  sourceStale?: boolean;
  sourceFetchedAt?: string | null;
  referenceTime?: Date | string | number;
}

interface HomeRewardSourceFreshnessInput {
  sourceStale?: boolean | null | undefined;
  sourceFetchedAt?: string | null | undefined;
  referenceTime?: Date | string | number | undefined;
}

function money(value: unknown) {
  const number = Number(value) || 0;
  return Math.round(number * 100) / 100;
}

function calendarDateKey(value: unknown): string | null {
  const key = String(value || "").slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(key)) return null;
  const year = Number(key.slice(0, 4));
  const month = Number(key.slice(5, 7));
  const day = Number(key.slice(8, 10));
  const parsed = new Date(Date.UTC(year, month - 1, day, 12));
  if (
    parsed.getUTCFullYear() !== year ||
    parsed.getUTCMonth() !== month - 1 ||
    parsed.getUTCDate() !== day
  ) {
    return null;
  }
  return key;
}

export function normalizeReviewMerchantKey(merchantName: string) {
  return normalizeRewardReviewMerchantKey(merchantName);
}

// A reviewable decision is a merchant rather than each individual transaction.
export function aggregateReviewMerchants(
  missedTransactions: ReviewMerchantInput[]
): ReviewMerchantAggregate[] {
  const merchantAggregates = new Map<string, ReviewMerchantAggregate>();
  for (const transaction of missedTransactions) {
    const merchantName = String(transaction.merchantName || "").trim();
    const merchantKey = normalizeReviewMerchantKey(merchantName);
    if (!merchantName || !merchantKey) continue;
    const transactionDate = calendarDateKey(transaction.date);
    const existing = merchantAggregates.get(merchantKey) || {
      merchantKey,
      merchantName,
      totalDelta: 0,
      txnCount: 0,
      latestTransactionDate: null,
      transactionIds: [],
    };
    existing.totalDelta = money(existing.totalDelta + Math.max(0, Number(transaction.delta) || 0));
    existing.txnCount += 1;
    const transactionId = String(transaction.id || "").trim();
    if (transactionId && !existing.transactionIds.includes(transactionId)) {
      existing.transactionIds.push(transactionId);
    }
    if (transactionDate && (!existing.latestTransactionDate || transactionDate > existing.latestTransactionDate)) {
      existing.latestTransactionDate = transactionDate;
    }
    merchantAggregates.set(merchantKey, existing);
  }
  return [...merchantAggregates.values()].sort(
    (left, right) => right.totalDelta - left.totalDelta || left.merchantKey.localeCompare(right.merchantKey)
  );
}

export function isHomeRewardSourceFresh({
  sourceStale = true,
  sourceFetchedAt = null,
  referenceTime = new Date(),
}: HomeRewardSourceFreshnessInput) {
  const fetchedAtMs = Date.parse(String(sourceFetchedAt || ""));
  const parsedReferenceTimeMs = referenceTime instanceof Date
    ? referenceTime.getTime()
    : typeof referenceTime === "number"
      ? referenceTime
      : Date.parse(String(referenceTime || ""));
  const referenceTimeMs = Number.isFinite(parsedReferenceTimeMs) ? parsedReferenceTimeMs : Date.now();
  const sourceAgeMs = referenceTimeMs - fetchedAtMs;
  return (
    !sourceStale &&
    Number.isFinite(fetchedAtMs) &&
    sourceAgeMs >= -MAX_HOME_REWARD_SOURCE_FUTURE_SKEW_MS &&
    sourceAgeMs <= MAX_HOME_REWARD_SOURCE_AGE_MS
  );
}

export function buildHomeRewardOpportunityEvidence({
  missedTransactions = [],
  sourceStale = true,
  sourceFetchedAt = null,
  referenceTime = new Date(),
}: HomeRewardEvidenceInput) {
  const fetchedAt = String(sourceFetchedAt || "").trim() || null;
  if (!isHomeRewardSourceFresh({ sourceStale, sourceFetchedAt: fetchedAt, referenceTime })) {
    return {
      sourceStale: true,
      sourceFetchedAt: fetchedAt,
      latestEvidenceAt: null,
      homeEligibleTransactionCount: 0,
      reviewMerchantCount: 0,
      topReviewMerchants: [] as ReviewMerchantAggregate[],
    };
  }

  const eligibleTransactions = (Array.isArray(missedTransactions) ? missedTransactions : [])
    .filter((transaction) => {
      const merchantKey = normalizeReviewMerchantKey(String(transaction.merchantName || ""));
      return (
        Boolean(String(transaction.id || "").trim()) &&
        Boolean(merchantKey) &&
        isConfirmedRewardReviewUsedCardMatch(transaction) &&
        transaction.sourceScopeComplete === true &&
        transaction.ruleEvidenceVerified === true &&
        Boolean(calendarDateKey(transaction.date)) &&
        Number(transaction.delta) > 0
      );
    })
    .sort((left, right) =>
      Number(right.delta || 0) - Number(left.delta || 0) ||
      String(right.date || "").localeCompare(String(left.date || "")) ||
      String(left.id || "").localeCompare(String(right.id || ""))
    )
    .slice(0, MAX_HOME_REWARD_REVIEW_ROWS);
  const reviewMerchants = aggregateReviewMerchants(eligibleTransactions);
  const latestEvidenceAt = eligibleTransactions.reduce<string | null>((latest, transaction) => {
    const transactionDate = calendarDateKey(transaction.date);
    return transactionDate && (!latest || transactionDate > latest) ? transactionDate : latest;
  }, null);

  return {
    sourceStale: false,
    sourceFetchedAt: fetchedAt,
    latestEvidenceAt,
    homeEligibleTransactionCount: eligibleTransactions.length,
    reviewMerchantCount: reviewMerchants.length,
    topReviewMerchants: reviewMerchants.slice(0, 8),
  };
}
