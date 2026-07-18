import type { MoneyFeeling, OnboardingProfile, UserIntentId } from "../../../types/index.js";
import { IntentSelector } from "../../onboarding/IntentSelector.js";
import { trackFunnel } from "../../funnelAnalytics.js";
import { NavRow, WizardSection } from "./primitives.js";

interface PageIntentProps {
  profile: OnboardingProfile | null;
  onChange: (profile: OnboardingProfile) => void;
  onNext: () => void;
  onBack: () => void;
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

export function PageIntent({ profile, onChange, onNext, onBack }: PageIntentProps) {
  const intents = profile?.intents || [];
  const moneyFeeling = profile?.moneyFeeling || null;
  const allModules = profile?.allModules ?? true;
  const canContinue = intents.length > 0 || allModules;

  const commitAndContinue = () => {
    if (!canContinue) return;
    if (!profile) {
      onChange(buildProfile(intents, moneyFeeling, allModules, null));
    }
    void trackFunnel("setup_intent_selected", {
      intents,
      coverage: allModules ? "complete" : "focused",
      ...(moneyFeeling ? { moneyFeeling } : {}),
    });
    onNext();
  };

  return (
    <div>
      <WizardSection nested style={{ marginBottom: 0 }}>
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

      <NavRow
        onBack={onBack}
        onNext={commitAndContinue}
        nextLabel="Shape My Setup"
        nextDisabled={!canContinue}
      />
    </div>
  );
}
