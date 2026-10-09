import { scrubPromptContext } from "../../contexts/auditHelpers";
import { getDebtSourceId } from "../../assetSourceIds.js";
import {
  getPlaidInvestmentSourceId,
  isInvestmentSourceExcluded,
  isManualHoldingExcluded,
} from "../../investmentHoldings.js";
import {
  getRenewalEffectiveAmount,
  isRenewalPaused,
  isRenewalSkipped,
  normalizeRenewalIntervalAmount,
  normalizeRenewalIntervalUnit,
  rolloverRenewalForToday,
} from "../../renewalSchedule";
import { extractDashboardMetrics } from "../../utils.js";
import { computeCreditUtilizationSummary } from "../../portfolio/creditUtilization.js";
import { detectRecurringCharges, toRecurringTransportCandidate } from "../../../../shared/recurringDetection/index.js";
import { resolveFinancialPolicy, resolveHsaAnnualLimit } from "../../../../shared/financialPolicy.js";
import { normalizeMerchantName } from "../../../../shared/merchantIdentity.js";
import { getPrimaryIntent } from "../../onboarding/intents.js";
import { buildCardRetentionReview } from "../../cardRetentionReview.js";
import { aggregateCardBenefitCreditsByCard } from "../../cardBenefits.js";
import {
  buildCardEarnProfiles,
  buildRewardsComparisonCoverage,
  summarizeCardSpend,
  summarizeCards,
} from "./cardBrief.js";
import { normalizeTransactionDate } from "../../cardSpendWindow.js";
import { getNormalizedCategoryKey, isPaymentTransferOrLoanCategory } from "../transactionFeed/helpers";
import { projectFinancialBriefForIntent } from "./dataProjection";
import {
  knownCardBalanceValue,
  roundMoney,
  safeContextLabel,
  toNumber,
} from "./briefPrimitives.js";

import type {
  AuditRecord,
  BankAccount,
  Card,
  CatalystCashConfig,
  ChatHistoryMessage,
  GeminiHistoryMessage,
  Renewal,
  TrendContextEntry,
} from "../../../types/index.js";
import type { TransactionRecord } from "../transactionFeed/types";
import type { CompactFinancialBrief } from "./briefTypes.js";

export type { CompactFinancialBrief } from "./briefTypes.js";

type TransportHistory = ChatHistoryMessage[] | GeminiHistoryMessage[];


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


function summarizeNonCardDebts(financialConfig: CatalystCashConfig | null | undefined) {
  if (!financialConfig || !Array.isArray(financialConfig.nonCardDebts)) return [];
  const excludedNonCardDebtIds = new Set(financialConfig.excludedNonCardDebtIds || []);
  return [...financialConfig.nonCardDebts]
    .filter((debt, index) => Boolean(debt) && !excludedNonCardDebtIds.has(getDebtSourceId(debt, index)))
    .sort((left, right) => (Number(right?.balance) || 0) - (Number(left?.balance) || 0))
    .slice(0, 6)
    .map((debt) => {
      const rawBalance = toNumber(debt?.balance);
      return {
      name: String(debt?.name || "Debt"),
      balance: rawBalance == null ? null : roundMoney(rawBalance),
      apr: toNumber(debt?.apr),
      minPayment: toNumber(debt?.minimum ?? debt?.minPayment),
      dueDay: toNumber(debt?.dueDay),
      type: safeContextLabel(debt?.type, "debt"),
      nextPaymentDueDate: debt?._plaidLiability?.nextPaymentDueDate ? String(debt._plaidLiability.nextPaymentDueDate) : null,
      repaymentPlan: safeContextLabel(debt?._plaidLiability?.repaymentPlan, "" ) || null,
      loanStatus: safeContextLabel(debt?._plaidLiability?.loanStatus, "" ) || null,
      expectedPayoffDate: debt?._plaidLiability?.expectedPayoffDate ? String(debt._plaidLiability.expectedPayoffDate) : null,
      outstandingInterest: toNumber(debt?._plaidLiability?.outstandingInterest),
      observedAt: debt?._plaidLastSync || null,
      reconnectRequired: Boolean(debt?._plaidManualFallback),
      };
    });
}

function compactAnnualFeeSource(value: Renewal["annualFeeSource"]) {
  return value === "user_confirmed" || value === "record_bound" ? value : null;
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
      isCardAF: renewal?.isCardAF === true,
      annualFeeSource: compactAnnualFeeSource(renewal?.annualFeeSource),
      currencyCode: renewal?.currencyCode ? String(renewal.currencyCode) : null,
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

function summarizeBankAccounts(
  bankAccounts: BankAccount[] | null | undefined,
  reconnectConnectionIds?: ReadonlySet<string>
) {
  if (!Array.isArray(bankAccounts) || bankAccounts.length === 0) return [];
  const accountNeedsReconnect = (account: BankAccount) => Boolean(
    account?._plaidManualFallback ||
    (account?._plaidConnectionId && reconnectConnectionIds?.has(String(account._plaidConnectionId)))
  );
  const visibleBalance = (account: BankAccount) => accountNeedsReconnect(account)
    ? toNumber(account?.balance)
    : toNumber(account?._plaidAvailable ?? account?._plaidBalance ?? account?.balance);
  return [...bankAccounts]
    .filter(Boolean)
    .sort((left, right) => (visibleBalance(right) || 0) - (visibleBalance(left) || 0))
    .slice(0, 10)
    .map((account, index) => {
      const accountType = String(account?.accountType || "").trim();
      const reconnectRequired = accountNeedsReconnect(account);
      const availableBalance = reconnectRequired ? null : toNumber(account?._plaidAvailable);
      const currentBalance = reconnectRequired ? null : toNumber(account?._plaidBalance);
      const manualBalance = toNumber(account?.balance);
      const balanceKind: CompactFinancialBrief["bankAccounts"][number]["balanceKind"] = availableBalance != null
        ? "available"
        : currentBalance != null
          ? "current"
          : manualBalance != null
            ? "manual"
            : "unknown";
      return {
        id: `bank-${index + 1}`,
        name: `${accountType || "Bank"} account ${index + 1}`,
        bank: String(account?.bank || "") ? `Bank ${index + 1}` : "",
        accountType: String(account?.accountType || ""),
        balance: visibleBalance(account),
        currentBalance,
        availableBalance,
        balanceKind,
        observedAt: reconnectRequired
          ? account?.balanceObservedAt || null
          : account?._plaidBalanceObservedAt || account?._plaidLastSync || account?.balanceObservedAt || null,
        apy: toNumber(account?.apy),
        plaidLinked: Boolean(account?._plaidAccountId || account?._plaidConnectionId),
        reconnectRequired,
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
      isCardAF: renewal?.isCardAF === true,
      annualFeeSource: compactAnnualFeeSource(renewal?.annualFeeSource),
      currencyCode: renewal?.currencyCode ? String(renewal.currencyCode) : null,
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
      const targetValue = toNumber(category?.monthlyTarget ?? category?.allocated);
      const monthlyTarget = targetValue == null ? null : roundMoney(targetValue);
      const actual = toNumber(actuals?.[category?.name]);
      return {
        name: safeContextLabel(category?.name, "Budget category"),
        group: safeContextLabel(category?.group, ""),
        monthlyTarget,
        actual,
        remaining: actual != null && monthlyTarget != null ? roundMoney(monthlyTarget - actual) : null,
      };
    });
  const trackedTargets = categories
    .map((category) => toNumber(category?.monthlyTarget ?? category?.allocated))
    .filter((value): value is number => value != null);

  return {
    monthlyTarget: trackedTargets.length > 0
      ? roundMoney(trackedTargets.reduce((sum, value) => sum + value, 0))
      : categories.length === 0 ? 0 : null,
    categoryCount: categories.length,
    categories: summarized,
  };
}

function summarizePortfolio(financialConfig: CatalystCashConfig | null | undefined) {
  const excludedSourceIds = Array.isArray(financialConfig?.excludedInvestmentSourceIds)
    ? financialConfig.excludedInvestmentSourceIds
    : [];
  const plaidInvestments = (Array.isArray(financialConfig?.plaidInvestments) ? financialConfig.plaidInvestments : [])
    .filter((account) => !isInvestmentSourceExcluded(excludedSourceIds, getPlaidInvestmentSourceId(account)));
  const holdings = financialConfig?.holdings && typeof financialConfig.holdings === "object" ? financialConfig.holdings : {};
  const savingsGoals = Array.isArray(financialConfig?.savingsGoals) ? financialConfig.savingsGoals : [];
  const otherAssets = Array.isArray(financialConfig?.otherAssets) ? financialConfig.otherAssets : [];
  const bucketMap = new Map<string, { balance: number; sourceCount: number; unpricedSourceCount: number; sourceTypes: Set<string> }>();
  const manualHoldings: Array<{ bucket: string; symbol: string; shares: number | null; value: number | null; valuationSource: string | null }> = [];

  for (const account of plaidInvestments) {
    const bucket = safeContextLabel(account?.bucket, "investment");
    const current = bucketMap.get(bucket) || { balance: 0, sourceCount: 0, unpricedSourceCount: 0, sourceTypes: new Set<string>() };
    const linkedBalance = toNumber(account?._plaidBalance);
    if (linkedBalance == null) current.unpricedSourceCount += 1;
    else current.balance += linkedBalance;
    current.sourceCount += 1;
    current.sourceTypes.add("linked");
    bucketMap.set(bucket, current);
  }

  for (const [bucketKey, bucketHoldings] of Object.entries(holdings as Record<string, unknown[]>)) {
    if (!Array.isArray(bucketHoldings)) continue;
    const includedBucketHoldings = bucketHoldings
      .filter((holding) => !isManualHoldingExcluded(excludedSourceIds, bucketKey, holding))
      .slice(0, 8);
    const bucket = safeContextLabel(bucketKey, "investment");
    let manualValueTotal = 0;
    let manualKnownValueCount = 0;
    for (const holding of includedBucketHoldings) {
      const record = holding as Record<string, unknown>;
      const symbol = safeContextLabel(record?.symbol || record?.ticker, "");
      if (!symbol) continue;
      const shares = toNumber(record?.shares ?? record?.quantity);
      const explicitValue = toNumber(record?.manualValue);
      const price = toNumber(record?.lastKnownPrice ?? record?.price);
      const value = explicitValue != null
        ? roundMoney(explicitValue)
        : shares != null && price != null
          ? roundMoney(shares * price)
          : null;
      if (value != null) {
        manualValueTotal += value;
        manualKnownValueCount += 1;
      }
      manualHoldings.push({
        bucket,
        symbol,
        shares,
        value,
        valuationSource: explicitValue != null ? "manual value" : value != null ? "last known price" : null,
      });
    }
    if (includedBucketHoldings.length > 0) {
      const current = bucketMap.get(bucket) || { balance: 0, sourceCount: 0, unpricedSourceCount: 0, sourceTypes: new Set<string>() };
      current.balance += manualValueTotal;
      current.sourceCount += includedBucketHoldings.length;
      current.unpricedSourceCount += includedBucketHoldings.length - manualKnownValueCount;
      current.sourceTypes.add("manual holdings");
      bucketMap.set(bucket, current);
    }
  }

  const allBuckets = [...bucketMap.entries()]
    .map(([bucket, payload]) => ({
      bucket,
      balance: payload.sourceCount > payload.unpricedSourceCount ? roundMoney(payload.balance) : null,
      sourceCount: payload.sourceCount,
      unpricedSourceCount: payload.unpricedSourceCount,
      sourceTypes: [...payload.sourceTypes],
    }));
  const totalInvestmentSourceCount = allBuckets.reduce((sum, bucket) => sum + bucket.sourceCount, 0);
  const unpricedInvestmentSourceCount = allBuckets.reduce((sum, bucket) => sum + bucket.unpricedSourceCount, 0);
  const knownInvestmentSourceCount = totalInvestmentSourceCount - unpricedInvestmentSourceCount;
  const totalTrackedInvestments = knownInvestmentSourceCount > 0
    ? roundMoney(allBuckets.reduce((sum, bucket) => sum + (bucket.balance ?? 0), 0))
    : totalInvestmentSourceCount === 0 ? 0 : null;
  const buckets = allBuckets
    .sort((left, right) => (right.balance ?? Number.NEGATIVE_INFINITY) - (left.balance ?? Number.NEGATIVE_INFINITY))
    .slice(0, 8);

  return {
    totalTrackedInvestments,
    manualHoldingCount: manualHoldings.length,
    plaidInvestmentCount: plaidInvestments.length,
    unpricedHoldingCount: manualHoldings.filter((holding) => holding.value == null).length,
    unpricedInvestmentSourceCount,
    savingsGoals: savingsGoals
      .map((goal, index) => {
        const currentValue = toNumber(goal?.currentAmount ?? goal?.saved);
        const targetValue = toNumber(goal?.targetAmount ?? goal?.target);
        const currentAmount = currentValue == null ? null : roundMoney(currentValue);
        const targetAmount = targetValue == null ? null : roundMoney(targetValue);
        return {
          name: safeContextLabel(goal?.name, `Savings Goal ${index + 1}`),
          currentAmount,
          targetAmount,
          targetDate: safeContextLabel(goal?.targetDate, ""),
          remainingAmount: currentAmount == null || targetAmount == null
            ? null
            : roundMoney(Math.max(0, targetAmount - currentAmount)),
          earmarked: true as const,
        };
      })
      .slice(0, 12),
    otherAssets: otherAssets
      .map((asset, index) => {
        const rawValue = toNumber(asset?.value);
        return {
          name: safeContextLabel(asset?.name, `Other Asset ${index + 1}`),
          value: rawValue == null ? null : roundMoney(rawValue),
          liquid: Boolean(asset?.liquid),
        };
      })
      .filter((asset) => asset.value != null && asset.value > 0)
      .slice(0, 12),
    buckets,
    holdings: manualHoldings.slice(0, 10),
  };
}


function summarizeLedger(
  transactions: TransactionRecord[] | null | undefined,
  fetchedAt?: string | null
): CompactFinancialBrief["ledger"] {
  const transactionList = (Array.isArray(transactions) ? transactions : []).filter(Boolean);
  const invalidAmountCount = transactionList.filter((transaction) => toNumber(transaction?.amount) == null).length;
  const normalized = transactionList
    .map((transaction) => {
      const amount = toNumber(transaction?.amount);
      if (amount == null) return null;
      const description = safeContextLabel(transaction?.description || transaction?.name, "Transaction");
      const category = safeContextLabel(transaction?.category || transaction?.subcategory, "Uncategorized");
      const categoryKey = getNormalizedCategoryKey(transaction?.category, transaction?.description || transaction?.name);
      const pending = Boolean(transaction?.pending);
      const isCredit = Boolean(transaction?.isCredit);
      const paymentLike = isPaymentTransferOrLoanCategory(
        transaction?.category,
        transaction?.subcategory,
        transaction?.description || transaction?.name
      );
      let semantic: CompactFinancialBrief["ledger"]["recent"][number]["semantic"] = "spend";
      if (pending) semantic = "pending";
      else if (categoryKey === "transfer") semantic = "transfer";
      else if (categoryKey === "payments" || paymentLike) semantic = "payment";
      else if (isCredit && /\b(refund|reimbursement|reversal|returned?)\b/i.test(description)) semantic = "refund";
      else if (isCredit) semantic = "income";
      return {
        ...transaction,
        date: normalizeTransactionDate(transaction?.date) || "",
        amount: Math.abs(amount),
        description,
        category,
        account: transaction?.linkedCardId ? "linked card" : transaction?.linkedBankAccountId ? "linked bank account" : "account",
        isCredit,
        pending,
        semantic,
        includedInTotals: semantic === "spend" || semantic === "income",
      };
    })
    .filter((transaction): transaction is NonNullable<typeof transaction> => Boolean(transaction?.date))
    .sort((left, right) => right.date.localeCompare(left.date));

  const categoryMap = new Map<string, { spent: number; received: number; count: number }>();
  let totalSpent = 0;
  let totalReceived = 0;
  let totalRefunded = 0;
  let totalTransfers = 0;
  let excludedCount = 0;
  for (const transaction of normalized) {
    if (!transaction.includedInTotals) {
      excludedCount += 1;
      if (transaction.semantic === "refund") totalRefunded += transaction.amount;
      if (transaction.semantic === "transfer" || transaction.semantic === "payment") totalTransfers += transaction.amount;
      continue;
    }
    const current = categoryMap.get(transaction.category) || { spent: 0, received: 0, count: 0 };
    current.count += 1;
    if (transaction.semantic === "income") {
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
    totalRefunded: roundMoney(totalRefunded),
    totalTransfers: roundMoney(totalTransfers),
    excludedCount,
    invalidAmountCount,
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
      semantic: transaction.semantic,
      includedInTotals: transaction.includedInTotals,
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

function summarizePlanning(financialConfig: CatalystCashConfig | null | undefined): CompactFinancialBrief["planning"] {
  const taxYear = new Date().getFullYear();
  const policy = resolveFinancialPolicy({
    currencyCode: financialConfig?.currencyCode,
    stateCode: financialConfig?.stateCode,
    taxYear,
  });
  const hsaCoverageType = safeContextLabel(financialConfig?.hsaCoverageType, "") || null;
  const hsaLimit = resolveHsaAnnualLimit({
    coverageType: hsaCoverageType,
    configuredLimit: financialConfig?.hsaAnnualLimit ?? null,
    currencyCode: financialConfig?.currencyCode || "USD",
    stateCode: financialConfig?.stateCode || "",
    taxYear,
  });
  const monthlyHousingCost = financialConfig?.housingType === "own"
    ? toNumber(financialConfig?.mortgagePayment)
    : financialConfig?.housingType === "rent"
      ? toNumber(financialConfig?.monthlyRent)
      : null;

  return {
    tax: {
      isContractor: Boolean(financialConfig?.isContractor),
      withholdingRate: toNumber(financialConfig?.taxWithholdingRate),
      quarterlyEstimate: toNumber(financialConfig?.quarterlyTaxEstimate),
      filingStatus: safeContextLabel(financialConfig?.filingStatus, "") || null,
      dependents: toNumber(financialConfig?.dependents),
      stateCode: safeContextLabel(financialConfig?.stateCode, ""),
    },
    retirement: {
      k401AnnualLimit: toNumber(financialConfig?.k401AnnualLimit ?? policy.policy?.retirement?.employee401kLimit),
      k401ContributedYtd: toNumber(financialConfig?.k401ContributedYTD),
      employerMatchPct: toNumber(financialConfig?.k401EmployerMatchPct),
      employerMatchLimit: toNumber(financialConfig?.k401EmployerMatchLimit),
      vestingPct: toNumber(financialConfig?.k401VestingPct),
      rothAnnualLimit: toNumber(financialConfig?.rothAnnualLimit ?? policy.policy?.retirement?.iraLimit),
      rothContributedYtd: toNumber(financialConfig?.rothContributedYTD),
      hsaEligible: typeof financialConfig?.hsaEligible === "boolean" ? financialConfig.hsaEligible : null,
      hsaCoverageType,
      hsaAnnualLimit: financialConfig?.hsaEligible === true ? hsaLimit.amount : null,
      hsaContributedYtd: toNumber(financialConfig?.hsaContributedYTD),
      hsaPolicySource: hsaLimit.source,
      hsaNeedsJurisdictionConfirmation: hsaLimit.needsJurisdictionConfirmation === true,
      policyStatus: policy.status,
    },
    protection: {
      insuranceDeductibles: (Array.isArray(financialConfig?.insuranceDeductibles) ? financialConfig.insuranceDeductibles : [])
        .map((item, index) => ({
          name: safeContextLabel(item?.name, `Deductible ${index + 1}`),
          amount: roundMoney(item?.amount),
        }))
        .filter((item) => item.amount > 0)
        .slice(0, 8),
      bigTicketItems: (Array.isArray(financialConfig?.bigTicketItems) ? financialConfig.bigTicketItems : [])
        .map((item, index) => ({
          name: safeContextLabel(item?.name, `Planned expense ${index + 1}`),
          cost: roundMoney(item?.cost),
          targetDate: item?.targetDate ? String(item.targetDate) : null,
        }))
        .filter((item) => item.cost > 0)
        .slice(0, 8),
      monthlyHousingCost,
    },
    policy: {
      status: policy.status,
      jurisdiction: policy.jurisdiction,
      jurisdictionConfirmed: policy.jurisdictionConfirmed === true,
      taxYear: policy.taxYear,
      verifiedAt: policy.verifiedAt,
      hsa: policy.policy?.hsa || null,
      retirement: policy.policy?.retirement || null,
    },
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
    .map((audit) => {
      const moves = Array.isArray(audit.parsed?.moveItems) ? audit.parsed.moveItems.slice(0, 4) : [];
      const outcomes = moves.map((move, index) => {
        const stored = audit.moveOutcomes?.[String(index)] || null;
        const completed = Boolean(
          audit.moveChecks?.[String(index)] ||
          audit.moveChecks?.[move?.text] ||
          audit.appliedMoveEffects?.[String(index)]
        );
        return {
          action: safeContextLabel(move?.title || move?.text, `Move ${index + 1}`),
          amount: toNumber(move?.amount),
          status: stored?.status || (completed ? "completed" : "pending"),
          reason: stored?.reason ? safeContextLabel(stored.reason, "") : null,
          expectedImpact: stored?.expectedImpact ? safeContextLabel(stored.expectedImpact, "") : null,
          observedResult: stored?.observedResult ? safeContextLabel(stored.observedResult, "") : null,
          updatedAt: stored?.updatedAt || null,
        };
      });
      return {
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
        outcomes,
      };
    });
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
  cardBenefits,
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
  cardBenefits?: unknown;
}): CompactFinancialBrief {
  const parsed = current?.parsed || null;
  const metrics = extractDashboardMetrics(parsed);
  const snapshotDate = current?.date || new Date().toISOString().slice(0, 10);
  const cardList = Array.isArray(cards) ? cards.filter(Boolean) : [];
  const cardSpendRollup = summarizeCardSpend(transactions, snapshotDate, cardList, {
    observedAt: transactionsFetchedAt,
    reconnectConnectionIds,
  });
  const timestampReference = new Date(current?.ts || "");
  const cardReferenceDate = Number.isFinite(timestampReference.getTime()) ? timestampReference : new Date(`${snapshotDate}T12:00:00Z`);
  const cardEarnProfiles = buildCardEarnProfiles(
    cardList,
    financialConfig?.customValuations || {},
    cardReferenceDate
  );
  const summarizedCards = summarizeCards(
    cards,
    snapshotDate,
    cardSpendRollup,
    cardEarnProfiles,
    cardBenefits,
    reconnectConnectionIds,
    financialConfig?.currencyCode || null
  );
  const summarizedBankAccounts = summarizeBankAccounts(bankAccounts, reconnectConnectionIds);
  const summarizedRenewals = summarizeRenewals(renewals, snapshotDate);
  const summarizedDetectedSubscriptions = summarizeDetectedSubscriptions(transactions);
  const nearTermFunding = summarizeNearTermFunding(renewals, snapshotDate);
  const summarizedNonCardDebts = summarizeNonCardDebts(financialConfig);
  const utilizationSummary = computeCreditUtilizationSummary(cardList, reconnectConnectionIds);
  const knownCardBalances = cardList.map((card) => knownCardBalanceValue(card, reconnectConnectionIds));
  const hasUnknownCardBalance = knownCardBalances.some((balance) => balance == null);
  const totalCardDebt = cardList.length > 0 && hasUnknownCardBalance
    ? null
    : roundMoney(knownCardBalances.reduce<number>((sum, balance) => sum + Math.max(0, balance ?? 0), 0));
  const totalCardLimit = utilizationSummary.hasKnownLimit
    ? roundMoney(utilizationSummary.totalCreditLimit)
    : null;
  const overallUtilization = hasUnknownCardBalance || utilizationSummary.creditUtilization == null
    ? null
    : Math.round(utilizationSummary.creditUtilization * 10) / 10;
  const legacyUtilizationFallback = overallUtilization == null
    ? toNumber(financialConfig?.creditUtilization)
    : null;
  const linkedCardCount = cardList.filter((card) => Boolean(card?._plaidAccountId || card?._plaidConnectionId)).length;
  const hasUnknownNonCardDebtBalance = summarizedNonCardDebts.some((debt) => debt.balance == null);
  const totalNonCardDebt = hasUnknownNonCardDebtBalance
    ? null
    : roundMoney(summarizedNonCardDebts.reduce((sum, debt) => sum + Math.max(0, debt.balance ?? 0), 0));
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
        .map((source, index) => {
          const amount = toNumber(source?.amount);
          return {
            name: safeContextLabel(source?.name, `Income source ${index + 1}`),
            amount: amount == null ? null : roundMoney(amount),
            frequency: String(source?.frequency || "monthly"),
            type: String(source?.type || ""),
            nextDate: source?.nextDate ? String(source.nextDate) : null,
          };
        }),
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
      totalDebt: totalCardDebt == null || totalNonCardDebt == null
        ? null
        : roundMoney(totalCardDebt + totalNonCardDebt),
      nonCardDebts: summarizedNonCardDebts,
    },
    cards: summarizedCards,
    rewardsComparison: buildRewardsComparisonCoverage(cardList, cardEarnProfiles),
    portfolio: summarizePortfolio(financialConfig),
    budget: summarizeBudget(financialConfig, current),
    bankAccounts: summarizedBankAccounts,
    planning: summarizePlanning(financialConfig),
    renewals: summarizedRenewals,
    detectedSubscriptions: summarizedDetectedSubscriptions,
    ledger: summarizeLedger(transactions, transactionsFetchedAt),
    nearTerm: nearTermFunding,
    trends: summarizeTrends(trendContext),
    auditHistory: compactChatAuditHistory(history),
    cardReview: buildCardRetentionReview(cardList, {
      benefitCreditsByCard: aggregateCardBenefitCreditsByCard(cardBenefits),
      spendByCard: cardSpendRollup,
      earnProfiles: cardEarnProfiles,
      reconnectConnectionIds,
      referenceDate: cardReferenceDate,
      currencyCode: financialConfig?.currencyCode || null,
    }),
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
  const projectedPromptContext = { ...promptContext };
  const fullBrief = promptContext.financialBrief;
  if (fullBrief && typeof fullBrief === "object") {
    const projectedBrief = projectFinancialBriefForIntent(fullBrief as CompactFinancialBrief, latestUserMessage);
    projectedPromptContext.financialBrief = projectedBrief;
    if (!projectedBrief.dataUse?.includedSections.includes("cards")) {
      projectedPromptContext.rewardDecisionContext = null;
    }
    if (projectedBrief.dataUse?.requiresClarification) {
      projectedPromptContext.decisionRecommendations = [];
      projectedPromptContext.memoryBlock = "";
      projectedPromptContext.nativeActionPacket = null;
      projectedPromptContext.budgetContext = null;
    }
  }
  return {
    snapshot: scrub(latestUserMessage),
    promptContext: scrubPromptContext(projectedPromptContext, scrub),
    apiHistory: scrubChatTransportHistory(apiHistory, scrub),
  };
}
