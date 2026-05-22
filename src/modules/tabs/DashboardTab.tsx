import { lazy, memo, Suspense, useCallback, useMemo, useState, type ReactNode } from "react";

import { performCloudBackup } from "../backup.js";
import { uploadToICloud } from "../cloudSync.js";
import AlertStrip from "../dashboard/AlertStrip.js";
import DailyBriefCard from "../dashboard/DailyBriefCard.js";
import DashboardOverview from "../dashboard/DashboardOverview.js";
import FreedomScoreCard from "../dashboard/FreedomScoreCard.js";
import { computeFreedomScore } from "../dashboard/freedomScore.js";
import { DynamicFitText } from "../components/DynamicFitText.js";
import { BackupNudgeCard, DashboardTopChrome } from "../dashboard/DashboardTopChrome.js";
import EmptyDashboard from "../dashboard/EmptyDashboard.js";
import { deriveEmptyDashboardSetupState } from "../dashboard/emptyDashboardModel.js";
import InsightsBoardCard from "../dashboard/InsightsBoardCard.js";
import {
  buildDashboardNextAction,
  splitDashboardSentences,
} from "../dashboard/model.js";
import SafetySnapshotCard from "../dashboard/SafetySnapshotCard.js";
import SetupChecklistCard, { type DashboardSetupStep } from "../dashboard/SetupChecklistCard.js";
import { useDashboardChrome } from "../dashboard/useDashboardChrome.js";
import useDashboardData from "../dashboard/useDashboardData.js";
import { T } from "../constants.js";
import { useAudit } from "../contexts/AuditContext.js";
import { useNavigation } from "../contexts/NavigationContext.js";
import { usePortfolio } from "../contexts/PortfolioContext.js";
import { useSecurity } from "../contexts/SecurityContext.js";
import { useSettings } from "../contexts/SettingsContext.js";
import { haptic } from "../haptics.js";
import {
  AlertTriangle,
  Building2,
  CalendarClock,
  Settings,
  Shield,
} from "../icons";
import { usePlaidSync } from "../usePlaidSync.js";
import { maskCurrencyText, usePrivacyMode } from "../privacyDisplay.js";
import { fmt } from "../utils.js";
import { SECTION_TONES, sectionOpenStyle } from "../sectionFrame.js";
import "./DashboardTab.css";

import type { CatalystCashConfig, HealthScore, StructuredNextAction } from "../../types/index.js";

const LazyProPaywall = lazy(() => import("./ProPaywall.js"));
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

interface MoneySnapshotTrendPoint {
  time: number;
  capital: number | null;
  score: number | null;
}

function buildMoneySnapshotTrend(
  audits: Array<{
    date?: string | null;
    ts?: string | number | null;
    freedomScore?: number | null;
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
    byKey.set(String(audit.ts || audit.date || index), { capital, score, time });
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

function getTrendDelta(values: number[]) {
  if (values.length < 2) return 0;
  return (values[values.length - 1] ?? 0) - (values[0] ?? 0);
}

function getCapitalTrendScale(values: number[]) {
  const finite = values.filter(Number.isFinite);
  const rawMin = finite.length ? Math.min(...finite) : 0;
  const rawMax = finite.length ? Math.max(...finite) : 0;
  const maxAbs = Math.max(Math.abs(rawMin), Math.abs(rawMax), 100);
  let min = Math.min(rawMin, 0);
  let max = Math.max(rawMax, 0);
  const range = Math.max(max - min, maxAbs);
  const padding = Math.max(range * 0.08, maxAbs * 0.025, 25);
  min = min < 0 ? min - padding : -padding * 0.5;
  max = max > 0 ? max + padding : padding * 0.5;
  return { min, max };
}

function MoneySnapshotTrendChart({
  points,
  capitalColor,
  scoreColor,
  privacyMode,
}: {
  points: MoneySnapshotTrendPoint[];
  capitalColor: string;
  scoreColor: string;
  privacyMode: boolean;
}) {
  if (points.length < 2) return null;
  const capitalValues = points.map((point) => point.capital).filter((value): value is number => typeof value === "number");
  const scoreValues = points.map((point) => point.score).filter((value): value is number => typeof value === "number");
  const showCapital = capitalValues.length >= 2;
  const showScore = scoreValues.length >= 2;
  if (!showCapital && !showScore) return null;

  const width = 320;
  const height = 82;
  const padX = 12;
  const padY = 12;
  const step = (width - padX * 2) / Math.max(1, points.length - 1);
  const capitalScale = getCapitalTrendScale(capitalValues);
  const scoreScale = { min: 0, max: 100 };
  const yForValue = (value: number, scale: { min: number; max: number }) => {
    const range = Math.max(1, scale.max - scale.min);
    return height - padY - ((value - scale.min) / range) * (height - padY * 2);
  };
  const buildLine = (key: "capital" | "score", scale: { min: number; max: number }) => {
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
  const capitalLine = showCapital ? buildLine("capital", capitalScale) : [];
  const scoreLine = showScore ? buildLine("score", scoreScale) : [];
  const renderDots = (linePoints: string[], color: string) => linePoints.map((point, index) => {
    const [cx, cy] = point.split(",").map(Number);
    const isLast = index === linePoints.length - 1;
    return (
      <circle
        key={`${point}-${index}`}
        cx={cx}
        cy={cy}
        r={isLast ? 3.25 : 2}
        fill={isLast ? color : T.bg.card}
        stroke={color}
        strokeWidth={isLast ? 2 : 1.25}
        opacity={isLast ? 1 : 0.72}
      />
    );
  });
  const displayCapitalColor = privacyMode ? T.text.dim : capitalColor;
  const displayScoreColor = privacyMode ? T.text.dim : scoreColor;
  const latestCapital = capitalValues[capitalValues.length - 1] ?? 0;
  const capitalDelta = getTrendDelta(capitalValues);
  const latestScore = scoreValues[scoreValues.length - 1] ?? 0;
  const scoreDelta = getTrendDelta(scoreValues);
  const formatScoreDelta = (value: number) => `${value >= 0 ? "+" : ""}${Math.round(value)}`;
  const formatCapitalDelta = (value: number) => `${value >= 0 ? "+" : ""}${fmt(value)}`;
  const capitalZeroY = yForValue(0, capitalScale);
  const capitalTrendLabel =
    latestCapital < 0 ? "Below $0"
    : capitalDelta < 0 ? "Above $0, down"
    : "Above $0";
  const scoreTrendLabel =
    latestScore >= 75 ? "Strong"
    : latestScore >= 55 ? "Building"
    : "Needs focus";

  return (
    <div
      aria-label="Recent Money Snapshot trend for capital position and freedom score"
      style={{
        display: "flex",
        flexDirection: "column",
        gap: 7,
        minWidth: 0,
        width: "100%",
        maxWidth: "100%",
        justifySelf: "end",
      }}
    >
      <div style={{ display: "flex", alignItems: "baseline", justifyContent: "space-between", gap: 10, flexWrap: "wrap" }}>
        <span style={{ display: "inline-flex", flexDirection: "column", gap: 2 }}>
          <span style={{ fontSize: 9, fontWeight: 850, color: T.text.dim, fontFamily: T.font.mono, textTransform: "uppercase", letterSpacing: 0 }}>
            Last {points.length} snapshots
          </span>
          <span style={{ fontSize: 8.5, fontWeight: 800, color: T.text.dim, fontFamily: T.font.mono, letterSpacing: 0 }}>
            Capital vs $0 · Freedom 0-100
          </span>
        </span>
        <div style={{ display: "flex", alignItems: "baseline", justifyContent: "flex-end", gap: "6px 10px", flexWrap: "wrap" }}>
          {showCapital && (
            <span style={{ display: "inline-flex", alignItems: "center", gap: 5, fontSize: 9, color: displayCapitalColor, fontFamily: T.font.mono, fontWeight: 850, whiteSpace: "nowrap" }}>
              <span aria-hidden="true" style={{ width: 14, height: 2, borderRadius: 2, background: displayCapitalColor }} />
              Capital {privacyMode ? maskCurrencyText(fmt(latestCapital)) : fmt(latestCapital)} ({privacyMode ? "••" : formatCapitalDelta(capitalDelta)}) · {capitalTrendLabel}
            </span>
          )}
          {showScore && (
            <span style={{ display: "inline-flex", alignItems: "center", gap: 5, fontSize: 9, color: displayScoreColor, fontFamily: T.font.mono, fontWeight: 850, whiteSpace: "nowrap" }}>
              <span aria-hidden="true" style={{ width: 14, height: 2, borderRadius: 2, borderTop: `2px dashed ${displayScoreColor}` }} />
              Freedom {Math.round(latestScore)}/100 ({formatScoreDelta(scoreDelta)}) · {scoreTrendLabel}
            </span>
          )}
        </div>
      </div>
      <svg width="100%" height={height} viewBox={`0 0 ${width} ${height}`} role="img" aria-hidden="true" preserveAspectRatio="none" style={{ display: "block", overflow: "visible" }}>
        <line x1={padX} y1={height - padY} x2={width - padX} y2={height - padY} stroke={T.border.subtle} strokeWidth="1" opacity="0.54" />
        <line x1={padX} y1={padY} x2={width - padX} y2={padY} stroke={T.border.subtle} strokeWidth="1" opacity="0.38" />
        {showCapital ? (
          <line
            x1={padX}
            y1={capitalZeroY}
            x2={width - padX}
            y2={capitalZeroY}
            stroke={displayCapitalColor}
            strokeWidth="1"
            strokeDasharray="2 4"
            opacity="0.34"
          />
        ) : null}
        {showCapital && <polyline points={capitalLine.join(" ")} fill="none" stroke={displayCapitalColor} strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" />}
        {showScore && <polyline points={scoreLine.join(" ")} fill="none" stroke={displayScoreColor} strokeWidth="2.25" strokeLinecap="round" strokeLinejoin="round" strokeDasharray="5 5" />}
        {showCapital ? renderDots(capitalLine, displayCapitalColor) : null}
        {showScore ? renderDots(scoreLine, displayScoreColor) : null}
      </svg>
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
  const { financialConfig, setFinancialConfig, autoBackupInterval, personalRules } = useSettings();
  const { cards, setCards, bankAccounts, setBankAccounts, renewals, cardCatalog, isPortfolioReady } = usePortfolio();
  const { navTo, setSetupReturnTab, setResultsBackTarget } = useNavigation();
  const { appPasscode } = useSecurity();
  const privacyMode = usePrivacyMode();
  const [showPaywall, setShowPaywall] = useState(false);
  const typedFinancialConfig = financialConfig as CatalystCashConfig;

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

  const onGoSettings = () => {
    setSetupReturnTab("dashboard");
    navTo("settings");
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
    completedSteps,
    progressPct,
  } = deriveEmptyDashboardSetupState({
    cards,
    bankAccounts,
    renewals,
    plaidInvestments: typedFinancialConfig?.plaidInvestments,
    financialConfig: typedFinancialConfig,
  });
  const steps: DashboardSetupStep[] = [
    {
      id: "income",
      title: "Connect Income",
      desc: "Add paycheck or income basics.",
      done: hasIncome,
      action: onGoSettings,
      Icon: Building2,
    },
    {
      id: "spending",
      title: "Set Spending Limit",
      desc: "Tell Catalyst your weekly spending target.",
      done: hasWeeklySpendingLimit,
      action: onGoSettings,
      Icon: Settings,
    },
    {
      id: "floor",
      title: "Set Cash Floor",
      desc: "Protect the minimum balance you want to keep.",
      done: hasEmergencyFloor,
      action: onGoSettings,
      Icon: Shield,
    },
    {
      id: "cards",
      title: "Track Credit Cards",
      desc: "Add cards for balances, limits, and rewards.",
      done: hasTrackedCards,
      action: () => { setSetupReturnTab("dashboard"); navTo("portfolio"); },
      Icon: Building2,
    },
    {
      id: "renewals",
      title: "Add Recurring Bills",
      desc: "Track subscriptions, rent, loans, and renewals.",
      done: hasRenewals,
      action: () => { setSetupReturnTab("dashboard"); navTo("cashflow"); },
      Icon: CalendarClock,
    }
  ];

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
  const primaryRiskLabel =
    safetySnapshot.primaryRisk === "floor-gap" ? "Floor coverage needs attention"
    : safetySnapshot.primaryRisk === "pending" ? "Pending charges are driving the pressure"
    : safetySnapshot.primaryRisk === "bills" ? "Upcoming bills are driving the pressure"
    : safetySnapshot.primaryRisk === "card-minimums" ? "Card minimums are driving the pressure"
    : safetySnapshot.primaryRisk === "score" ? "Overall audit health needs attention"
    : "No major near-term issue detected";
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
  const moneySnapshotTrend = useMemo(
    () => {
      const auditRecords = [...(history || []), ...(current ? [current] : [])];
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
          : null;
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
          />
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
                   color: privacyMode ? T.text.dim : freedomScoreColor,
                   letterSpacing: 0,
                   fontFamily: T.font.display,
                 }}
               >
                 {displayCapitalPosition}
               </DynamicFitText>
               <div id="money-snapshot-capital-position" style={{ fontSize: 14, color: T.text.secondary, lineHeight: 1.45, marginTop: 8, fontWeight: 650 }}>
                 {freedomVerdict}
               </div>
             </div>
             <div style={{ marginTop: isSmallPhone ? 12 : 16, maxWidth: "100%" }}>
               <MoneySnapshotTrendChart points={moneySnapshotTrend} capitalColor={capitalTrendColor} scoreColor={freedomScoreColor} privacyMode={privacyMode} />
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

           {/* 📋 SETUP CHECKLIST — keep data quality near the top when incomplete */}
           {completedSteps < steps.length && (
             <DashboardSection marginTop={4}>
               <SetupChecklistCard
                 steps={steps}
                 completedSteps={completedSteps}
                 progressPct={progressPct}
                 isSmallPhone={isSmallPhone}
               />
             </DashboardSection>
           )}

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

           {/* ═══ SIGNAL STRIP — supporting wins/flags after the core safety read ═══ */}
           <DailyBriefCard
             visible={Boolean(p)}
             dailyBrief={dailyBrief}
             safetyColor={safetyColor}
             isSmallPhone={isSmallPhone}
             isCompactWidth={isCompactWidth}
             privacyMode={privacyMode}
           />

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

           <FreedomScoreCard
             data={freedomScore}
             proEnabled={proEnabled}
             onUpgrade={() => setShowPaywall(true)}
           />

           <AlertStrip alerts={alerts} />

           {showInsightsBoard && (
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
           )}

          {showBackupNudge && (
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
          )}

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
