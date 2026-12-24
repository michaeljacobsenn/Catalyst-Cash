import {
  lazy,
  memo,
  Suspense,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from "react";

import { performCloudBackup } from "../backup.js";
import { uploadToICloud } from "../cloudSync.js";
import AlertStrip from "../dashboard/AlertStrip.js";
import ServiceNotice from "../dashboard/ServiceNotice";
import DailyBriefCard from "../dashboard/DailyBriefCard.js";
import BadgeStrip from "../dashboard/BadgeStrip.js";
import DeferredTrialCallout from "../dashboard/DeferredTrialCallout.js";
import TrialClaimedPopup from "../dashboard/TrialClaimedPopup.js";
import DashboardOverview from "../dashboard/DashboardOverview.js";
import DashboardProPaywall from "../dashboard/DashboardProPaywall.js";
import FreedomScoreCard from "../dashboard/FreedomScoreCard.js";
import { computeFreedomScore } from "../dashboard/freedomScore.js";
import {
  FREEDOM_SCORE_THRESHOLDS,
  getBalanceColor,
  getFreedomScorePresentation,
} from "../dashboard/financialPresentation.js";
import {
  MAX_MONEY_JOURNEY_AUDITS,
  MIN_MONEY_JOURNEY_AUDITS,
  buildDemoJourneyTrend,
  buildMoneySnapshotTrend,
  getAdaptiveScoreScale,
  getTrendDelta,
  getTrendInvestmentTotal,
  isRealMoneyJourneyAudit,
  parseTrendCurrency,
  type MoneySnapshotTrendPoint,
} from "../dashboard/moneySnapshotTrend.js";
import { DynamicFitText } from "../components/DynamicFitText.js";
import { BackupNudgeCard, DashboardTopChrome } from "../dashboard/DashboardTopChrome.js";
import EmptyDashboard from "../dashboard/EmptyDashboard.js";
import { deriveEmptyDashboardSetupState, type EmptyDashboardIntentStep } from "../dashboard/emptyDashboardModel.js";
import { orderDashboardSections } from "../dashboard/intentOrdering.js";
import InsightsBoardCard from "../dashboard/InsightsBoardCard.js";
import {
  buildDashboardNextAction,
  hasUsefulDashboardNextAction,
  splitDashboardSentences,
} from "../dashboard/model.js";
import SafetySnapshotCard from "../dashboard/SafetySnapshotCard.js";
import SetupChecklistCard, { type DashboardSetupStep } from "../dashboard/SetupChecklistCard.js";
import { useDashboardChrome } from "../dashboard/useDashboardChrome.js";
import useDashboardData from "../dashboard/useDashboardData.js";
import YourPlanCard from "../dashboard/YourPlanCard.js";
import { isDemoAuditRecord } from "../demoReset.js";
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
import { maskCurrencyText, usePrivacyMode } from "../privacyDisplay.js";
import PotentialOpportunitiesSurface from "../potentialOpportunities/PotentialOpportunitiesSurface.js";
import type { PotentialOpportunityItem } from "../potentialOpportunities/model.js";
import { buildPotentialOpportunityDestination } from "../potentialOpportunities/navigation.js";
import { usePotentialOpportunities } from "../potentialOpportunities/usePotentialOpportunities.js";
import ValueProofCard from "../valueProof/ValueProofCard.js";
import { qualifiesFoundMoneyProof } from "../valueProof/qualification.js";
import { useValueProof } from "../valueProof/useValueProof.js";
import { fmt } from "../utils.js";
import "./DashboardTab.css";

import type { AuditRecord, CatalystCashConfig, HealthScore, StructuredNextAction } from "../../types/index.js";
import type { WeeklyChallengesProps } from "./WeeklyChallenges.js";

const LazyWeeklyChallenges = lazy(() => import("./WeeklyChallenges.js"));
const LazyConfetti = lazy(() => import("react-confetti"));

interface DashboardSectionProps {
  children: ReactNode;
  marginTop?: number;
}

const DASHBOARD_SECTION_LABELS: Record<string, string> = {
  yourPlan: "Your Plan",
  achievements: "Progress",
  valueProof: "Verified Wins",
  opportunities: "Opportunities",
  setupChecklist: "Setup",
  safety: "Today",
  dailyBrief: "This Week",
  weeklyFocus: "Focus",
  overview: "Accounts",
  freedomScore: "Financial Health",
  alerts: "Signals",
  insights: "Latest Audit",
  backupNudge: "Protection",
};

const HIDDEN_DASHBOARD_SECTION_LABELS = new Set([
  "alerts",
  "dailyBrief",
  "weeklyFocus",
  "overview",
  "yourPlan",
  "freedomScore",
  "achievements",
]);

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
  <div style={{ marginTop, marginBottom: 0 }}>
    <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
      {children}
    </div>
  </div>
);

const DashboardContentSection = ({ id, children }: { id: string; children: ReactNode }) => {
  const label = DASHBOARD_SECTION_LABELS[id] || "Overview";
  const showVisibleLabel = !HIDDEN_DASHBOARD_SECTION_LABELS.has(id);
  return (
    <section data-dashboard-section={id} aria-label={label} style={{ marginTop: 26 }}>
      {showVisibleLabel ? (
        <div
          style={{
            margin: "0 2px 10px",
            color: T.text.muted,
            fontSize: 9.5,
            fontWeight: 850,
            fontFamily: T.font.mono,
            letterSpacing: "0.035em",
          }}
        >
          {label}
        </div>
      ) : null}
      {children}
    </section>
  );
};

function buildFreedomVerdict(label?: string | null, score?: number | null) {
  const scoreStatus = typeof score === "number" ? getFreedomScorePresentation(score) : null;
  const cleanLabel = label || scoreStatus?.label || "Learning";
  const detail = scoreStatus?.shortDescription || "profile still forming";
  return `${cleanLabel}: ${detail}`;
}

function getCapitalPositionColor(value: number | null, scoreColor: string) {
  if (value == null) return scoreColor;
  return getBalanceColor(value, T.text.primary);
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

function getAuditOrdinal(point: MoneySnapshotTrendPoint | null | undefined, fallback: number) {
  const match = String(point?.label || "").match(/^A(\d+)$/i);
  return match ? Number(match[1]) : fallback;
}

function getAuditDayKey(time: number) {
  if (!Number.isFinite(time) || time <= 0) return "unknown";
  const date = new Date(time);
  return `${date.getFullYear()}-${date.getMonth()}-${date.getDate()}`;
}

function formatAuditPointTime(time: number, includeTime: boolean) {
  if (!Number.isFinite(time) || time <= 0) return "Date Unavailable";
  return new Intl.DateTimeFormat(undefined, {
    month: "short",
    day: "numeric",
    year: "numeric",
    ...(includeTime ? { hour: "numeric", minute: "2-digit" } : {}),
  }).format(new Date(time));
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
  const defaultSelectedIndex = points.findIndex((point) => point.isCurrent);
  const [selectedPointIndex, setSelectedPointIndex] = useState(
    defaultSelectedIndex >= 0 ? defaultSelectedIndex : Math.max(0, points.length - 1)
  );
  const activePointerId = useRef<number | null>(null);
  useEffect(() => {
    const nextCurrentIndex = points.findIndex((point) => point.isCurrent);
    setSelectedPointIndex(nextCurrentIndex >= 0 ? nextCurrentIndex : Math.max(0, points.length - 1));
  }, [points]);

  const scoreValues = points.map((point) => point.score).filter((value): value is number => typeof value === "number");
  const observedScorePoints = points.filter(
    (point): point is MoneySnapshotTrendPoint & { score: number } => !point.isFuture && typeof point.score === "number"
  );
  const observedAuditCount = observedScorePoints.length;
  const showChart = observedAuditCount >= MIN_MONEY_JOURNEY_AUDITS;

  const width = 320;
  const height = 90;
  const padX = 12;
  const padY = 12;
  const step = (width - padX * 2) / Math.max(1, points.length - 1);
  const scoreScale = getAdaptiveScoreScale(scoreValues);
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
        return { coordinates: `${x.toFixed(1)},${y.toFixed(1)}`, sourceIndex: index };
      })
      .filter((point): point is { coordinates: string; sourceIndex: number } => Boolean(point));
  };
  const scoreLine = buildLine("score", scoreScale);
  const renderDots = (
    linePoints: Array<{ coordinates: string; sourceIndex: number }>,
    color: string
  ) => linePoints.map(({ coordinates, sourceIndex }) => {
    const [cx, cy] = coordinates.split(",").map(Number);
    const sourcePoint = points[sourceIndex];
    const isCurrent = Boolean(sourcePoint?.isCurrent) || (!points.some((candidate) => candidate.isCurrent) && sourceIndex === points.length - 1);
    const isSelected = sourceIndex === selectedPointIndex;
    const isFuture = Boolean(sourcePoint?.isFuture);
    const sourceColor = privacyMode || sourcePoint?.score == null
      ? color
      : getFreedomScorePresentation(sourcePoint.score).color;
    return (
      <g key={`${coordinates}-${sourceIndex}`} opacity={isFuture ? 0.42 : 1} data-audit-point={sourceIndex}>
        <circle
          cx={cx}
          cy={cy}
          r={isSelected ? 4.8 : isCurrent ? 3.7 : 2.4}
          fill={isSelected || isCurrent ? sourceColor : T.bg.card}
          stroke={sourceColor}
          strokeWidth={isSelected ? 2.5 : isCurrent ? 2 : 1.35}
        />
        {isSelected ? (
          <circle cx={cx} cy={cy} r="8.5" fill="none" stroke={sourceColor} strokeWidth="1" opacity="0.34" />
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
  const startingScore = observedScorePoints[0]?.score ?? currentScore;
  const totalObservedDelta = currentScore - startingScore;
  const currentScoreDelta = currentPoint?.score != null && previousPoint?.score != null ? currentPoint.score - previousPoint.score : scoreDelta;
  const auditsNeeded = Math.max(0, MIN_MONEY_JOURNEY_AUDITS - observedAuditCount);
  const selectedPoint = points[selectedPointIndex] || currentPoint;
  const selectedPreviousPoint = points
    .slice(0, selectedPointIndex)
    .reverse()
    .find((point) => !point.isFuture && typeof point.score === "number") || null;
  const selectedScoreDelta = selectedPoint?.score != null && selectedPreviousPoint?.score != null
    ? selectedPoint.score - selectedPreviousPoint.score
    : null;
  const selectedDayKey = selectedPoint ? getAuditDayKey(selectedPoint.time) : "unknown";
  const includeSelectedTime = selectedDayKey !== "unknown" && points.some(
    (point, index) => index !== selectedPointIndex && getAuditDayKey(point.time) === selectedDayKey
  );
  const selectedAuditOrdinal = getAuditOrdinal(selectedPoint, selectedPointIndex + 1);
  const lastAuditOrdinal = getAuditOrdinal(points[points.length - 1], points.length);
  const auditRangeLabel = observedAuditCount >= MAX_MONEY_JOURNEY_AUDITS
    ? `Last ${MAX_MONEY_JOURNEY_AUDITS} of ${lastAuditOrdinal} Audits`
    : `${observedAuditCount} Audits`;
  const selectedDateLabel = selectedPoint ? formatAuditPointTime(selectedPoint.time, includeSelectedTime) : "Date Unavailable";
  const selectedPointColor = privacyMode || selectedPoint?.score == null
    ? displayJourneyColor
    : getFreedomScorePresentation(selectedPoint.score).color;
  const visibleLabelIndices = new Set<number>([0, Math.max(0, points.length - 1), selectedPointIndex]);
  const labelInterval = Math.max(1, Math.ceil(Math.max(1, points.length - 1) / 4));
  for (let index = 0; index < points.length; index += labelInterval) visibleLabelIndices.add(index);
  const selectPointFromClientX = (clientX: number, target: SVGSVGElement) => {
    const bounds = target.getBoundingClientRect();
    if (bounds.width <= 0 || points.length === 0) return;
    const viewBoxX = ((clientX - bounds.left) / bounds.width) * width;
    const nextIndex = Math.round((viewBoxX - padX) / Math.max(1, step));
    setSelectedPointIndex(Math.max(0, Math.min(points.length - 1, nextIndex)));
  };
  const handlePointerDown = (event: ReactPointerEvent<SVGSVGElement>) => {
    activePointerId.current = event.pointerId;
    event.currentTarget.setPointerCapture?.(event.pointerId);
    selectPointFromClientX(event.clientX, event.currentTarget);
  };
  const handlePointerMove = (event: ReactPointerEvent<SVGSVGElement>) => {
    if (activePointerId.current !== event.pointerId) return;
    selectPointFromClientX(event.clientX, event.currentTarget);
  };
  const handlePointerEnd = (event: ReactPointerEvent<SVGSVGElement>) => {
    if (activePointerId.current !== event.pointerId) return;
    activePointerId.current = null;
    event.currentTarget.releasePointerCapture?.(event.pointerId);
  };
  const handleChartKeyDown = (event: ReactKeyboardEvent<SVGSVGElement>) => {
    const keyMovement = event.key === "ArrowLeft" ? -1 : event.key === "ArrowRight" ? 1 : 0;
    if (keyMovement !== 0) {
      event.preventDefault();
      setSelectedPointIndex((current) => Math.max(0, Math.min(points.length - 1, current + keyMovement)));
      return;
    }
    if (event.key === "Home" || event.key === "End") {
      event.preventDefault();
      setSelectedPointIndex(event.key === "Home" ? 0 : Math.max(0, points.length - 1));
    }
  };
  const metric = (label: string, value: number | null | undefined, color: string) => (
    <span style={{ display: "inline-flex", alignItems: "baseline", gap: 5, whiteSpace: "nowrap" }}>
      <span style={{ color: T.text.dim }}>{label}</span>
      <span style={{ color: privacyMode ? T.text.dim : color }}>{privacyMode ? maskCurrencyText(fmt(value || 0)) : fmt(value || 0)}</span>
    </span>
  );
  const lineColor = displayJourneyColor;
  const visibleLinePoints = scoreLine.filter(({ sourceIndex }) => !points[sourceIndex]?.isFuture);
  const currentIndex = Math.max(0, points.findIndex((point) => point.isCurrent));
  const futureLinePoints = scoreLine.filter(({ sourceIndex }) => sourceIndex >= currentIndex && (points[sourceIndex]?.isFuture || points[sourceIndex]?.isCurrent));
  const selectedX = padX + selectedPointIndex * step;

  return (
    <div
      aria-label="Audit-to-audit progress through debt payoff, cash buffer, investing, and Freedom Score"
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
          <span style={{ fontSize: 9, fontWeight: 850, color: T.text.dim, fontFamily: T.font.mono, letterSpacing: 0 }}>
            Freedom Score History
          </span>
          <span style={{ fontSize: 8.5, fontWeight: 800, color: T.text.dim, fontFamily: T.font.mono, letterSpacing: 0 }}>
            {auditRangeLabel} · Tap or Drag to Explore
          </span>
        </span>
        <div style={{ display: "flex", alignItems: "baseline", justifyContent: "flex-end", gap: "6px 10px", flexWrap: "wrap" }}>
          {showChart && (
            <span style={{ display: "inline-flex", alignItems: "center", gap: 5, fontSize: 9, color: displayJourneyColor, fontFamily: T.font.mono, fontWeight: 850, whiteSpace: "nowrap" }}>
              <span aria-hidden="true" style={{ width: 14, height: 2, borderRadius: 2, background: displayJourneyColor }} />
              Start {Math.round(startingScore)} · Now {Math.round(currentScore)} · {formatScoreDelta(totalObservedDelta)} total
            </span>
          )}
        </div>
      </div>
      {showChart ? (
        <svg
          width="100%"
          height={height}
          viewBox={`0 0 ${width} ${height}`}
          role="slider"
          aria-label="Freedom Score by audit"
          aria-valuemin={getAuditOrdinal(points[0], 1)}
          aria-valuemax={lastAuditOrdinal}
          aria-valuenow={selectedAuditOrdinal}
          aria-valuetext={`Audit ${selectedAuditOrdinal}, ${selectedDateLabel}, Freedom Score ${Math.round(selectedPoint?.score ?? 0)}`}
          tabIndex={0}
          onKeyDown={handleChartKeyDown}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerEnd}
          onPointerCancel={handlePointerEnd}
          preserveAspectRatio="none"
          data-score-scale={`${scoreScale.min.toFixed(1)}-${scoreScale.max.toFixed(1)}`}
          data-selected-audit-index={selectedPointIndex}
          style={{ display: "block", overflow: "visible", cursor: "crosshair", touchAction: "pan-y", outline: "none" }}
        >
          <title>{`Freedom Score history across ${observedAuditCount} audits. Select a point for its exact values.`}</title>
          <line x1={padX} y1={height - 28} x2={width - padX} y2={height - 28} stroke={T.border.subtle} strokeWidth="1" opacity="0.54" />
          <line x1={padX} y1={padY} x2={width - padX} y2={padY} stroke={T.border.subtle} strokeWidth="1" opacity="0.38" />
          <text x={padX} y={padY + 8} textAnchor="start" fill={T.text.dim} fontSize="6.5" fontWeight="800" fontFamily={T.font.mono} opacity="0.72">
            {Math.round(scoreScale.max)}
          </text>
          <text x={padX} y={height - 31} textAnchor="start" fill={T.text.dim} fontSize="6.5" fontWeight="800" fontFamily={T.font.mono} opacity="0.72">
            {Math.round(scoreScale.min)}
          </text>
          {scoreScale.min <= FREEDOM_SCORE_THRESHOLDS.strong && scoreScale.max >= FREEDOM_SCORE_THRESHOLDS.strong ? (
            <line x1={padX} y1={yForValue(FREEDOM_SCORE_THRESHOLDS.strong, scoreScale)} x2={width - padX} y2={yForValue(FREEDOM_SCORE_THRESHOLDS.strong, scoreScale)} stroke={getFreedomScorePresentation(FREEDOM_SCORE_THRESHOLDS.strong).color} strokeWidth="1" strokeDasharray="3 5" opacity="0.22" />
          ) : null}
          {scoreScale.min <= FREEDOM_SCORE_THRESHOLDS.steady && scoreScale.max >= FREEDOM_SCORE_THRESHOLDS.steady ? (
            <line x1={padX} y1={yForValue(FREEDOM_SCORE_THRESHOLDS.steady, scoreScale)} x2={width - padX} y2={yForValue(FREEDOM_SCORE_THRESHOLDS.steady, scoreScale)} stroke={getFreedomScorePresentation(FREEDOM_SCORE_THRESHOLDS.steady).color} strokeWidth="1" strokeDasharray="3 5" opacity="0.2" />
          ) : null}
          <line x1={selectedX} y1={padY} x2={selectedX} y2={height - 28} stroke={selectedPointColor} strokeWidth="1" strokeDasharray="2 3" opacity="0.38" />
          {visibleLinePoints.length > 1 && <polyline points={visibleLinePoints.map(({ coordinates }) => coordinates).join(" ")} fill="none" stroke={lineColor} strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" />}
          {futureLinePoints.length > 1 && <polyline points={futureLinePoints.map(({ coordinates }) => coordinates).join(" ")} fill="none" stroke={lineColor} strokeWidth="2.25" strokeLinecap="round" strokeLinejoin="round" strokeDasharray="5 6" opacity="0.45" />}
          {renderDots(scoreLine, lineColor)}
          {points.map((point, index) => {
            if (!visibleLabelIndices.has(index)) return null;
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
      {showChart && selectedPoint ? (
        <div style={{ display: "grid", gap: 5, fontSize: 9, lineHeight: 1.35, fontWeight: 850, fontFamily: T.font.mono }} aria-live="polite">
          <div style={{ display: "flex", alignItems: "baseline", justifyContent: "space-between", gap: "5px 12px", flexWrap: "wrap" }}>
            <span style={{ color: displayJourneyColor }}>Audit {selectedAuditOrdinal} of {lastAuditOrdinal} · {selectedDateLabel}</span>
            <span style={{ color: T.text.secondary }}>
              Score {Math.round(selectedPoint.score ?? 0)}
              {selectedScoreDelta != null ? ` · ${formatScoreDelta(selectedScoreDelta)} vs. Prior` : " · Baseline"}
            </span>
          </div>
          <span style={{ display: "inline-flex", alignItems: "center", gap: "7px 12px", flexWrap: "wrap" }}>
            {metric("Debt", selectedPoint.debt, T.status.red)}
            {metric("Buffer", selectedPoint.reserves, T.status.amber)}
            {metric("Investing", selectedPoint.investments, T.status.green)}
          </span>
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
  const { cards, setCards, bankAccounts, setBankAccounts, renewals, cardCatalog, badges: unlockedBadges, isPortfolioReady } = usePortfolio();
  const { navTo, navState, clearNavState, setSetupReturnTab, setResultsBackTarget } = useNavigation();
  const { appPasscode } = useSecurity();
  const privacyMode = usePrivacyMode();
  const valueProof = useValueProof();
  const showQualifiedValueProof = qualifiesFoundMoneyProof(valueProof, getPaywallConfig().proofThresholds);
  const potentialOpportunities = usePotentialOpportunities({ isPro: proEnabled });
  const [showPaywall, setShowPaywall] = useState(false);
  const [nextActionExpanded, setNextActionExpanded] = useState(false);
  const [highlightedDashboardTarget, setHighlightedDashboardTarget] = useState<string | null>(null);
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

  useEffect(() => {
    const requestedTarget = String((navState as { dashboardHighlight?: unknown } | null)?.dashboardHighlight || "").trim();
    if (!requestedTarget) return undefined;
    if (requestedTarget !== "value-proof") {
      clearNavState();
      return undefined;
    }
    setHighlightedDashboardTarget(requestedTarget);
    clearNavState();
    const frame = window.requestAnimationFrame(() => {
      document.querySelector('[data-dashboard-highlight="value-proof"]')?.scrollIntoView({ behavior: "smooth", block: "center" });
    });
    return () => window.cancelAnimationFrame(frame);
  }, [clearNavState, navState]);

  useEffect(() => {
    if (!highlightedDashboardTarget) return undefined;
    const timer = window.setTimeout(() => setHighlightedDashboardTarget(null), 2400);
    return () => window.clearTimeout(timer);
  }, [highlightedDashboardTarget]);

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

  // ── Setup Checklist ──
  const {
    hasIncome,
    hasWeeklySpendingLimit,
    hasEmergencyFloor,
    hasTrackedCards,
    hasRenewals,
    accuracyComplete,
    intentChecklistSteps,
  } = deriveEmptyDashboardSetupState({
    cards,
    bankAccounts,
    renewals,
    plaidInvestments: typedFinancialConfig?.plaidInvestments,
    financialConfig: typedFinancialConfig,
  });
  const [accuracySuggestionsVisible, setAccuracySuggestionsVisible] = useState(true);
  const onIntentChecklistAction = (step: EmptyDashboardIntentStep) => {
    if (step.settingsHighlight) {
      onGoSettings(step.settingsHighlight);
      return;
    }
    switch (step.doneWhen) {
      case "cards":
      case "debts":
      case "wealth":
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
      title: "Set Checking Floor",
      desc: "Protect a minimum checking balance before extra debt payments or investing.",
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
      goalSpecific: true,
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
    !accuracyComplete &&
    accuracySuggestionsVisible;
  const scoreColor = getFreedomScorePresentation(score).color;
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
  const showNextAction = hasUsefulDashboardNextAction(nextActionBrief);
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
  const freedomScoreColor = latestFreedomScore == null
    ? scoreColor
    : getFreedomScorePresentation(latestFreedomScore).color;
  const capitalPositionColor = getCapitalPositionColor(latestCapitalPosition, freedomScoreColor);
  const moneySnapshotTrend = useMemo(
    () => {
      if (current && !isRealMoneyJourneyAudit(current)) {
        const demoAuditRecords = [...(history || []), current].filter(
          (audit) => isDemoAuditRecord(audit) || Boolean(audit.demoScenarioId)
        );
        if (demoAuditRecords.length >= MIN_MONEY_JOURNEY_AUDITS) {
          const trendRecords = demoAuditRecords.map((audit) => ({
            ...audit,
            freedomScore:
              typeof audit?.parsed?.healthScore?.score === "number"
                ? audit.parsed.healthScore.score
                : null,
          }));
          return buildMoneySnapshotTrend(trendRecords, { capital: latestCapitalPosition, score: latestFreedomScore });
        }
        const demoStage = (financialConfig as CatalystCashConfig & { _demoStage?: string })?._demoStage;
        return buildDemoJourneyTrend(current.demoScenarioId || demoStage || null, latestFreedomScore);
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
  const nextActionHeadline = nextActionBrief?.headline || "";
  const nextActionDetail = nextActionBrief?.detail || "";
  const nextActionAmount = nextActionBrief?.amount || null;
  const nextActionAmountLabel = nextActionLabel === "Protect Cash"
    ? "Keep Reserved"
    : nextActionLabel === "Route Now"
      ? "Move"
      : nextActionLabel === "Pause Move"
        ? "Hold"
        : "Amount";
  const showNextActionDetail =
    Boolean(nextActionDetail) &&
    nextActionDetail.trim() !== nextActionBrief?.amountMatch &&
    nextActionDetail.trim() !== nextActionHeadline.trim();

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
    (item: PotentialOpportunityItem) => {
      haptic.light();
      const destination = buildPotentialOpportunityDestination(item);
      if (destination.kind === "paywall") {
        setShowPaywall(true);
        return;
      }
      navTo(destination.tab, destination.viewState);
    },
    [navTo]
  );

  const showPotentialOpportunities =
    !potentialOpportunities.loading &&
    !potentialOpportunities.excludedDemo &&
    (
      potentialOpportunities.items.length > 0 ||
      potentialOpportunities.dismissedItems.length > 0 ||
      potentialOpportunities.notRelevantItems.length > 0 ||
      Boolean(potentialOpportunities.recentlySnoozedItem) ||
      Boolean(potentialOpportunities.recentlyNotRelevantItem) ||
      potentialOpportunities.unavailable ||
      Boolean(potentialOpportunities.preferenceError) ||
      Boolean(potentialOpportunities.sourceError)
    );
  const demoExperience = current as (AuditRecord & {
    demoAchievements?: Record<string, number>;
    demoWeeklyChallenge?: WeeklyChallengesProps["demoState"];
  }) | null;
  const displayedBadges = demoExperience?.demoAchievements || unlockedBadges;
  const showAchievements = Boolean(current || Object.keys(displayedBadges).length > 0);
  const showWeeklyFocus = Boolean(current);
  const dashboardSections = orderDashboardSections(
    [
      {
        id: "yourPlan",
        content: <YourPlanCard />,
      },
      {
        id: "achievements",
        content: showAchievements ? (
          <DashboardSection marginTop={4}>
            <div
              data-home-progress-panel="true"
              style={{
                padding: 0,
                borderRadius: 0,
                border: "none",
                background: "transparent",
                boxShadow: "none",
              }}
            >
              <BadgeStrip badges={displayedBadges} />
            </div>
          </DashboardSection>
        ) : null,
      },
      {
        id: "weeklyFocus",
        content: showWeeklyFocus ? (
          <DashboardSection marginTop={4}>
            <Suspense fallback={null}>
              <LazyWeeklyChallenges demoState={demoExperience?.demoWeeklyChallenge || null} />
            </Suspense>
          </DashboardSection>
        ) : null,
      },
      {
        id: "valueProof",
        content: showQualifiedValueProof ? (
          <DashboardSection marginTop={4}>
            <div
              data-dashboard-highlight="value-proof"
              style={{
                borderRadius: T.radius.lg,
                boxShadow: highlightedDashboardTarget === "value-proof" ? `0 0 0 2px ${T.accent.primarySoft}, 0 0 32px ${T.accent.primaryDim}` : "none",
                transition: "box-shadow 220ms ease",
              }}
            >
              <ValueProofCard valueProof={valueProof} privacyMode={privacyMode} />
            </div>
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
              notRelevantItems={potentialOpportunities.notRelevantItems}
              recentlySnoozedItem={potentialOpportunities.recentlySnoozedItem}
              recentlyNotRelevantItem={potentialOpportunities.recentlyNotRelevantItem}
              loading={potentialOpportunities.loading}
              excludedDemo={potentialOpportunities.excludedDemo}
              privacyMode={privacyMode}
              tier={proEnabled ? "pro" : "free"}
              hasRealizedProof={showQualifiedValueProof}
              sourceTypes={potentialOpportunities.sourceTypes}
              sourceCountBucket={potentialOpportunities.sourceCountBucket}
              onAction={handlePotentialOpportunityAction}
              onDismiss={(item) => void potentialOpportunities.dismissOpportunity(item)}
              onNotRelevant={(item) => void potentialOpportunities.markNotRelevantOpportunity(item)}
              onUndoSnooze={potentialOpportunities.restoreDismissedOpportunity}
              onRestoreSnoozed={potentialOpportunities.restoreDismissedOpportunity}
              onRestoreAllSnoozed={potentialOpportunities.restoreDismissedOpportunities}
              onRestoreNotRelevant={potentialOpportunities.restoreNotRelevantOpportunity}
              onRestoreAllNotRelevant={potentialOpportunities.restoreNotRelevantOpportunities}
              onUndoNotRelevant={potentialOpportunities.restoreNotRelevantOpportunity}
              onRestoredOpportunityConsumed={potentialOpportunities.consumeRestoredOpportunityPin}
              unavailable={potentialOpportunities.unavailable}
              preferenceError={potentialOpportunities.preferenceError}
              onRetryPreferences={potentialOpportunities.retryPreferences}
              onResetPreferences={potentialOpportunities.resetPreferences}
              sourceError={potentialOpportunities.sourceError}
              onRetrySources={potentialOpportunities.retrySources}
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
              isSmallPhone={isSmallPhone}
              onVisibilityChange={setAccuracySuggestionsVisible}
            />
          </DashboardSection>
        ) : null,
      },
      {
        id: "safety",
        content: p ? (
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
        ) : null,
      },
      {
        id: "dailyBrief",
        content: p ? (
          <DailyBriefCard
            visible={Boolean(p)}
            dailyBrief={dailyBrief}
            safetyColor={safetyColor}
            isSmallPhone={isSmallPhone}
            isCompactWidth={isCompactWidth}
            privacyMode={privacyMode}
          />
        ) : null,
      },
      {
        id: "overview",
        content: (
          <DashboardOverview
            isCompactWidth={isCompactWidth}
            privacyMode={privacyMode}
            spendableCash={portfolioMetrics?.spendableCash ?? 0}
            ccDebt={portfolioMetrics?.ccDebt ?? 0}
            fireProjection={fireProjection}
            canSync={canSyncPlaid}
            syncing={syncing}
            syncState={syncState}
            proEnabled={proEnabled}
            isDemo={Boolean(current?.isTest || current?.isDemoHistory || current?.demoScenarioId)}
            onSync={() => {
              haptic.medium();
              handleSyncBalances();
            }}
            onViewTransactions={handleViewTransactionsClick}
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
      { id: "alerts", content: alerts.length > 0 ? <AlertStrip alerts={alerts} /> : null },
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
      <div className="page-body" style={{ display: "flex", flexDirection: "column", alignItems: "center", width: "100%" }}>
        <div style={{ width: "100%", maxWidth: 768, display: "flex", flexDirection: "column" }}>
          <DeferredTrialCallout onOpenPro={() => setShowPaywall(true)} />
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
          <ServiceNotice />

          <EmptyDashboard
            {...(onRestore ? { onRestore } : {})}
            onDemoAudit={onDemoAudit || (() => undefined)}
            privacyMode={privacyMode}
            valueProof={valueProof}
            potentialOpportunities={potentialOpportunities}
            proEnabled={proEnabled}
            hasRealizedProof={showQualifiedValueProof}
            onPotentialOpportunityAction={handlePotentialOpportunityAction}
            backupReminder={showBackupNudge ? (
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
            ) : null}
          />

          <TrialClaimedPopup />
          {showPaywall ? <DashboardProPaywall onClose={() => setShowPaywall(false)} /> : null}
        </div>
      </div>
    );
  }


  return (
    <div className="page-body" style={{ display: "flex", flexDirection: "column", alignItems: "center", width: "100%" }}>
      <div style={{ width: "100%", maxWidth: 768, display: "flex", flexDirection: "column" }}>
      <DeferredTrialCallout onOpenPro={() => setShowPaywall(true)} />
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
      <ServiceNotice />

      <TrialClaimedPopup />

      {/* ═══ COMMAND CENTER ═══ */}
      <>
           {/* Pro Upgrade Banner, placed after the hero so data leads */}
           {showPaywall && (
             <DashboardProPaywall onClose={() => setShowPaywall(false)} />
           )}

           <section
             aria-labelledby="money-snapshot-capital-position"
             style={{
               display: "grid",
               gap: 12,
               padding: isSmallPhone ? "8px 0 18px" : "10px 0 20px",
               marginBottom: 20,
             }}
           >
             <div style={{ fontSize: 10, fontWeight: 850, color: T.text.dim, letterSpacing: 0, marginBottom: 7, fontFamily: T.font.mono }}>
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
                 <span style={{ letterSpacing: 0 }}>Forecast</span>
                 <span style={{ color: privacyMode ? T.text.dim : forecastTone }}>{displayDashboardForecastValue}</span>
                 <span style={{ color: T.text.dim, fontWeight: 800 }}>{dashboardForecastDescriptor}</span>
               </div>
             </div>
             <div style={{ marginTop: isSmallPhone ? 12 : 16, maxWidth: "100%" }}>
               <MoneySnapshotTrendChart points={moneySnapshotTrend} journeyColor={current?.isTest ? freedomScoreColor : capitalTrendColor} privacyMode={privacyMode} />
             </div>
           </section>

           {showNextAction ? (
             <section
               aria-label="Money Snapshot next action"
               style={{
                 display: "grid",
                 gap: 0,
                 padding: isSmallPhone ? "12px 0 12px 14px" : "14px 0 14px 16px",
                 borderLeft: `2px solid ${safetyColor}`,
                 background: "transparent",
                 margin: "4px 0 12px",
               }}
             >
               <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12, flexWrap: "wrap" }}>
                 <div style={{ minWidth: 0, flex: "1 1 220px" }}>
                   <div style={{ fontSize: 9.5, fontWeight: 850, color: safetyColor, fontFamily: T.font.mono, letterSpacing: "0.035em", marginBottom: 5 }}>
                     Next Move · {nextActionLabel}
                   </div>
                   <div style={{ fontSize: isSmallPhone ? 17 : 18, fontWeight: 850, color: T.text.primary, lineHeight: 1.25, letterSpacing: "-0.02em", fontFamily: T.font.display }}>
                     {nextActionHeadline}
                   </div>
                 </div>
                 {nextActionAmount ? (
                   <div style={{ textAlign: "right", flex: "0 0 auto" }}>
                     <div style={{ fontSize: 9, fontWeight: 800, color: T.text.dim, fontFamily: T.font.mono, letterSpacing: "0.03em" }}>
                       {nextActionAmountLabel}
                     </div>
                     <div style={{ fontSize: 13, fontWeight: 850, color: safetyColor, fontFamily: T.font.mono, marginTop: 2 }}>
                       {nextActionAmount}
                     </div>
                   </div>
                 ) : null}
               </div>
               {showNextActionDetail && nextActionExpanded ? (
                 <div style={{ fontSize: 11.5, color: T.text.secondary, lineHeight: 1.5, marginTop: 9, maxWidth: 680 }}>
                   {nextActionDetail}
                 </div>
               ) : null}
               {showNextActionDetail ? (
                 <button
                   type="button"
                   aria-expanded={nextActionExpanded}
                   onClick={() => {
                     haptic.selection();
                     setNextActionExpanded((currentValue) => !currentValue);
                   }}
                   style={{
                     width: "fit-content",
                     minHeight: 36,
                     marginTop: 4,
                     padding: 0,
                     border: "none",
                     background: "transparent",
                     color: T.text.secondary,
                     fontSize: 10.5,
                     fontWeight: 800,
                   }}
                 >
                   {nextActionExpanded ? "Hide reason" : "See why"}
                 </button>
               ) : null}
             </section>
           ) : null}

           {dashboardSections.map(({ id, content }) => (
             content ? <DashboardContentSection key={id} id={id}>{content}</DashboardContentSection> : null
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
