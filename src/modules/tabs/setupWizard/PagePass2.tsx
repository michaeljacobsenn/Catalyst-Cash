import { InlineTooltip } from "../../ui.js";
import { T } from "../../constants.js";
import type { SetupWizardCombinedData, SetupWizardUpdate } from "./state.js";
import { SETUP_DEFAULT_REGISTRY } from "./defaultRegistry.js";
import type { SetupValueOrigins } from "./setupDefaults.js";
import { currencySymbol, displayNumberValue, NavRow, WizardCallout, WizardPageLead, WizardSection, WizField, WizFieldStack, WizInput, WizToggle } from "./primitives.js";

interface PagePassSharedProps {
  data: SetupWizardCombinedData;
  onChange: SetupWizardUpdate<SetupWizardCombinedData>;
  onNext: () => void;
  onBack: () => void;
  onSkip: () => void;
  valueOrigins?: SetupValueOrigins;
}

export function PagePass2({ data, onChange, onNext, onBack, onSkip, valueOrigins = {} }: PagePassSharedProps) {
  const currency = currencySymbol(data.currencyCode);
  const defaultAprHint = valueOrigins.defaultAPR === "user"
    ? "Your chosen fallback for balances without a known APR"
    : valueOrigins.defaultAPR === "restored"
      ? "Restored fallback for balances without a known APR"
      : SETUP_DEFAULT_REGISTRY.defaultAPR.explanation;
  return (
    <div>
      <WizardCallout>
        <div style={{ fontSize: 12, fontWeight: 850, color: T.text.primary, marginBottom: 4 }}>Optional, but improves accuracy</div>
        <div style={{ fontSize: 12, color: T.text.secondary, lineHeight: 1.5 }}>
          If you skip this, Catalyst will still work. These settings mostly improve reserve targets, debt-vs-save
          decisions, and tax-aware recommendations.
        </div>
      </WizardCallout>

      <WizardPageLead title="Your Wealth Targets">
        These guardrails tell Catalyst when cash should stay liquid and when it is genuinely safe to invest or attack debt.
      </WizardPageLead>

      <WizardSection nested>
        <WizFieldStack>
        <WizField label={<InlineTooltip term="Floor">Checking floor</InlineTooltip>} hint="The absolute minimum balance you want your checking account to hold at all times.">
          <WizInput
            type="number"
            inputMode="decimal"
            pattern="[0-9]*[.,]?[0-9]*"
            value={displayNumberValue(data.emergencyFloor)}
            onChange={v => onChange("emergencyFloor", v)}
            placeholder="1000"
            prefix={currency}
          />
        </WizField>
        <WizardCallout>
          A good default is enough cash to absorb one messy week without overdrafting.
        </WizardCallout>

          <WizField label="Optimal reserve target" hint="The ideal balance indicating your checking is fully healthy.">
            <WizInput
              type="number"
              inputMode="decimal"
              pattern="[0-9]*[.,]?[0-9]*"
              value={displayNumberValue(data.greenStatusTarget)}
              onChange={v => onChange("greenStatusTarget", v)}
              placeholder="3000"
              prefix={currency}
            />
          </WizField>

        <WizField label={<InlineTooltip term="Emergency reserve">Vault / emergency target</InlineTooltip>} hint="The total savings goal for your standalone emergency fund.">
          <WizInput
            type="number"
            inputMode="decimal"
            pattern="[0-9]*[.,]?[0-9]*"
            value={displayNumberValue(data.emergencyReserveTarget)}
            onChange={v => onChange("emergencyReserveTarget", v)}
            placeholder="15000"
            prefix={currency}
          />
        </WizField>
        <WizardCallout>
          A 3-6 month runway is a strong target, but a smaller starter reserve is still worth defining.
        </WizardCallout>
        </WizFieldStack>
      </WizardSection>

      <WizardSection
        nested
        title="Taxes (The boring but important stuff)"
        description="This helps Catalyst calculate the true ROI of your debt payoff and investments."
      >
        <WizFieldStack>
        <WizField label="Marginal tax bracket" hint="Your highest combined federal + state income tax bracket.">
          <WizInput
            type="number"
            inputMode="decimal"
            pattern="[0-9]*[.,]?[0-9]*"
            value={displayNumberValue(data.taxBracketPercent)}
            onChange={v => onChange("taxBracketPercent", v)}
            placeholder="24"
            suffix="%"
          />
        </WizField>

        <WizToggle
          label="1099 / Self-Employed"
          sub="Enables tracking for estimated quarterly tax payments."
          checked={data.isContractor}
          onChange={v => onChange("isContractor", v)}
        />
        </WizFieldStack>
      </WizardSection>

      <WizardSection
        nested
        title="Debt Defaults"
        description="Used only when a card or debt is missing its own APR."
      >
        <WizField label="Default APR" hint={defaultAprHint}>
          <WizInput
            type="number"
            inputMode="decimal"
            pattern="[0-9]*[.,]?[0-9]*"
            value={displayNumberValue(data.defaultAPR)}
            onChange={v => onChange("defaultAPR", v)}
            placeholder="24.99"
            suffix="%"
          />
        </WizField>
      </WizardSection>

      <NavRow onBack={onBack} onNext={onNext} onSkip={onSkip} />
    </div>
  );
}
