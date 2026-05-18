import { InlineTooltip } from "../../ui.js";
import { T } from "../../constants.js";
import type { SetupWizardCombinedData, SetupWizardUpdate } from "../SetupWizard.js";
import { NavRow, WizardCallout, WizardPageLead, WizardSection, WizField, WizInput, WizToggle } from "./primitives.js";

interface PagePassSharedProps {
  data: SetupWizardCombinedData;
  onChange: SetupWizardUpdate<SetupWizardCombinedData>;
  onNext: () => void;
  onBack: () => void;
  onSkip: () => void;
}

export function PagePass2({ data, onChange, onNext, onBack, onSkip }: PagePassSharedProps) {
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

      <WizardSection
        nested
        style={{
          marginBottom: 16,
        }}
      >
        <WizField label={<InlineTooltip term="Floor">Checking Floor ($)</InlineTooltip>} hint="The absolute minimum balance you want your checking account to hold at all times.">
          <WizInput
            type="number"
            inputMode="decimal"
            pattern="[0-9]*[.,]?[0-9]*"
            value={data.emergencyFloor}
            onChange={v => onChange("emergencyFloor", v)}
            placeholder="e.g. 1000"
          />
        </WizField>
        <WizardCallout>
          A good default is enough cash to absorb one messy week without overdrafting.
        </WizardCallout>

        <div style={{ marginTop: 14 }}>
          <WizField label="Optimal Reserve Target ($)" hint="The ideal balance indicating your checking is fully healthy.">
            <WizInput
              type="number"
              inputMode="decimal"
              pattern="[0-9]*[.,]?[0-9]*"
              value={data.greenStatusTarget}
              onChange={v => onChange("greenStatusTarget", v)}
              placeholder="e.g. 3000"
            />
          </WizField>
        </div>

        <WizField label={<InlineTooltip term="Emergency reserve">Vault / Emergency Target ($)</InlineTooltip>} hint="The total savings goal for your standalone emergency fund.">
          <WizInput
            type="number"
            inputMode="decimal"
            pattern="[0-9]*[.,]?[0-9]*"
            value={data.emergencyReserveTarget}
            onChange={v => onChange("emergencyReserveTarget", v)}
            placeholder="e.g. 15000"
          />
        </WizField>
        <WizardCallout>
          A 3-6 month runway is a strong target, but a smaller starter reserve is still worth defining.
        </WizardCallout>
      </WizardSection>

      <WizardSection
        nested
        title="Taxes (The boring but important stuff)"
        description="This helps Catalyst calculate the true ROI of your debt payoff and investments."
        style={{
          marginBottom: 16,
        }}
      >
        <WizField label="Marginal Tax Bracket (%)" hint="Your highest combined federal + state income tax bracket.">
          <WizInput
            type="number"
            inputMode="decimal"
            pattern="[0-9]*[.,]?[0-9]*"
            value={data.taxBracketPercent}
            onChange={v => onChange("taxBracketPercent", v)}
            placeholder="e.g. 24"
          />
        </WizField>

        <WizToggle
          label="1099 / Self-Employed"
          sub="Enables tracking for estimated quarterly tax payments."
          checked={data.isContractor}
          onChange={v => onChange("isContractor", v)}
        />
      </WizardSection>

      <WizardSection
        nested
        title="Debt Defaults"
        description="Used only when a card or debt is missing its own APR."
      >
        <WizField label="Default APR (%)" hint="Safe fallback for new unpaid balances without a known APR">
          <WizInput
            type="number"
            inputMode="decimal"
            pattern="[0-9]*[.,]?[0-9]*"
            value={data.defaultAPR}
            onChange={v => onChange("defaultAPR", v)}
            placeholder="e.g. 24.99"
          />
        </WizField>
      </WizardSection>

      <NavRow onBack={onBack} onNext={onNext} onSkip={onSkip} />
    </div>
  );
}
