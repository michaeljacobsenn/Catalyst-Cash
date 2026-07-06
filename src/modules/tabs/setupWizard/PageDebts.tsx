import type { NonCardDebt } from "../../../types/index.js";
import { T } from "../../constants.js";
import { currencySymbol, NavRow, WizardCallout, WizardChoiceTile, WizardPageLead, WizardSection, WizField, WizFieldRow, WizFieldStack, WizInput, WizSelect } from "./primitives.js";

interface PageDebtsProps {
  debts: NonCardDebt[];
  onDebtsChange: (debts: NonCardDebt[]) => void;
  creditScore: string;
  creditUtilization: string;
  currencyCode: string;
  onCreditScoreChange: (value: string) => void;
  onCreditUtilizationChange: (value: string) => void;
  onNext: () => void;
  onBack: () => void;
  onSkip: () => void;
}

const debtTypes = [
  { value: "student", label: "Student loan" },
  { value: "auto", label: "Auto loan" },
  { value: "personal", label: "Personal loan" },
  { value: "collections", label: "Collections" },
  { value: "other", label: "Other" },
];

function newDebt(): NonCardDebt {
  const id = typeof crypto !== "undefined" && crypto.randomUUID ? crypto.randomUUID() : `setup-debt-${Date.now()}`;
  return { id, name: "", balance: 0, apr: 0, minPayment: 0, type: "other" };
}

function numericInput(value: string) {
  const parsed = Number(String(value || "").replace(/,/g, "."));
  return Number.isFinite(parsed) ? parsed : 0;
}

export function PageDebts({
  debts,
  onDebtsChange,
  creditScore,
  creditUtilization,
  currencyCode,
  onCreditScoreChange,
  onCreditUtilizationChange,
  onNext,
  onBack,
  onSkip,
}: PageDebtsProps) {
  const currency = currencySymbol(currencyCode);
  const rows = debts.length > 0 ? debts : [newDebt()];
  const updateDebt = (index: number, patch: Partial<NonCardDebt>) => {
    const next = [...rows];
    next[index] = { ...next[index], ...patch } as NonCardDebt;
    onDebtsChange(next);
  };
  const removeDebt = (index: number) => onDebtsChange(rows.filter((_, rowIndex) => rowIndex !== index));

  return (
    <div>
      <WizardCallout>
        <div style={{ fontSize: 12, fontWeight: 850, color: T.text.primary, marginBottom: 4 }}>Balances are enough to start</div>
        <div style={{ fontSize: 12, color: T.text.secondary, lineHeight: 1.5 }}>
          Add any non-card debts you want the first audit to consider. APR and minimum payment make the payoff estimate sharper.
        </div>
      </WizardCallout>

      <WizardPageLead title="What debts should Catalyst include?">
        Loans, collections, and other balances shape payoff priority alongside credit cards.
      </WizardPageLead>

      <WizFieldStack>
        {rows.map((debt, index) => (
          <WizardSection key={debt.id || index} nested style={{ borderBottom: `1px solid ${T.border.subtle}`, paddingBottom: 12 }}>
            <div style={{ display: "flex", justifyContent: "space-between", gap: 10, alignItems: "center", marginBottom: 10 }}>
              <div style={{ fontSize: 12, fontWeight: 850, color: T.text.primary }}>Debt {index + 1}</div>
              {rows.length > 1 ? (
                <button type="button" onClick={() => removeDebt(index)} style={{ border: "none", background: "transparent", color: T.text.dim, fontSize: 12, fontWeight: 800, cursor: "pointer" }}>
                  Remove
                </button>
              ) : null}
            </div>
            <WizFieldStack>
            <WizFieldRow>
              <WizField label="Name">
                <WizInput value={debt.name || ""} onChange={(value) => updateDebt(index, { name: value.slice(0, 48) })} placeholder="Student loan" />
              </WizField>
              <WizField label="Type">
                <WizSelect value={debt.type || "other"} onChange={(value) => updateDebt(index, { type: value })} options={debtTypes} />
              </WizField>
            </WizFieldRow>
            <WizFieldRow columns={3}>
              <WizField label="Balance">
                <WizInput type="number" inputMode="decimal" value={debt.balance || ""} onChange={(value) => updateDebt(index, { balance: numericInput(value) })} placeholder="4200" prefix={currency} />
              </WizField>
              <WizField label="APR">
                <WizInput type="number" inputMode="decimal" value={debt.apr || ""} onChange={(value) => updateDebt(index, { apr: numericInput(value) })} placeholder="8.5" suffix="%" />
              </WizField>
              <WizField label="Minimum">
                <WizInput type="number" inputMode="decimal" value={debt.minPayment || ""} onChange={(value) => updateDebt(index, { minPayment: numericInput(value), minimum: numericInput(value) })} placeholder="125" prefix={currency} />
              </WizField>
            </WizFieldRow>
            </WizFieldStack>
          </WizardSection>
        ))}
      </WizFieldStack>

      <WizardChoiceTile variant="action" onClick={() => onDebtsChange([...rows, newDebt()])} style={{ justifyContent: "space-between" }}>
        <span>Add another debt</span>
        <span style={{ color: T.text.dim, fontSize: 11 }}>Optional</span>
      </WizardChoiceTile>

      <WizardSection nested title="Credit context" description="Optional. Used by the credit simulator and AskAI brief.">
        <WizFieldRow>
          <WizField label="Credit score">
            <WizInput type="number" inputMode="numeric" value={creditScore} onChange={(value) => onCreditScoreChange(value.replace(/[^0-9]/g, "").slice(0, 3))} placeholder="720" />
          </WizField>
          <WizField label="Utilization">
            <WizInput type="number" inputMode="decimal" value={creditUtilization} onChange={(value) => onCreditUtilizationChange(value)} placeholder="18" suffix="%" />
          </WizField>
        </WizFieldRow>
      </WizardSection>

      <NavRow onBack={onBack} onNext={onNext} onSkip={onSkip} />
    </div>
  );
}
