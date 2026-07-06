import { InlineTooltip } from "../../ui.js";
import type { SavingsGoal } from "../../../types/index.js";
import { T } from "../../constants.js";
import type { SetupWizardCombinedData, SetupWizardUpdate } from "../SetupWizard.js";
import { currencySymbol, displayNumberValue, NavRow, WizardCallout, WizardPageLead, WizardSection, WizField, WizFieldRow, WizFieldStack, WizInput, WizToggle } from "./primitives.js";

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
  const currency = currencySymbol(data.currencyCode);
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

      <WizardSection nested>
        <WizFieldStack>
        <WizField label={<InlineTooltip term="Floor">Checking floor</InlineTooltip>} hint="The absolute minimum balance you want checking to hold.">
          <WizInput type="number" inputMode="decimal" value={displayNumberValue(data.emergencyFloor)} onChange={(value) => onChange("emergencyFloor", value)} placeholder="1000" prefix={currency} />
        </WizField>
        <WizField label="Checking buffer" hint="Extra day-to-day cushion above the floor.">
          <WizInput type="number" inputMode="decimal" value={displayNumberValue(data.checkingBuffer)} onChange={(value) => onChange("checkingBuffer", value)} placeholder="500" prefix={currency} />
        </WizField>
        <WizField label="Healthy checking target" hint="The balance that feels fully safe.">
          <WizInput type="number" inputMode="decimal" value={displayNumberValue(data.greenStatusTarget)} onChange={(value) => onChange("greenStatusTarget", value)} placeholder="3000" prefix={currency} />
        </WizField>
        <WizField label={<InlineTooltip term="Emergency reserve">Vault / emergency target</InlineTooltip>} hint="Standalone emergency fund target.">
          <WizInput type="number" inputMode="decimal" value={displayNumberValue(data.emergencyReserveTarget)} onChange={(value) => onChange("emergencyReserveTarget", value)} placeholder="15000" prefix={currency} />
        </WizField>
        </WizFieldStack>
      </WizardSection>

      <WizardSection nested title="Named savings goal" description="Optional. One goal is enough to make the preview concrete.">
        <WizFieldRow columns={3}>
          <WizField label="Goal name">
            <WizInput value={savingsGoal?.name || ""} onChange={(value) => onSavingsGoalChange(nextGoal(savingsGoal, { name: value.slice(0, 48) }))} placeholder="Emergency fund" />
          </WizField>
          <WizField label="Target">
            <WizInput type="number" inputMode="decimal" value={savingsGoal?.targetAmount || savingsGoal?.target || ""} onChange={(value) => onSavingsGoalChange(nextGoal(savingsGoal, { targetAmount: numericInput(value), target: numericInput(value) }))} placeholder="5000" prefix={currency} />
          </WizField>
          <WizField label="Target date">
            <WizInput type="date" value={savingsGoal?.targetDate || ""} onChange={(value) => onSavingsGoalChange(nextGoal(savingsGoal, { targetDate: value }))} />
          </WizField>
        </WizFieldRow>
      </WizardSection>

      <WizardSection nested title="Taxes and debt defaults" description="Used only when recommendations need safe fallbacks.">
        <WizFieldStack>
        <WizField label="Marginal tax bracket">
          <WizInput type="number" inputMode="decimal" value={displayNumberValue(data.taxBracketPercent)} onChange={(value) => onChange("taxBracketPercent", value)} placeholder="24" suffix="%" />
        </WizField>
        <WizToggle label="1099 / Self-Employed" sub="Enables tracking for estimated quarterly tax payments." checked={data.isContractor} onChange={(value) => onChange("isContractor", value)} />
        <WizField label="Default APR" hint="Safe fallback for balances without known APR.">
          <WizInput type="number" inputMode="decimal" value={displayNumberValue(data.defaultAPR)} onChange={(value) => onChange("defaultAPR", value)} placeholder="24.99" suffix="%" />
        </WizField>
        </WizFieldStack>
      </WizardSection>

      <NavRow onBack={onBack} onNext={onNext} onSkip={onSkip} />
    </div>
  );
}
