import type { SavingsGoal } from "../../../types/index.js";
import type { SetupWizardCombinedData, SetupWizardUpdate } from "./state.js";
import { currencySymbol, displayNumberValue, NavRow, WizardSection, WizField, WizFieldRow, WizInput } from "./primitives.js";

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
  return Number.isFinite(parsed) ? Math.max(0, parsed) : 0;
}

function nextGoal(current: SavingsGoal | null, patch: Partial<SavingsGoal>): SavingsGoal {
  const id = current?.id || `setup-goal-${Date.now()}`;
  return { id, name: "Savings Goal", mode: "manual", currentAmount: 0, saved: 0, ...current, ...patch };
}

export function PageSafety({ data, onChange, savingsGoal, onSavingsGoalChange, onNext, onBack, onSkip }: PageSafetyProps) {
  const currency = currencySymbol(data.currencyCode);
  const goalTarget = savingsGoal?.targetAmount || savingsGoal?.target || 0;

  const updateGoalName = (value: string) => {
    const name = value.slice(0, 48);
    if (!name.trim() && Number(goalTarget) <= 0) {
      onSavingsGoalChange(null);
      return;
    }
    onSavingsGoalChange(nextGoal(savingsGoal, { name }));
  };

  const updateGoalTarget = (value: string) => {
    const target = numericInput(value);
    if (target <= 0 && !String(savingsGoal?.name || "").trim()) {
      onSavingsGoalChange(null);
      return;
    }
    onSavingsGoalChange(nextGoal(savingsGoal, { targetAmount: target, target }));
  };

  return (
    <div>
      <WizardSection
        nested
        title="Checking Floor"
        description="Set the minimum Catalyst should leave in checking before recommending extra debt payments or investing."
      >
        <WizField
          label="Protected Amount"
          hint="Weekly spending and upcoming checking-funded bills are added automatically."
        >
          <WizInput
            type="number"
            inputMode="decimal"
            pattern="[0-9]*[.,]?[0-9]*"
            value={displayNumberValue(data.emergencyFloor)}
            onChange={(value) => onChange("emergencyFloor", value)}
            placeholder="1000"
            prefix={currency}
          />
        </WizField>
      </WizardSection>

      <WizardSection
        nested
        title="Savings Goal"
        description="Optional. Add one goal now, then refine it in Vault anytime."
      >
        <WizFieldRow>
          <WizField label="Goal Name">
            <WizInput value={savingsGoal?.name || ""} onChange={updateGoalName} placeholder="Emergency Fund" />
          </WizField>
          <WizField label="Target Amount">
            <WizInput
              type="number"
              inputMode="decimal"
              pattern="[0-9]*[.,]?[0-9]*"
              value={goalTarget || ""}
              onChange={updateGoalTarget}
              placeholder="5000"
              prefix={currency}
            />
          </WizField>
        </WizFieldRow>
      </WizardSection>

      <NavRow onBack={onBack} onNext={onNext} onSkip={onSkip} />
    </div>
  );
}
