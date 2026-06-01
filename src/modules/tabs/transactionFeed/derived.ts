import type { BankAccount, Card as PortfolioCard, CustomValuations } from "../../../types/index.js";
import type { RewardOffer } from "../../rewardOffers.js";

import {
  buildRewardComparison,
  estimateRewardCapUsage,
  getCategoryLabel,
  getCategoryMeta,
  getNormalizedCategoryKey,
  isTransactionInSameMonth,
  shouldHighlightRewardMiss,
} from "./helpers";
import type {
  CategoryBreakdownItem,
  IconComponent,
  MissedOpportunitySummary,
  TransactionGroup,
  TransactionRecord,
  TransactionStats,
} from "./types";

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
    const query = searchQuery.toLowerCase();
    list = list.filter(
      (transaction) =>
        (transaction.description || transaction.name || "").toLowerCase().includes(query) ||
        getCategoryLabel(transaction.category, transaction.description).toLowerCase().includes(query) ||
        getNormalizedCategoryKey(transaction.category, transaction.description).includes(query) ||
        (transaction.category || "").toLowerCase().includes(query) ||
        (transaction.institution || "").toLowerCase().includes(query) ||
        (transaction.accountName || "").toLowerCase().includes(query)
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
  const allowedList = proEnabled ? transactions : transactions.slice(0, 5);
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

export function analyzeTransactionRewards(
  transactions: TransactionRecord[] = [],
  cards: PortfolioCard[] = [],
  customValuations?: CustomValuations,
  activeOffers: RewardOffer[] = [],
  options: { lookbackDays?: number; referenceDate?: string | Date } = {}
): {
  transactions: TransactionRecord[];
  summary: MissedOpportunitySummary;
} {
  const resetTransactions = transactions.map((transaction) => {
    const nextTransaction = { ...transaction };
    delete nextTransaction.optimalCard;
    delete nextTransaction.usedOptimal;
    delete nextTransaction.rewardComparison;
    return nextTransaction;
  });

  if (!cards.length || !resetTransactions.length) {
    return {
      transactions: resetTransactions,
      summary: {
        totalMissedValue: 0,
        optimalTxns: 0,
        badTxns: 0,
        totalTxns: 0,
      },
    };
  }

  const referenceTime = options.referenceDate ? new Date(options.referenceDate).getTime() : Date.now();
  const lookbackMs = Number(options.lookbackDays) > 0 ? Number(options.lookbackDays) * 24 * 60 * 60 * 1000 : null;
  const analyzableTransactions = resetTransactions.filter((transaction) => {
    if (!isExpenseTransaction(transaction) || !transaction.category) return false;
    if (!lookbackMs) return isTransactionInSameMonth(transaction.date);
    const time = new Date(transaction.date).getTime();
    return Number.isFinite(time) && Number.isFinite(referenceTime) && time <= referenceTime && referenceTime - time <= lookbackMs;
  });
  // Cap usage must accrue over each cap's own period (e.g. Amex Gold's $25k/yr
  // grocery cap), NOT the missed-opportunity lookback window. estimateRewardCapUsage
  // self-filters per cap period via getPeriodStart, so feed it the full expense
  // history; otherwise a cap spent earlier in the year reads as $0 and the Wizard
  // keeps recommending a maxed-out card at its bonus rate.
  const capUsageTransactions = resetTransactions.filter(
    (transaction) => isExpenseTransaction(transaction) && transaction.category
  );
  const capReferenceDate = options.referenceDate ? new Date(options.referenceDate) : new Date();
  const rewardCapUsage = estimateRewardCapUsage(cards, capUsageTransactions, capReferenceDate);

  let totalMissedValue = 0;
  let optimalTxns = 0;
  let badTxns = 0;

  for (const transaction of analyzableTransactions) {
    const comparison = buildRewardComparison(transaction, cards, customValuations, {
      usedCaps: rewardCapUsage,
      activeOffers,
    });
    if (!comparison) continue;

    transaction.optimalCard = comparison.bestCard;
    transaction.rewardComparison = {
      usedDisplayName: comparison.usedDisplayName,
      bestCardNotes: comparison.bestCardNotes,
      actualYield: comparison.actualYield,
      optimalYield: comparison.optimalYield,
      actualRewardValue: comparison.actualRewardValue,
      optimalRewardValue: comparison.optimalRewardValue,
      incrementalRewardValue: comparison.incrementalRewardValue,
      recommendationReasoning: comparison.recommendationReasoning,
      usedCardMatched: comparison.usedCardMatched,
      usedCardMatchConfidence: comparison.usedCardMatchConfidence,
      usedCardMatchSource: comparison.usedCardMatchSource,
    };
    transaction.usedOptimal = comparison.usedOptimal;

    if (comparison.usedOptimal) optimalTxns += 1;
    else if (shouldHighlightRewardMiss(comparison)) {
      totalMissedValue += comparison.incrementalRewardValue;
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
