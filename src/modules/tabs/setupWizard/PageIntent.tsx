import type { MoneyFeeling, OnboardingProfile, UserIntentId } from "../../../types/index.js";
import { IntentSelector } from "../../onboarding/IntentSelector.js";
import { T } from "../../constants.js";
import { trackFunnel } from "../../funnelAnalytics.js";
import { ArrowLeft, ArrowRight } from "../../icons.js";
import { WizardSection } from "./primitives.js";

interface PageIntentProps {
  profile: OnboardingProfile | null;
  onChange: (profile: OnboardingProfile) => void;
  onNext: () => void;
  onBack: () => void;
  onSkip?: () => void;
}

function buildProfile(
  intents: UserIntentId[],
  moneyFeeling: MoneyFeeling | null,
  allModules: boolean,
  existing: OnboardingProfile | null
): OnboardingProfile {
  return {
    version: 1,
    intents,
    moneyFeeling,
    allModules,
    capturedAt: existing?.capturedAt || new Date().toISOString(),
    completedModules: existing?.completedModules || [],
  };
}

function IntentActionRow({
  onBack,
  onSkip,
  onNext,
  disabled,
}: {
  onBack: () => void;
  onSkip?: () => void;
  onNext: () => void;
  disabled: boolean;
}) {
  const primaryBg = disabled ? T.bg.surface : T.accent.primary;
  const primaryColor = disabled ? T.text.dim : T._mode === "light" ? "#fff" : T.text.prominent;
  return (
    <div
      style={{
        position: "sticky",
        bottom: 0,
        zIndex: 10,
        display: "grid",
        gridTemplateColumns: "auto 1fr",
        alignItems: "center",
        gap: 12,
        marginTop: 14,
        padding: "12px 0 calc(env(safe-area-inset-bottom, 0px) + 10px)",
        background: `linear-gradient(to top, ${T.bg.base} 88%, ${T.bg.base}E6 96%, ${T.bg.base}00 100%)`,
      }}
    >
      <div style={{ display: "flex", alignItems: "center", gap: 8, minWidth: 0 }}>
        <button
          type="button"
          className="wiz-btn"
          onClick={onBack}
          style={{
            minHeight: 42,
            padding: "9px 10px",
            border: "none",
            background: "transparent",
            color: T.accent.primary,
            fontFamily: T.font.sans,
            fontSize: 13,
            fontWeight: 850,
            display: "inline-flex",
            alignItems: "center",
            gap: 7,
            cursor: "pointer",
          }}
        >
          <ArrowLeft aria-hidden="true" size={16} />
          Back
        </button>
        {onSkip ? (
          <button
            type="button"
            className="wiz-btn"
            onClick={onSkip}
            style={{
              minHeight: 42,
              padding: "9px 10px",
              border: "none",
              background: "transparent",
              color: T.text.dim,
              fontFamily: T.font.sans,
              fontSize: 12,
              fontWeight: 850,
              cursor: "pointer",
            }}
          >
            Skip
          </button>
        ) : null}
      </div>
      <button
        type="button"
        className="wiz-btn"
        disabled={disabled}
        onClick={disabled ? undefined : onNext}
        style={{
          justifySelf: "end",
          minHeight: 46,
          minWidth: 156,
          padding: "11px 16px",
          borderRadius: 999,
          border: `1px solid ${disabled ? T.border.subtle : T.accent.primary}`,
          background: primaryBg,
          color: primaryColor,
          boxShadow: "none",
          opacity: disabled ? 0.62 : 1,
          fontFamily: T.font.sans,
          fontSize: 13,
          fontWeight: 900,
          display: "inline-flex",
          alignItems: "center",
          justifyContent: "center",
          gap: 8,
          cursor: disabled ? "not-allowed" : "pointer",
          whiteSpace: "nowrap",
        }}
      >
        Shape my setup
        <ArrowRight aria-hidden="true" size={16} />
      </button>
    </div>
  );
}

export function PageIntent({ profile, onChange, onNext, onBack, onSkip }: PageIntentProps) {
  const intents = profile?.intents || [];
  const moneyFeeling = profile?.moneyFeeling || null;
  const allModules = Boolean(profile?.allModules);
  const canContinue = intents.length > 0 || allModules;

  const commitAndContinue = () => {
    if (!canContinue) return;
    void trackFunnel("setup_intent_selected", {
      intents,
      coverage: allModules ? "complete" : "focused",
      ...(moneyFeeling ? { moneyFeeling } : {}),
    });
    onNext();
  };

  return (
    <div>
      <WizardSection nested style={{ marginBottom: 0, paddingBottom: 76 }}>
        <IntentSelector
          compact
          intents={intents}
          moneyFeeling={moneyFeeling}
          allModules={allModules}
          onIntentsChange={(nextIntents) => onChange(buildProfile(nextIntents, moneyFeeling, allModules, profile))}
          onMoneyFeelingChange={(nextFeeling) => onChange(buildProfile(intents, nextFeeling, allModules, profile))}
          onAllModulesChange={(nextAllModules) => onChange(buildProfile(intents, moneyFeeling, nextAllModules, profile))}
        />
      </WizardSection>

      <IntentActionRow onBack={onBack} onNext={commitAndContinue} {...(onSkip ? { onSkip } : {})} disabled={!canContinue} />
    </div>
  );
}
