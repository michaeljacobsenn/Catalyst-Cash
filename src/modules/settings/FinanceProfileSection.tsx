import { useEffect, useState, type CSSProperties, type ReactNode } from "react";
import type { CatalystCashConfig, HousingType, IncomeType, MoneyFeeling, OnboardingProfile, Payday, PayFrequency, UserIntentId } from "../../types/index.js";
import { T } from "../constants.js";
import { Badge, Label, NoticeBanner } from "../ui.js";
import { ChevronDown, Layers, RefreshCw, Save } from "../icons";
import { haptic } from "../haptics.js";
import { useResponsiveLayout } from "../hooks/useResponsiveLayout.js";
import { IntentSelector } from "../onboarding/IntentSelector.js";
import { getIntentDefinitions, getPrimaryIntent } from "../onboarding/intents.js";
import { getYourPlanCardVisible, setYourPlanCardVisible } from "../dashboard/yourPlanPreferences.js";
import { trackGoalsUpdated } from "../funnelAnalytics.js";
import { normalizeGoalUpdateSource, type GoalsUpdatedSource } from "../goalsUpdatedSource.js";
import { db } from "../utils.js";
import type { SetFinancialConfig } from "../contexts/SettingsContext.js";
import IssuerBoostTierPicker from "../rewards/IssuerBoostTierPicker.js";

interface FinanceSummaryItem {
  label: string;
  value: string;
}

interface FinanceProfileSectionProps {
  activeMenu: "finance" | "profile" | "ai" | "backup" | "dev" | "security" | "plaid" | "trust" | null;
  financialConfig: CatalystCashConfig;
  financeSummaryItems: FinanceSummaryItem[];
  proEnabled: boolean;
  setFinancialConfig: SetFinancialConfig;
  setShowPaywall: (value: boolean) => void;
  highlightedTarget?: string | null;
  goalUpdateSource?: GoalsUpdatedSource | null;
}

const SECTION_MARGIN = "0 16px";
const BASELINE_CONFIG_KEY = "financial-config-baseline";
const FIELD_HEIGHT = 52;
const FIELD_X_PADDING = 14;
const GUIDED_FOCUS_ACCENT = T.accent.emerald;
const INCOME_ACCENT = T.accent.emerald;
const fieldCardStyle = {
  borderRadius: T.radius.md,
  border: `1px solid ${T.border.default}`,
  background: "transparent",
} as const;

const flatSectionStyle = (accent: string): CSSProperties => ({
  margin: SECTION_MARGIN,
  padding: "20px 2px 18px",
  borderTop: `1px solid ${accent}32`,
  borderBottom: `1px solid ${T.border.subtle}`,
  background: "transparent",
});

const highlightStyle = (accent: string = GUIDED_FOCUS_ACCENT): CSSProperties => ({
  "--setup-target-border": `${accent}32`,
  "--setup-target-rail": accent,
  "--setup-target-glow": `${accent}14`,
  "--setup-target-bg": `${accent}08`,
  "--setup-target-radius": `${T.radius.lg}px`,
} as CSSProperties);

function sameIntentSelection(left: readonly UserIntentId[] = [], right: readonly UserIntentId[] = []) {
  if (left.length !== right.length) return false;
  return left.every((intent, index) => intent === right[index]);
}

function buildGoalsUpdatedContext(profile: OnboardingProfile, source?: GoalsUpdatedSource | string | null) {
  return {
    primaryIntent: getPrimaryIntent(profile),
    intentCount: getIntentDefinitions(profile).filter((definition) => definition.id !== "explore").length,
    coverage: profile.allModules === true ? "complete" : "focused",
    source: normalizeGoalUpdateSource(source),
  };
}

function SectionCard({
  id,
  eyebrow,
  title,
  description,
  children,
  action,
  accent = T.accent.primary,
  highlighted = false,
}: {
  id?: string;
  eyebrow?: string;
  title: string;
  description?: string;
  children: ReactNode;
  action?: ReactNode;
  accent?: string;
  highlighted?: boolean;
}) {
  return (
    <div id={id} style={{ scrollMarginTop: 96 }}>
    <section
      className={highlighted ? "setup-target-focus" : undefined}
      style={{ ...flatSectionStyle(accent), ...(highlighted ? highlightStyle() : null) }}
    >
      <div style={{ display: "flex", alignItems: "flex-start", justifyContent: "space-between", gap: 12, marginBottom: 16 }}>
        <div style={{ minWidth: 0 }}>
          {eyebrow ? (
            <div
              style={{
                fontSize: 10,
                fontWeight: 800,
                color: accent,
                textTransform: "uppercase",
                letterSpacing: "0.14em",
                fontFamily: T.font.mono,
                marginBottom: 6,
              }}
            >
              {eyebrow}
            </div>
          ) : null}
          <div style={{ fontSize: 18, fontWeight: 850, color: T.text.primary, letterSpacing: "-0.03em", lineHeight: 1.12 }}>{title}</div>
          {description ? (
            <p style={{ margin: "7px 0 0", fontSize: 12, lineHeight: 1.6, color: T.text.secondary, maxWidth: 420 }}>{description}</p>
          ) : null}
        </div>
        {action ? <div style={{ flexShrink: 0 }}>{action}</div> : null}
      </div>
      {children}
    </section>
    </div>
  );
}

function ProfileOverviewCard({
  summaryItems,
  completionText,
  readyCount,
  totalCount,
}: {
  summaryItems: FinanceSummaryItem[];
  completionText: string;
  readyCount: number;
  totalCount: number;
}) {
  const progress = totalCount > 0 ? Math.min(100, Math.round((readyCount / totalCount) * 100)) : 0;
  return (
    <section style={flatSectionStyle(T.accent.emerald)}>
      <div style={{ display: "flex", alignItems: "flex-start", justifyContent: "space-between", gap: 12, marginBottom: 16 }}>
        <div style={{ minWidth: 0 }}>
          <div style={{ fontSize: 10, fontWeight: 900, color: T.accent.emerald, textTransform: "uppercase", letterSpacing: "0.14em", fontFamily: T.font.mono, marginBottom: 7 }}>
            Profile readiness
          </div>
          <div style={{ fontSize: 24, fontWeight: 900, color: T.text.primary, letterSpacing: "-0.04em", lineHeight: 1.05 }}>
            {completionText}
          </div>
          <div style={{ marginTop: 8, color: T.text.secondary, fontSize: 12, lineHeight: 1.5 }}>
            These inputs power weekly audit timing, liquidity, and scenario math.
          </div>
        </div>
        <div
          style={{
            padding: "8px 10px",
            borderRadius: 999,
            border: `1px solid ${T.accent.emerald}35`,
            color: T.accent.emerald,
            background: `${T.accent.emerald}12`,
            fontSize: 11,
            fontWeight: 900,
            whiteSpace: "nowrap",
          }}
        >
          {readyCount}/{totalCount}
        </div>
      </div>
      <div style={{ height: 8, borderRadius: 999, overflow: "hidden", background: T.bg.surface, border: `1px solid ${T.border.subtle}`, marginBottom: 14 }}>
        <div style={{ width: `${progress}%`, height: "100%", borderRadius: 999, background: `linear-gradient(90deg, ${T.accent.emerald}, ${T.accent.primary})` }} />
      </div>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(2, minmax(0, 1fr))", gap: 10 }}>
        {summaryItems.slice(0, 4).map((item) => (
          <MetricTile key={item.label} label={item.label} value={item.value} />
        ))}
      </div>
    </section>
  );
}

function ProfileNavPills({ items }: { items: Array<{ id: string; label: string; accent: string }> }) {
  return (
    <div style={{ margin: SECTION_MARGIN, display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(92px, 1fr))", gap: 8 }}>
      {items.map((item) => (
        <button
          key={item.id}
          type="button"
          onClick={() => {
            haptic.selection();
            document.getElementById(item.id)?.scrollIntoView({ behavior: "smooth", block: "start" });
          }}
          style={{
            minHeight: 42,
            borderRadius: T.radius.md,
            border: `1px solid ${item.accent}24`,
            background: `${item.accent}0D`,
            color: item.accent,
            fontSize: 11,
            fontWeight: 850,
            cursor: "pointer",
          }}
        >
          {item.label}
        </button>
      ))}
    </div>
  );
}

function MetricTile({ label, value }: { label: string; value: string }) {
  return (
    <div
      style={{
        borderTop: `1px solid ${T.accent.emerald}24`,
        borderBottom: `1px solid ${T.border.subtle}`,
        background: "transparent",
        padding: "12px 12px 11px",
        minHeight: 72,
      }}
    >
      <div
        style={{
          fontSize: 10,
          fontWeight: 800,
          color: T.text.dim,
          textTransform: "uppercase",
          letterSpacing: "0.06em",
          fontFamily: T.font.mono,
        }}
      >
        {label}
      </div>
      <div
        style={{
          marginTop: 7,
          fontSize: 13,
          fontWeight: 700,
          color: T.text.primary,
          lineHeight: 1.3,
        }}
      >
        {value}
      </div>
    </div>
  );
}

function SelectShell({
  value,
  onChange,
  options,
  accent = T.accent.primary,
  ariaLabel,
}: {
  value: string;
  onChange: (value: string) => void;
  options: Array<{ value: string; label: string }>;
  accent?: string;
  ariaLabel?: string;
}) {
  return (
    <div
      style={{
        ...fieldCardStyle,
        position: "relative",
        minWidth: 0,
        minHeight: FIELD_HEIGHT,
      }}
    >
      <select
        data-unstyled="true"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        aria-label={ariaLabel}
        style={{
          width: "100%",
          minHeight: FIELD_HEIGHT,
          padding: `0 ${FIELD_X_PADDING + 26}px 0 ${FIELD_X_PADDING}px`,
          background: "transparent",
          border: "none",
          color: value ? accent : T.text.secondary,
          fontSize: 15,
          fontWeight: 700,
          lineHeight: 1.2,
          outline: "none",
          appearance: "none",
          textAlign: "left",
        }}
      >
        {options.map((option) => (
          <option key={option.value || option.label} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
      <div
        style={{
          position: "absolute",
          right: FIELD_X_PADDING,
          top: "50%",
          transform: "translateY(-50%)",
          pointerEvents: "none",
          color: T.text.muted,
          display: "flex",
          alignItems: "center",
        }}
      >
        <ChevronDown size={15} />
      </div>
    </div>
  );
}

function TextField({
  value,
  onChange,
  placeholder,
  prefix,
  suffix,
  inputMode = "text",
  width,
  textAlign = "left",
  fullWidth = false,
  ariaLabel,
}: {
  value: string | number;
  onChange: (value: string) => void;
  placeholder: string;
  prefix?: string;
  suffix?: string;
  inputMode?: React.HTMLAttributes<HTMLInputElement>["inputMode"];
  width?: number;
  textAlign?: "left" | "right";
  fullWidth?: boolean;
  ariaLabel?: string;
}) {
  return (
    <div
      style={{
        ...fieldCardStyle,
        display: "flex",
        alignItems: "center",
        justifyContent: "space-between",
        gap: 8,
        minWidth: 0,
        padding: `0 ${FIELD_X_PADDING}px`,
        minHeight: FIELD_HEIGHT,
      }}
    >
      {prefix ? (
        <span
          style={{
            color: T.text.muted,
            fontSize: 15,
            lineHeight: 1,
            flex: "0 0 auto",
          }}
        >
          {prefix}
        </span>
      ) : null}
      <input
        data-unstyled="true"
        type={inputMode === "decimal" ? "text" : "text"}
        inputMode={inputMode}
        value={value || ""}
        onChange={(e) => onChange(e.target.value)}
        aria-label={ariaLabel}
        placeholder={placeholder}
        autoComplete="off"
        style={{
          width: fullWidth ? "100%" : width,
          flex: fullWidth ? 1 : "0 0 auto",
          minWidth: fullWidth ? 0 : width,
          minHeight: FIELD_HEIGHT,
          padding: 0,
          background: "transparent",
          border: "none",
          color: T.text.primary,
          fontSize: 15,
          fontWeight: 700,
          lineHeight: 1.2,
          outline: "none",
          textAlign,
        }}
      />
      {suffix ? (
        <span
          style={{
            color: T.text.muted,
            fontSize: 14,
            lineHeight: 1,
            flex: "0 0 auto",
          }}
        >
          {suffix}
        </span>
      ) : null}
    </div>
  );
}

function FieldBlock({
  id,
  label,
  detail,
  children,
  highlighted = false,
  accent = T.accent.emerald,
  detailMinHeight,
}: {
  id?: string;
  label: string;
  detail?: string;
  children: React.ReactNode;
  highlighted?: boolean;
  accent?: string;
  detailMinHeight?: number | undefined;
}) {
  return (
    <div
      id={id}
      className={highlighted ? "setup-target-focus setup-target-focus-field" : undefined}
      style={{ display: "grid", gap: 8, minWidth: 0, scrollMarginTop: 112, ...(highlighted ? highlightStyle(accent) : null) }}
    >
      <div>
        <Label style={{ marginBottom: 0 }}>{label}</Label>
        {detail ? (
          <div style={{ marginTop: 4, fontSize: 12, lineHeight: 1.5, color: T.text.secondary, minHeight: detailMinHeight }}>{detail}</div>
        ) : null}
      </div>
      {children}
    </div>
  );
}

function ChoicePills<TValue extends string>({
  value,
  options,
  onChange,
}: {
  value: TValue | "";
  options: Array<{ value: TValue | ""; label: string }>;
  onChange: (value: TValue | "") => void;
}) {
  return (
    <div style={{ display: "grid", gridTemplateColumns: `repeat(${options.length}, minmax(0, 1fr))`, gap: 8 }}>
      {options.map((option) => {
        const active = value === option.value;
        return (
          <button
            key={option.value || option.label}
            type="button"
            onClick={() => {
              haptic.selection();
              onChange(option.value);
            }}
            style={{
              minHeight: 46,
              width: "100%",
              padding: "12px 10px",
              borderRadius: 14,
              border: `1px solid ${active ? T.accent.primarySoft : T.border.subtle}`,
              background: active ? T.accent.primaryDim : "transparent",
              color: active ? T.accent.primary : T.text.secondary,
              fontSize: 13,
              fontWeight: 800,
              letterSpacing: "-0.01em",
              cursor: "pointer",
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              textAlign: "center",
              lineHeight: 1.2,
            }}
          >
            {option.label}
          </button>
        );
      })}
    </div>
  );
}

export function FinanceProfileSection({
  activeMenu,
  financialConfig,
  financeSummaryItems,
  proEnabled,
  setFinancialConfig,
  setShowPaywall,
  highlightedTarget,
  goalUpdateSource,
}: FinanceProfileSectionProps) {
  const [planCardVisible, setPlanCardVisibleState] = useState(true);
  const [planCardToggleReady, setPlanCardToggleReady] = useState(false);
  const setNumericField = (field: keyof CatalystCashConfig, raw: string) => {
    const val = String(raw || "").replace(/[^0-9.]/g, "");
    setFinancialConfig((prev: CatalystCashConfig) => ({ ...prev, [field]: val ? parseFloat(val) : 0 }));
  };
  const setIntegerField = (field: keyof CatalystCashConfig, raw: string) => {
    const digits = String(raw || "").replace(/[^0-9]/g, "");
    setFinancialConfig((prev: CatalystCashConfig) => ({ ...prev, [field]: digits ? parseInt(digits, 10) : 0 }));
  };

  const setDirectField = <K extends keyof CatalystCashConfig>(field: K, value: CatalystCashConfig[K]) => {
    setFinancialConfig((prev: CatalystCashConfig) => ({ ...prev, [field]: value }));
  };

  const setReducerField = <K extends keyof CatalystCashConfig>(field: K, value: CatalystCashConfig[K]) => {
    setFinancialConfig({ type: "SET_FIELD", field, value } as Parameters<SetFinancialConfig>[0]);
  };

  const incomeType = financialConfig?.incomeType || "salary";
  const housingType = financialConfig?.housingType || "";
  const onboardingProfile = financialConfig?.onboardingProfile ?? null;
  const updateOnboardingProfile = (updates: Partial<Pick<OnboardingProfile, "intents" | "moneyFeeling">>) => {
    const previousIntents = (onboardingProfile?.intents || []) as UserIntentId[];
    const nextProfile: OnboardingProfile = {
      version: 1,
      intents: [],
      moneyFeeling: null,
      capturedAt: new Date().toISOString(),
      completedModules: [],
      ...onboardingProfile,
      ...updates,
    };
    setDirectField("onboardingProfile", nextProfile);
    if (Array.isArray(updates.intents) && !sameIntentSelection(previousIntents, updates.intents as UserIntentId[])) {
      void trackGoalsUpdated(buildGoalsUpdatedContext(nextProfile, goalUpdateSource));
    }
  };
  const { isCompactPhone } = useResponsiveLayout();
  const incomeReady =
    incomeType === "hourly"
      ? Number(financialConfig?.hourlyRateNet) > 0 && Number(financialConfig?.typicalHours) > 0
      : incomeType === "variable"
        ? Number(financialConfig?.averagePaycheck) > 0
        : Number(financialConfig?.paycheckStandard) > 0;
  const profileChecks = [
    Boolean(financialConfig?.preferredName),
    Boolean(financialConfig?.stateCode || financialConfig?.currencyCode),
    Boolean(financialConfig?.filingStatus),
    Boolean(financialConfig?.payFrequency && financialConfig?.payday),
    incomeReady,
    Number(financialConfig?.weeklySpendAllowance) > 0,
    Number(financialConfig?.emergencyFloor) > 0,
    Boolean(financialConfig?.housingType),
  ];
  const readyCount = profileChecks.filter(Boolean).length;
  const completionText = readyCount >= 4 ? "Profile is audit-ready" : "Finish the core inputs";
  const profileNavItems = [
    { id: "finance-goals", label: "Goals", accent: T.accent.primary },
    { id: "finance-context", label: "Context", accent: T.accent.emerald },
    { id: "finance-rewards", label: "Rewards", accent: T.accent.primary },
    { id: "finance-income", label: "Income", accent: INCOME_ACCENT },
    { id: "finance-liquidity", label: "Cash floor", accent: T.accent.emerald },
    { id: "finance-housing", label: "Housing", accent: T.accent.primary },
    { id: "finance-sandbox", label: "What-if", accent: T.status.amber },
  ];

  useEffect(() => {
    let cancelled = false;
    void getYourPlanCardVisible()
      .then((visible) => {
        if (!cancelled) setPlanCardVisibleState(visible);
      })
      .finally(() => {
        if (!cancelled) setPlanCardToggleReady(true);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (!highlightedTarget) return;
    const timer = window.setTimeout(() => {
      document.getElementById(highlightedTarget)?.scrollIntoView({ behavior: "smooth", block: "center" });
    }, 180);
    return () => window.clearTimeout(timer);
  }, [highlightedTarget]);

  if (activeMenu !== "finance") return null;

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 6, padding: "16px 0 28px" }}>
      <style>{`
.setup-target-focus {
  position: relative;
  overflow: visible;
  isolation: isolate;
  border-radius: var(--setup-target-radius, 20px);
  --setup-target-inset-block: -8px;
  --setup-target-inset-inline: -12px;
  --setup-target-rail-offset: -18px;
  --setup-target-rail-top: 8px;
  --setup-target-rail-bottom: 8px;
}
.setup-target-focus > * {
  position: relative;
  z-index: 1;
}
.setup-target-focus::after {
  content: "";
  position: absolute;
  z-index: 0;
  inset: var(--setup-target-inset-block) var(--setup-target-inset-inline);
  border-radius: var(--setup-target-radius, 20px);
  pointer-events: none;
  animation: setupTargetGlow 2.35s ease-out 1;
}
.setup-target-focus::before {
  content: "";
  position: absolute;
  z-index: 2;
  left: var(--setup-target-rail-offset);
  top: var(--setup-target-rail-top);
  bottom: var(--setup-target-rail-bottom);
  width: 3px;
  border-radius: 999px;
  background: var(--setup-target-rail, ${GUIDED_FOCUS_ACCENT});
  box-shadow: 0 0 18px var(--setup-target-glow, rgba(67, 241, 154, 0.13));
  opacity: 0;
  transform: scaleY(.72);
  transform-origin: center;
  animation: setupTargetRail 2.35s ease-out 1;
}
.setup-target-focus-field {
  --setup-target-inset-block: -4px;
  --setup-target-inset-inline: -6px;
  --setup-target-rail-offset: -8px;
  --setup-target-rail-top: 2px;
  --setup-target-rail-bottom: 2px;
  --setup-target-radius: ${T.radius.md}px;
}
.setup-target-focus-field::before {
  width: 3px;
}
@keyframes setupTargetGlow {
  0%, 100% {
    box-shadow: none;
    background: transparent;
  }
  16%, 70% {
    box-shadow:
      inset 0 0 0 1px var(--setup-target-border, rgba(67, 241, 154, .20)),
      0 0 18px var(--setup-target-glow, rgba(67, 241, 154, .10));
    background: var(--setup-target-bg, rgba(67, 241, 154, .05));
  }
}
@keyframes setupTargetRail {
  0%, 100% {
    opacity: 0;
    transform: scaleY(.72);
  }
  16%, 70% {
    opacity: .95;
    transform: scaleY(1);
  }
}
      `}</style>
      <ProfileOverviewCard
        summaryItems={financeSummaryItems}
        completionText={completionText}
        readyCount={readyCount}
        totalCount={profileChecks.length}
      />
      <ProfileNavPills items={profileNavItems} />

      <SectionCard
        id="finance-goals"
        eyebrow="Focus"
        title="Goals & focus"
        description="These choices shape audit context, Ask AI briefs, reminders, and dashboard ordering."
        accent={T.accent.primary}
        highlighted={highlightedTarget === "finance-goals"}
      >
        <IntentSelector
          compact
          showFullSetupAction={false}
          intents={(onboardingProfile?.intents || []) as UserIntentId[]}
          moneyFeeling={(onboardingProfile?.moneyFeeling ?? null) as MoneyFeeling | null}
          onIntentsChange={(intents) => updateOnboardingProfile({ intents })}
          onMoneyFeelingChange={(moneyFeeling) => updateOnboardingProfile({ moneyFeeling })}
        />
        <div
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            gap: 14,
            marginTop: 14,
            padding: "12px 0 2px",
            borderTop: `1px solid ${T.border.subtle}`,
          }}
        >
          <div style={{ minWidth: 0 }}>
            <div style={{ fontSize: 12, fontWeight: 800, color: T.text.primary }}>Show plan card on dashboard</div>
            <div style={{ marginTop: 3, fontSize: 11, lineHeight: 1.45, color: T.text.secondary }}>
              Keep your goal-based setup plan visible between audits.
            </div>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={planCardVisible}
            aria-label="Show plan card on dashboard"
            disabled={!planCardToggleReady}
            onClick={() => {
              const nextVisible = !planCardVisible;
              setPlanCardVisibleState(nextVisible);
              void setYourPlanCardVisible(nextVisible).catch(() => setPlanCardVisibleState(!nextVisible));
            }}
            style={{
              width: 48,
              height: 28,
              minHeight: 28,
              borderRadius: 999,
              border: "none",
              background: planCardVisible ? T.accent.primary : T.border.strong,
              padding: 3,
              cursor: planCardToggleReady ? "pointer" : "default",
              opacity: planCardToggleReady ? 1 : 0.6,
              flexShrink: 0,
            }}
          >
            <span
              aria-hidden="true"
              style={{
                display: "block",
                width: 22,
                height: 22,
                borderRadius: "50%",
                background: T.text.inverse,
                transform: planCardVisible ? "translateX(20px)" : "translateX(0)",
                transition: "transform .16s ease",
              }}
            />
          </button>
        </div>
      </SectionCard>

      <SectionCard
        id="finance-rewards"
        eyebrow="Rewards intelligence"
        title="Issuer relationship boosts"
        description="Choose a relationship tier once so Best Card and missed-rewards math use the same boosted rate everywhere."
      >
        <IssuerBoostTierPicker financialConfig={financialConfig} setFinancialConfig={setFinancialConfig} />
      </SectionCard>

      <SectionCard
        id="finance-context"
        eyebrow="Context"
        title="Personal context"
        description="Name, region, and currency for cleaner personalization and tax-aware planning."
        accent={T.accent.emerald}
      >
        <div style={{ display: "grid", gap: 12 }}>
          <FieldBlock label="Preferred name" detail="Used for personalization in AskAI and weekly briefings.">
            <TextField
              value={financialConfig?.preferredName || ""}
              onChange={(value) => setDirectField("preferredName", String(value || "").slice(0, 40))}
              placeholder="Optional"
              textAlign="left"
              fullWidth
            />
          </FieldBlock>
          <div style={{ display: "grid", gridTemplateColumns: isCompactPhone ? "1fr" : "repeat(2, minmax(0, 1fr))", gap: 10 }}>
            <FieldBlock label="Birth Year">
              <TextField
                value={financialConfig?.birthYear || ""}
                onChange={(value) => {
                  const digits = String(value || "").replace(/[^0-9]/g, "").slice(0, 4);
                  setDirectField("birthYear", digits ? parseInt(digits, 10) : null);
                }}
                placeholder="1990"
                inputMode="numeric"
                fullWidth
              />
            </FieldBlock>
            <FieldBlock label="State">
              <SelectShell
                value={financialConfig?.stateCode || ""}
                onChange={(value) => setDirectField("stateCode", value)}
                options={[
                  { value: "", label: "Not in US" },
                  { value: "AL", label: "AL" },
                  { value: "AK", label: "AK" },
                  { value: "AZ", label: "AZ" },
                  { value: "AR", label: "AR" },
                  { value: "CA", label: "CA" },
                  { value: "CO", label: "CO" },
                  { value: "CT", label: "CT" },
                  { value: "DE", label: "DE" },
                  { value: "DC", label: "DC" },
                  { value: "FL", label: "FL" },
                  { value: "GA", label: "GA" },
                  { value: "HI", label: "HI" },
                  { value: "ID", label: "ID" },
                  { value: "IL", label: "IL" },
                  { value: "IN", label: "IN" },
                  { value: "IA", label: "IA" },
                  { value: "KS", label: "KS" },
                  { value: "KY", label: "KY" },
                  { value: "LA", label: "LA" },
                  { value: "ME", label: "ME" },
                  { value: "MD", label: "MD" },
                  { value: "MA", label: "MA" },
                  { value: "MI", label: "MI" },
                  { value: "MN", label: "MN" },
                  { value: "MS", label: "MS" },
                  { value: "MO", label: "MO" },
                  { value: "MT", label: "MT" },
                  { value: "NE", label: "NE" },
                  { value: "NV", label: "NV" },
                  { value: "NH", label: "NH" },
                  { value: "NJ", label: "NJ" },
                  { value: "NM", label: "NM" },
                  { value: "NY", label: "NY" },
                  { value: "NC", label: "NC" },
                  { value: "ND", label: "ND" },
                  { value: "OH", label: "OH" },
                  { value: "OK", label: "OK" },
                  { value: "OR", label: "OR" },
                  { value: "PA", label: "PA" },
                  { value: "RI", label: "RI" },
                  { value: "SC", label: "SC" },
                  { value: "SD", label: "SD" },
                  { value: "TN", label: "TN" },
                  { value: "TX", label: "TX" },
                  { value: "UT", label: "UT" },
                  { value: "VT", label: "VT" },
                  { value: "VA", label: "VA" },
                  { value: "WA", label: "WA" },
                  { value: "WV", label: "WV" },
                  { value: "WI", label: "WI" },
                  { value: "WY", label: "WY" },
                ]}
              />
            </FieldBlock>
          </div>
          <FieldBlock label="Base currency" detail="This controls formatting and keeps audit math consistent across the app.">
            <SelectShell
              value={financialConfig?.currencyCode || "USD"}
              onChange={(value) => setDirectField("currencyCode", value)}
              options={[
                { value: "USD", label: "USD ($)" },
                { value: "EUR", label: "EUR (€)" },
                { value: "GBP", label: "GBP (£)" },
                { value: "CAD", label: "CAD ($)" },
                { value: "AUD", label: "AUD ($)" },
                { value: "JPY", label: "JPY (¥)" },
                { value: "INR", label: "INR (₹)" },
              ]}
            />
          </FieldBlock>
          <div style={{ display: "grid", gridTemplateColumns: isCompactPhone ? "1fr" : "repeat(2, minmax(0, 1fr))", gap: 10 }}>
            <FieldBlock label="Filing Status" detail="Used for tax-aware FIRE and investing estimates.">
              <SelectShell
                value={financialConfig?.filingStatus || "single"}
                onChange={(value) => setDirectField("filingStatus", value as CatalystCashConfig["filingStatus"])}
                ariaLabel="Filing Status"
                options={[
                  { value: "single", label: "Single" },
                  { value: "married_filing_jointly", label: "Married Filing Jointly" },
                ]}
              />
            </FieldBlock>
            <FieldBlock label="Dependents" detail="Used for family protection and estate-planning context.">
              <TextField
                value={financialConfig?.dependents ?? 0}
                onChange={(value) => setIntegerField("dependents", value)}
                ariaLabel="Dependents"
                placeholder="0"
                inputMode="numeric"
                fullWidth
              />
            </FieldBlock>
          </div>
        </div>
      </SectionCard>

      <SectionCard
        id="finance-income"
        eyebrow="Income"
        title="Income profile"
        description="How money lands, so Catalyst can sequence bills, buffers, and weekly moves correctly."
        accent={INCOME_ACCENT}
        highlighted={highlightedTarget === "finance-income"}
      >
        <div style={{ display: "grid", gap: 14 }}>
          <div>
            <Label style={{ marginBottom: 8 }}>Income Type</Label>
            <ChoicePills<IncomeType>
              value={incomeType}
              onChange={(value) => setReducerField("incomeType", value || "salary")}
              options={[
                { value: "salary", label: "Salary" },
                { value: "hourly", label: "Hourly" },
                { value: "variable", label: "Variable" },
              ]}
            />
          </div>

          <div style={{ display: "grid", gridTemplateColumns: isCompactPhone ? "1fr" : "repeat(2, minmax(0, 1fr))", gap: 10 }}>
            <FieldBlock label="Pay Frequency">
              <SelectShell
                value={financialConfig?.payFrequency || "bi-weekly"}
                onChange={(value) => setReducerField("payFrequency", value as PayFrequency)}
                ariaLabel="Pay Frequency"
                options={[
                  { value: "weekly", label: "Weekly" },
                  { value: "bi-weekly", label: "Bi-Weekly" },
                  { value: "semi-monthly", label: "Semi-Monthly" },
                  { value: "monthly", label: "Monthly" },
                ]}
              />
            </FieldBlock>
            <FieldBlock label="Typical Payday">
              <SelectShell
                value={financialConfig?.payday || "Friday"}
                onChange={(value) => setReducerField("payday", value as Payday)}
                ariaLabel="Typical Payday"
                options={[
                  { value: "Monday", label: "Monday" },
                  { value: "Tuesday", label: "Tuesday" },
                  { value: "Wednesday", label: "Wednesday" },
                  { value: "Thursday", label: "Thursday" },
                  { value: "Friday", label: "Friday" },
                  { value: "Saturday", label: "Saturday" },
                  { value: "Sunday", label: "Sunday" },
                ]}
              />
            </FieldBlock>
          </div>

          {incomeType === "salary" ? (
            <div style={{ display: "grid", gridTemplateColumns: isCompactPhone ? "1fr" : "repeat(2, minmax(0, 1fr))", gap: 10 }}>
              <FieldBlock label="Standard Paycheck">
                <TextField
                  value={financialConfig?.paycheckStandard || ""}
                  onChange={(value) => setNumericField("paycheckStandard", value)}
                  ariaLabel="Standard Paycheck"
                  placeholder="0"
                  prefix="$"
                  fullWidth
                />
              </FieldBlock>
              <FieldBlock label="1st of Month Paycheck">
                <TextField
                  value={financialConfig?.paycheckFirstOfMonth || ""}
                  onChange={(value) => setNumericField("paycheckFirstOfMonth", value)}
                  ariaLabel="1st of Month Paycheck"
                  placeholder="Optional"
                  prefix="$"
                  fullWidth
                />
              </FieldBlock>
            </div>
          ) : null}

          {incomeType === "hourly" ? (
            <div style={{ display: "grid", gridTemplateColumns: isCompactPhone ? "1fr" : "repeat(2, minmax(0, 1fr))", gap: 10 }}>
              <FieldBlock label="Hourly Rate (Net)">
                <TextField
                  value={financialConfig?.hourlyRateNet || ""}
                  onChange={(value) => setNumericField("hourlyRateNet", value)}
                  placeholder="0.00"
                  prefix="$"
                  fullWidth
                />
              </FieldBlock>
              <FieldBlock label="Typical Hours">
                <TextField
                  value={financialConfig?.typicalHours || ""}
                  onChange={(value) => setNumericField("typicalHours", value)}
                  placeholder="80"
                  suffix="hrs"
                  fullWidth
                />
              </FieldBlock>
            </div>
          ) : null}

          {incomeType === "variable" ? (
            <FieldBlock label="Average Paycheck">
              <TextField
                value={financialConfig?.averagePaycheck || ""}
                onChange={(value) => setNumericField("averagePaycheck", value)}
                placeholder="0"
                prefix="$"
                fullWidth
              />
            </FieldBlock>
          ) : null}
        </div>
      </SectionCard>

      <SectionCard
        id="finance-liquidity"
        eyebrow="Liquidity"
        title="Checking Guardrails"
        description="Set your weekly spending limit and the minimum checking balance Catalyst should protect before recommending extra spending, investing, or debt payments."
        accent={T.accent.emerald}
      >
        <div style={{ display: "grid", gap: 14 }}>
          <div style={{ display: "grid", gridTemplateColumns: isCompactPhone ? "1fr" : "repeat(2, minmax(0, 1fr))", gap: 10 }}>
            <FieldBlock
              id="finance-weekly-spending"
              label="Weekly Spending Limit"
              detail="Your normal weekly discretionary target. Bills and debt payments are tracked separately."
              highlighted={highlightedTarget === "finance-weekly-spending"}
              detailMinHeight={isCompactPhone ? undefined : 72}
            >
              <TextField
                value={financialConfig?.weeklySpendAllowance || ""}
                onChange={(value) => setNumericField("weeklySpendAllowance", value)}
                ariaLabel="Weekly Spending Limit"
                placeholder="0"
                prefix="$"
                fullWidth
              />
            </FieldBlock>
            <FieldBlock
              id="finance-liquid-cash-floor"
              label="Checking Floor"
              detail="Minimum amount to leave in checking. Weekly spending and upcoming checking-funded bills are accounted for separately."
              highlighted={highlightedTarget === "finance-liquid-cash-floor"}
              detailMinHeight={isCompactPhone ? undefined : 72}
            >
              <TextField
                value={financialConfig?.emergencyFloor || ""}
                onChange={(value) => setNumericField("emergencyFloor", value)}
                ariaLabel="Checking Floor"
                placeholder="0"
                prefix="$"
                fullWidth
              />
            </FieldBlock>
          </div>
          <NoticeBanner
            tone="info"
            compact
            title="How The Floor Works"
            message="Catalyst protects this checking amount, then accounts for your weekly spending target and upcoming checking-funded bills before treating cash as available. Savings and investments do not count toward the floor."
          />
        </div>
      </SectionCard>

      <SectionCard
        id="finance-housing"
        eyebrow="Housing"
        title="Housing situation"
        description="Use this only when housing affects your baseline obligations or liquidity plan."
        accent={T.accent.primary}
      >
        <div style={{ display: "grid", gap: 14 }}>
          <div>
            <Label style={{ marginBottom: 8 }}>Housing Type</Label>
            <ChoicePills<HousingType>
              value={housingType}
              onChange={(value) => setReducerField("housingType", value as HousingType)}
              options={[
                { value: "", label: "Unspecified" },
                { value: "rent", label: "Renting" },
                { value: "own", label: "Homeowner" },
              ]}
            />
          </div>
          {housingType === "rent" ? (
            <FieldBlock label="Monthly Rent" detail="Use the all-in recurring rent amount that materially impacts your plan.">
              <TextField
                value={financialConfig?.monthlyRent || ""}
                onChange={(value) => setNumericField("monthlyRent", value)}
                ariaLabel="Monthly Rent"
                placeholder="0"
                prefix="$"
                fullWidth
              />
            </FieldBlock>
          ) : null}
          {housingType === "own" ? (
            <FieldBlock label="Mortgage (PITI)" detail="Use the recurring all-in homeowner payment if it shapes weekly liquidity.">
              <TextField
                value={financialConfig?.mortgagePayment || ""}
                onChange={(value) => setNumericField("mortgagePayment", value)}
                ariaLabel="Mortgage (PITI)"
                placeholder="0"
                prefix="$"
                fullWidth
              />
            </FieldBlock>
          ) : null}
          {!housingType ? (
            <NoticeBanner
              tone="info"
              compact
              title="Optional"
              message="Leave housing unset if it is already captured elsewhere and does not change your weekly cash sequencing."
            />
          ) : null}
        </div>
      </SectionCard>

      <SectionCard
        id="finance-sandbox"
        eyebrow="What-if"
        title="Pressure-test changes"
        description="Save a clean baseline, then model a relocation, salary change, or major expense without rewriting your live profile."
        action={!proEnabled ? <Badge variant="purple">Pro</Badge> : undefined}
        accent={T.status.amber}
      >
        <div style={{ display: "grid", gap: 12 }}>
          <div
            style={{
              borderTop: `1px solid ${T.status.amber}24`,
              borderBottom: `1px solid ${T.border.subtle}`,
              background: "transparent",
              padding: "14px",
              display: "flex",
              alignItems: "flex-start",
              gap: 12,
            }}
          >
            <div
              style={{
                width: 40,
                height: 40,
                borderRadius: 12,
                background: `${T.accent.emerald}18`,
                border: `1px solid ${T.accent.emerald}26`,
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                flexShrink: 0,
              }}
            >
              <Layers size={18} color={T.accent.emerald} strokeWidth={2.4} />
            </div>
            <div style={{ flex: 1, minWidth: 0 }}>
              <div style={{ fontSize: 12, fontWeight: 850, color: T.text.primary, lineHeight: 1.25 }}>
                Baseline what-if
              </div>
              <div style={{ fontSize: 12, lineHeight: 1.55, color: T.text.secondary, marginTop: 5 }}>
                Keep one trusted baseline, then test alternatives without losing the profile your audits are built on.
              </div>
            </div>
          </div>

          <div style={{ display: "grid", gridTemplateColumns: isCompactPhone ? "1fr" : "repeat(2, minmax(0, 1fr))", gap: 10 }}>
            <button
              type="button"
              onClick={() => {
                haptic.medium();
                void (async () => {
                  await db.set(BASELINE_CONFIG_KEY, financialConfig);
                  try {
                    localStorage.removeItem("catalyst_baseline_config");
                  } catch {
                    void 0;
                  }
                  window.toast?.success?.("Baseline snapshot saved.");
                })();
              }}
              disabled={!proEnabled}
              className="hover-btn"
              style={{
                ...fieldCardStyle,
                minHeight: FIELD_HEIGHT,
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                gap: 8,
                color: proEnabled ? T.text.primary : T.text.dim,
                cursor: proEnabled ? "pointer" : "not-allowed",
                opacity: proEnabled ? 1 : 0.64,
                fontSize: 12,
                fontWeight: 800,
              }}
            >
              <Save size={14} color={proEnabled ? T.text.secondary : T.text.dim} />
              Save Baseline
            </button>
            <button
              type="button"
              onClick={() => {
                haptic.light();
                void (async () => {
                  const savedBaseline = await db.get(BASELINE_CONFIG_KEY);
                  if (savedBaseline && typeof savedBaseline === "object") {
                    setFinancialConfig(savedBaseline);
                    window.toast?.success?.("Baseline restored.");
                    return;
                  }

                  try {
                    const legacyBaseline = localStorage.getItem("catalyst_baseline_config");
                    if (!legacyBaseline) {
                      window.toast?.error?.("No baseline saved.");
                      return;
                    }
                    const parsedBaseline = JSON.parse(legacyBaseline);
                    await db.set(BASELINE_CONFIG_KEY, parsedBaseline);
                    localStorage.removeItem("catalyst_baseline_config");
                    setFinancialConfig(parsedBaseline);
                    window.toast?.success?.("Baseline restored.");
                  } catch {
                    window.toast?.error?.("Saved baseline is corrupted.");
                  }
                })();
              }}
              disabled={!proEnabled}
              className="hover-btn"
              style={{
                ...fieldCardStyle,
                minHeight: FIELD_HEIGHT,
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                gap: 8,
                color: proEnabled ? T.accent.emerald : T.text.dim,
                cursor: proEnabled ? "pointer" : "not-allowed",
                opacity: proEnabled ? 1 : 0.64,
                fontSize: 12,
                fontWeight: 800,
                border: `1px dashed ${proEnabled ? `${T.accent.emerald}50` : T.border.subtle}`,
                background: proEnabled ? `${T.accent.emerald}08` : "transparent",
              }}
            >
              <RefreshCw size={14} color={proEnabled ? T.accent.emerald : T.text.dim} />
              Restore
            </button>
          </div>

          {!proEnabled ? (
            <div
              style={{
                borderTop: `1px solid ${T.accent.primary}24`,
                borderBottom: `1px solid ${T.border.subtle}`,
                background: "transparent",
                padding: "14px",
                borderColor: `${T.accent.primary}35`,
              }}
            >
              <div style={{ fontSize: 10, fontWeight: 900, color: T.accent.primary, textTransform: "uppercase", letterSpacing: "0.12em", fontFamily: T.font.mono }}>
                Pro feature
              </div>
              <div style={{ marginTop: 6, fontSize: 12, lineHeight: 1.55, color: T.text.secondary }}>
                What-if mode models big changes without disturbing your live profile.
              </div>
              <button
                type="button"
                onClick={() => setShowPaywall(true)}
                style={{
                  width: "100%",
                  minHeight: FIELD_HEIGHT,
                  marginTop: 12,
                  borderRadius: T.radius.md,
                  border: "none",
                  background: T.accent.primary,
                  color: "#fff",
                  fontSize: 12,
                  fontWeight: 850,
                  cursor: "pointer",
                }}
              >
                Unlock Pro
              </button>
            </div>
          ) : null}
        </div>
      </SectionCard>
    </div>
  );
}
