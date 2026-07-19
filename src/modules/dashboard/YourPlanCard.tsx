import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { T } from "../constants.js";
import { useAudit } from "../contexts/AuditContext.js";
import { useNavigation } from "../contexts/NavigationContext.js";
import { usePortfolio } from "../contexts/PortfolioContext.js";
import { useSettings } from "../contexts/SettingsContext.js";
import { isDemoAuditRecord, isDemoFinancialConfig } from "../demoReset.js";
import { trackInteraction } from "../funnelAnalytics.js";
import { haptic } from "../haptics.js";
import { titleCaseHeading } from "../textCase.js";
import { ArrowRight, Target } from "../icons.js";
import { deferInputNavigation } from "../navigation/deferredNavigation.js";
import { getPrimaryIntent, INTENTS } from "../onboarding/intents.js";
import { maskCurrencyText, usePrivacyMode } from "../privacyDisplay.js";
import UiGlyph from "../UiGlyph.js";
import { db } from "../utils.js";
import { buildYourPlanCardItems, parsePlanBaseline, PLAN_BASELINE_KEY, type PlanBaseline } from "./yourPlanModel.js";
import { getYourPlanCardVisible, YOUR_PLAN_CARD_VISIBILITY_EVENT } from "./yourPlanPreferences.js";

function displayMetric(metric: string | undefined, privacyMode: boolean) {
  if (!metric) return "";
  return privacyMode ? maskCurrencyText(metric) : metric;
}

function getPlanNextStep(
  intent: keyof typeof INTENTS,
  item: { title?: string; metric?: string; body: string },
  privacyMode: boolean
) {
  const metric = displayMetric(item.metric, privacyMode);
  const fallbackBody = privacyMode ? maskCurrencyText(item.body) : item.body;
  switch (intent) {
    case "escape_debt":
      return { title: "Rank Your Payoff Order", body: metric ? `${metric} is ready for a cash-safe payoff review.` : fallbackBody };
    case "stop_paycheck_cycle":
      return { title: "Check Your Next Payday", body: metric ? `Review ${metric} against bills and payday timing.` : fallbackBody };
    case "cut_subscriptions":
      return { title: "Find the Best Cost to Cut", body: metric ? `Review ${metric} for cancellation and negotiation opportunities.` : fallbackBody };
    case "maximize_rewards":
      return { title: "Review Card Fit and Fees", body: metric ? `Compare ${metric} for reward gaps and annual-fee risk.` : fallbackBody };
    case "build_savings":
      return { title: "Protect Your Savings Target", body: metric ? `Protect the ${metric} target around bills and cash needs.` : fallbackBody };
    case "grow_wealth":
      return { title: "Check Safe Investing Capacity", body: "Protect cash and required bills before ranking investing capacity." };
    default:
      return { title: titleCaseHeading(item.title), body: fallbackBody };
  }
}

export default function YourPlanCard() {
  const { current } = useAudit();
  const { navTo, setResultsBackTarget, setSetupReturnTab } = useNavigation();
  const { cards, renewals } = usePortfolio();
  const { financialConfig } = useSettings();
  const privacyMode = usePrivacyMode();
  const [visible, setVisible] = useState(false);
  const [preferenceReady, setPreferenceReady] = useState(false);
  const [baseline, setBaseline] = useState<PlanBaseline | null>(null);
  const viewedRef = useRef(false);
  const primaryIntent = getPrimaryIntent(financialConfig?.onboardingProfile);
  const isDemo = isDemoFinancialConfig(financialConfig) || isDemoAuditRecord(current);
  const demoBaseline = useMemo(
    () => (isDemo ? parsePlanBaseline((financialConfig as { _demoPlanBaseline?: unknown } | null | undefined)?._demoPlanBaseline) : null),
    [financialConfig, isDemo]
  );
  const activeBaseline = isDemo ? demoBaseline : baseline;
  const baselineIntent = activeBaseline?.nextActionId ?? primaryIntent;
  const hasAudit = isDemo || Boolean(current?.parsed && !isDemoAuditRecord(current));
  const items = useMemo(
    () => buildYourPlanCardItems({ profile: financialConfig?.onboardingProfile, financialConfig, cards, renewals }, activeBaseline),
    [activeBaseline, cards, financialConfig, renewals]
  );
  const focusedIntent = items.some((item) => item.id === baselineIntent) ? baselineIntent : primaryIntent;
  const primaryDefinition = focusedIntent && focusedIntent !== "explore" ? INTENTS[focusedIntent] : null;
  const prioritizedItem = items.find((item) => item.id === focusedIntent) ?? items[0];
  const supportingGoalCount = Math.max(0, items.length - 1);
  const numericCards = items.filter((item) => item.numeric === true).length;
  const nextStep = primaryDefinition && prioritizedItem
    ? getPlanNextStep(primaryDefinition.id, prioritizedItem, privacyMode)
    : null;

  useEffect(() => {
    let cancelled = false;
    const baselinePromise = isDemo ? Promise.resolve(null) : db.get(PLAN_BASELINE_KEY);
    void Promise.all([getYourPlanCardVisible(), baselinePromise])
      .then(([nextVisible, storedBaseline]) => {
        if (cancelled) return;
        setVisible(nextVisible);
        setBaseline(isDemo ? null : parsePlanBaseline(storedBaseline));
        setPreferenceReady(true);
      })
      .catch(() => {
        if (!cancelled) {
          setVisible(true);
          setBaseline(null);
          setPreferenceReady(true);
        }
      });
    const handleVisibility = (event: Event) => {
      const detail = (event as CustomEvent<{ visible?: boolean }>).detail;
      setVisible(detail?.visible !== false);
    };
    window.addEventListener(YOUR_PLAN_CARD_VISIBILITY_EVENT, handleVisibility);
    return () => {
      cancelled = true;
      window.removeEventListener(YOUR_PLAN_CARD_VISIBILITY_EVENT, handleVisibility);
    };
  }, [isDemo]);

  useEffect(() => {
    if (!preferenceReady || !visible || !primaryDefinition || items.length === 0 || viewedRef.current) return;
    viewedRef.current = true;
    void trackInteraction("plan_card_viewed", { primaryIntent: primaryDefinition.id, numericCards, ...(isDemo ? { demo: true } : {}) });
  }, [isDemo, items.length, numericCards, preferenceReady, primaryDefinition, visible]);

  const handleCta = useCallback(() => {
    if (!primaryDefinition) return;
    haptic.light();
    if (isDemo) {
      if (!current) return;
      void trackInteraction("plan_card_cta_tapped", { primaryIntent: primaryDefinition.id, action: "review_demo_plan", demo: true });
      setResultsBackTarget("dashboard");
      navTo("results", current);
      return;
    }
    if (!hasAudit) {
      void trackInteraction("plan_card_cta_tapped", { primaryIntent: primaryDefinition.id, action: "run_audit" });
      deferInputNavigation(navTo);
      return;
    }

    const step = primaryDefinition.checklistSteps[0];
    const action = step?.settingsHighlight ? "settings" : step?.doneWhen || "settings";
    void trackInteraction("plan_card_cta_tapped", { primaryIntent: primaryDefinition.id, action });
    setSetupReturnTab("dashboard");
    if (step?.settingsHighlight) {
      navTo("settings", { settingsMenu: "finance", settingsHighlight: step.settingsHighlight });
      return;
    }
    if (step?.doneWhen === "renewals") {
      navTo("cashflow", { cashflowView: "renewals", setupHighlight: "cashflow-renewals" });
      return;
    }
    if (step?.doneWhen === "cards" || step?.doneWhen === "debts" || step?.doneWhen === "wealth") {
      navTo("portfolio", { portfolioView: "vault", setupHighlight: "portfolio-vault" });
      return;
    }
    navTo("settings", { settingsMenu: "finance", settingsHighlight: "finance-goals" });
  }, [current, hasAudit, isDemo, navTo, primaryDefinition, setResultsBackTarget, setSetupReturnTab]);

  const handleAdjustFocus = useCallback(() => {
    if (!primaryDefinition || isDemo) return;
    haptic.light();
    void trackInteraction("plan_card_cta_tapped", { primaryIntent: primaryDefinition.id, action: "adjust_focus" });
    setSetupReturnTab("dashboard");
    navTo("settings", { settingsMenu: "finance", settingsHighlight: "finance-goals", settingsGoalSource: "dashboard_plan_card" });
  }, [isDemo, navTo, primaryDefinition, setSetupReturnTab]);

  if (!preferenceReady || !visible || !primaryDefinition || !prioritizedItem || !nextStep) return null;

  return (
    <section
      aria-label="Your Plan"
      data-your-plan-card="true"
      style={{
        padding: "15px 2px 10px",
        borderBottom: `1px solid ${T.border.subtle}`,
      }}
    >
      <div data-your-plan-header="true" style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12 }}>
        <h2 style={{ margin: 0, fontSize: 17, fontWeight: 900, color: T.text.primary, fontFamily: T.font.display }}>
          Your Plan
        </h2>
        {!isDemo ? (
          <button
            type="button"
            data-adjust-focus="true"
            aria-label="Adjust Plan Focus"
            onClick={handleAdjustFocus}
            style={{
              minHeight: 44,
              flex: "0 0 auto",
              padding: "0 12px",
              borderRadius: 999,
              border: `1px solid ${T.accent.primary}42`,
              background: T.accent.primaryDim,
              color: T.accent.primary,
              fontSize: 12,
              fontWeight: 850,
              cursor: "pointer",
              display: "inline-flex",
              alignItems: "center",
              justifyContent: "center",
              gap: 6,
              whiteSpace: "nowrap",
            }}
          >
            <Target size={13} color={T.accent.primary} strokeWidth={2.4} />
            Adjust Focus
          </button>
        ) : null}
      </div>

      <div
        data-your-plan-focus="true"
        style={{ display: "flex", alignItems: "center", gap: 6, minWidth: 0, margin: "-1px 0 8px", fontSize: 11, color: T.text.secondary }}
      >
        <Target size={13} color={T.accent.primary} strokeWidth={2.3} style={{ flexShrink: 0 }} />
        <span style={{ minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
          Focused on <strong style={{ color: T.text.secondary, fontWeight: 800 }}>{titleCaseHeading(primaryDefinition.label)}</strong>
        </span>
        {supportingGoalCount > 0 ? (
          <span data-your-plan-supporting-goals="true" style={{ marginLeft: "auto", flexShrink: 0, color: T.text.secondary }}>
            {supportingGoalCount} more goal{supportingGoalCount === 1 ? "" : "s"} saved
          </span>
        ) : null}
      </div>

      <button
        type="button"
        data-your-plan-primary="true"
        data-your-plan-primary-action="true"
        onClick={handleCta}
        aria-label={`${hasAudit ? "Continue Your Plan" : "Run Your First Audit"}: ${nextStep.title}`}
        style={{
          display: "grid",
          gridTemplateColumns: "25px minmax(0, 1fr) 18px",
          alignItems: "center",
          gap: 10,
          width: "100%",
          minHeight: 72,
          padding: "12px 0",
          border: "none",
          borderTop: `1px solid ${T.border.subtle}`,
          background: "transparent",
          color: T.text.primary,
          cursor: "pointer",
          fontFamily: "inherit",
          textAlign: "left",
        }}
      >
        <div style={{ width: 25, paddingTop: 2, display: "grid", placeItems: "center", flexShrink: 0 }}>
          <UiGlyph glyph={INTENTS[prioritizedItem.id].glyph} size={16} color={T.accent.primary} />
        </div>
        <div style={{ minWidth: 0, flex: 1 }}>
          <div style={{ fontSize: 10, fontWeight: 850, color: T.text.secondary, fontFamily: T.font.mono, letterSpacing: "0.08em", lineHeight: 1.3 }}>
            NEXT STEP
          </div>
          <div style={{ marginTop: 3, fontSize: 14, fontWeight: 850, color: T.text.primary, lineHeight: 1.3 }}>
            {nextStep.title}
          </div>
          <div style={{ marginTop: 3, fontSize: 12, lineHeight: 1.45, color: T.text.secondary }}>
            {nextStep.body}
          </div>
          {prioritizedItem.baselineMetric ? (
            <div style={{ marginTop: 4, fontSize: 10.5, color: T.text.secondary, fontFamily: T.font.mono }}>
              At setup: {displayMetric(prioritizedItem.baselineMetric, privacyMode)}
            </div>
          ) : null}
        </div>
        <ArrowRight size={15} color={T.accent.primary} strokeWidth={2.4} />
      </button>
    </section>
  );
}
