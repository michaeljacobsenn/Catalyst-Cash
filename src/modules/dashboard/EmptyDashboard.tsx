import type { ChangeEvent, ReactNode } from "react";
import { useRef } from "react";
import { getPaywallConfig } from "../appConfig.js";
import { T } from "../constants.js";
import { useNavigation } from "../contexts/NavigationContext.js";
import { usePortfolio } from "../contexts/PortfolioContext.js";
import { useSettings } from "../contexts/SettingsContext.js";
import { formatIsoDateMmDdYyyy } from "../dateDisplay.js";
import { deriveEmptyDashboardSetupState, type EmptyDashboardIntentStep } from "./emptyDashboardModel.js";
import { computeGlanceMetrics } from "./glanceMetrics.js";
import { haptic } from "../haptics.js";
import { Activity, CreditCard, Repeat, Shield, Target, TrendingDown, TrendingUp, Wallet } from "../icons";
import { deferInputNavigation } from "../navigation/deferredNavigation.js";
import PotentialOpportunitiesSurface from "../potentialOpportunities/PotentialOpportunitiesSurface.js";
import type { PotentialOpportunityItem } from "../potentialOpportunities/model.js";
import type { usePotentialOpportunities } from "../potentialOpportunities/usePotentialOpportunities.js";
import { maskCurrencyText, usePrivacyMode } from "../privacyDisplay.js";
import { Label } from "../ui.js";
import ValueProofCard from "../valueProof/ValueProofCard.js";
import { qualifiesFoundMoneyProof } from "../valueProof/qualification.js";
import type { useValueProof } from "../valueProof/useValueProof.js";
import SetupChecklistCard, { type DashboardSetupStep } from "./SetupChecklistCard.js";
import YourPlanCard from "./YourPlanCard.js";

interface EmptyDashboardProps {
  investmentSnapshot?: unknown;
  onRestore?: (file?: File) => void;
  onDemoAudit: () => void;
  privacyMode?: boolean;
  valueProof?: ReturnType<typeof useValueProof>;
  potentialOpportunities?: ReturnType<typeof usePotentialOpportunities>;
  proEnabled?: boolean;
  hasRealizedProof?: boolean;
  onPotentialOpportunityAction?: (item: PotentialOpportunityItem) => void | Promise<void>;
  backupReminder?: ReactNode;
}

export default function EmptyDashboard({
  onRestore,
  onDemoAudit,
  privacyMode: privacyModeProp = false,
  valueProof,
  potentialOpportunities,
  proEnabled = false,
  hasRealizedProof = false,
  onPotentialOpportunityAction,
  backupReminder,
}: EmptyDashboardProps) {
  const privacyMode = usePrivacyMode();
  void privacyModeProp;
  const { financialConfig } = useSettings();
  const { cards, bankAccounts, renewals } = usePortfolio();
  const { navTo, setSetupReturnTab } = useNavigation();
  const restoreInputRef = useRef<HTMLInputElement | null>(null);

  const onRunAudit = () => deferInputNavigation(navTo);
  const onGoSettings = (settingsHighlight: string) => {
    setSetupReturnTab("dashboard");
    navTo("settings", { settingsMenu: "finance", settingsHighlight });
  };
  const onGoCards = () => {
    setSetupReturnTab("dashboard");
    navTo("portfolio", { portfolioView: "vault", setupHighlight: "portfolio-vault" });
  };
  const onGoRenewals = () => {
    setSetupReturnTab("dashboard");
    navTo("cashflow", { cashflowView: "renewals", setupHighlight: "cashflow-renewals" });
  };
  const onIntentStepAction = (step: EmptyDashboardIntentStep) => {
    if (step.settingsHighlight) {
      onGoSettings(step.settingsHighlight);
      return;
    }
    switch (step.doneWhen) {
      case "cards":
      case "debts":
      case "wealth":
        onGoCards();
        return;
      case "renewals":
        onGoRenewals();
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
  const getIntentStepIcon = (step: EmptyDashboardIntentStep): DashboardSetupStep["Icon"] => {
    switch (step.doneWhen) {
      case "debts":
        return TrendingDown;
      case "renewals":
        return Repeat;
      case "cards":
        return CreditCard;
      case "income":
        return Wallet;
      case "wealth":
        return TrendingUp;
      case "savingsGoal":
        return Target;
      case "safety":
      default:
        return Shield;
    }
  };

  const {
    hasIncome,
    hasWeeklySpendingLimit,
    hasEmergencyFloor,
    hasTrackedCards,
    hasTrackedAccounts,
    hasRenewals,
    trackedAccountCount,
    accuracyComplete,
    intentChecklistSteps,
  } = deriveEmptyDashboardSetupState({
    cards,
    bankAccounts,
    renewals,
    plaidInvestments: financialConfig?.plaidInvestments,
    financialConfig,
  });

  // Onboarding Checklist
  const steps: DashboardSetupStep[] = [
    {
      id: "income",
      title: "Connect Income",
      desc: "Add paycheck or income basics.",
      done: hasIncome,
      action: () => onGoSettings("finance-income"),
      Icon: Wallet,
    },
    {
      id: "spending",
      title: "Set Spending Limit",
      desc: "Tell Catalyst your weekly spending target.",
      done: hasWeeklySpendingLimit,
      action: () => onGoSettings("finance-weekly-spending"),
      Icon: Target,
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
      action: onGoCards,
      Icon: CreditCard,
    },
    {
      id: "renewals",
      title: "Add Recurring Bills",
      desc: "Track subscriptions, rent, loans, and renewals.",
      done: hasRenewals,
      action: onGoRenewals,
      Icon: Repeat,
    }
  ].concat(
    intentChecklistSteps.map((step) => ({
      id: step.id,
      title: step.title,
      desc: step.desc,
      done: step.done,
      action: () => onIntentStepAction(step),
      Icon: getIntentStepIcon(step),
      goalSpecific: true,
    }))
  );

  const viewportWidth = typeof window !== "undefined" ? window.innerWidth : 1024;
  const isSmallPhone = viewportWidth <= 390;
  const isNarrowFinanceLayout = viewportWidth <= 520;
  const isCompactMobileHeight = typeof window !== "undefined" ? window.innerWidth <= 640 && window.innerHeight <= 720 : false;
  const showFinancesAtAGlance = hasTrackedAccounts || hasRenewals;
  const heroLabel = "Your plan is ready";
  const heroTitle = "Run One Audit. Find the Next Money Move Worth Reviewing.";
  const heroBody = "Your saved details are enough to begin. Add more only when it would improve the answer.";
  const primaryCtaLabel = "Start First Audit";
  const showQualifiedProof = valueProof
    ? qualifiesFoundMoneyProof(valueProof, getPaywallConfig().proofThresholds)
    : false;
  const showPotentialOpportunities =
    Boolean(onPotentialOpportunityAction) &&
    Boolean(potentialOpportunities) &&
    !potentialOpportunities?.loading &&
    !potentialOpportunities?.excludedDemo &&
    ((potentialOpportunities?.items.length || 0) > 0 || (potentialOpportunities?.dismissedCount || 0) > 0);

  return (
    <main aria-label="Empty dashboard" style={{ width: "100%" }}>
      <section
        className="fade-in slide-up"
        data-empty-dashboard-hero="flat"
        style={{
          animationDelay: "40ms",
          padding: isCompactMobileHeight ? "6px 2px 4px" : isSmallPhone ? "16px 2px 18px" : "18px 2px 20px",
          marginBottom: isCompactMobileHeight ? 0 : 12,
          background: "transparent",
          borderTop: `1px solid ${T.accent.emerald}32`,
          borderBottom: `1px solid ${T.border.subtle}`,
        }}
      >
        <div style={{ marginBottom: isCompactMobileHeight ? 8 : 14 }}>
          <div style={{ minWidth: 0 }}>
            <div style={{ display: "flex", alignItems: "baseline", gap: 10, maxWidth: "100%", marginBottom: isCompactMobileHeight ? 6 : 12, flexWrap: "wrap" }}>
              <div style={{ color: T.accent.emerald, fontSize: isSmallPhone ? 9 : 10, fontWeight: 850, letterSpacing: "0.08em", textTransform: "uppercase", minWidth: 0 }}>
                {heroLabel}
              </div>
              <button
                type="button"
                data-dashboard-hero-chip="demo"
                onClick={(event) => {
                  event.stopPropagation();
                  haptic.light();
                  onDemoAudit();
                }}
                className="hover-btn"
                style={{
                  padding: 0,
                  borderRadius: 0,
                  border: "none",
                  borderBottom: `1px solid ${T.accent.primary}66`,
                  background: "transparent",
                  color: T.accent.primary,
                  fontSize: isSmallPhone ? 10 : 10.5,
                  fontWeight: 800,
                  cursor: "pointer",
                  display: "inline-flex",
                  alignItems: "center",
                  justifyContent: "center",
                  whiteSpace: "nowrap",
                }}
              >
                Load demo data
              </button>
            </div>
            <h1 style={{ fontSize: isCompactMobileHeight ? "clamp(21px, 5vw, 25px)" : "clamp(22px, 6vw, 27px)", fontWeight: 780, marginBottom: isCompactMobileHeight ? 6 : 8, fontFamily: T.font.display, color: T.text.primary, letterSpacing: 0, lineHeight: isCompactMobileHeight ? 1.04 : 1.08 }}>
              {heroTitle}
            </h1>
            <p style={{ fontSize: isCompactMobileHeight ? 12.5 : 13, color: T.text.secondary, margin: 0, lineHeight: isCompactMobileHeight ? 1.42 : 1.55, maxWidth: 420 }}>
              {heroBody}
            </p>
          </div>
        </div>

        <div style={{ marginBottom: isCompactMobileHeight ? 6 : 14, color: T.text.secondary, fontSize: 12, lineHeight: 1.4 }}>
          <span><strong style={{ color: T.text.primary, fontWeight: 850 }}>Setup Complete</strong></span>
        </div>

        <button type="button"
          aria-label={primaryCtaLabel}
          data-dashboard-primary-cta="true"
          onClick={() => {
            haptic.medium();
            onRunAudit();
          }}
          style={{
            width: "100%",
            minHeight: isCompactMobileHeight ? 38 : 44,
            padding: isCompactMobileHeight ? "8px 12px" : "12px 14px",
            borderRadius: 14,
            border: `1px solid ${T.accent.primarySoft}`,
            background: T.accent.primaryDeep,
            color: T.accent.onPrimary,
            fontSize: 14,
            fontWeight: 800,
            cursor: "pointer",
            display: "flex", alignItems: "center", justifyContent: "center", gap: 8
          }}
        >
          {primaryCtaLabel} <Activity size={16} />
        </button>
      </section>

      {backupReminder}

      {showFinancesAtAGlance && (() => {
        // Live summaries share Plaid-aware balance semantics with Portfolio.
        const now = new Date();
        const { totalCash, totalCardBalances: totalDebt, monthlyCost, nextBill } =
          computeGlanceMetrics({ cards, bankAccounts, renewals, now });
        const fmt = (n: number) => {
          const value = n.toLocaleString("en-US", { style: "currency", currency: "USD", minimumFractionDigits: 0, maximumFractionDigits: 0 });
          return privacyMode ? maskCurrencyText(value) : value;
        };
        const fmtDate = (d: string) => {
          const date = new Date(d);
          const diff = Math.ceil((date.getTime() - now.getTime()) / 86400000);
          if (diff <= 0) return "Today";
          if (diff === 1) return "Tomorrow";
          if (diff <= 7) return `in ${diff} days`;
          return formatIsoDateMmDdYyyy(d, d);
        };

        // Build metric cells so we can count them and adapt the grid
        const cells: { label: string; value: string; color: string }[] = [];
        if (totalCash > 0) cells.push({ label: "Total cash", value: fmt(totalCash), color: T.status.green });
        if (totalDebt > 0) cells.push({ label: "Card balances", value: fmt(totalDebt), color: T.status.red });
        if (monthlyCost > 0) cells.push({ label: "Monthly bills", value: fmt(monthlyCost), color: T.status.amber });

        // Fallbacks when no dollar values are available
        if (!totalCash && !totalDebt && hasTrackedAccounts) {
          cells.push({ label: "Tracked accounts", value: `${trackedAccountCount}`, color: T.text.dim });
        }
        if (!monthlyCost && hasRenewals) {
          cells.push({ label: "Subscriptions", value: `${(renewals || []).length}`, color: T.text.dim });
        }

        // Net position pill when we have both cash and debt
        const netPosition = totalCash > 0 && totalDebt > 0 ? totalCash - totalDebt : null;

        return (
          <section
            className="fade-in slide-up"
            data-empty-dashboard-finance-glance="true"
            style={{
              animationDelay: "80ms",
              marginBottom: 14,
              padding: isSmallPhone ? "16px 2px" : "18px 2px",
              background: "transparent",
              borderTop: `1px solid ${T.border.subtle}`,
              borderBottom: `1px solid ${T.border.subtle}`,
            }}
          >
            <div style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: 5, marginBottom: 14, textAlign: "center" }}>
              <div>
                <Label style={{ margin: 0, textTransform: "none", fontSize: 14, letterSpacing: 0 }}>Your Finances at a Glance</Label>
                <div style={{ fontSize: 11, color: T.text.dim, marginTop: 3 }}>
                  Saved profile details
                </div>
              </div>
              <div style={{ fontSize: 10, color: T.text.dim, fontFamily: T.font.mono, whiteSpace: "nowrap" }}>
                {hasTrackedAccounts && <>{trackedAccountCount} tracked account{trackedAccountCount !== 1 ? "s" : ""}</>}
                {hasTrackedAccounts && hasRenewals && " · "}
                {hasRenewals && <>{(renewals || []).length} bill{(renewals || []).length !== 1 ? "s" : ""}</>}
              </div>
            </div>

            <div
              style={{
                display: "grid",
                gridTemplateColumns: cells.length > 1 ? `repeat(${cells.length}, minmax(0, 1fr))` : "1fr",
                gap: isNarrowFinanceLayout ? 8 : 10,
                marginBottom: nextBill || netPosition != null ? 10 : 0,
              }}
            >
              {cells.map((cell) => (
                <div
                  key={cell.label}
                  style={{
                    padding: isNarrowFinanceLayout ? "9px 0 10px" : "12px 0",
                    borderTop: `1px solid ${T.border.subtle}`,
                    display: "flex",
                    flexDirection: isNarrowFinanceLayout ? "column" : "row",
                    alignItems: "center",
                    justifyContent: "center",
                    gap: isNarrowFinanceLayout ? 4 : 12,
                    minWidth: 0,
                    textAlign: "center",
                  }}
                >
                  <div style={{ fontSize: isNarrowFinanceLayout ? 9.5 : 11, color: T.text.secondary, fontWeight: 750, whiteSpace: "nowrap", lineHeight: 1.15 }}>{cell.label}</div>
                  <div style={{ fontSize: isNarrowFinanceLayout ? 16 : 17, fontWeight: 850, color: cell.color === T.text.dim ? T.text.primary : cell.color, fontFamily: T.font.mono, lineHeight: 1.05, whiteSpace: "nowrap" }}>{cell.value}</div>
                </div>
              ))}
            </div>

            {netPosition != null && (
              <div style={{
                padding: "9px 0",
                borderTop: `1px solid ${T.border.subtle}`,
                borderBottom: nextBill ? `1px solid ${T.border.subtle}` : "none",
                display: "flex",
                justifyContent: "space-between",
                alignItems: "center",
                marginBottom: nextBill ? 8 : 0,
              }}>
                <div style={{ fontSize: 10, color: netPosition >= 0 ? T.status.green : T.status.red, fontWeight: 700 }}>Net position</div>
                <div style={{ fontSize: 14, fontWeight: 800, color: netPosition >= 0 ? T.status.green : T.status.red, fontFamily: T.font.mono }}>
                  {netPosition >= 0 ? "+" : ""}{fmt(netPosition)}
                </div>
              </div>
            )}

            {nextBill && (
              <div style={{
                padding: "10px 0 0",
                display: "flex",
                justifyContent: "space-between",
                alignItems: "center",
              }}>
                <div>
                  <div style={{ fontSize: 10, color: T.text.dim, fontWeight: 700, marginBottom: 2 }}>Next bill due</div>
                  <div style={{ fontSize: 13, fontWeight: 700, color: T.text.primary }}>{nextBill.name}</div>
                </div>
                <div style={{ textAlign: "right" }}>
                  <div style={{ fontSize: 14, fontWeight: 800, color: T.text.primary, fontFamily: T.font.mono }}>{fmt(nextBill.amount)}</div>
                  <div style={{ fontSize: 10, color: T.text.dim }}>{fmtDate(nextBill.nextDue)}</div>
                </div>
              </div>
            )}

            <div style={{ marginTop: 10, fontSize: 11, color: T.text.dim, textAlign: "center", lineHeight: 1.4 }}>
              Run your first audit to unlock the full dashboard with health score, safe-to-spend, and personalized action items.
            </div>
          </section>
        );
      })()}

      {!accuracyComplete ? <SetupChecklistCard steps={steps} isSmallPhone={isSmallPhone} /> : null}

      <YourPlanCard />

      {showQualifiedProof && valueProof ? (
        <section
          className="fade-in slide-up"
          data-empty-dashboard-value-proof="qualified"
          style={{ animationDelay: "100ms", marginBottom: 10 }}
        >
          <ValueProofCard valueProof={valueProof} privacyMode={privacyMode} />
        </section>
      ) : null}

      {showPotentialOpportunities && potentialOpportunities && onPotentialOpportunityAction ? (
        <section className="fade-in slide-up" style={{ animationDelay: "110ms", marginBottom: 10 }}>
          <PotentialOpportunitiesSurface
            items={potentialOpportunities.items}
            dismissedItems={potentialOpportunities.dismissedItems}
            loading={potentialOpportunities.loading}
            excludedDemo={potentialOpportunities.excludedDemo}
            privacyMode={privacyMode}
            tier={proEnabled ? "pro" : "free"}
            hasRealizedProof={hasRealizedProof}
            sourceTypes={potentialOpportunities.sourceTypes}
            sourceCountBucket={potentialOpportunities.sourceCountBucket}
            onAction={onPotentialOpportunityAction}
            onDismiss={(item) => void potentialOpportunities.dismissOpportunity(item.id)}
            onRestoreDismissedItem={(item) => void potentialOpportunities.restoreDismissedOpportunity(item.id)}
            onDeleteDismissedItem={(item) => void potentialOpportunities.deleteDismissedOpportunityForever(item.id)}
            dismissedCount={potentialOpportunities.dismissedCount}
          />
        </section>
      ) : null}

      <div style={{ paddingTop: 10, textAlign: "center" }}>
        <input
          ref={restoreInputRef}
          type="file"
          accept="*/*"
          onChange={(e: ChangeEvent<HTMLInputElement>) => {
            const f = e.target.files?.[0];
            e.target.value = "";
            onRestore?.(f);
          }}
          style={{ position: "absolute", width: 1, height: 1, opacity: 0, pointerEvents: "none" }}
        />
        {onRestore && (
          <button type="button"
            onClick={() => {
              haptic.light();
              restoreInputRef.current?.click();
            }}
            className="wiz-tap"
            style={{
              background: "none",
              border: "none",
              color: T.text.dim,
              fontSize: 12,
              fontWeight: 600,
              cursor: "pointer",
              minHeight: 44,
              padding: "10px 16px",
              textDecoration: "underline",
            }}
          >
            Restore from a local backup
          </button>
        )}
      </div>
    </main>
  );
}
