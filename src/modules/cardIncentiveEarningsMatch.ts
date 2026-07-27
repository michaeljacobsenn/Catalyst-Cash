import type { Card as PortfolioCard, CustomValuations } from "../types/index.js";
import type { RewardOffer } from "./rewardOffers.js";
import { analyzeTransactionRewards } from "./tabs/transactionFeed/derived.js";
import { isRewardEligibleTransaction } from "./tabs/transactionFeed/helpers.js";
import type { TransactionRecord } from "./tabs/transactionFeed/types.js";

export const CARD_INCENTIVE_ESTIMATE_LABEL = "Estimate — not realized";

const CASH_EQUIVALENT_PATTERN =
  /\b(?:cash\s+advance|cash\s+equivalent|money\s+order|traveler'?s?\s+check|foreign\s+currency|casino\s+chip|lottery|cryptocurrency|crypto\s+purchase|gift\s+card)\b/i;
const RETURN_PATTERN = /\b(?:return|returned|refund|refunded|reversal|reversed|chargeback)\b/i;

export interface EarningsMatchRewardLine {
  transaction: TransactionRecord;
  eligibleRewardValueUsd: number;
  matchesTrackedCard: boolean;
}

export interface EarningsMatchProjection {
  eligibleRewardValueUsd: number;
  estimatedMatchValueUsd: number;
  eligibleTransactionCount: number;
  excludedTransactionCount: number;
  label: typeof CARD_INCENTIVE_ESTIMATE_LABEL;
}

export interface EstimateEarningsMatchOptions {
  transactions: TransactionRecord[];
  cards: PortfolioCard[];
  cardId: string;
  windowStart: string;
  windowEnd: string;
  matchRate?: number | undefined;
  capAmount?: number | null | undefined;
  customValuations?: CustomValuations | undefined;
  activeOffers?: RewardOffer[];
}

function money(value: number) {
  return Math.round((Number(value) || 0) * 100) / 100;
}

function isDateKey(value: unknown): value is string {
  return typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value);
}

function transactionText(transaction: TransactionRecord) {
  return [
    transaction.category,
    transaction.subcategory,
    transaction.description,
    transaction.name,
    transaction.merchantName,
  ]
    .map((value) => String(value || "").trim())
    .filter(Boolean)
    .join(" ");
}

export function isEligibleEarningsMatchTransaction(transaction: TransactionRecord) {
  if (!transaction || transaction.pending || transaction.isCredit) return false;
  if (!isRewardEligibleTransaction(transaction)) return false;
  const text = transactionText(transaction);
  return !CASH_EQUIVALENT_PATTERN.test(text) && !RETURN_PATTERN.test(text);
}

function transactionMatchesCard(transaction: TransactionRecord, card: PortfolioCard) {
  const cardId = String(card?.id || "").trim();
  const plaidId = String(card?._plaidAccountId || "").trim();
  const linkedCardId = String(transaction?.linkedCardId || "").trim();
  const accountId = String(transaction?.accountId || "").trim();
  return Boolean(
    cardId &&
      ((linkedCardId && linkedCardId === cardId) ||
        (plaidId && accountId && accountId === plaidId))
  );
}

export function calculateEarningsMatchProjection(
  lines: EarningsMatchRewardLine[],
  options: { matchRate?: number | undefined; capAmount?: number | null | undefined } = {}
): EarningsMatchProjection {
  const matchRate = Number(options.matchRate ?? 1);
  const safeRate = Number.isFinite(matchRate) && matchRate > 0 ? Math.min(matchRate, 10) : 1;
  const capAmount =
    options.capAmount == null
      ? null
      : Math.max(0, Number.isFinite(Number(options.capAmount)) ? Number(options.capAmount) : 0);

  let eligibleRewardValueUsd = 0;
  let eligibleTransactionCount = 0;
  let excludedTransactionCount = 0;

  for (const line of Array.isArray(lines) ? lines : []) {
    const rewardValue = money(Math.max(0, Number(line?.eligibleRewardValueUsd) || 0));
    if (
      !line?.matchesTrackedCard ||
      !isEligibleEarningsMatchTransaction(line.transaction) ||
      rewardValue <= 0
    ) {
      excludedTransactionCount += 1;
      continue;
    }
    eligibleRewardValueUsd += rewardValue;
    eligibleTransactionCount += 1;
  }

  eligibleRewardValueUsd = money(eligibleRewardValueUsd);
  const uncappedMatch = money(eligibleRewardValueUsd * safeRate);
  const estimatedMatchValueUsd = money(
    capAmount == null ? uncappedMatch : Math.min(uncappedMatch, capAmount)
  );

  return {
    eligibleRewardValueUsd,
    estimatedMatchValueUsd,
    eligibleTransactionCount,
    excludedTransactionCount,
    label: CARD_INCENTIVE_ESTIMATE_LABEL,
  };
}

export function estimateEarningsMatchFromCatalogMath(
  options: EstimateEarningsMatchOptions
): EarningsMatchProjection {
  const transactions = Array.isArray(options.transactions) ? options.transactions : [];
  const cards = Array.isArray(options.cards) ? options.cards : [];
  const card = cards.find((candidate) => String(candidate?.id || "") === String(options.cardId || ""));
  if (!card || !isDateKey(options.windowStart) || !isDateKey(options.windowEnd)) {
    return calculateEarningsMatchProjection([], options);
  }

  const eligibleCandidates = transactions.filter(
    (transaction) =>
      isDateKey(transaction?.date) &&
      transaction.date >= options.windowStart &&
      transaction.date <= options.windowEnd &&
      transactionMatchesCard(transaction, card) &&
      isEligibleEarningsMatchTransaction(transaction)
  );
  const months = Array.from(new Set(eligibleCandidates.map((transaction) => transaction.date.slice(0, 7))));
  const analyzedLines: EarningsMatchRewardLine[] = [];

  for (const month of months) {
    const monthly = eligibleCandidates.filter((transaction) => transaction.date.startsWith(month));
    const dates = monthly.map((transaction) => transaction.date).sort();
    const dateFrom = dates[0];
    const dateTo = dates[dates.length - 1];
    if (!dateFrom || !dateTo) continue;
    const analyzed = analyzeTransactionRewards(
      transactions,
      cards,
      options.customValuations,
      options.activeOffers || [],
      {
        dateFrom,
        dateTo,
        referenceDate: new Date(`${month}-15T12:00:00.000Z`),
      }
    ).transactions;

    for (const transaction of analyzed) {
      if (
        !isDateKey(transaction?.date) ||
        !transaction.date.startsWith(month) ||
        !transactionMatchesCard(transaction, card) ||
        !isEligibleEarningsMatchTransaction(transaction)
      ) {
        continue;
      }
      analyzedLines.push({
        transaction,
        matchesTrackedCard: Boolean(
          transaction.rewardComparison?.usedCardMatched &&
          transaction.rewardComparison?.usedCardEvidenceQualified === true
        ),
        eligibleRewardValueUsd: transaction.rewardComparison?.usedCardEvidenceQualified === true
          ? Math.max(0, Number(transaction.rewardComparison.actualRewardValue) || 0)
          : 0,
      });
    }
  }

  return calculateEarningsMatchProjection(analyzedLines, options);
}
