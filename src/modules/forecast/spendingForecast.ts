import type { Renewal } from "../../types/index.js";
import { getActualSpendForLines, inferBucketFromRenewal, paychecksPerMonth } from "../budgetEngine.js";
import {
  getRenewalEffectiveAmount,
  isRenewalPaused,
  normalizeRenewalIntervalAmount,
  normalizeRenewalIntervalUnit,
} from "../renewalSchedule.js";
import type { BudgetLine } from "../contexts/BudgetContext.js";
import type { TransactionRecord } from "../tabs/transactionFeed/types.js";

export type SpendingForecastStatus = "over" | "under" | "on-track";
export type ForecastBucket = BudgetLine["bucket"];

export interface ForecastLineProjection {
  lineId: string;
  lineName: string;
  bucket: ForecastBucket;
  budgetedMonthly: number;
  currentSpend: number;
  historicalAverage: number;
  upcomingRecurring: number;
  projected: number;
  variance: number;
  status: SpendingForecastStatus;
}

export interface ForecastBucketProjection {
  bucket: ForecastBucket;
  budgetedMonthly: number;
  currentSpend: number;
  historicalAverage: number;
  upcomingRecurring: number;
  projected: number;
  variance: number;
  status: SpendingForecastStatus;
}

export interface SpendingForecastResult {
  asOfDate: string;
  periodStart: string;
  periodEnd: string;
  historyMonthCount: number;
  transactionCount: number;
  recurringItemCount: number;
  lines: ForecastLineProjection[];
  linesById: Record<string, ForecastLineProjection>;
  buckets: Record<ForecastBucket, ForecastBucketProjection>;
  totalBudgetedMonthly: number;
  totalProjected: number;
  totalVariance: number;
  status: SpendingForecastStatus;
}

interface SpendingForecastInput {
  lines: BudgetLine[];
  transactions?: TransactionRecord[];
  renewals?: Renewal[];
  payFrequency?: string | undefined;
  asOfDate?: string | Date;
  historyMonths?: number;
}

const BUCKETS: ForecastBucket[] = ["bills", "needs", "wants", "savings"];

function roundMoney(value: number) {
  return Math.round((Number(value) || 0) * 100) / 100;
}

function normalizeDateKey(value?: string | Date | null): string {
  if (value instanceof Date && Number.isFinite(value.getTime())) return value.toISOString().slice(0, 10);
  const raw = String(value || "").trim();
  if (/^\d{4}-\d{2}-\d{2}/.test(raw)) return raw.slice(0, 10);
  const parsed = raw ? new Date(raw) : new Date();
  if (!Number.isFinite(parsed.getTime())) return new Date().toISOString().slice(0, 10);
  return parsed.toISOString().slice(0, 10);
}

function parseDateKey(value: string) {
  const parsed = new Date(`${value}T12:00:00Z`);
  return Number.isFinite(parsed.getTime()) ? parsed : null;
}

function formatDateKey(value: Date) {
  return value.toISOString().slice(0, 10);
}

function getMonthKey(value: string) {
  return value.slice(0, 7);
}

function getMonthStart(value: string) {
  return `${getMonthKey(value)}-01`;
}

function getMonthEnd(value: string) {
  const parsed = parseDateKey(getMonthStart(value));
  if (!parsed) return value;
  parsed.setUTCMonth(parsed.getUTCMonth() + 1, 0);
  return formatDateKey(parsed);
}

function getPriorMonthKeys(asOfDate: string, count: number) {
  const parsed = parseDateKey(getMonthStart(asOfDate));
  if (!parsed) return [];
  return Array.from({ length: Math.max(1, count) }, (_, index) => {
    const month = new Date(parsed.getTime());
    month.setUTCMonth(month.getUTCMonth() - index - 1);
    return formatDateKey(month).slice(0, 7);
  });
}

function buildCategoryTotals(transactions: TransactionRecord[], predicate: (dateKey: string) => boolean) {
  const totals: Record<string, { total: number }> = {};
  let count = 0;
  for (const transaction of transactions) {
    if (!transaction || transaction.isCredit) continue;
    const dateKey = normalizeDateKey(transaction.date);
    if (!dateKey || !predicate(dateKey)) continue;
    const amount = Math.max(0, Number(transaction.amount) || 0);
    if (amount <= 0) continue;
    const category = String(transaction.category || transaction.originalCategory || "Uncategorized").trim() || "Uncategorized";
    totals[category] = { total: roundMoney((totals[category]?.total || 0) + amount) };
    count += 1;
  }
  return { totals, count };
}

function getLineActualsFromTotals(categories: Record<string, { total?: number }>, lines: BudgetLine[]) {
  return getActualSpendForLines(categories, lines, "monthly") as Record<string, number>;
}

function addInterval(dateKey: string, interval?: number, unit?: string) {
  const parsed = parseDateKey(dateKey);
  if (!parsed) return "";
  const normalizedUnit = normalizeRenewalIntervalUnit(unit);
  if (normalizedUnit === "one-time") return dateKey;
  const amount = normalizeRenewalIntervalAmount(interval, unit);
  const rawUnit = String(unit || "").toLowerCase().trim();
  if (normalizedUnit === "days" || rawUnit === "semi-monthly" || rawUnit === "semimonthly") {
    parsed.setUTCDate(parsed.getUTCDate() + amount);
  } else if (normalizedUnit === "weeks") {
    parsed.setUTCDate(parsed.getUTCDate() + amount * 7);
  } else if (normalizedUnit === "years") {
    parsed.setUTCFullYear(parsed.getUTCFullYear() + amount);
  } else {
    const originalDay = parsed.getUTCDate();
    parsed.setUTCMonth(parsed.getUTCMonth() + amount);
    if (parsed.getUTCDate() < originalDay) parsed.setUTCDate(0);
  }
  return formatDateKey(parsed);
}

function isForecastableRenewal(renewal: Renewal) {
  if (!renewal || renewal.isCancelled || renewal.archivedAt || renewal.isWaived) return false;
  if (renewal.isAnnualFee || renewal.isCardAF) return false;
  if ((Number(renewal.amount) || 0) <= 0) return false;
  return Boolean(normalizeDateKey(renewal.nextDue));
}

function getUpcomingRenewalOccurrences(renewal: Renewal, asOfDate: string, periodEnd: string) {
  if (!isForecastableRenewal(renewal)) return [];
  const occurrences: Array<{ date: string; amount: number }> = [];
  const intervalUnit = normalizeRenewalIntervalUnit(renewal.intervalUnit);
  let nextDue = normalizeDateKey(renewal.nextDue);
  const resumeDate = typeof renewal.pausedUntil === "string" && /^\d{4}-\d{2}-\d{2}/.test(renewal.pausedUntil)
    ? normalizeDateKey(renewal.pausedUntil)
    : typeof renewal.nextActiveRenewalDate === "string" && /^\d{4}-\d{2}-\d{2}/.test(renewal.nextActiveRenewalDate)
      ? normalizeDateKey(renewal.nextActiveRenewalDate)
      : "";
  if (isRenewalPaused(renewal, asOfDate)) {
    if (!resumeDate || resumeDate > periodEnd) return [];
    if (!nextDue || nextDue < resumeDate) nextDue = resumeDate;
  }
  let guard = 0;

  while (nextDue && nextDue < asOfDate && intervalUnit !== "one-time" && guard < 36) {
    const advanced = addInterval(nextDue, renewal.interval, renewal.intervalUnit);
    if (!advanced || advanced <= nextDue) break;
    nextDue = advanced;
    guard += 1;
  }

  while (nextDue && nextDue >= asOfDate && nextDue <= periodEnd && guard < 36) {
    const amount = roundMoney(getRenewalEffectiveAmount(renewal, nextDue));
    occurrences.push({ date: nextDue, amount });
    if (intervalUnit === "one-time") break;
    const advanced = addInterval(nextDue, renewal.interval, renewal.intervalUnit);
    if (!advanced || advanced <= nextDue) break;
    nextDue = advanced;
    guard += 1;
  }
  return occurrences;
}

function findRecurringLineId(renewal: Renewal, lines: BudgetLine[]) {
  const categories = { [String(renewal.name || "Renewal")]: { total: Math.max(0, Number(renewal.amount) || 0) } };
  const actuals = getLineActualsFromTotals(categories, lines);
  const matched = Object.entries(actuals).sort((left, right) => right[1] - left[1])[0];
  if (matched && matched[1] > 0) return matched[0];

  const bucket = inferBucketFromRenewal(renewal) as ForecastBucket;
  return lines.find((line) => line.bucket === bucket)?.id || "";
}

function statusForVariance(variance: number): SpendingForecastStatus {
  if (variance > 0.01) return "over";
  if (variance < -0.01) return "under";
  return "on-track";
}

function emptyBucketProjection(bucket: ForecastBucket): ForecastBucketProjection {
  return {
    bucket,
    budgetedMonthly: 0,
    currentSpend: 0,
    historicalAverage: 0,
    upcomingRecurring: 0,
    projected: 0,
    variance: 0,
    status: "on-track",
  };
}

export function computeSpendingForecast({
  lines,
  transactions = [],
  renewals = [],
  payFrequency = "monthly",
  asOfDate,
  historyMonths = 3,
}: SpendingForecastInput): SpendingForecastResult {
  const asOfKey = normalizeDateKey(asOfDate);
  const periodStart = getMonthStart(asOfKey);
  const periodEnd = getMonthEnd(asOfKey);
  const historyKeys = getPriorMonthKeys(asOfKey, historyMonths);
  const normalizedLines = Array.isArray(lines) ? lines : [];
  const normalizedTransactions = Array.isArray(transactions) ? transactions : [];
  const perMonth = paychecksPerMonth(payFrequency as never);

  const current = buildCategoryTotals(
    normalizedTransactions,
    (dateKey) => dateKey >= periodStart && dateKey <= asOfKey
  );
  const currentActuals = getLineActualsFromTotals(current.totals, normalizedLines);

  const historicalSums: Record<string, number> = {};
  const historicalCounts: Record<string, number> = {};
  let monthsWithHistory = 0;
  for (const monthKey of historyKeys) {
    const month = buildCategoryTotals(normalizedTransactions, (dateKey) => getMonthKey(dateKey) === monthKey);
    if (month.count === 0) continue;
    monthsWithHistory += 1;
    const monthActuals = getLineActualsFromTotals(month.totals, normalizedLines);
    for (const [lineId, amount] of Object.entries(monthActuals)) {
      historicalSums[lineId] = roundMoney((historicalSums[lineId] || 0) + amount);
      historicalCounts[lineId] = (historicalCounts[lineId] || 0) + 1;
    }
  }

  const historicalAverageByLine = Object.fromEntries(
    Object.entries(historicalSums).map(([lineId, total]) => [lineId, roundMoney(total / Math.max(historicalCounts[lineId] || 0, 1))])
  ) as Record<string, number>;

  const recurringByLine: Record<string, number> = {};
  const recurringByBucket: Record<ForecastBucket, number> = {
    bills: 0,
    needs: 0,
    wants: 0,
    savings: 0,
  };
  let recurringItemCount = 0;

  for (const renewal of Array.isArray(renewals) ? renewals : []) {
    const occurrences = getUpcomingRenewalOccurrences(renewal, asOfKey, periodEnd);
    if (occurrences.length === 0) continue;
    const occurrenceTotal = roundMoney(occurrences.reduce((sum, occurrence) => sum + occurrence.amount, 0));
    const bucket = inferBucketFromRenewal(renewal) as ForecastBucket;
    recurringByBucket[bucket] = roundMoney((recurringByBucket[bucket] || 0) + occurrenceTotal);
    const lineId = findRecurringLineId(renewal, normalizedLines);
    if (lineId) recurringByLine[lineId] = roundMoney((recurringByLine[lineId] || 0) + occurrenceTotal);
    recurringItemCount += occurrences.length;
  }

  const buckets: Record<ForecastBucket, ForecastBucketProjection> = {
    bills: emptyBucketProjection("bills"),
    needs: emptyBucketProjection("needs"),
    wants: emptyBucketProjection("wants"),
    savings: emptyBucketProjection("savings"),
  };

  const lineProjections = normalizedLines.map((line) => {
    const budgetedMonthly = roundMoney((Math.max(0, Number(line.amount) || 0)) * perMonth);
    const currentSpend = roundMoney(currentActuals[line.id] || 0);
    const historicalAverage = roundMoney(historicalAverageByLine[line.id] || 0);
    const upcomingRecurring = roundMoney(recurringByLine[line.id] || 0);
    const projected = roundMoney(Math.max(currentSpend, historicalAverage) + upcomingRecurring);
    const variance = roundMoney(projected - budgetedMonthly);
    const status = statusForVariance(variance);
    const projection: ForecastLineProjection = {
      lineId: line.id,
      lineName: line.name,
      bucket: line.bucket,
      budgetedMonthly,
      currentSpend,
      historicalAverage,
      upcomingRecurring,
      projected,
      variance,
      status,
    };

    const bucket = buckets[line.bucket];
    bucket.budgetedMonthly = roundMoney(bucket.budgetedMonthly + budgetedMonthly);
    bucket.currentSpend = roundMoney(bucket.currentSpend + currentSpend);
    bucket.historicalAverage = roundMoney(bucket.historicalAverage + historicalAverage);
    bucket.upcomingRecurring = roundMoney(bucket.upcomingRecurring + upcomingRecurring);
    bucket.projected = roundMoney(bucket.projected + projected);
    bucket.variance = roundMoney(bucket.projected - bucket.budgetedMonthly);
    bucket.status = statusForVariance(bucket.variance);

    return projection;
  });

  for (const bucket of BUCKETS) {
    const unassignedRecurring = roundMoney(Math.max(0, (recurringByBucket[bucket] || 0) - buckets[bucket].upcomingRecurring));
    if (unassignedRecurring > 0) {
      buckets[bucket].upcomingRecurring = roundMoney(buckets[bucket].upcomingRecurring + unassignedRecurring);
      buckets[bucket].projected = roundMoney(buckets[bucket].projected + unassignedRecurring);
      buckets[bucket].variance = roundMoney(buckets[bucket].projected - buckets[bucket].budgetedMonthly);
      buckets[bucket].status = statusForVariance(buckets[bucket].variance);
    }
  }

  const totalBudgetedMonthly = roundMoney(lineProjections.reduce((sum, line) => sum + line.budgetedMonthly, 0));
  const totalProjected = roundMoney(BUCKETS.reduce((sum, bucket) => sum + buckets[bucket].projected, 0));
  const totalVariance = roundMoney(totalProjected - totalBudgetedMonthly);

  return {
    asOfDate: asOfKey,
    periodStart,
    periodEnd,
    historyMonthCount: monthsWithHistory,
    transactionCount: current.count,
    recurringItemCount,
    lines: lineProjections,
    linesById: Object.fromEntries(lineProjections.map((line) => [line.lineId, line])),
    buckets,
    totalBudgetedMonthly,
    totalProjected,
    totalVariance,
    status: statusForVariance(totalVariance),
  };
}
