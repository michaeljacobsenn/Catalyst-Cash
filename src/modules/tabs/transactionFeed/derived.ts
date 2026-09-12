import type { BankAccount, Card as PortfolioCard, CustomValuations } from "../../../types/index.js";
import type { RewardOffer } from "../../rewardOffers.js";
import { isPotentialExcludedByMerchantRule, type MerchantCategoryRule } from "./merchantCategoryRules";
import {
  buildRewardComparison,
  estimateRewardCapUsage,
  getCategoryLabel,
  getCategoryMeta,
  getNormalizedCategoryKey,
  isRewardEligibleTransaction,
  isTransactionInSameMonth,
  shouldHighlightRewardMiss,
} from "./helpers";
import type {
  CategoryBreakdownItem,
  CategoryPeriodInsightItem,
  IconComponent,
  MissedOpportunitySummary,
  TransactionGroup,
  TransactionRecord,
  TransactionStats,
} from "./types";
import { sortTransactionsNewestFirst } from "./sortTransactions";

function normalizeId(value: unknown) {
  return String(value || "").trim();
}

function getCardDisplayName(card: PortfolioCard) {
  return String(card.nickname || card.name || "").trim();
}

function getBankDisplayName(account: BankAccount) {
  return String(account.name || account.accountType || "Bank Account").trim();
}

function isBankAccount(record: BankAccount | PortfolioCard): record is BankAccount {
  return "accountType" in record;
}

export function hydrateTransactionAccounts(
  transactions: TransactionRecord[] = [],
  cards: PortfolioCard[] = [],
  bankAccounts: BankAccount[] = []
): TransactionRecord[] {
  const cardsById = new Map<string, PortfolioCard>();
  const cardsByPlaidId = new Map<string, PortfolioCard>();
  const banksById = new Map<string, BankAccount>();
  const banksByPlaidId = new Map<string, BankAccount>();

  for (const card of cards) {
    const id = normalizeId(card.id);
    const plaidId = normalizeId(card._plaidAccountId);
    if (id) cardsById.set(id, card);
    if (plaidId) cardsByPlaidId.set(plaidId, card);
  }

  for (const account of bankAccounts) {
    const id = normalizeId(account.id);
    const plaidId = normalizeId(account._plaidAccountId);
    if (id) banksById.set(id, account);
    if (plaidId) banksByPlaidId.set(plaidId, account);
  }

  return transactions.map((transaction) => {
    const accountId = normalizeId(transaction.accountId);
    const linkedCard = cardsById.get(normalizeId(transaction.linkedCardId)) || null;
    const sourceCard = accountId ? cardsByPlaidId.get(accountId) || null : null;
    const linkedBank =
      normalizeId(transaction.linkedBankAccountId) && normalizeId(transaction.linkedBankAccountId) !== "manual-bank"
        ? banksById.get(normalizeId(transaction.linkedBankAccountId)) || null
        : null;
    const sourceBank = accountId ? banksByPlaidId.get(accountId) || null : null;
    const displaySource: BankAccount | PortfolioCard | null = sourceBank || sourceCard || linkedBank || linkedCard || null;
    if (!displaySource) return transaction;

    const nextTransaction: TransactionRecord = { ...transaction };
    const originalAccountName = transaction.originalAccountName || transaction.accountName;
    if (originalAccountName) nextTransaction.originalAccountName = originalAccountName;

    if (isBankAccount(displaySource)) {
      const accountName = getBankDisplayName(displaySource);
      if (accountName) nextTransaction.accountName = accountName;
      const institution = displaySource.bank || transaction.institution;
      if (institution) nextTransaction.institution = institution;
      if (!nextTransaction.linkedCardId && !normalizeId(nextTransaction.linkedBankAccountId)) {
        nextTransaction.linkedBankAccountId = displaySource.id;
      }
    } else if (displaySource) {
      const accountName = getCardDisplayName(displaySource) || transaction.accountName;
      if (accountName) nextTransaction.accountName = accountName;
      const institution = displaySource.institution || transaction.institution;
      if (institution) nextTransaction.institution = institution;
      if (!normalizeId(nextTransaction.linkedCardId)) {
        nextTransaction.linkedCardId = displaySource.id;
      }
    }

    return nextTransaction;
  });
}

export function buildTransactionCategories(transactions: TransactionRecord[] = []): string[] {
  const set = new Set<string>(
    transactions.map((transaction) => getNormalizedCategoryKey(transaction.category, transaction.description))
  );
  return [...set].sort();
}

export function buildTransactionAccounts(transactions: TransactionRecord[] = []): string[] {
  const set = new Set<string>(
    transactions
      .map((transaction) => `${transaction.institution || ""} - ${transaction.accountName || ""}`)
      .filter((value) => value !== " - ")
  );
  return [...set].sort();
}

function normalizeDateKey(value: string | null | undefined) {
  const raw = String(value || "").trim();
  if (!raw) return "";
  if (/^\d{4}-\d{2}-\d{2}/.test(raw)) return raw.slice(0, 10);
  const parsed = new Date(raw);
  if (Number.isNaN(parsed.getTime())) return "";
  return parsed.toISOString().slice(0, 10);
}

function parseDateKeyAsUtc(value: string) {
  const normalized = normalizeDateKey(value);
  if (!normalized) return null;
  const [year, month, day] = normalized.split("-").map(Number);
  if (!year || !month || !day) return null;
  return new Date(Date.UTC(year, month - 1, day));
}

function formatUtcDateKey(value: Date) {
  return value.toISOString().slice(0, 10);
}

function addUtcDays(value: Date, days: number) {
  const next = new Date(value);
  next.setUTCDate(next.getUTCDate() + days);
  return next;
}

function getLatestTransactionDateKey(transactions: TransactionRecord[]) {
  let latest = "";
  for (const transaction of transactions) {
    const dateKey = normalizeDateKey(transaction.date);
    if (dateKey && (!latest || dateKey > latest)) latest = dateKey;
  }
  return latest;
}

function resolveCategoryComparisonPeriods(
  transactions: TransactionRecord[],
  options: { dateFrom?: string | null; dateTo?: string | null; referenceDate?: string | Date } = {}
) {
  const dateFrom = parseDateKeyAsUtc(options.dateFrom || "");
  const dateTo = parseDateKeyAsUtc(options.dateTo || "");
  if (dateFrom && dateTo && dateFrom <= dateTo) {
    const dayMs = 24 * 60 * 60 * 1000;
    const days = Math.max(1, Math.round((dateTo.getTime() - dateFrom.getTime()) / dayMs) + 1);
    const previousEnd = addUtcDays(dateFrom, -1);
    const previousStart = addUtcDays(previousEnd, -(days - 1));
    return {
      currentStart: formatUtcDateKey(dateFrom),
      currentEnd: formatUtcDateKey(dateTo),
      previousStart: formatUtcDateKey(previousStart),
      previousEnd: formatUtcDateKey(previousEnd),
    };
  }

  const referenceKey =
    normalizeDateKey(
      typeof options.referenceDate === "string"
        ? options.referenceDate
        : options.referenceDate instanceof Date
          ? options.referenceDate.toISOString()
          : ""
    ) || getLatestTransactionDateKey(transactions) || normalizeDateKey(new Date().toISOString());
  const referenceDate = parseDateKeyAsUtc(referenceKey) || new Date();
  const currentStart = new Date(Date.UTC(referenceDate.getUTCFullYear(), referenceDate.getUTCMonth(), 1));
  const currentEnd = new Date(Date.UTC(referenceDate.getUTCFullYear(), referenceDate.getUTCMonth() + 1, 0));
  const previousStart = new Date(Date.UTC(referenceDate.getUTCFullYear(), referenceDate.getUTCMonth() - 1, 1));
  const previousEnd = new Date(Date.UTC(referenceDate.getUTCFullYear(), referenceDate.getUTCMonth(), 0));
  return {
    currentStart: formatUtcDateKey(currentStart),
    currentEnd: formatUtcDateKey(currentEnd),
    previousStart: formatUtcDateKey(previousStart),
    previousEnd: formatUtcDateKey(previousEnd),
  };
}

function isTransactionWithinDateKeys(transaction: TransactionRecord, dateFrom: string, dateTo: string) {
  const transactionDate = normalizeDateKey(transaction.date);
  return Boolean(transactionDate && transactionDate >= dateFrom && transactionDate <= dateTo);
}

export function filterTransactions(
  transactions: TransactionRecord[] = [],
  {
    searchQuery = "",
    activeCategory = null,
    activeAccount = null,
    dateFrom = null,
    dateTo = null,
  }: {
    searchQuery?: string;
    activeCategory?: string | null;
    activeAccount?: string | null;
    dateFrom?: string | null;
    dateTo?: string | null;
  } = {}
): TransactionRecord[] {
  let list = transactions;

  if (searchQuery.trim()) {
    const query = searchQuery.trim().toLowerCase();
    list = list.filter((transaction) =>
      [
        transaction.description,
        transaction.name,
        transaction.merchantName,
        transaction.merchantBrand,
        getCategoryLabel(transaction.category, transaction.description),
        getNormalizedCategoryKey(transaction.category, transaction.description),
        transaction.category,
        transaction.institution,
        transaction.accountName,
      ]
        .filter(Boolean)
        .join(" ")
        .toLowerCase()
        .includes(query)
    );
  }

  if (activeCategory) {
    list = list.filter(
      (transaction) => getNormalizedCategoryKey(transaction.category, transaction.description) === activeCategory
    );
  }

  if (activeAccount) {
    list = list.filter(
      (transaction) => `${transaction.institution || ""} - ${transaction.accountName || ""}` === activeAccount
    );
  }

  const normalizedFrom = normalizeDateKey(dateFrom);
  const normalizedTo = normalizeDateKey(dateTo);
  if (normalizedFrom || normalizedTo) {
    list = list.filter((transaction) => {
      const transactionDate = normalizeDateKey(transaction.date);
      if (!transactionDate) return false;
      if (normalizedFrom && transactionDate < normalizedFrom) return false;
      if (normalizedTo && transactionDate > normalizedTo) return false;
      return true;
    });
  }

  return list;
}

export function groupTransactionsByDate(
  transactions: TransactionRecord[] = [],
  {
    proEnabled = false,
    visibleCount = 50,
  }: {
    proEnabled?: boolean;
    visibleCount?: number;
  } = {}
): TransactionGroup[] {
  const sortedTransactions = sortTransactionsNewestFirst(transactions);
  const allowedList = proEnabled ? sortedTransactions : sortedTransactions.slice(0, 5);
  const visibleTransactions = allowedList.slice(0, visibleCount);
  const map = new Map<string, TransactionGroup>();

  for (const transaction of visibleTransactions) {
    const key = transaction.date;
    if (!map.has(key)) map.set(key, { date: key, total: 0, creditTotal: 0, txns: [] });
    const group = map.get(key);
    if (!group) continue;
    group.txns.push(transaction);
    if (transaction.isCredit) group.creditTotal += transaction.amount;
    else group.total += transaction.amount;
  }

  return [...map.values()];
}

export function buildTransactionStats(transactions: TransactionRecord[] = []): TransactionStats {
  const totalSpent = transactions.filter(isExpenseTransaction).reduce((sum, transaction) => sum + transaction.amount, 0);
  const totalReceived = transactions.filter((transaction) => transaction.isCredit).reduce((sum, transaction) => sum + transaction.amount, 0);
  return {
    totalSpent,
    totalReceived,
    count: transactions.length,
  };
}

export function isExpenseTransaction(transaction: TransactionRecord | null | undefined): transaction is TransactionRecord {
  if (!transaction || transaction.isCredit || !(Number(transaction.amount) > 0)) return false;
  const categoryKey = getNormalizedCategoryKey(transaction.category, transaction.description);
  return !["payments", "transfer", "income", "interest"].includes(categoryKey);
}

export function buildCategoryBreakdown(
  transactions: TransactionRecord[] = [],
  iconMap: Record<string, IconComponent>
): CategoryBreakdownItem[] {
  const map = new Map<string, number>();

  for (const transaction of transactions) {
    if (!isExpenseTransaction(transaction)) continue;
    const category = getNormalizedCategoryKey(transaction.category, transaction.description);
    map.set(category, (map.get(category) || 0) + transaction.amount);
  }

  const total = [...map.values()].reduce((sum, value) => sum + value, 0);

  return [...map.entries()]
    .sort((left, right) => right[1] - left[1])
    .slice(0, 8)
    .map(([category, amount]) => {
      const meta = getCategoryMeta(category, iconMap);
      return {
        category,
        amount,
        pct: total > 0 ? (amount / total) * 100 : 0,
        meta: meta.icon ? meta : { color: meta.color, bg: meta.bg },
      };
    });
}

export function buildCategoryPeriodInsights(
  transactions: TransactionRecord[] = [],
  iconMap: Record<string, IconComponent>,
  options: { dateFrom?: string | null; dateTo?: string | null; referenceDate?: string | Date } = {}
): CategoryPeriodInsightItem[] {
  const periods = resolveCategoryComparisonPeriods(transactions, options);
  const current = new Map<string, number>();
  const previous = new Map<string, number>();

  for (const transaction of transactions) {
    if (!isExpenseTransaction(transaction)) continue;
    const category = getNormalizedCategoryKey(transaction.category, transaction.description);
    if (isTransactionWithinDateKeys(transaction, periods.currentStart, periods.currentEnd)) {
      current.set(category, (current.get(category) || 0) + transaction.amount);
    } else if (isTransactionWithinDateKeys(transaction, periods.previousStart, periods.previousEnd)) {
      previous.set(category, (previous.get(category) || 0) + transaction.amount);
    }
  }

  const categories = new Set([...current.keys(), ...previous.keys()]);
  const total = [...current.values()].reduce((sum, value) => sum + value, 0);

  return [...categories]
    .map((category) => {
      const amount = current.get(category) || 0;
      const previousAmount = previous.get(category) || 0;
      const deltaAmount = amount - previousAmount;
      const deltaPct = previousAmount > 0 ? (deltaAmount / previousAmount) * 100 : amount > 0 ? null : 0;
      const meta = getCategoryMeta(category, iconMap);
      return {
        category,
        amount,
        previousAmount,
        deltaAmount,
        deltaPct,
        trend: previousAmount === 0 && amount > 0 ? "new" : deltaAmount > 0 ? "up" : deltaAmount < 0 ? "down" : "flat",
        pct: total > 0 ? (amount / total) * 100 : 0,
        meta: meta.icon ? meta : { color: meta.color, bg: meta.bg },
      } satisfies CategoryPeriodInsightItem;
    })
    .sort((left, right) => {
      if (right.amount !== left.amount) return right.amount - left.amount;
      return right.previousAmount - left.previousAmount;
    })
    .slice(0, 8);
}

export function getRewardMissDelta(transaction: TransactionRecord | null | undefined) {
  return Math.max(0, Number(transaction?.rewardComparison?.incrementalRewardValue) || 0);
}

export function isRewardReviewTransaction(transaction: TransactionRecord | null | undefined): transaction is TransactionRecord {
  return Boolean(transaction && isRewardEligibleTransaction(transaction) && transaction.optimalCard && shouldHighlightRewardMiss(transaction.rewardComparison));
}

export function buildRewardReviewTransactions(transactions: TransactionRecord[] = []) {
  return transactions
    .filter(isRewardReviewTransaction)
    .sort((left, right) => {
      const deltaSort = getRewardMissDelta(right) - getRewardMissDelta(left);
      if (deltaSort !== 0) return deltaSort;
      return String(right.date || "").localeCompare(String(left.date || ""));
    });
}

type AnalyzeTransactionRewardOptions = { lookbackDays?: number; referenceDate?: string | Date; dateFrom?: string | Date | null; dateTo?: string | Date | null; merchantCategoryRules?: MerchantCategoryRule[]; cardIncentives?: unknown; evidenceMode?: "verified" | "manual-preview" };

export function analyzeTransactionRewards(
  transactions: TransactionRecord[] = [],
  cards: PortfolioCard[] = [],
  customValuations?: CustomValuations,
  activeOffers: RewardOffer[] = [],
  options: AnalyzeTransactionRewardOptions = {}
): {
  transactions: TransactionRecord[];
  summary: MissedOpportunitySummary;
} {
  const resetTransactions = transactions.map((transaction) => {
    const nextTransaction = { ...transaction };
    delete nextTransaction.optimalCard; delete nextTransaction.usedOptimal; delete nextTransaction.rewardComparison;
    return nextTransaction;
  });

  if (!cards.length || !resetTransactions.length) {
    return {
      transactions: resetTransactions,
      summary: { totalMissedValue: 0, optimalTxns: 0, badTxns: 0, totalTxns: 0 },
    };
  }
  const analysisReferenceDate = options.referenceDate ? new Date(options.referenceDate) : new Date();
  const referenceTime = analysisReferenceDate.getTime();
  const lookbackMs = Number(options.lookbackDays) > 0 ? Number(options.lookbackDays) * 24 * 60 * 60 * 1000 : null;
  const normalizedFrom = normalizeDateKey(options.dateFrom ? String(options.dateFrom) : "");
  const normalizedTo = normalizeDateKey(options.dateTo ? String(options.dateTo) : "");
  const analyzableTransactions = resetTransactions.filter((transaction) => {
    if (!isRewardEligibleTransaction(transaction)) return false;
    if (normalizedFrom || normalizedTo) {
      const transactionDate = normalizeDateKey(transaction.date);
      return Boolean(transactionDate && (!normalizedFrom || transactionDate >= normalizedFrom) && (!normalizedTo || transactionDate <= normalizedTo));
    }
    if (!lookbackMs) return isTransactionInSameMonth(transaction.date, analysisReferenceDate);
    const time = new Date(transaction.date).getTime();
    return Number.isFinite(time) && Number.isFinite(referenceTime) && time <= referenceTime && referenceTime - time <= lookbackMs;
  });
  // Cap usage must accrue over each cap's own period (e.g. Amex Gold's $25k/yr
  // grocery cap), NOT the missed-opportunity lookback window. estimateRewardCapUsage
  // self-filters per cap period via getPeriodStart, so feed it the full expense
  // history; otherwise a cap spent earlier in the year reads as $0 and the Wizard
  // keeps recommending a maxed-out card at its bonus rate.
  const capUsageTransactions = resetTransactions.filter((transaction) => isRewardEligibleTransaction(transaction));
  const rewardCapUsage = estimateRewardCapUsage(cards, capUsageTransactions, analysisReferenceDate, {
    ...(options.evidenceMode ? { evidenceMode: options.evidenceMode } : {}),
  });
  if (rewardCapUsage === null) return { transactions: resetTransactions, summary: { totalMissedValue: 0, optimalTxns: 0, badTxns: 0, totalTxns: analyzableTransactions.length } };
  let totalMissedValue = 0;
  let optimalTxns = 0;
  let badTxns = 0;

  for (const transaction of analyzableTransactions) {
    const comparison = buildRewardComparison(transaction, cards, customValuations, {
      usedCaps: rewardCapUsage,
      activeOffers,
      transactionDate: transaction.date,
      evidenceReferenceDate: analysisReferenceDate,
      cardIncentives: options.cardIncentives,
      ...(options.evidenceMode ? { evidenceMode: options.evidenceMode } : {}),
    });
    if (!comparison) continue;
    if (options.evidenceMode !== "manual-preview" && comparison.homeEvidenceQualified !== true) continue;

    const potentialExcluded = isPotentialExcludedByMerchantRule(transaction, options.merchantCategoryRules || []);
    transaction.optimalCard = comparison.bestCard;
    transaction.rewardComparison = {
      usedDisplayName: comparison.usedDisplayName,
      bestCardNotes: comparison.bestCardNotes,
      actualYield: comparison.actualYield,
      optimalYield: comparison.optimalYield,
      actualRewardValue: comparison.actualRewardValue,
      optimalRewardValue: comparison.optimalRewardValue,
      incrementalRewardValue: comparison.incrementalRewardValue,
      projectedOptimalMatchValue: comparison.projectedOptimalMatchValue,
      projectedActualMatchValue: comparison.projectedActualMatchValue,
      projectedGuidanceIncrementalValue: comparison.projectedGuidanceIncrementalValue,
      optimalGuidanceYield: comparison.optimalGuidanceYield,
      actualGuidanceYield: comparison.actualGuidanceYield,
      incentiveProjection: comparison.incentiveProjection,
      recommendationReasoning: comparison.recommendationReasoning,
      usedCardMatched: comparison.usedCardMatched,
      usedCardMatchConfidence: comparison.usedCardMatchConfidence,
      usedCardMatchSource: comparison.usedCardMatchSource,
      categoryEvidenceQualified: comparison.categoryEvidenceQualified,
      usedCardEvidenceQualified: comparison.usedCardEvidenceQualified,
      homeEvidenceQualified: comparison.homeEvidenceQualified,
      evidenceMode: comparison.evidenceMode,
      potentialExcluded,
    };
    transaction.usedOptimal = comparison.usedOptimal;

    if (comparison.homeEvidenceQualified && comparison.usedOptimal) optimalTxns += 1;
    else if (comparison.homeEvidenceQualified && shouldHighlightRewardMiss(transaction.rewardComparison)) {
      totalMissedValue += Number(comparison.incrementalRewardValue || 0);
      badTxns += 1;
    }
  }

  return {
    transactions: resetTransactions,
    summary: {
      totalMissedValue,
      optimalTxns,
      badTxns,
      totalTxns: analyzableTransactions.length,
    },
  };
}
