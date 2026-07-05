import { InlineTooltip } from "../../ui.js";
import type { SavingsGoal } from "../../../types/index.js";
import { T } from "../../constants.js";
import type { SetupWizardCombinedData, SetupWizardUpdate } from "../SetupWizard.js";
import { NavRow, WizardCallout, WizardPageLead, WizardSection, WizField, WizInput, WizToggle } from "./primitives.js";

interface PageSafetyProps {
  data: SetupWizardCombinedData;
  onChange: SetupWizardUpdate<SetupWizardCombinedData>;
  savingsGoal: SavingsGoal | null;
  onSavingsGoalChange: (goal: SavingsGoal | null) => void;
  onNext: () => void;
  onBack: () => void;
  onSkip: () => void;
}

function numericInput(value: string) {
  const parsed = Number(String(value || "").replace(/,/g, "."));
  return Number.isFinite(parsed) ? parsed : 0;
}

function nextGoal(current: SavingsGoal | null, patch: Partial<SavingsGoal>): SavingsGoal {
  const id = current?.id || `setup-goal-${Date.now()}`;
  return { id, name: "Emergency fund", mode: "manual", currentAmount: 0, saved: 0, ...current, ...patch };
}

export function PageSafety({ data, onChange, savingsGoal, onSavingsGoalChange, onNext, onBack, onSkip }: PageSafetyProps) {
  return (
    <div>
      <WizardCallout>
        <div style={{ fontSize: 12, fontWeight: 850, color: T.text.primary, marginBottom: 4 }}>Safety before speed</div>
        <div style={{ fontSize: 12, color: T.text.secondary, lineHeight: 1.5 }}>
          These guardrails tell Catalyst when to protect cash, when to save, and when debt payoff can accelerate.
        </div>
      </WizardCallout>

      <WizardPageLead title="What should your plan protect?">
        Set the floor and buffer that keep recommendations from getting too aggressive.
      </WizardPageLead>

      <WizardSection nested style={{ marginBottom: 16 }}>
        <WizField label={<InlineTooltip term="Floor">Checking Floor ($)</InlineTooltip>} hint="The absolute minimum balance you want checking to hold.">
          <WizInput type="number" inputMode="decimal" value={data.emergencyFloor} onChange={(value) => onChange("emergencyFloor", value)} placeholder="1000" />
        </WizField>
        <WizField label="Checking Buffer ($)" hint="Extra day-to-day cushion above the floor. This field was previously saved but not shown in setup.">
          <WizInput type="number" inputMode="decimal" value={data.checkingBuffer} onChange={(value) => onChange("checkingBuffer", value)} placeholder="500" />
        </WizField>
        <WizField label="Healthy Checking Target ($)" hint="The balance that feels fully safe.">
          <WizInput type="number" inputMode="decimal" value={data.greenStatusTarget} onChange={(value) => onChange("greenStatusTarget", value)} placeholder="3000" />
        </WizField>
        <WizField label={<InlineTooltip term="Emergency reserve">Vault / Emergency Target ($)</InlineTooltip>} hint="Standalone emergency fund target.">
          <WizInput type="number" inputMode="decimal" value={data.emergencyReserveTarget} onChange={(value) => onChange("emergencyReserveTarget", value)} placeholder="15000" />
        </WizField>
      </WizardSection>

      <WizardSection nested title="Named savings goal" description="Optional. One goal is enough to make the preview concrete." style={{ marginBottom: 16 }}>
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(190px, 1fr))", gap: 10 }}>
          <WizField label="Goal name">
            <WizInput value={savingsGoal?.name || ""} onChange={(value) => onSavingsGoalChange(nextGoal(savingsGoal, { name: value.slice(0, 48) }))} placeholder="Emergency fund" />
          </WizField>
          <WizField label="Target ($)">
            <WizInput type="number" inputMode="decimal" value={savingsGoal?.targetAmount ?? savingsGoal?.target ?? ""} onChange={(value) => onSavingsGoalChange(nextGoal(savingsGoal, { targetAmount: numericInput(value), target: numericInput(value) }))} placeholder="5000" />
          </WizField>
          <WizField label="Target date">
            <WizInput type="date" value={savingsGoal?.targetDate || ""} onChange={(value) => onSavingsGoalChange(nextGoal(savingsGoal, { targetDate: value }))} />
          </WizField>
        </div>
      </WizardSection>

      <WizardSection nested title="Taxes and debt defaults" description="Used only when recommendations need safe fallbacks.">
        <WizField label="Marginal Tax Bracket (%)">
          <WizInput type="number" inputMode="decimal" value={data.taxBracketPercent} onChange={(value) => onChange("taxBracketPercent", value)} placeholder="24" />
        </WizField>
        <WizToggle label="1099 / Self-Employed" sub="Enables tracking for estimated quarterly tax payments." checked={data.isContractor} onChange={(value) => onChange("isContractor", value)} />
        <WizField label="Default APR (%)" hint="Safe fallback for balances without known APR.">
          <WizInput type="number" inputMode="decimal" value={data.defaultAPR} onChange={(value) => onChange("defaultAPR", value)} placeholder="24.99" />
        </WizField>
      </WizardSection>

      <NavRow onBack={onBack} onNext={onNext} onSkip={onSkip} />
    </div>
  );
}
