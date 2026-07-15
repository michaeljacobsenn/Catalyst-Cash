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
  const primaryDefinition = primaryIntent && primaryIntent !== "explore" ? INTENTS[primaryIntent] : null;
  const isDemo = isDemoFinancialConfig(financialConfig) || isDemoAuditRecord(current);
  const demoBaseline = useMemo(
    () => (isDemo ? parsePlanBaseline((financialConfig as { _demoPlanBaseline?: unknown } | null | undefined)?._demoPlanBaseline) : null),
    [financialConfig, isDemo]
  );
  const activeBaseline = isDemo ? demoBaseline : baseline;
  const hasAudit = isDemo || Boolean(current?.parsed && !isDemoAuditRecord(current));
  const items = useMemo(
    () => buildYourPlanCardItems({ profile: financialConfig?.onboardingProfile, financialConfig, cards, renewals }, activeBaseline),
    [activeBaseline, cards, financialConfig, renewals]
  );
  const numericCards = items.filter((item) => item.numeric === true).length;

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
    if (step?.doneWhen === "cards" || step?.doneWhen === "debts") {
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

  if (!preferenceReady || !visible || !primaryDefinition || items.length === 0) return null;

  return (
    <section
      aria-label="Your Plan"
      data-your-plan-card="true"
      style={{
        padding: "16px 2px 18px",
        borderTop: `1px solid ${T.accent.primary}32`,
        borderBottom: `1px solid ${T.border.subtle}`,
      }}
    >
      <div style={{ display: "flex", alignItems: "center", gap: 9, marginBottom: 13 }}>
        <Target size={16} color={T.accent.primary} strokeWidth={2.4} />
        <div>
          <div style={{ fontSize: 10, fontWeight: 850, color: T.accent.primary, fontFamily: T.font.mono, letterSpacing: "0.035em" }}>
            Focused on {titleCaseHeading(primaryDefinition.label)}
          </div>
          <h2 style={{ margin: "3px 0 0", fontSize: 19, fontWeight: 900, color: T.text.primary, fontFamily: T.font.display }}>
            Your Plan
          </h2>
        </div>
      </div>

      <div style={{ display: "grid", gap: 12 }}>
        {items.map((item) => (
          <div key={item.id} style={{ display: "flex", alignItems: "flex-start", gap: 11 }}>
            <div style={{ width: 34, height: 34, borderRadius: 10, display: "grid", placeItems: "center", flexShrink: 0, background: T.accent.primaryDim }}>
              <UiGlyph glyph={INTENTS[item.id].glyph} size={16} color={T.accent.primary} />
            </div>
            <div style={{ minWidth: 0, flex: 1 }}>
              <div style={{ display: "flex", alignItems: "baseline", gap: 8, flexWrap: "wrap" }}>
                <div style={{ fontSize: 13, fontWeight: 850, color: T.text.primary }}>{titleCaseHeading(item.title)}</div>
                {item.metric ? <div style={{ fontSize: 15, fontWeight: 900, color: T.accent.primary, fontFamily: T.font.mono }}>{displayMetric(item.metric, privacyMode)}</div> : null}
              </div>
              <div style={{ marginTop: 4, fontSize: 11, lineHeight: 1.45, color: T.text.secondary }}>{privacyMode ? maskCurrencyText(item.body) : item.body}</div>
              {item.baselineMetric ? (
                <div style={{ marginTop: 5, fontSize: 9, color: T.text.dim, fontFamily: T.font.mono }}>
                  At setup: {displayMetric(item.baselineMetric, privacyMode)}
                </div>
              ) : null}
            </div>
          </div>
        ))}
      </div>

      {isDemo ? (
        <button
          type="button"
          onClick={handleCta}
          aria-label="Continue Your Plan"
          style={{
            width: "100%",
            minHeight: 42,
            marginTop: 15,
            borderRadius: 12,
            border: `1px solid ${T.accent.primary}30`,
            background: T.accent.primaryDim,
            color: T.accent.primary,
            fontSize: 12,
            fontWeight: 850,
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            gap: 7,
            cursor: "pointer",
          }}
        >
          {hasAudit ? "Continue Your Plan" : "Run Your First Audit"}
          <ArrowRight size={15} strokeWidth={2.4} />
        </button>
      ) : (
        <>
          <button
            type="button"
            onClick={handleCta}
            style={{
              width: "100%",
              minHeight: 42,
              marginTop: 15,
              borderRadius: 12,
              border: `1px solid ${T.accent.primary}45`,
              background: T.accent.primaryDim,
              color: T.accent.primary,
              fontSize: 12,
              fontWeight: 850,
              cursor: "pointer",
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              gap: 7,
            }}
          >
            {hasAudit ? "Continue Your Plan" : "Run Your First Audit"}
            <ArrowRight size={15} strokeWidth={2.4} />
          </button>
          <button
            type="button"
            onClick={handleAdjustFocus}
            style={{
              width: "100%",
              minHeight: 34,
              marginTop: 8,
              borderRadius: 8,
              border: "none",
              background: "transparent",
              color: T.text.secondary,
              fontSize: 11,
              fontWeight: 800,
              cursor: "pointer",
            }}
          >
            Adjust Focus
          </button>
        </>
      )}
    </section>
  );
}
