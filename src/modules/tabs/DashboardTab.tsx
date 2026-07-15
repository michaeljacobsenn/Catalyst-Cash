import { Fragment, lazy, memo, Suspense, useCallback, useEffect, useMemo, useState, type ReactNode } from "react";

import { performCloudBackup } from "../backup.js";
import { uploadToICloud } from "../cloudSync.js";
import AlertStrip from "../dashboard/AlertStrip.js";
import DailyBriefCard from "../dashboard/DailyBriefCard.js";
import BadgeStrip from "../dashboard/BadgeStrip.js";
import DeferredTrialCallout from "../dashboard/DeferredTrialCallout.js";
import TrialClaimedPopup from "../dashboard/TrialClaimedPopup.js";
import DashboardOverview from "../dashboard/DashboardOverview.js";
import FreedomScoreCard from "../dashboard/FreedomScoreCard.js";
import { computeFreedomScore } from "../dashboard/freedomScore.js";
import { DynamicFitText } from "../components/DynamicFitText.js";
import { BackupNudgeCard, DashboardTopChrome } from "../dashboard/DashboardTopChrome.js";
import EmptyDashboard from "../dashboard/EmptyDashboard.js";
import { deriveEmptyDashboardSetupState, type EmptyDashboardIntentStep } from "../dashboard/emptyDashboardModel.js";
import { orderDashboardSections } from "../dashboard/intentOrdering.js";
import InsightsBoardCard from "../dashboard/InsightsBoardCard.js";
import {
  buildDashboardNextAction,
  splitDashboardSentences,
} from "../dashboard/model.js";
import SafetySnapshotCard from "../dashboard/SafetySnapshotCard.js";
import SetupChecklistCard, { type DashboardSetupStep } from "../dashboard/SetupChecklistCard.js";
import { useDashboardChrome } from "../dashboard/useDashboardChrome.js";
import useDashboardData from "../dashboard/useDashboardData.js";
import YourPlanCard from "../dashboard/YourPlanCard.js";
import { isDemoAuditRecord } from "../demoReset.js";
import { DEMO_SCENARIO_ORDER, buildDemoScenario } from "../demoScenario.js";
import { getPaywallConfig } from "../appConfig.js";
import { T } from "../constants.js";
import { useAudit } from "../contexts/AuditContext.js";
import { useBudget } from "../contexts/BudgetContext.js";
import { useNavigation } from "../contexts/NavigationContext.js";
import { usePortfolio } from "../contexts/PortfolioContext.js";
import { useSecurity } from "../contexts/SecurityContext.js";
import { useSettings } from "../contexts/SettingsContext.js";
import { useSpendingForecast } from "../forecast/useSpendingForecast.js";
import { haptic } from "../haptics.js";
import {
  AlertTriangle,
  Building2,
  CalendarClock,
  CreditCard,
  Repeat,
  Settings,
  Shield,
  Target,
  TrendingDown,
  TrendingUp,
} from "../icons";
import { usePlaidSync } from "../usePlaidSync.js";
import NetWorthSparkline from "../networth/NetWorthSparkline.js";
import { NET_WORTH_SNAPSHOTS_KEY, type NetWorthSnapshot } from "../networth/networthSnapshots.js";
import { maskCurrencyText, usePrivacyMode } from "../privacyDisplay.js";
import PotentialOpportunitiesSurface from "../potentialOpportunities/PotentialOpportunitiesSurface.js";
import type { PotentialOpportunityItem } from "../potentialOpportunities/model.js";
import { usePotentialOpportunities } from "../potentialOpportunities/usePotentialOpportunities.js";
import ValueProofCard from "../valueProof/ValueProofCard.js";
import { qualifiesFoundMoneyProof } from "../valueProof/qualification.js";
import { useValueProof } from "../valueProof/useValueProof.js";
import { db, fmt } from "../utils.js";
import { SECTION_TONES, sectionOpenStyle } from "../sectionFrame.js";
import "./DashboardTab.css";

import type { AuditRecord, CatalystCashConfig, HealthScore, StructuredNextAction } from "../../types/index.js";
import type { WeeklyChallengesProps } from "./WeeklyChallenges.js";

const LazyProPaywall = lazy(() => import("./ProPaywall.js"));
const LazyWeeklyChallenges = lazy(() => import("./WeeklyChallenges.js"));
const LazyConfetti = lazy(() => import("react-confetti"));

interface DashboardSectionProps {
  children: ReactNode;
  marginTop?: number;
}

interface DashboardTabProps {
  onRestore?: () => void;
  proEnabled?: boolean;
  themeTick?: number;
  onDemoAudit?: () => void;
  onRefreshDashboard?: () => void;
  onViewTransactions?: () => void;
  onDiscussWithCFO?: (prompt: string) => void;
}

const DashboardSection = ({ children, marginTop = 12 }: DashboardSectionProps) => (
  <section style={{ marginTop, marginBottom: 14 }}>
    <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
      {children}
    </div>
  </section>
);

function buildFreedomVerdict(label?: string | null, score?: number | null) {
  const cleanLabel = label || "Learning";
  const detail =
    typeof score !== "number" ? "profile still forming"
    : score >= 85 ? "exceptionally strong position"
    : score >= 70 ? "solid foundation"
    : score >= 50 ? "progress building"
    : score >= 30 ? "needs focused repair"
    : "start with the basics";
  return `${cleanLabel}: ${detail}`;
}

function getCapitalPositionColor(value: number | null, scoreColor: string) {
  if (value == null) return scoreColor;
  if (value < 0) return T.status.red;
  if (value === 0) return T.status.amber;
  return T.status.blue;
}

function getPrimaryRiskLabel(primaryRisk: string | null | undefined, safetyLevel: string | null | undefined) {
  const isStable = safetyLevel !== "urgent" && safetyLevel !== "caution";
  if (isStable) {
    switch (primaryRisk) {
      case "floor-gap":
        return "Cash floor is covered";
      case "pending":
        return "Pending charges are already counted";
      case "bills":
        return "Upcoming bills are covered";
      case "card-minimums":
        return "Card minimums are covered";
      case "score":
        return "Audit score is steady";
      default:
        return "No major near-term issue detected";
    }
  }

  switch (primaryRisk) {
    case "floor-gap":
      return "Floor coverage needs attention";
    case "pending":
      return "Pending charges are driving the pressure";
    case "bills":
      return "Upcoming bills are driving the pressure";
    case "card-minimums":
      return "Card minimums are driving the pressure";
    case "score":
      return "Overall audit health needs attention";
    default:
      return "No major near-term issue detected";
  }
}

function getDashboardIntentStepIcon(step: EmptyDashboardIntentStep): DashboardSetupStep["Icon"] {
  switch (step.doneWhen) {
    case "debts":
      return TrendingDown;
    case "renewals":
      return Repeat;
    case "cards":
      return CreditCard;
    case "wealth":
      return TrendingUp;
    case "savingsGoal":
      return Target;
    case "income":
      return Building2;
    case "safety":
    default:
      return Shield;
  }
}

function parseTrendCurrency(value: unknown) {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value !== "string") return null;
  const parsed = Number(value.replace(/[^0-9.-]/g, ""));
  return Number.isFinite(parsed) ? parsed : null;
}

function getTrendInvestmentTotal(record: { form?: Record<string, unknown> | null }) {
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
  const raw = record.date || record.ts;
  if (typeof raw === "number" && Number.isFinite(raw)) return raw;
  if (typeof raw !== "string") return 0;
  const parsed = Date.parse(raw);
  return Number.isFinite(parsed) ? parsed : 0;
}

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

function buildMoneySnapshotTrend(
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
    const label = typeof audit.date === "string" && audit.date ? audit.date.slice(5).replace("-", "/") : `#${index + 1}`;
    byKey.set(String(audit.ts || audit.date || index), { capital, debt, investments, label, reserves, score, time });
  });
  const points = Array.from(byKey.values())
    .sort((a, b) => a.time - b.time)
    .slice(-7);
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

function buildDemoJourneyTrend(currentScenarioId?: string | null) {
  const fallbackScenarioId = DEMO_SCENARIO_ORDER[0] || "everyday_momentum";
  const currentIndex = Math.max(0, DEMO_SCENARIO_ORDER.indexOf(currentScenarioId || fallbackScenarioId));
  return DEMO_SCENARIO_ORDER.map((scenarioId, index) => {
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
      score,
      label: `M${scenario.scenarioMeta?.name?.match(/Month\s+(\d+)/)?.[1] || index + 1}`,
      stage:
        index === 0 ? "Stabilize"
        : index === 1 ? "Pay down"
        : index === 2 ? "Build"
        : "Invest",
      isCurrent: index === currentIndex,
      isFuture: index > currentIndex,
    } satisfies MoneySnapshotTrendPoint;
  });
}

function getTrendDelta(values: number[]) {
  if (values.length < 2) return 0;
  return (values[values.length - 1] ?? 0) - (values[0] ?? 0);
}

const MIN_MONEY_JOURNEY_AUDITS = 3;

export function isRealMoneyJourneyAudit(
  audit: Pick<AuditRecord, "isTest" | "isDemoHistory" | "demoScenarioId"> | null | undefined
) {
  return Boolean(audit && !isDemoAuditRecord(audit) && !audit.demoScenarioId);
}

export function MoneySnapshotTrendChart({
  points,
  journeyColor,
  privacyMode,
}: {
  points: MoneySnapshotTrendPoint[];
  journeyColor: string;
  privacyMode: boolean;
}) {
  const scoreValues = points.map((point) => point.score).filter((value): value is number => typeof value === "number");
  const observedScorePoints = points.filter(
    (point): point is MoneySnapshotTrendPoint & { score: number } => !point.isFuture && typeof point.score === "number"
  );
  const observedAuditCount = observedScorePoints.length;
  const showChart = observedAuditCount >= MIN_MONEY_JOURNEY_AUDITS;

  const width = 320;
  const height = 104;
  const padX = 12;
  const padY = 14;
  const step = (width - padX * 2) / Math.max(1, points.length - 1);
  const scoreScale = { min: 0, max: 100 };
  const yForValue = (value: number, scale: { min: number; max: number }) => {
    const range = Math.max(1, scale.max - scale.min);
    return height - 28 - ((value - scale.min) / range) * (height - padY * 2 - 18);
  };
  const buildLine = (key: "score", scale: { min: number; max: number }) => {
    return points
      .map((point, index) => {
        const value = point[key];
        if (typeof value !== "number") return null;
        const x = padX + index * step;
        const y = yForValue(value, scale);
        return `${x.toFixed(1)},${y.toFixed(1)}`;
      })
      .filter((point): point is string => Boolean(point));
  };
  const scoreLine = buildLine("score", scoreScale);
  const renderDots = (linePoints: string[], color: string) => linePoints.map((point, index) => {
    const [cx, cy] = point.split(",").map(Number);
    const sourcePoint = points[index];
    const isCurrent = Boolean(sourcePoint?.isCurrent) || (!points.some((candidate) => candidate.isCurrent) && index === linePoints.length - 1);
    const isFuture = Boolean(sourcePoint?.isFuture);
    return (
      <g key={`${point}-${index}`} opacity={isFuture ? 0.42 : 1}>
        <circle
          cx={cx}
          cy={cy}
          r={isCurrent ? 4.3 : 2.4}
          fill={isCurrent ? color : T.bg.card}
          stroke={color}
          strokeWidth={isCurrent ? 2.4 : 1.35}
        />
        {isCurrent ? (
          <circle cx={cx} cy={cy} r="8" fill="none" stroke={color} strokeWidth="1" opacity="0.26" />
        ) : null}
      </g>
    );
  });
  const displayJourneyColor = privacyMode ? T.text.dim : journeyColor;
  const currentPoint =
    points.find((point) => point.isCurrent) ||
    observedScorePoints[observedScorePoints.length - 1] ||
    null;
  const previousPoint =
    observedScorePoints.length >= 2 ? observedScorePoints[observedScorePoints.length - 2] : null;
  const latestScore = observedScorePoints[observedScorePoints.length - 1]?.score ?? scoreValues[scoreValues.length - 1] ?? 0;
  const scoreDelta = getTrendDelta(scoreValues);
  const formatScoreDelta = (value: number) => `${value >= 0 ? "+" : ""}${Math.round(value)}`;
  const currentScore = currentPoint?.score ?? latestScore;
  const currentScoreDelta = currentPoint?.score != null && previousPoint?.score != null ? currentPoint.score - previousPoint.score : scoreDelta;
  const auditsNeeded = Math.max(0, MIN_MONEY_JOURNEY_AUDITS - observedAuditCount);
  const storyLabel =
    currentPoint?.stage ? `${currentPoint.stage} phase`
    : currentScore >= 75 ? "Strong phase"
    : currentScore >= 55 ? "Building phase"
    : "Stabilizing phase";
  const metric = (label: string, value: number | null | undefined, color: string) => (
    <span style={{ display: "inline-flex", alignItems: "baseline", gap: 5, whiteSpace: "nowrap" }}>
      <span style={{ color: T.text.dim }}>{label}</span>
      <span style={{ color: privacyMode ? T.text.dim : color }}>{privacyMode ? maskCurrencyText(fmt(value || 0)) : fmt(value || 0)}</span>
    </span>
  );
  const lineColor = displayJourneyColor;
  const visibleLinePoints = scoreLine.filter((_, index) => !points[index]?.isFuture);
  const currentIndex = Math.max(0, points.findIndex((point) => point.isCurrent));
  const futureLinePoints = scoreLine.filter((_, index) => index >= currentIndex && (points[index]?.isFuture || points[index]?.isCurrent));

  return (
    <div
      aria-label="Money Snapshot journey through debt payoff, cash buffer, investing progress, and freedom score"
      data-money-journey-state={showChart ? "ready" : "building"}
      style={{
        display: "flex",
        flexDirection: "column",
        gap: 9,
        minWidth: 0,
        width: "100%",
        maxWidth: "100%",
        justifySelf: "end",
      }}
    >
      <div style={{ display: "flex", alignItems: "baseline", justifyContent: "space-between", gap: 10, flexWrap: "wrap" }}>
        <span style={{ display: "inline-flex", flexDirection: "column", gap: 2 }}>
          <span style={{ fontSize: 9, fontWeight: 850, color: T.text.dim, fontFamily: T.font.mono, textTransform: "uppercase", letterSpacing: 0 }}>
            Money journey
          </span>
          <span style={{ fontSize: 8.5, fontWeight: 800, color: T.text.dim, fontFamily: T.font.mono, letterSpacing: 0 }}>
            Debt pressure · Buffer · Investing
          </span>
        </span>
        <div style={{ display: "flex", alignItems: "baseline", justifyContent: "flex-end", gap: "6px 10px", flexWrap: "wrap" }}>
          {showChart && (
            <span style={{ display: "inline-flex", alignItems: "center", gap: 5, fontSize: 9, color: displayJourneyColor, fontFamily: T.font.mono, fontWeight: 850, whiteSpace: "nowrap" }}>
              <span aria-hidden="true" style={{ width: 14, height: 2, borderRadius: 2, background: displayJourneyColor }} />
              {Math.round(currentScore)}/100 ({formatScoreDelta(currentScoreDelta)}) · {storyLabel}
            </span>
          )}
        </div>
      </div>
      {showChart ? (
        <svg width="100%" height={height} viewBox={`0 0 ${width} ${height}`} role="img" aria-hidden="true" preserveAspectRatio="none" style={{ display: "block", overflow: "visible" }}>
          <line x1={padX} y1={height - 28} x2={width - padX} y2={height - 28} stroke={T.border.subtle} strokeWidth="1" opacity="0.54" />
          <line x1={padX} y1={padY} x2={width - padX} y2={padY} stroke={T.border.subtle} strokeWidth="1" opacity="0.38" />
          <line x1={padX} y1={yForValue(75, scoreScale)} x2={width - padX} y2={yForValue(75, scoreScale)} stroke={T.status.green} strokeWidth="1" strokeDasharray="3 5" opacity="0.22" />
          <line x1={padX} y1={yForValue(55, scoreScale)} x2={width - padX} y2={yForValue(55, scoreScale)} stroke={T.status.amber} strokeWidth="1" strokeDasharray="3 5" opacity="0.2" />
          {visibleLinePoints.length > 1 && <polyline points={visibleLinePoints.join(" ")} fill="none" stroke={lineColor} strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" />}
          {futureLinePoints.length > 1 && <polyline points={futureLinePoints.join(" ")} fill="none" stroke={lineColor} strokeWidth="2.25" strokeLinecap="round" strokeLinejoin="round" strokeDasharray="5 6" opacity="0.45" />}
          {renderDots(scoreLine, lineColor)}
          {points.map((point, index) => {
            const x = padX + index * step;
            return (
              <g key={`${point.label || index}-label`} opacity={point.isFuture ? 0.46 : 1}>
                <text x={x} y={height - 9} textAnchor="middle" fill={point.isCurrent ? lineColor : T.text.dim} fontSize="7.5" fontWeight="850" fontFamily={T.font.mono}>
                  {point.label || index + 1}
                </text>
              </g>
            );
          })}
        </svg>
      ) : (
        <div style={{ display: "grid", gap: 4, padding: "7px 0 2px", fontFamily: T.font.mono }}>
          {observedAuditCount === 2 ? (
            <span style={{ color: displayJourneyColor, fontSize: 9.5, fontWeight: 850 }}>
              Since last audit {formatScoreDelta(currentScoreDelta)} points
            </span>
          ) : (
            <span style={{ color: T.text.dim, fontSize: 9.5, fontWeight: 800 }}>
              Your first audit set the baseline
            </span>
          )}
          <span style={{ color: T.text.dim, fontSize: 9, fontWeight: 800 }}>
            Complete {auditsNeeded} more {auditsNeeded === 1 ? "audit" : "audits"} to unlock your trend
          </span>
        </div>
      )}
      {showChart && currentPoint ? (
        <div style={{ display: "flex", alignItems: "center", gap: "7px 12px", flexWrap: "wrap", fontSize: 9, lineHeight: 1.35, fontWeight: 850, fontFamily: T.font.mono }}>
          {metric("Debt", currentPoint.debt, T.status.red)}
          {metric("Buffer", currentPoint.reserves, T.status.amber)}
          {metric("Investing", currentPoint.investments, T.status.green)}
        </div>
      ) : null}
    </div>
  );
}

export default memo(function DashboardTab({
  proEnabled = false,
  themeTick: _themeTick = 0,
  onDemoAudit,
  onRefreshDashboard,
  onViewTransactions,
  onDiscussWithCFO,
  onRestore,
}: DashboardTabProps) {
  void _themeTick;
  void onRefreshDashboard;
  const { current, history } = useAudit();
  const { lines } = useBudget();
  const { financialConfig, setFinancialConfig, autoBackupInterval, personalRules } = useSettings();
  const { cards, setCards, bankAccounts, setBankAccounts, renewals, cardCatalog, isPortfolioReady } = usePortfolio();
  const { navTo, setSetupReturnTab, setResultsBackTarget } = useNavigation();
  const { appPasscode } = useSecurity();
  const privacyMode = usePrivacyMode();
  const valueProof = useValueProof();
  const showQualifiedValueProof = qualifiesFoundMoneyProof(valueProof, getPaywallConfig().proofThresholds);
  const potentialOpportunities = usePotentialOpportunities({ isPro: proEnabled });
  const [showPaywall, setShowPaywall] = useState(false);
  const [netWorthSnapshots, setNetWorthSnapshots] = useState<NetWorthSnapshot[]>([]);
  const typedFinancialConfig = financialConfig as CatalystCashConfig;
  const payFrequency = typedFinancialConfig.payFrequency;
  const activeRenewals = useMemo(
    () =>
      (Array.isArray(renewals) ? renewals : []).filter((renewal) => {
        if (!renewal || renewal.isCancelled || renewal.archivedAt || renewal.isWaived) return false;
        if (renewal.isAnnualFee || renewal.isCardAF) return false;
        return (Number(renewal.amount) || 0) > 0;
      }),
    [renewals]
  );
  const spendingForecast = useSpendingForecast({
    lines,
    renewals: activeRenewals,
    payFrequency,
    enabled: lines.length > 0,
  });
  const hasForecastData =
    spendingForecast.transactionCount > 0 ||
    spendingForecast.historyMonthCount > 0 ||
    spendingForecast.recurringItemCount > 0;
  const forecastVarianceIsOver = spendingForecast.totalVariance > 0.01;
  const ForecastTrendIcon = forecastVarianceIsOver ? TrendingUp : TrendingDown;
  const forecastTone = !hasForecastData
    ? T.text.primary
    : forecastVarianceIsOver
      ? T.status.red
      : T.status.green;
  const dashboardForecastValue = hasForecastData
    ? `${fmt(spendingForecast.totalProjected)} vs ${fmt(spendingForecast.totalBudgetedMonthly)} plan`
    : "No history";
  const displayDashboardForecastValue = privacyMode ? maskCurrencyText(dashboardForecastValue) : dashboardForecastValue;
  const dashboardForecastDescriptor = hasForecastData
    ? "month-end projection"
    : "Waiting on ledger or tracked bills";

  // ── Plaid Balance Sync (shared hook) ──
  const { syncing, sync: handleSyncBalances, syncState } = usePlaidSync({
    cards,
    bankAccounts,
    financialConfig: typedFinancialConfig,
    setCards,
    setBankAccounts,
    setFinancialConfig,
    cardCatalog,
    successMessage: "Balances synced. Run a new audit to reflect updated numbers.",
    autoMaintain: true,
    portfolioReady: isPortfolioReady,
  });

  const onGoSettings = (settingsHighlight: string) => {
    setSetupReturnTab("dashboard");
    navTo("settings", { settingsMenu: "finance", settingsHighlight });
  };

  const p = current?.parsed;
  const {
    streak,
    alerts,
    safetySnapshot,
    dailyBrief,
    portfolioMetrics,
    fireProjection,
    freedomScore,
  } = useDashboardData();
  const handleNativeBackup = useCallback(
    async (passcode: string | null) => {
      const result = await performCloudBackup({
        upload: uploadToICloud,
        passphrase: passcode,
        personalRules,
        force: true,
      });
      if (!result.success) {
        throw new Error(result.reason || "Automatic iCloud backup is available in the native iPhone app only.");
      }
    },
    [personalRules]
  );
  const {
    greeting,
    runConfetti,
    windowSize,
    showBackupNudge,
    backingUp,
    handleBackupNow,
    dismissBackupNudge,
  } = useDashboardChrome({
    current,
    streak,
    autoBackupInterval,
    appPasscode,
    onNativeBackup: handleNativeBackup,
  });

  useEffect(() => {
    let cancelled = false;
    void db.get(NET_WORTH_SNAPSHOTS_KEY)
      .then((value) => {
        if (!cancelled) setNetWorthSnapshots(Array.isArray(value) ? (value as NetWorthSnapshot[]) : []);
      })
      .catch(() => {
        if (!cancelled) setNetWorthSnapshots([]);
      });
    return () => {
      cancelled = true;
    };
  }, [current?.ts]);

  // ── Setup Checklist ──
  const {
    hasIncome,
    hasWeeklySpendingLimit,
    hasEmergencyFloor,
    hasTrackedCards,
    hasRenewals,
    completedSteps,
    progressPct,
    intentChecklistSteps,
  } = deriveEmptyDashboardSetupState({
    cards,
    bankAccounts,
    renewals,
    plaidInvestments: typedFinancialConfig?.plaidInvestments,
    financialConfig: typedFinancialConfig,
  });
  const onIntentChecklistAction = (step: EmptyDashboardIntentStep) => {
    if (step.settingsHighlight) {
      onGoSettings(step.settingsHighlight);
      return;
    }
    switch (step.doneWhen) {
      case "cards":
      case "debts":
        setSetupReturnTab("dashboard");
        navTo("portfolio", { portfolioView: "vault", setupHighlight: "portfolio-vault" });
        return;
      case "renewals":
        setSetupReturnTab("dashboard");
        navTo("cashflow", { cashflowView: "renewals", setupHighlight: "cashflow-renewals" });
        return;
      case "income":
        onGoSettings("finance-income");
        return;
      case "safety":
      case "savingsGoal":
        onGoSettings("finance-liquid-cash-floor");
        return;
      case "wealth":
        onGoSettings("finance-goals");
        return;
      default:
        onGoSettings("finance-goals");
    }
  };
  const steps: DashboardSetupStep[] = [
    {
      id: "income",
      title: "Connect Income",
      desc: "Add paycheck or income basics.",
      done: hasIncome,
      action: () => onGoSettings("finance-income"),
      Icon: Building2,
    },
    {
      id: "spending",
      title: "Set Spending Limit",
      desc: "Tell Catalyst your weekly spending target.",
      done: hasWeeklySpendingLimit,
      action: () => onGoSettings("finance-weekly-spending"),
      Icon: Settings,
    },
    {
      id: "floor",
      title: "Set Liquid Cash Floor",
      desc: "Protect accessible checking and savings cash before investments count.",
      done: hasEmergencyFloor,
      action: () => onGoSettings("finance-liquid-cash-floor"),
      Icon: Shield,
    },
    {
      id: "cards",
      title: "Track Credit Cards",
      desc: "Add cards for balances, limits, and rewards.",
      done: hasTrackedCards,
      action: () => { setSetupReturnTab("dashboard"); navTo("portfolio", { portfolioView: "vault", setupHighlight: "portfolio-vault" }); },
      Icon: CreditCard,
    },
    {
      id: "renewals",
      title: "Add Recurring Bills",
      desc: "Track subscriptions, rent, loans, and renewals.",
      done: hasRenewals,
      action: () => { setSetupReturnTab("dashboard"); navTo("cashflow", { cashflowView: "renewals", setupHighlight: "cashflow-renewals" }); },
      Icon: CalendarClock,
    }
  ].concat(
    intentChecklistSteps.map((step) => ({
      id: step.id,
      title: step.title,
      desc: step.desc,
      done: step.done,
      action: () => onIntentChecklistAction(step),
      Icon: getDashboardIntentStepIcon(step),
    }))
  );

  // ── ACTIVE DASHBOARD ──
  const hs: HealthScore | null = p?.healthScore ?? null;
  const structuredNextAction =
    p?.structured?.nextAction && typeof p.structured.nextAction === "object"
      ? (p.structured.nextAction as StructuredNextAction)
      : null;
  const score = typeof hs?.score === "number" ? hs.score : 0;
  const grade = hs?.grade || "?";
  const summary = hs?.summary || "";
  const isSmallPhone = typeof window !== "undefined" ? window.innerWidth <= 390 : false;
  const isCompactWidth = typeof window !== "undefined" ? window.innerWidth <= 430 : false;
  const hasAuditInsights = Boolean(summary || hs?.narrative || structuredNextAction);
  const showEmptyDashboard = !p && !hasAuditInsights;
  const showSetupChecklist =
    !current?.isTest &&
    !(current as typeof current & { demoScenarioId?: string })?.demoScenarioId &&
    !(typedFinancialConfig as CatalystCashConfig & { isDemoConfig?: boolean })?.isDemoConfig &&
    completedSteps < steps.length;
  const scoreColor = score >= 75 ? T.status.green : score >= 55 ? T.status.amber : T.status.red;
  const safetyColor =
    safetySnapshot.level === "urgent"
      ? T.status.red
      : safetySnapshot.level === "caution"
        ? T.status.amber
        : T.status.green;
  const safetyLabel =
    safetySnapshot.level === "urgent" ? "URGENT"
    : safetySnapshot.level === "caution" ? "CAUTION"
    : "SAFE";
  const safetyIcon =
    safetySnapshot.level === "urgent" ? <AlertTriangle size={14} color={safetyColor} strokeWidth={2.5} />
    : <Shield size={14} color={safetyColor} strokeWidth={2.5} />;
  const primaryRiskLabel = getPrimaryRiskLabel(safetySnapshot.primaryRisk, safetySnapshot.level);
  const nextActionBrief = buildDashboardNextAction(structuredNextAction);
  const insightSentences = splitDashboardSentences(hs?.narrative)
    .filter((sentence) => !summary || sentence.toLowerCase() !== summary.toLowerCase())
    .slice(0, 2);

  const canSyncPlaid = !current?.isTest && (cards.some((card) => card._plaidAccountId) || bankAccounts.some((account) => account._plaidAccountId));
  const showInsightsBoard = Boolean(summary || insightSentences.length > 0 || nextActionBrief);
  const capitalPosition = fmt(portfolioMetrics?.netWorth || 0);
  const displayCapitalPosition = privacyMode ? maskCurrencyText(capitalPosition) : capitalPosition;
  const freedomVerdict = buildFreedomVerdict(freedomScore?.label, freedomScore?.score);
  const latestCapitalPosition = typeof portfolioMetrics?.netWorth === "number" && Number.isFinite(portfolioMetrics.netWorth) ? portfolioMetrics.netWorth : null;
  const latestFreedomScore = typeof freedomScore?.score === "number" && Number.isFinite(freedomScore.score) ? freedomScore.score : null;
  const capitalTrendColor = latestCapitalPosition != null && latestCapitalPosition < 0 ? T.status.red : T.status.blue;
  const freedomScoreColor =
    latestFreedomScore == null ? scoreColor
    : latestFreedomScore >= 75 ? T.status.green
    : latestFreedomScore >= 55 ? T.status.amber
    : T.status.red;
  const capitalPositionColor = getCapitalPositionColor(latestCapitalPosition, freedomScoreColor);
  const moneySnapshotTrend = useMemo(
    () => {
      if (current && !isRealMoneyJourneyAudit(current)) {
        const demoStage = (financialConfig as CatalystCashConfig & { _demoStage?: string })?._demoStage;
        return buildDemoJourneyTrend(current.demoScenarioId || demoStage || null);
      }
      const auditRecords = [...(history || []), ...(current ? [current] : [])].filter(isRealMoneyJourneyAudit);
      const trendRecords = auditRecords.map((audit) => {
        const auditForm = (audit as { form?: Record<string, unknown> | null })?.form || null;
        const auditCards = (audit as unknown as { cards?: unknown }).cards;
        const trendScore = auditForm
          ? computeFreedomScore({
              debts: Array.isArray(auditForm.debts) ? auditForm.debts : [],
              savings: parseTrendCurrency(auditForm.savings) || parseTrendCurrency(auditForm.ally) || 0,
              weeklySpendAllowance: financialConfig?.weeklySpendAllowance,
              emergencyFloor: financialConfig?.emergencyFloor,
              financialConfig,
              auditHistory: auditRecords,
              budgetActuals: auditForm.budgetActuals,
              investmentTotal: getTrendInvestmentTotal({ form: auditForm }),
              cards: Array.isArray(auditCards) ? auditCards : cards,
            }).score
          : (typeof audit?.parsed?.healthScore?.score === "number" ? audit.parsed.healthScore.score : null);
        return { ...audit, freedomScore: trendScore };
      });
      return buildMoneySnapshotTrend(trendRecords, { capital: latestCapitalPosition, score: latestFreedomScore });
    },
    [cards, current, financialConfig, history, latestCapitalPosition, latestFreedomScore]
  );
  const nextActionLabel = nextActionBrief?.label || "Next action";
  const nextActionHeadline = nextActionBrief?.headline || primaryRiskLabel;
  const nextActionDetail = nextActionBrief?.detail || "Review the latest audit before changing today's plan.";
  const nextActionAmount = nextActionBrief?.amount || null;
  const showNextActionDetail =
    Boolean(nextActionDetail) &&
    nextActionDetail.trim() !== nextActionBrief?.amountMatch &&
    nextActionDetail.trim() !== nextActionHeadline.trim();

  const handleOpenAudit = useCallback(() => {
    haptic.selection();
    navTo("audit");
  }, [navTo]);

  const handleViewLatestAudit = useCallback(() => {
    if (!current) return;
    haptic.selection();
    setResultsBackTarget("dashboard");
    navTo("results", current);
  }, [current, navTo, setResultsBackTarget]);

  const handleViewTransactionsClick = useCallback(() => {
    haptic.light();
    onViewTransactions?.();
  }, [onViewTransactions]);

  const handleDiscussWithCFO = useCallback(() => {
    if (!p || !onDiscussWithCFO) return;
    haptic.light();
    const status = p.status || "unknown";
    const hsScore = p.healthScore?.score;
    const nextAction = nextActionBrief?.clean || "";
    const prompt = `I just reviewed my latest audit (Status: ${status}${hsScore != null ? `, Health Score: ${hsScore}/100` : ""}). ${nextAction ? `My next action says: "${nextAction.slice(0, 200)}"` : ""} Walk me through what I should focus on right now and explain why.`;
    onDiscussWithCFO(prompt);
  }, [nextActionBrief?.clean, onDiscussWithCFO, p]);

  const handlePotentialOpportunityAction = useCallback(
    async (item: PotentialOpportunityItem) => {
      haptic.light();
      if (item.action === "unlock_detection") {
        setShowPaywall(true);
        return;
      }
      if (item.action === "review_best_card") {
        setSetupReturnTab("dashboard");
        // The Ledger is the surface that actually lists reviewable decisions
        // (missed-opportunity banner + per-row better-card callouts); the Best
        // Card wizard shows no decision list (device QA, build 71).
        navTo("portfolio", { portfolioView: "ledger", ledgerFilter: "reward-misses" });
        return;
      }
      if (item.action === "review_bonus_plan") {
        setSetupReturnTab("dashboard");
        navTo("portfolio", { portfolioView: "rewards" });
        return;
      }
      if (item.action === "review_idle_cash") {
        setSetupReturnTab("dashboard");
        navTo("portfolio", { portfolioView: "vault", setupHighlight: "portfolio-vault" });
        return;
      }
      if (item.action === "track_subscription") {
        const renewalDraft = potentialOpportunities.getDetectedSubscriptionDraft(item.suggestionId);
        setSetupReturnTab("dashboard");
        navTo("cashflow", {
          cashflowView: "renewals",
          setupHighlight: "cashflow-renewals",
          ...(renewalDraft ? { renewalDraft } : {}),
          ...(item.suggestionId ? { suggestedExpenseId: item.suggestionId } : {}),
        });
        return;
      }
      setSetupReturnTab("dashboard");
      navTo("cashflow", { cashflowView: "renewals", setupHighlight: "cashflow-renewal-savings" });
    },
    [navTo, potentialOpportunities, setSetupReturnTab]
  );

  const showPotentialOpportunities =
    !potentialOpportunities.loading &&
    !potentialOpportunities.excludedDemo &&
    (potentialOpportunities.items.length > 0 || potentialOpportunities.dismissedCount > 0);
  const demoExperience = current as (AuditRecord & {
    demoAchievements?: Record<string, number>;
    demoWeeklyChallenge?: WeeklyChallengesProps["demoState"];
  }) | null;
  const dashboardSections = orderDashboardSections(
    [
      {
        id: "yourPlan",
        content: <YourPlanCard />,
      },
      {
        id: "achievements",
        content: demoExperience?.demoAchievements ? (
          <DashboardSection marginTop={4}>
            <BadgeStrip badges={demoExperience.demoAchievements} />
            <Suspense fallback={null}>
              <LazyWeeklyChallenges demoState={demoExperience.demoWeeklyChallenge || null} />
            </Suspense>
          </DashboardSection>
        ) : null,
      },
      {
        id: "valueProof",
        content: showQualifiedValueProof ? (
          <DashboardSection marginTop={4}>
            <ValueProofCard valueProof={valueProof} privacyMode={privacyMode} />
          </DashboardSection>
        ) : null,
      },
      {
        id: "opportunities",
        content: showPotentialOpportunities ? (
          <DashboardSection marginTop={4}>
            <PotentialOpportunitiesSurface
              items={potentialOpportunities.items}
              dismissedItems={potentialOpportunities.dismissedItems}
              loading={potentialOpportunities.loading}
              excludedDemo={potentialOpportunities.excludedDemo}
              privacyMode={privacyMode}
              tier={proEnabled ? "pro" : "free"}
              hasRealizedProof={showQualifiedValueProof}
              sourceTypes={potentialOpportunities.sourceTypes}
              sourceCountBucket={potentialOpportunities.sourceCountBucket}
              onAction={handlePotentialOpportunityAction}
              onDismiss={(item) => void potentialOpportunities.dismissOpportunity(item.id)}
              onRestoreDismissedItem={(item) => void potentialOpportunities.restoreDismissedOpportunity(item.id)}
              onDeleteDismissedItem={(item) => void potentialOpportunities.deleteDismissedOpportunityForever(item.id)}
              dismissedCount={potentialOpportunities.dismissedCount}
            />
          </DashboardSection>
        ) : null,
      },
      {
        id: "setupChecklist",
        content: showSetupChecklist ? (
          <DashboardSection marginTop={4}>
            <SetupChecklistCard
              steps={steps}
              completedSteps={completedSteps}
              progressPct={progressPct}
              isSmallPhone={isSmallPhone}
            />
          </DashboardSection>
        ) : null,
      },
      {
        id: "safety",
        content: (
          <SafetySnapshotCard
            visible={Boolean(p)}
            safetyColor={safetyColor}
            safetyLabel={safetyLabel}
            safetyIcon={safetyIcon}
            headline={safetySnapshot.headline}
            summary={safetySnapshot.summary}
            safeToSpend={Math.max(0, safetySnapshot.safeToSpend)}
            protectedNeed={safetySnapshot.protectedNeed}
            runwayWeeks={safetySnapshot.runwayWeeks}
            pendingCharges={safetySnapshot.pendingCharges}
            upcomingBills30d={safetySnapshot.upcomingBills30d}
            primaryRiskLabel={primaryRiskLabel}
            grade={grade}
            score={score}
            scoreColor={scoreColor}
            isSmallPhone={isSmallPhone}
            isCompactWidth={isCompactWidth}
            privacyMode={privacyMode}
          />
        ),
      },
      {
        id: "dailyBrief",
        content: (
          <DailyBriefCard
            visible={Boolean(p)}
            dailyBrief={dailyBrief}
            safetyColor={safetyColor}
            isSmallPhone={isSmallPhone}
            isCompactWidth={isCompactWidth}
            privacyMode={privacyMode}
          />
        ),
      },
      {
        id: "overview",
        content: (
          <DashboardOverview
            grade={grade}
            score={score}
            scoreColor={scoreColor}
            isSmallPhone={isSmallPhone}
            isCompactWidth={isCompactWidth}
            privacyMode={privacyMode}
            spendableCash={portfolioMetrics?.spendableCash ?? 0}
            ccDebt={portfolioMetrics?.ccDebt ?? 0}
            safetySnapshot={safetySnapshot}
            fireProjection={fireProjection}
            canSync={canSyncPlaid}
            syncing={syncing}
            syncState={syncState}
            proEnabled={proEnabled}
            onOpenAudit={handleOpenAudit}
            onSync={() => {
              haptic.medium();
              handleSyncBalances();
            }}
            onViewTransactions={handleViewTransactionsClick}
            onUpgrade={() => setShowPaywall(true)}
          />
        ),
      },
      {
        id: "freedomScore",
        content: (
          <FreedomScoreCard
            data={freedomScore}
            proEnabled={proEnabled}
            onUpgrade={() => setShowPaywall(true)}
          />
        ),
      },
      { id: "alerts", content: <AlertStrip alerts={alerts} /> },
      {
        id: "insights",
        content: showInsightsBoard ? (
          <DashboardSection marginTop={4}>
            <InsightsBoardCard
              visible={showInsightsBoard}
              summary={summary}
              fallbackSummary={safetySnapshot.summary}
              insightSentences={insightSentences}
              safetyColor={safetyColor}
              safetyLabel={safetyLabel}
              primaryRiskLabel={primaryRiskLabel}
              isSmallPhone={isSmallPhone}
              onViewFullAudit={handleViewLatestAudit}
              {...(p && onDiscussWithCFO ? { onDiscussWithCFO: handleDiscussWithCFO } : {})}
            />
          </DashboardSection>
        ) : null,
      },
      {
        id: "backupNudge",
        content: showBackupNudge ? (
          <DashboardSection marginTop={4}>
            <BackupNudgeCard
              backingUp={backingUp}
              onBackupNow={() => {
                void handleBackupNow();
              }}
              onDismissBackupNudge={() => {
                void dismissBackupNudge();
              }}
              onEnableAutoBackup={() => {
                void dismissBackupNudge();
                navTo("settings");
              }}
            />
          </DashboardSection>
        ) : null,
      },
    ],
    typedFinancialConfig?.onboardingProfile
  );

  if (showEmptyDashboard) {
    return (
      <div className="page-body" aria-live="polite" style={{ display: "flex", flexDirection: "column", alignItems: "center", width: "100%" }}>
        <div style={{ width: "100%", maxWidth: 768, display: "flex", flexDirection: "column" }}>
          <DashboardTopChrome
            greeting={greeting}
            streak={streak}
            runConfetti={runConfetti}
            windowSize={windowSize}
            LazyConfetti={LazyConfetti}
            showBackupNudge={showBackupNudge}
            backingUp={backingUp}
            onBackupNow={() => {
              void handleBackupNow();
            }}
            onDismissBackupNudge={() => {
              void dismissBackupNudge();
            }}
            onEnableAutoBackup={() => {
              void dismissBackupNudge();
              navTo("settings");
            }}
          />

          <EmptyDashboard
            {...(onRestore ? { onRestore } : {})}
            onDemoAudit={onDemoAudit || (() => undefined)}
            privacyMode={privacyMode}
            valueProof={valueProof}
            potentialOpportunities={potentialOpportunities}
            proEnabled={proEnabled}
            hasRealizedProof={showQualifiedValueProof}
            onPotentialOpportunityAction={handlePotentialOpportunityAction}
          />

          <TrialClaimedPopup />
          <DeferredTrialCallout onOpenPro={() => setShowPaywall(true)} />
          {showPaywall ? (
            <Suspense fallback={null}>
              <LazyProPaywall onClose={() => setShowPaywall(false)} source="dashboard" />
            </Suspense>
          ) : null}
        </div>
      </div>
    );
  }


  return (
    <div className="page-body" aria-live="polite" style={{ display: "flex", flexDirection: "column", alignItems: "center", width: "100%" }}>
      <div style={{ width: "100%", maxWidth: 768, display: "flex", flexDirection: "column" }}>
      <DashboardTopChrome
        greeting={greeting}
        streak={streak}
        runConfetti={runConfetti}
        windowSize={windowSize}
        LazyConfetti={LazyConfetti}
        showBackupNudge={false}
        backingUp={backingUp}
        onBackupNow={() => {
          void handleBackupNow();
        }}
        onDismissBackupNudge={() => {
          void dismissBackupNudge();
        }}
        onEnableAutoBackup={() => {
          void dismissBackupNudge();
          navTo("settings");
        }}
      />

      <TrialClaimedPopup />
      <DeferredTrialCallout onOpenPro={() => setShowPaywall(true)} />

      {/* ═══ COMMAND CENTER ═══ */}
      <>
           {/* Pro Upgrade Banner — slim strip, placed after hero so data leads */}
           {showPaywall && (
             <Suspense fallback={null}>
               <LazyProPaywall onClose={() => setShowPaywall(false)} source="dashboard" />
             </Suspense>
           )}

           <section
             aria-labelledby="money-snapshot-capital-position"
             style={{
               ...sectionOpenStyle(SECTION_TONES.cash, { gap: 12, padding: isSmallPhone ? "8px 0 18px" : "10px 0 20px" }),
               padding: isSmallPhone ? "8px 0 18px" : "10px 0 20px",
               borderBottom: "1px solid rgba(148,163,184,0.24)",
               marginBottom: 16,
             }}
           >
             <div style={{ fontSize: 10, fontWeight: 850, color: T.text.dim, textTransform: "uppercase", letterSpacing: 0, marginBottom: 7, fontFamily: T.font.mono }}>
               Capital Position
             </div>
             <div style={{ minWidth: 0 }}>
               <DynamicFitText
                 dataRole="money-snapshot-hero"
                 steps={isCompactWidth ? [T.type.heroMd, T.type.heroSm, T.type["3xl"]] : [T.type.heroLg, T.type.heroMd, T.type.heroSm]}
                 style={{
                   fontWeight: 950,
                   color: privacyMode ? T.text.dim : capitalPositionColor,
                   letterSpacing: 0,
                   fontFamily: T.font.display,
                 }}
               >
                 {displayCapitalPosition}
               </DynamicFitText>
               <div id="money-snapshot-capital-position" style={{ fontSize: 14, color: T.text.secondary, lineHeight: 1.45, marginTop: 8, fontWeight: 650 }}>
                 {freedomVerdict}
               </div>
               <div
                 data-dashboard-forecast-indicator="true"
                 style={{ display: "flex", alignItems: "center", gap: "6px 9px", flexWrap: "wrap", marginTop: 10, fontSize: 10, lineHeight: 1.35, fontWeight: 850, color: forecastTone, fontFamily: T.font.mono }}
               >
                 <ForecastTrendIcon size={13} strokeWidth={2.6} />
                 <span style={{ textTransform: "uppercase", letterSpacing: 0 }}>Forecast</span>
                 <span style={{ color: privacyMode ? T.text.dim : forecastTone }}>{displayDashboardForecastValue}</span>
                 <span style={{ color: T.text.dim, fontWeight: 800 }}>{dashboardForecastDescriptor}</span>
               </div>
               <NetWorthSparkline snapshots={netWorthSnapshots} privacyMode={privacyMode} color={capitalTrendColor} />
             </div>
             <div style={{ marginTop: isSmallPhone ? 12 : 16, maxWidth: "100%" }}>
               <MoneySnapshotTrendChart points={moneySnapshotTrend} journeyColor={current?.isTest ? freedomScoreColor : capitalTrendColor} privacyMode={privacyMode} />
             </div>
           </section>

           <section
             aria-label="Money Snapshot next action"
             style={{
               ...sectionOpenStyle(SECTION_TONES.primary, { gap: 0, padding: "14px 0 20px" }),
               padding: "14px 0 20px",
               borderBottom: "1px solid rgba(148,163,184,0.24)",
               marginBottom: 16,
             }}
           >
             <div style={{ display: "flex", alignItems: "baseline", gap: 12, marginBottom: 7, flexWrap: "wrap" }}>
               <div style={{ fontSize: 10, fontWeight: 850, color: safetyColor, fontFamily: T.font.mono, letterSpacing: "0.07em", textTransform: "uppercase" }}>
                 {nextActionLabel}
               </div>
             </div>
             <div style={{ fontSize: isSmallPhone ? 20 : 22, fontWeight: 900, color: T.text.primary, lineHeight: 1.18, letterSpacing: "-0.03em", fontFamily: T.font.display }}>
               {nextActionHeadline}
             </div>
             {showNextActionDetail && (
               <div style={{ fontSize: 12, color: T.text.secondary, lineHeight: 1.5, marginTop: 8 }}>
                 {nextActionDetail}
               </div>
             )}
             {nextActionAmount ? (
               <div style={{ display: "flex", alignItems: "center", gap: 8, marginTop: 8 }}>
                 <span style={{ fontSize: 10, fontWeight: 850, color: T.text.dim, fontFamily: T.font.mono, letterSpacing: "0.07em", textTransform: "uppercase" }}>
                   Amount
                 </span>
                 <span style={{ fontSize: 12, fontWeight: 850, color: safetyColor, fontFamily: T.font.mono }}>
                   {nextActionAmount}
                 </span>
               </div>
             ) : null}
           </section>

           {dashboardSections.map(({ id, content }) => (
             content ? <Fragment key={id}>{content}</Fragment> : null
           ))}

          {/* Audit content moved to dedicated Audit tab */}
          <p
            style={{
              fontSize: 9,
              color: T.text.muted,
              textAlign: "center",
              marginTop: 14,
              lineHeight: 1.5,
              opacity: 0.75,
            }}
          >
            AI-generated educational content only · Not professional financial advice
          </p>
        </>
      </div>
    </div>
  );
});
