import { lazy, memo, Suspense, useCallback, useState, type ReactNode } from "react";

import { performCloudBackup } from "../backup.js";
import { uploadToICloud } from "../cloudSync.js";
import AlertStrip from "../dashboard/AlertStrip.js";
import DailyBriefCard from "../dashboard/DailyBriefCard.js";
import DashboardOverview from "../dashboard/DashboardOverview.js";
import FreedomScoreCard from "../dashboard/FreedomScoreCard.js";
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
  return `${cleanLabel} — ${detail}`;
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
  const { current } = useAudit();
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
  const scoreColor = score >= 80 ? T.status.green : score >= 60 ? T.status.amber : T.status.red;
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
               padding: isSmallPhone ? "8px 0 18px" : "10px 0 20px",
               borderBottom: `1px solid ${T.border.subtle}`,
               marginBottom: 16,
             }}
           >
             <div style={{ fontSize: 10, fontWeight: 850, color: T.text.dim, textTransform: "uppercase", letterSpacing: 0, marginBottom: 7, fontFamily: T.font.mono }}>
               Capital Position
             </div>
             <DynamicFitText
               dataRole="money-snapshot-hero"
               steps={isCompactWidth ? [T.type.heroMd, T.type.heroSm, T.type["3xl"]] : [T.type.heroLg, T.type.heroMd, T.type.heroSm]}
               style={{
                 fontWeight: 950,
                 color: privacyMode ? T.text.dim : T.text.primary,
                 letterSpacing: 0,
                 fontFamily: T.font.display,
               }}
             >
               {displayCapitalPosition}
             </DynamicFitText>
             <div id="money-snapshot-capital-position" style={{ fontSize: 14, color: T.text.secondary, lineHeight: 1.45, marginTop: 8, fontWeight: 650 }}>
               {freedomVerdict}
             </div>
           </section>

           <section
             aria-label="Money Snapshot next action"
             style={{
               padding: "0 0 20px",
               borderBottom: `1px solid ${T.border.subtle}`,
               marginBottom: 16,
             }}
           >
             <div style={{ display: "flex", alignItems: "baseline", gap: 12, marginBottom: 7, flexWrap: "wrap" }}>
               <div style={{ fontSize: 10, fontWeight: 850, color: T.accent.primary, fontFamily: T.font.mono, letterSpacing: "0.07em", textTransform: "uppercase" }}>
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
                 <span style={{ fontSize: 12, fontWeight: 850, color: T.accent.primary, fontFamily: T.font.mono }}>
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
