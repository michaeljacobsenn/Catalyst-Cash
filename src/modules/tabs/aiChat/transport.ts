import { scrubPromptContext } from "../../contexts/auditHelpers";
import { getDebtSourceId } from "../../assetSourceIds.js";
import {
  getRenewalEffectiveAmount,
  isRenewalPaused,
  isRenewalSkipped,
  normalizeRenewalIntervalAmount,
  normalizeRenewalIntervalUnit,
  rolloverRenewalForToday,
} from "../../renewalSchedule";
import { extractDashboardMetrics } from "../../utils.js";
import { getVisibleCardBalance } from "../../portfolio/cardBalances.js";
import { computeCreditUtilizationSummary } from "../../portfolio/creditUtilization.js";
import { detectRecurringCharges, toRecurringTransportCandidate } from "../../../../shared/recurringDetection/index.js";
import { normalizeMerchantName } from "../../../../shared/merchantIdentity.js";
import { getPrimaryIntent } from "../../onboarding/intents.js";

import type {
  AuditRecord,
  BankAccount,
  Card,
  CatalystCashConfig,
  ChatHistoryMessage,
  GeminiHistoryMessage,
  MoneyFeeling,
  Renewal,
  TrendContextEntry,
  UserIntentId,
} from "../../../types/index.js";
import type { TransactionRecord } from "../transactionFeed/types";

type TransportHistory = ChatHistoryMessage[] | GeminiHistoryMessage[];

export interface CompactFinancialBrief {
  generatedAt: string;
  snapshotDate: string | null;
  currencyCode: string;
  compactState: Record<string, unknown> | null;
  profile: {
    preferredName: string;
    birthYear: number | null;
    age: number | null;
    payFrequency: string;
    incomeType: string;
    housingType: string;
    stateCode: string;
    intents: UserIntentId[];
    primaryIntent: UserIntentId | null;
    moneyFeeling: MoneyFeeling | null;
  };
  income: {
    cycleNet: number | null;
    estimatedMonthly: number | null;
    sources: Array<{
      name: string;
      amount: number;
      frequency: string;
      type: string;
      nextDate: string | null;
    }>;
  };
  snapshot: {
    status: string;
    mode: string;
    healthScore: number | null;
    netWorth: number | null;
  };
  cash: {
    checking: number | null;
    vault: number | null;
    pending: number | null;
    available: number | null;
    emergencyFloor: number | null;
    weeklySpendAllowance: number | null;
  };
  credit: {
    creditScore: number | null;
    creditUtilization: number | null;
    totalCardDebt: number;
    totalCardLimit: number | null;
    overallUtilization: number | null;
    linkedCardCount: number;
    largestCardLimit: number | null;
    hasEstablishedRevolvingCredit: boolean;
  };
  debt: {
    totalNonCardDebt: number;
    totalDebt: number;
    nonCardDebts: Array<{
      name: string;
      balance: number;
      apr: number | null;
      minPayment: number | null;
    }>;
  };
  cards: Array<{
    id: string;
    name: string;
    institution: string;
    balance: number;
    limit: number;
    utilization: number | null;
    apr: number | null;
    minPayment: number | null;
    annualFee: number | null;
    annualFeeDue: string | null;
    statementCloseDay: number | null;
    paymentDueDay: number | null;
    last4: string | null;
    plaidLinked: boolean;
  }>;
  portfolio: {
    totalTrackedInvestments: number;
    manualHoldingCount: number;
    plaidInvestmentCount: number;
    buckets: Array<{
      bucket: string;
      balance: number | null;
      sourceCount: number;
      sourceTypes: string[];
    }>;
    holdings: Array<{
      bucket: string;
      symbol: string;
      shares: number | null;
    }>;
  };
  budget: {
    monthlyTarget: number;
    categoryCount: number;
    categories: Array<{
      name: string;
      group: string;
      monthlyTarget: number;
      actual: number | null;
      remaining: number | null;
    }>;
  };
  renewals: {
    monthlyEstimate: number;
    items: Array<{
      name: string;
      amount: number;
      interval: number;
      intervalUnit: string;
      monthlyAmount: number;
      nextDue: string | null;
      chargedTo: string | null;
      category: string | null;
      status?: string;
      originalRenewalDate?: string | null;
      nextActiveRenewalDate?: string | null;
    }>;
    stacks?: Array<{
      parentMerchant: string;
      parentName: string;
      total: number;
      childCount: number;
      flags: string[];
      children: Array<{
        name: string;
        amount: number;
        nextDue: string | null;
        status?: string;
        reviewRequired?: boolean;
      }>;
    }>;
  };
  detectedSubscriptions: {
    count: number;
    items: Array<{
      id?: string;
      name: string;
      merchantKey?: string;
      cadence: string;
      evidenceLevel?: string;
      confidence?: string;
      category?: string;
      broadCategory?: string;
      amountBucketLabel?: string;
      cycleAmountCents: number;
      monthlyAmountCents: number;
      annualAmountCents: number;
    }>;
  };
  ledger: {
    fetchedAt: string | null;
    retainedCount: number;
    dateRange: { from: string | null; to: string | null };
    totalSpent: number;
    totalReceived: number;
    categoryTotals: Array<{
      category: string;
      spent: number;
      received: number;
      count: number;
    }>;
    recent: Array<{
      date: string;
      description: string;
      category: string;
      amount: number;
      isCredit: boolean;
      account: string;
      pending: boolean;
    }>;
  };
  bankAccounts: Array<{
    id: string;
    name: string;
    bank: string;
    accountType: string;
    balance: number | null;
    apy: number | null;
    plaidLinked: boolean;
    reconnectRequired: boolean;
  }>;
  nearTerm: {
    totalDue14Days: number;
    byFundingSource: Array<{
      label: string;
      total: number;
      itemCount: number;
      nextDue: string | null;
    }>;
    items: Array<{
      name: string;
      amount: number;
      nextDue: string | null;
      chargedTo: string | null;
      chargedToType: string | null;
    }>;
  };
  trends: Array<{
    date: string;
    score: number | null;
    status: string;
    checking: number | null;
    vault: number | null;
    totalDebt: number | null;
  }>;
  auditHistory: ReturnType<typeof compactChatAuditHistory>;
}

function toNumber(value: unknown): number | null {
  if (value == null || (typeof value === "string" && value.trim() === "")) return null;
  const numeric = Number(value);
  return Number.isFinite(numeric) ? numeric : null;
}

function roundMoney(value: unknown): number {
  const numeric = Number(value);
  if (!Number.isFinite(numeric)) return 0;
  return Math.round(numeric * 100) / 100;
}

function cardBalanceValue(card: Card | null | undefined): number {
  return card ? roundMoney(getVisibleCardBalance(card)) : 0;
}

function cardLimitValue(card: Card | null | undefined): number {
  for (const candidate of [card?._plaidLimit, card?.limit, card?.creditLimit]) {
    const numeric = Number(candidate);
    if (Number.isFinite(numeric) && numeric > 0) return roundMoney(numeric);
  }
  return 0;
}

function safeContextLabel(value: unknown, fallback = ""): string {
  const sanitized = String(value ?? "")
    .replace(/<[^>]*>/g, "")
    .replace(/\[.*?\]/g, "")
    .replace(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g, "[email]")
    .replace(/\b\d{3}[- ]?\d{2}[- ]?\d{4}\b/g, "[ssn]")
    .replace(/\b(?:\d[ -]?){13,19}\b/g, "[card/account]")
    .replace(/\b\d{9,17}\b/g, "[account]")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 80);
  return sanitized || fallback;
}

function getMonthlyPayPeriods(payFrequency: string | null | undefined): number {
  const normalized = String(payFrequency || "bi-weekly").trim().toLowerCase();
  if (normalized === "weekly") return 52 / 12;
  if (
    normalized === "bi-weekly" ||
    normalized === "biweekly" ||
    normalized === "every-2-weeks" ||
    normalized === "every 2 weeks"
  ) {
    return 26 / 12;
  }
  if (
    normalized === "semi-monthly" ||
    normalized === "semimonthly" ||
    normalized === "twice-monthly" ||
    normalized === "twice monthly"
  ) {
    return 2;
  }
  return 1;
}

function estimateCycleIncome(financialConfig: CatalystCashConfig | null | undefined): number | null {
  if (!financialConfig) return null;
  const incomeSources = Array.isArray(financialConfig.incomeSources) ? financialConfig.incomeSources : [];
  if (incomeSources.length > 0) {
    const annualIncome = incomeSources.reduce((sum, source) => {
      const amount = Math.max(0, Number(source?.amount) || 0);
      const frequency = String(source?.frequency || "monthly").toLowerCase();
      if (amount <= 0) return sum;
      if (frequency === "weekly") return sum + amount * 52;
      if (frequency === "bi-weekly" || frequency === "biweekly") return sum + amount * 26;
      if (frequency === "semi-monthly" || frequency === "semimonthly") return sum + amount * 24;
      if (frequency === "quarterly") return sum + amount * 4;
      if (frequency === "annual" || frequency === "yearly") return sum + amount;
      return sum + amount * 12;
    }, 0);
    const periodsPerYear = getMonthlyPayPeriods(financialConfig.payFrequency) * 12;
    if (annualIncome > 0 && periodsPerYear > 0) {
      return roundMoney(annualIncome / periodsPerYear);
    }
  }

  const paycheckStandard = toNumber(financialConfig.paycheckStandard);
  return paycheckStandard != null ? roundMoney(paycheckStandard) : null;
}

function estimateMonthlyIncome(financialConfig: CatalystCashConfig | null | undefined): number | null {
  if (!financialConfig) return null;
  const cycleIncome = estimateCycleIncome(financialConfig);
  if (cycleIncome == null) return null;
  return roundMoney(cycleIncome * getMonthlyPayPeriods(financialConfig.payFrequency));
}

function monthlyRenewalAmount(renewal: Renewal, todayStr = new Date().toISOString().slice(0, 10)): number {
  if (isRenewalSkipped(renewal, todayStr) || isRenewalPaused(renewal, todayStr)) return 0;
  const amount = getRenewalEffectiveAmount(renewal, renewal.nextDue || todayStr);
  const intervalUnit = normalizeRenewalIntervalUnit(renewal?.intervalUnit);
  const interval = Math.max(1, normalizeRenewalIntervalAmount(Number(renewal?.interval) || 1, renewal?.intervalUnit));
  if (intervalUnit === "one-time") return 0;
  if (intervalUnit === "days") return roundMoney((amount * 30.436875) / interval);
  if (intervalUnit === "weeks") return roundMoney((amount * 4.348125) / interval);
  if (intervalUnit === "years") {
    return roundMoney(amount / (interval * 12));
  }
  return roundMoney(amount / interval);
}

const STACK_PARENT_MERCHANTS = new Set(["apple", "amazon", "google", "microsoft"]);

function displayStackParentName(parentMerchant: string) {
  if (parentMerchant === "apple") return "Apple";
  if (parentMerchant === "amazon") return "Amazon";
  if (parentMerchant === "google") return "Google";
  if (parentMerchant === "microsoft") return "Microsoft";
  return parentMerchant.replace(/\b\w/g, (char) => char.toUpperCase());
}

function stackParentForRenewal(renewal: Renewal): string {
  const explicit = normalizeMerchantName(renewal.stackParentMerchant || renewal.stackParentName || "");
  if (explicit) return explicit;
  const chargedTo = normalizeMerchantName(renewal.chargedTo || renewal.source || "");
  if (STACK_PARENT_MERCHANTS.has(chargedTo)) return chargedTo;
  const name = normalizeMerchantName(renewal.name || "");
  return STACK_PARENT_MERCHANTS.has(name) ? name : "";
}

function summarizeCards(cards: Card[] | null | undefined) {
  if (!Array.isArray(cards) || cards.length === 0) return [];
  return [...cards]
    .filter(Boolean)
    .sort((left, right) => {
      const rightBalance = cardBalanceValue(right);
      const leftBalance = cardBalanceValue(left);
      if (rightBalance !== leftBalance) return rightBalance - leftBalance;
      return cardLimitValue(right) - cardLimitValue(left);
    })
    .slice(0, 12)
    .map((card, index) => {
      const balance = cardBalanceValue(card);
      const limit = cardLimitValue(card);
      return {
        id: `card-${index + 1}`,
        name: safeContextLabel(card?.name, `Credit card ${index + 1}`),
        institution: safeContextLabel(card?.institution || card?.issuer, ""),
        balance,
        limit,
        utilization: limit > 0 ? Math.round((balance / limit) * 1000) / 10 : null,
        apr: toNumber(card?.apr),
        minPayment: toNumber(card?.minPayment),
        annualFee: toNumber(card?.annualFee),
        annualFeeDue: card?.annualFeeDue ? String(card.annualFeeDue) : null,
        statementCloseDay: toNumber(card?.statementCloseDay),
        paymentDueDay: toNumber(card?.paymentDueDay ?? card?.dueDay),
        last4: null,
        plaidLinked: Boolean(card?._plaidAccountId || card?._plaidConnectionId),
      };
    });
}

function summarizeNonCardDebts(financialConfig: CatalystCashConfig | null | undefined) {
  if (!financialConfig || !Array.isArray(financialConfig.nonCardDebts)) return [];
  const excludedNonCardDebtIds = new Set(financialConfig.excludedNonCardDebtIds || []);
  return [...financialConfig.nonCardDebts]
    .filter((debt, index) => Boolean(debt) && !excludedNonCardDebtIds.has(getDebtSourceId(debt, index)))
    .sort((left, right) => (Number(right?.balance) || 0) - (Number(left?.balance) || 0))
    .slice(0, 6)
    .map((debt) => ({
      name: String(debt?.name || "Debt"),
      balance: roundMoney(debt?.balance),
      apr: toNumber(debt?.apr),
      minPayment: toNumber(debt?.minPayment),
    }));
}

function summarizeRenewals(renewals: Renewal[] | null | undefined, todayStr = new Date().toISOString().slice(0, 10)) {
  if (!Array.isArray(renewals) || renewals.length === 0) {
    return { monthlyEstimate: 0, items: [] };
  }

  const normalizedRenewals = renewals
    .map((renewal) => rolloverRenewalForToday(renewal, todayStr).renewal)
    .filter((renewal) => renewal && renewal.isCancelled !== true && renewal.archivedAt == null && renewal.isExpired !== true);
  const items = normalizedRenewals
    .map((renewal) => ({
      name: String(renewal?.name || "Recurring charge"),
      amount: roundMoney(getRenewalEffectiveAmount(renewal, renewal?.nextDue || todayStr)),
      interval: Math.max(1, Number(renewal?.interval) || 1),
      intervalUnit: String(renewal?.intervalUnit || "months"),
      monthlyAmount: monthlyRenewalAmount(renewal, todayStr),
      nextDue: renewal?.nextDue ? String(renewal.nextDue) : null,
      chargedTo: renewal?.chargedTo ? String(renewal.chargedTo) : null,
      category: renewal?.category ? String(renewal.category) : null,
      status: String(renewal?.status || "active"),
      originalRenewalDate: renewal?.originalRenewalDate ? String(renewal.originalRenewalDate) : null,
      nextActiveRenewalDate: renewal?.nextActiveRenewalDate ? String(renewal.nextActiveRenewalDate) : null,
    }))
    .sort((left, right) => right.monthlyAmount - left.monthlyAmount);

  const stackMap = new Map<string, {
    parentMerchant: string;
    parentName: string;
    total: number;
    childCount: number;
    flags: Set<string>;
    children: Array<{ name: string; amount: number; nextDue: string | null; status?: string; reviewRequired?: boolean }>;
  }>();
  for (const renewal of normalizedRenewals) {
    const parentMerchant = stackParentForRenewal(renewal);
    if (!parentMerchant) continue;
    const group = stackMap.get(parentMerchant) || {
      parentMerchant,
      parentName: displayStackParentName(parentMerchant),
      total: 0,
      childCount: 0,
      flags: new Set<string>(),
      children: [],
    };
    const skipped = isRenewalSkipped(renewal, todayStr);
    const paused = isRenewalPaused(renewal, todayStr);
    group.childCount += 1;
    if (!skipped && !paused) group.total += roundMoney(getRenewalEffectiveAmount(renewal, renewal.nextDue || todayStr));
    if (skipped) group.flags.add("skipped");
    if (paused) group.flags.add("paused");
    if (renewal.stackReviewRequired || renewal.stackChildStatus === "unidentified") group.flags.add("review");
    group.children.push({
      name: String(renewal.name || "Recurring charge"),
      amount: roundMoney(getRenewalEffectiveAmount(renewal, renewal.nextDue || todayStr)),
      nextDue: renewal.nextDue ? String(renewal.nextDue) : null,
      status: String(renewal.status || "active"),
      reviewRequired: Boolean(renewal.stackReviewRequired || renewal.stackChildStatus === "unidentified"),
    });
    stackMap.set(parentMerchant, group);
  }

  return {
    monthlyEstimate: roundMoney(items.reduce((sum, item) => sum + item.monthlyAmount, 0)),
    items: items.slice(0, 12),
    stacks: [...stackMap.values()].map((stack) => ({
      ...stack,
      total: roundMoney(stack.total),
      flags: [...stack.flags],
      children: stack.children.slice(0, 8),
    })).slice(0, 4),
  };
}

function summarizeBankAccounts(bankAccounts: BankAccount[] | null | undefined) {
  if (!Array.isArray(bankAccounts) || bankAccounts.length === 0) return [];
  return [...bankAccounts]
    .filter(Boolean)
    .sort((left, right) => (Number(right?._plaidBalance ?? right?.balance) || 0) - (Number(left?._plaidBalance ?? left?.balance) || 0))
    .slice(0, 10)
    .map((account, index) => {
      const accountType = String(account?.accountType || "").trim();
      return {
        id: `bank-${index + 1}`,
        name: `${accountType || "Bank"} account ${index + 1}`,
        bank: String(account?.bank || "") ? `Bank ${index + 1}` : "",
        accountType: String(account?.accountType || ""),
        balance: toNumber(account?._plaidBalance ?? account?.balance),
        apy: toNumber(account?.apy),
        plaidLinked: Boolean(account?._plaidAccountId || account?._plaidConnectionId),
        reconnectRequired: Boolean(account?._plaidManualFallback),
      };
    });
}

function summarizeNearTermFunding(renewals: Renewal[] | null | undefined, todayStr = new Date().toISOString().slice(0, 10)) {
  const items = (Array.isArray(renewals) ? renewals : [])
    .map((renewal) => rolloverRenewalForToday(renewal, todayStr).renewal)
    .filter((renewal) => renewal && renewal.isCancelled !== true && renewal.archivedAt == null && renewal.nextDue && !isRenewalSkipped(renewal, todayStr) && !isRenewalPaused(renewal, todayStr))
    .map((renewal) => ({
      name: String(renewal?.name || "Recurring charge"),
      amount: roundMoney(getRenewalEffectiveAmount(renewal, renewal?.nextDue || todayStr)),
      nextDue: renewal?.nextDue ? String(renewal.nextDue) : null,
      chargedTo: renewal?.chargedTo ? String(renewal.chargedTo) : null,
      chargedToType: renewal?.chargedToType ? String(renewal.chargedToType) : null,
    }))
    .filter((renewal) => {
      if (!renewal.nextDue) return false;
      const due = new Date(`${renewal.nextDue}T12:00:00Z`);
      if (!Number.isFinite(due.getTime())) return false;
      const today = new Date(`${todayStr}T12:00:00Z`);
      const days = Math.ceil((due.getTime() - today.getTime()) / 86400000);
      return days >= 0 && days <= 14;
    })
    .sort((left, right) => String(left.nextDue || "").localeCompare(String(right.nextDue || "")));

  const sourceMap = new Map<string, { total: number; itemCount: number; nextDue: string | null }>();
  for (const item of items) {
    const key = item.chargedTo || "Unassigned";
    const current = sourceMap.get(key) || { total: 0, itemCount: 0, nextDue: null };
    current.total += item.amount;
    current.itemCount += 1;
    if (!current.nextDue || (item.nextDue && item.nextDue < current.nextDue)) current.nextDue = item.nextDue;
    sourceMap.set(key, current);
  }

  return {
    totalDue14Days: roundMoney(items.reduce((sum, item) => sum + item.amount, 0)),
    byFundingSource: [...sourceMap.entries()]
      .map(([label, payload]) => ({ label, ...payload }))
      .sort((left, right) => right.total - left.total)
      .slice(0, 8),
    items: items.slice(0, 10),
  };
}

function summarizeBudget(financialConfig: CatalystCashConfig | null | undefined, current: AuditRecord | null | undefined) {
  const categories = Array.isArray(financialConfig?.budgetCategories) ? financialConfig.budgetCategories : [];
  const actuals =
    current?.form && typeof current.form === "object" && "budgetActuals" in current.form
      ? ((current.form as { budgetActuals?: Record<string, unknown> }).budgetActuals || {})
      : {};
  const summarized = categories
    .filter(Boolean)
    .slice(0, 12)
    .map((category) => {
      const monthlyTarget = roundMoney(category?.monthlyTarget ?? category?.allocated);
      const actual = toNumber(actuals?.[category?.name]);
      return {
        name: safeContextLabel(category?.name, "Budget category"),
        group: safeContextLabel(category?.group, ""),
        monthlyTarget,
        actual,
        remaining: actual != null ? roundMoney(monthlyTarget - actual) : null,
      };
    });

  return {
    monthlyTarget: roundMoney(categories.reduce((sum, category) => sum + (Number(category?.monthlyTarget ?? category?.allocated) || 0), 0)),
    categoryCount: categories.length,
    categories: summarized,
  };
}

function summarizePortfolio(financialConfig: CatalystCashConfig | null | undefined) {
  const plaidInvestments = Array.isArray(financialConfig?.plaidInvestments) ? financialConfig.plaidInvestments : [];
  const holdings = financialConfig?.holdings && typeof financialConfig.holdings === "object" ? financialConfig.holdings : {};
  const savingsGoals = Array.isArray(financialConfig?.savingsGoals) ? financialConfig.savingsGoals : [];
  const otherAssets = Array.isArray(financialConfig?.otherAssets) ? financialConfig.otherAssets : [];
  const bucketMap = new Map<string, { balance: number; sourceCount: number; sourceTypes: Set<string> }>();
  const manualHoldings: Array<{ bucket: string; symbol: string; shares: number | null }> = [];

  for (const account of plaidInvestments) {
    const bucket = safeContextLabel(account?.bucket, "investment");
    const current = bucketMap.get(bucket) || { balance: 0, sourceCount: 0, sourceTypes: new Set<string>() };
    current.balance += Number(account?._plaidBalance) || 0;
    current.sourceCount += 1;
    current.sourceTypes.add("linked");
    bucketMap.set(bucket, current);
  }

  for (const [bucketKey, bucketHoldings] of Object.entries(holdings as Record<string, unknown[]>)) {
    if (!Array.isArray(bucketHoldings)) continue;
    const bucket = safeContextLabel(bucketKey, "investment");
    for (const holding of bucketHoldings.slice(0, 8)) {
      const record = holding as Record<string, unknown>;
      const symbol = safeContextLabel(record?.symbol || record?.ticker, "");
      if (!symbol) continue;
      manualHoldings.push({
        bucket,
        symbol,
        shares: toNumber(record?.shares ?? record?.quantity),
      });
    }
    if (bucketHoldings.length > 0) {
      const current = bucketMap.get(bucket) || { balance: 0, sourceCount: 0, sourceTypes: new Set<string>() };
      current.sourceCount += bucketHoldings.length;
      current.sourceTypes.add("manual holdings");
      bucketMap.set(bucket, current);
    }
  }

  const buckets = [...bucketMap.entries()]
    .map(([bucket, payload]) => ({
      bucket,
      balance: payload.balance > 0 ? roundMoney(payload.balance) : null,
      sourceCount: payload.sourceCount,
      sourceTypes: [...payload.sourceTypes],
    }))
    .sort((left, right) => (Number(right.balance) || 0) - (Number(left.balance) || 0))
    .slice(0, 8);

  return {
    totalTrackedInvestments: roundMoney(plaidInvestments.reduce((sum, account) => sum + (Number(account?._plaidBalance) || 0), 0)),
    manualHoldingCount: manualHoldings.length,
    plaidInvestmentCount: plaidInvestments.length,
    savingsGoals: savingsGoals
      .map((goal, index) => ({
        name: safeContextLabel(goal?.name, `Savings Goal ${index + 1}`),
        currentAmount: roundMoney(toNumber(goal?.currentAmount ?? goal?.saved)),
        targetAmount: roundMoney(toNumber(goal?.targetAmount ?? goal?.target)),
        targetDate: safeContextLabel(goal?.targetDate, ""),
      }))
      .slice(0, 12),
    otherAssets: otherAssets
      .map((asset, index) => ({
        name: safeContextLabel(asset?.name, `Other Asset ${index + 1}`),
        value: roundMoney(toNumber(asset?.value)),
        liquid: Boolean(asset?.liquid),
      }))
      .filter((asset) => asset.value > 0)
      .slice(0, 12),
    buckets,
    holdings: manualHoldings.slice(0, 10),
  };
}

function normalizeTransactionDate(value: unknown): string | null {
  const normalized = String(value || "").slice(0, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(normalized) ? normalized : null;
}

function summarizeLedger(
  transactions: TransactionRecord[] | null | undefined,
  fetchedAt?: string | null
): CompactFinancialBrief["ledger"] {
  const normalized = (Array.isArray(transactions) ? transactions : [])
    .filter(Boolean)
    .map((transaction) => ({
      ...transaction,
      date: normalizeTransactionDate(transaction?.date) || "",
      amount: Math.abs(Number(transaction?.amount) || 0),
      description: safeContextLabel(transaction?.description || transaction?.name, "Transaction"),
      category: safeContextLabel(transaction?.category || transaction?.subcategory, "Uncategorized"),
      account: transaction?.linkedCardId ? "linked card" : transaction?.linkedBankAccountId ? "linked bank account" : "account",
      isCredit: Boolean(transaction?.isCredit),
      pending: Boolean(transaction?.pending),
    }))
    .filter((transaction) => transaction.date)
    .sort((left, right) => right.date.localeCompare(left.date));

  const categoryMap = new Map<string, { spent: number; received: number; count: number }>();
  let totalSpent = 0;
  let totalReceived = 0;
  for (const transaction of normalized) {
    const current = categoryMap.get(transaction.category) || { spent: 0, received: 0, count: 0 };
    current.count += 1;
    if (transaction.isCredit) {
      current.received += transaction.amount;
      totalReceived += transaction.amount;
    } else {
      current.spent += transaction.amount;
      totalSpent += transaction.amount;
    }
    categoryMap.set(transaction.category, current);
  }

  return {
    fetchedAt: fetchedAt || null,
    retainedCount: normalized.length,
    dateRange: {
      from: normalized.length ? normalized[normalized.length - 1]?.date || null : null,
      to: normalized[0]?.date || null,
    },
    totalSpent: roundMoney(totalSpent),
    totalReceived: roundMoney(totalReceived),
    categoryTotals: [...categoryMap.entries()]
      .map(([category, payload]) => ({
        category,
        spent: roundMoney(payload.spent),
        received: roundMoney(payload.received),
        count: payload.count,
      }))
      .sort((left, right) => right.spent + right.received - (left.spent + left.received))
      .slice(0, 8),
    recent: normalized.slice(0, 12).map((transaction) => ({
      date: transaction.date,
      description: transaction.description,
      category: transaction.category,
      amount: roundMoney(transaction.amount),
      isCredit: transaction.isCredit,
      account: transaction.account,
      pending: transaction.pending,
    })),
  };
}

function summarizeDetectedSubscriptions(transactions: TransactionRecord[] | null | undefined): CompactFinancialBrief["detectedSubscriptions"] {
  const items = detectRecurringCharges(transactions || [], { includePossibleAnnual: false })
    .map(toRecurringTransportCandidate)
    .map((candidate) => ({
      id: candidate.id,
      name: safeContextLabel(candidate.name, "Recurring charge"),
      merchantKey: candidate.merchantKey,
      cadence: candidate.cadence,
      evidenceLevel: candidate.evidenceLevel,
      confidence: candidate.confidence,
      category: candidate.category,
      broadCategory: candidate.broadCategory,
      amountBucketLabel: candidate.amountBucketLabel,
      cycleAmountCents: candidate.cycleAmountCents,
      monthlyAmountCents: candidate.monthlyAmountCents,
      annualAmountCents: candidate.annualAmountCents,
    }))
    .filter((candidate) => candidate.cycleAmountCents > 0 && candidate.monthlyAmountCents > 0)
    .slice(0, 8);
  return {
    count: items.length,
    items,
  };
}

function summarizeTrends(trendContext: TrendContextEntry[] | null | undefined) {
  if (!Array.isArray(trendContext) || trendContext.length === 0) return [];
  return trendContext.slice(-4).map((entry) => ({
    date: String(entry?.date || ""),
    score: toNumber(entry?.score),
    status: String(entry?.status || ""),
    checking: toNumber(entry?.checking),
    vault: toNumber(entry?.vault),
    totalDebt: toNumber(entry?.totalDebt),
  }));
}

export function compactChatAuditHistory(history: AuditRecord[] | null | undefined) {
  if (!Array.isArray(history) || history.length === 0) return [];
  return history
    .filter(Boolean)
    .slice(0, 3)
    .map((audit) => ({
      date: audit.date,
      ts: audit.ts,
      isTest: audit.isTest,
      parsed: {
        netWorth: audit.parsed?.netWorth ?? null,
        healthScore: audit.parsed?.healthScore
          ? {
              score: audit.parsed.healthScore.score ?? null,
              grade: audit.parsed.healthScore.grade ?? null,
            }
          : null,
      },
    }));
}

export function buildCompactFinancialBrief({
  current,
  financialConfig,
  cards,
  bankAccounts,
  renewals,
  history,
  trendContext,
  transactions,
  transactionsFetchedAt,
  reconnectConnectionIds,
}: {
  current: AuditRecord | null | undefined;
  financialConfig: CatalystCashConfig | null | undefined;
  cards: Card[] | null | undefined;
  bankAccounts: BankAccount[] | null | undefined;
  renewals: Renewal[] | null | undefined;
  history: AuditRecord[] | null | undefined;
  trendContext: TrendContextEntry[] | null | undefined;
  transactions?: TransactionRecord[] | null | undefined;
  transactionsFetchedAt?: string | null | undefined;
  reconnectConnectionIds?: ReadonlySet<string> | undefined;
}): CompactFinancialBrief {
  const parsed = current?.parsed || null;
  const metrics = extractDashboardMetrics(parsed);
  const snapshotDate = current?.date || new Date().toISOString().slice(0, 10);
  const summarizedCards = summarizeCards(cards);
  const summarizedBankAccounts = summarizeBankAccounts(bankAccounts);
  const summarizedRenewals = summarizeRenewals(renewals, snapshotDate);
  const summarizedDetectedSubscriptions = summarizeDetectedSubscriptions(transactions);
  const nearTermFunding = summarizeNearTermFunding(renewals, snapshotDate);
  const summarizedNonCardDebts = summarizeNonCardDebts(financialConfig);
  const cardList = Array.isArray(cards) ? cards.filter(Boolean) : [];
  const utilizationSummary = computeCreditUtilizationSummary(cardList, reconnectConnectionIds);
  const totalCardDebt = roundMoney(cardList.reduce((sum, card) => sum + cardBalanceValue(card), 0));
  const totalCardLimit = utilizationSummary.hasKnownLimit
    ? roundMoney(utilizationSummary.totalCreditLimit)
    : null;
  const overallUtilization = utilizationSummary.creditUtilization == null
    ? null
    : Math.round(utilizationSummary.creditUtilization * 10) / 10;
  const legacyUtilizationFallback = overallUtilization == null
    ? toNumber(financialConfig?.creditUtilization)
    : null;
  const linkedCardCount = cardList.filter((card) => Boolean(card?._plaidAccountId || card?._plaidConnectionId)).length;
  const totalNonCardDebt = roundMoney(
    summarizedNonCardDebts.reduce((sum, debt) => sum + (Number(debt?.balance) || 0), 0)
  );
  const configuredCheckingFloor = toNumber(financialConfig?.emergencyFloor);
  const legacyCheckingBuffer = toNumber(financialConfig?.checkingBuffer);
  const effectiveCheckingFloor = configuredCheckingFloor != null && configuredCheckingFloor > 0
    ? configuredCheckingFloor
    : legacyCheckingBuffer != null && legacyCheckingBuffer > 0
      ? legacyCheckingBuffer
      : null;
  const birthYear = toNumber(financialConfig?.birthYear);
  const currentYear = new Date().getFullYear();
  const onboardingProfile = financialConfig?.onboardingProfile ?? null;
  const profileIntents = Array.isArray(onboardingProfile?.intents) ? onboardingProfile.intents : [];

  return {
    generatedAt: new Date().toISOString(),
    snapshotDate: current?.date || null,
    currencyCode: String(financialConfig?.currencyCode || "USD"),
    compactState: parsed?.compactState && typeof parsed.compactState === "object" ? (parsed.compactState as Record<string, unknown>) : null,
    profile: {
      preferredName: safeContextLabel(financialConfig?.preferredName, ""),
      birthYear,
      age: birthYear != null ? currentYear - birthYear : null,
      payFrequency: String(financialConfig?.payFrequency || "bi-weekly"),
      incomeType: String(financialConfig?.incomeType || ""),
      housingType: String(financialConfig?.housingType || ""),
      stateCode: String(financialConfig?.stateCode || ""),
      intents: profileIntents,
      primaryIntent: getPrimaryIntent(onboardingProfile),
      moneyFeeling: onboardingProfile?.moneyFeeling ?? null,
    },
    income: {
      cycleNet: estimateCycleIncome(financialConfig),
      estimatedMonthly: estimateMonthlyIncome(financialConfig),
      sources: (Array.isArray(financialConfig?.incomeSources) ? financialConfig.incomeSources : [])
        .filter(Boolean)
        .slice(0, 2)
        .map((source, index) => ({
          name: safeContextLabel(source?.name, `Income source ${index + 1}`),
          amount: roundMoney(source?.amount),
          frequency: String(source?.frequency || "monthly"),
          type: String(source?.type || ""),
          nextDate: source?.nextDate ? String(source.nextDate) : null,
        })),
    },
    snapshot: {
      status: String(parsed?.status || ""),
      mode: String(parsed?.mode || ""),
      healthScore: toNumber(parsed?.healthScore?.score),
      netWorth: toNumber(parsed?.netWorth),
    },
    cash: {
      checking: toNumber(metrics?.checking),
      vault: toNumber(metrics?.vault),
      pending: toNumber(metrics?.pending),
      available: toNumber(metrics?.available),
      emergencyFloor: effectiveCheckingFloor,
      weeklySpendAllowance: toNumber(financialConfig?.weeklySpendAllowance),
    },
    credit: {
      creditScore: toNumber(financialConfig?.creditScore),
      creditUtilization: legacyUtilizationFallback,
      totalCardDebt,
      totalCardLimit,
      overallUtilization,
      linkedCardCount,
      largestCardLimit: utilizationSummary.largestCreditLimit,
      hasEstablishedRevolvingCredit: utilizationSummary.hasKnownLimit || linkedCardCount > 0,
    },
    debt: {
      totalNonCardDebt,
      totalDebt: roundMoney(totalCardDebt + totalNonCardDebt),
      nonCardDebts: summarizedNonCardDebts,
    },
    cards: summarizedCards,
    portfolio: summarizePortfolio(financialConfig),
    budget: summarizeBudget(financialConfig, current),
    bankAccounts: summarizedBankAccounts,
    renewals: summarizedRenewals,
    detectedSubscriptions: summarizedDetectedSubscriptions,
    ledger: summarizeLedger(transactions, transactionsFetchedAt),
    nearTerm: nearTermFunding,
    trends: summarizeTrends(trendContext),
    auditHistory: compactChatAuditHistory(history),
  };
}

export function scrubChatTransportHistory(history: TransportHistory, scrub: (input: string) => string): TransportHistory {
  if (!Array.isArray(history) || history.length === 0) return history;
  const first = history[0];
  if (first && typeof first === "object" && "parts" in first) {
    return (history as GeminiHistoryMessage[]).map((message) => ({
      ...message,
      parts: (message.parts || []).map((part) => ({
        ...part,
        text: scrub(part?.text || ""),
      })),
    })) as TransportHistory;
  }
  return (history as ChatHistoryMessage[]).map((message) => ({
    ...message,
    content: scrub(message.content || ""),
  })) as TransportHistory;
}

export function prepareScrubbedChatTransport({
  latestUserMessage,
  promptContext,
  apiHistory,
  scrub,
}: {
  latestUserMessage: string;
  promptContext: Record<string, unknown>;
  apiHistory: TransportHistory;
  scrub: (input: string) => string;
}) {
  return {
    snapshot: scrub(latestUserMessage),
    promptContext: scrubPromptContext(promptContext, scrub),
    apiHistory: scrubChatTransportHistory(apiHistory, scrub),
  };
}
