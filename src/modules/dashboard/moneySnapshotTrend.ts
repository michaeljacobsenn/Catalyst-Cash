import type { AuditRecord } from "../../types/index.js";
import { isDemoAuditRecord } from "../demoReset.js";
import { DEMO_SCENARIO_ORDER, buildDemoScenario } from "../demoScenario.js";
import { computeFreedomScore } from "./freedomScore.js";

export interface MoneySnapshotTrendPoint {
  time: number;
  capital: number | null;
  score: number | null;
  debt?: number | null;
  reserves?: number | null;
  investments?: number | null;
  label?: string;
  stage?: string;
  isCurrent?: boolean;
  isFuture?: boolean;
}

export const MIN_MONEY_JOURNEY_AUDITS = 3;
export const MAX_MONEY_JOURNEY_AUDITS = 20;

export function parseTrendCurrency(value: unknown) {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value !== "string") return null;
  const parsed = Number(value.replace(/[^0-9.-]/g, ""));
  return Number.isFinite(parsed) ? parsed : null;
}

export function getTrendInvestmentTotal(record: { form?: Record<string, unknown> | null }) {
  const form = record.form || {};
  const investments = Array.isArray(form.investments) ? form.investments : [];
  if (investments.length > 0) {
    return investments.reduce((sum, investment) => {
      const amount = typeof investment === "object" && investment ? (investment as { amount?: unknown }).amount : 0;
      return sum + (parseTrendCurrency(amount) || 0);
    }, 0);
  }
  return (
    (parseTrendCurrency(form.roth) || 0) +
    (parseTrendCurrency(form.brokerage) || 0) +
    (parseTrendCurrency(form.k401Balance) || 0) +
    (parseTrendCurrency(form.investments) || 0)
  );
}

function getAuditTrendTime(record: { date?: string | null; ts?: string | number | null }) {
  const raw = record.ts || record.date;
  if (typeof raw === "number" && Number.isFinite(raw)) return raw;
  if (typeof raw !== "string") return 0;
  const parsed = Date.parse(raw);
  return Number.isFinite(parsed) ? parsed : 0;
}

export function buildMoneySnapshotTrend(
  audits: Array<{
    date?: string | null;
    ts?: string | number | null;
    freedomScore?: number | null;
    form?: Record<string, unknown> | null;
    parsed?: { netWorth?: unknown } | null;
  }>,
  latest?: { capital?: number | null; score?: number | null }
) {
  const byKey = new Map<string, MoneySnapshotTrendPoint>();
  audits.forEach((audit, index) => {
    const capital = parseTrendCurrency(audit?.parsed?.netWorth);
    const score = typeof audit?.freedomScore === "number" ? audit.freedomScore : null;
    if (capital == null && score == null) return;
    const time = getAuditTrendTime(audit);
    const form = audit.form || {};
    const debts = Array.isArray(form.debts) ? form.debts : [];
    const debt = debts.reduce((sum, entry) => sum + (parseTrendCurrency((entry as { balance?: unknown })?.balance) || 0), 0);
    const reserves = (parseTrendCurrency(form.savings) || 0) + (parseTrendCurrency(form.ally) || 0);
    const investments = getTrendInvestmentTotal({ form });
    byKey.set(String(audit.ts || audit.date || index), { capital, debt, investments, reserves, score, time });
  });
  const orderedPoints = Array.from(byKey.values()).sort((a, b) => a.time - b.time);
  const firstVisibleIndex = Math.max(0, orderedPoints.length - MAX_MONEY_JOURNEY_AUDITS);
  const points = orderedPoints
    .slice(firstVisibleIndex)
    .map((point, index) => ({ ...point, label: `A${firstVisibleIndex + index + 1}` }));
  const latestCapital = typeof latest?.capital === "number" && Number.isFinite(latest.capital) ? latest.capital : null;
  const latestScore = typeof latest?.score === "number" && Number.isFinite(latest.score) ? latest.score : null;
  if (points.length === 0 && (latestCapital != null || latestScore != null)) {
    return [{ time: Date.now(), capital: latestCapital, score: latestScore }];
  }
  if (points.length > 0 && (latestCapital != null || latestScore != null)) {
    const lastIndex = points.length - 1;
    const lastPoint = points[lastIndex];
    if (!lastPoint) return points;
    points[lastIndex] = {
      ...lastPoint,
      capital: latestCapital ?? lastPoint.capital,
      score: latestScore ?? lastPoint.score,
    };
  }
  return points;
}

export function buildDemoJourneyTrend(currentScenarioId?: string | null, currentScoreOverride?: number | null) {
  const fallbackScenarioId = DEMO_SCENARIO_ORDER[0] || "everyday_momentum";
  const currentIndex = Math.max(0, DEMO_SCENARIO_ORDER.indexOf(currentScenarioId || fallbackScenarioId));
  return DEMO_SCENARIO_ORDER.slice(0, currentIndex + 1).map((scenarioId, index) => {
    const scenario = buildDemoScenario(new Date(), scenarioId);
    const debts = Array.isArray(scenario.form?.debts) ? scenario.form.debts : [];
    const score = computeFreedomScore({
      debts,
      savings: parseTrendCurrency(scenario.form?.ally) || 0,
      weeklySpendAllowance: scenario.financialConfig?.weeklySpendAllowance,
      emergencyFloor: scenario.financialConfig?.emergencyFloor,
      financialConfig: scenario.financialConfig,
      auditHistory: [],
      budgetActuals: scenario.form?.budgetActuals,
      investmentTotal: scenario.investmentTotal,
      cards: scenario.cards,
    }).score;
    return {
      time: index,
      capital: scenario.netWorth,
      debt: scenario.debtTotal,
      reserves: scenario.bankAccounts
        .filter((account) => account.accountType === "savings")
        .reduce((sum, account) => sum + (Number(account.balance) || 0), 0),
      investments: scenario.investmentTotal,
      score: index === currentIndex && typeof currentScoreOverride === "number" && Number.isFinite(currentScoreOverride)
        ? Math.max(0, Math.min(100, currentScoreOverride))
        : score,
      label: `A${index + 1}`,
      stage:
        index === 0 ? "Stabilize"
        : index === 1 ? "Pay down"
        : index === 2 ? "Build"
        : "Invest",
      isCurrent: index === currentIndex,
      isFuture: false,
    } satisfies MoneySnapshotTrendPoint;
  });
}

export function getTrendDelta(values: number[]) {
  if (values.length < 2) return 0;
  return (values[values.length - 1] ?? 0) - (values[0] ?? 0);
}

export function getAdaptiveScoreScale(values: number[]) {
  const validValues = values
    .filter((value) => Number.isFinite(value))
    .map((value) => Math.max(0, Math.min(100, value)));
  if (validValues.length === 0) return { min: 0, max: 100 };

  const observedMin = Math.min(...validValues);
  const observedMax = Math.max(...validValues);
  const observedSpan = observedMax - observedMin;
  const targetSpan = Math.min(100, Math.max(12, observedSpan * 1.35));
  const midpoint = (observedMin + observedMax) / 2;
  let min = midpoint - targetSpan / 2;
  let max = midpoint + targetSpan / 2;

  if (min < 0) {
    max -= min;
    min = 0;
  }
  if (max > 100) {
    min -= max - 100;
    max = 100;
  }
  return { min: Math.max(0, min), max: Math.min(100, max) };
}

export function isRealMoneyJourneyAudit(
  audit: Pick<AuditRecord, "isTest" | "isDemoHistory" | "demoScenarioId"> | null | undefined
) {
  return Boolean(audit && !isDemoAuditRecord(audit) && !audit.demoScenarioId);
}
