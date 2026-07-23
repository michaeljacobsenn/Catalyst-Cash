import { useId } from "react";
import type { ManualFinancialInputResult } from "../manualFinancialInput.js";
import {
  MANUAL_BANK_APY_ERROR,
  MANUAL_BANK_BALANCE_ERROR,
} from "../manualFinancialInput.js";
import { T } from "../constants.js";
import {
  ManagedValueNotice,
  ManualAffixField,
  ManualEntrySection,
  ManualField,
  ManualFieldGrid,
  manualEntryInputStyle,
  manualEntryMonoInputStyle,
  manualEntrySecondaryActionStyle,
} from "./manualEntry.js";

interface ManualBankEvidenceFieldsProps {
  hasLivePlaidBalance: boolean;
  sectionColor: string;
  balance: string;
  apy: string;
  notes: string;
  balanceInput: ManualFinancialInputResult;
  apyInput: ManualFinancialInputResult;
  balanceConfirmed: boolean;
  apyConfirmed: boolean;
  onBalanceChange: (value: string) => void;
  onApyChange: (value: string) => void;
  onNotesChange: (value: string) => void;
  onConfirmBalance: () => void;
  onConfirmApy: () => void;
}

function confirmationButtonStyle(disabled: boolean) {
  return {
    ...manualEntrySecondaryActionStyle,
    minHeight: 44,
    opacity: disabled ? 0.55 : 1,
  };
}

export default function ManualBankEvidenceFields({
  hasLivePlaidBalance,
  sectionColor,
  balance,
  apy,
  notes,
  balanceInput,
  apyInput,
  balanceConfirmed,
  apyConfirmed,
  onBalanceChange,
  onApyChange,
  onNotesChange,
  onConfirmBalance,
  onConfirmApy,
}: ManualBankEvidenceFieldsProps) {
  const fieldIdPrefix = useId();
  const balanceErrorId = `${fieldIdPrefix}-balance-error`;
  const apyErrorId = `${fieldIdPrefix}-apy-error`;
  const balanceConfirmationDisabled = !balanceInput.valid || balanceInput.value === null;
  const apyConfirmationDisabled = !apyInput.valid || apyInput.value === null;

  return (
    <ManualEntrySection
      label="Balance & Planning"
      description="These details power cash totals and interest estimates."
      accent={sectionColor}
    >
      <div style={{ display: "grid", gap: 12, padding: 14 }}>
        {!hasLivePlaidBalance ? (
          <div style={{ display: "grid", gap: 7 }}>
            <ManualField
              label="Current balance"
              hint={!balanceInput.valid
                ? <span id={balanceErrorId} role="alert" style={{ color: T.status.red }}>{MANUAL_BANK_BALANCE_ERROR}</span>
                : "Manual evidence"}
            >
              <ManualAffixField prefix="$">
                <input
                  type="text"
                  inputMode="decimal"
                  enterKeyHint="done"
                  value={balance}
                  onChange={(event) => onBalanceChange(event.target.value)}
                  placeholder="0.00"
                  aria-label="Current account balance"
                  aria-invalid={!balanceInput.valid}
                  aria-describedby={!balanceInput.valid ? balanceErrorId : undefined}
                  style={{
                    ...manualEntryMonoInputStyle,
                    paddingLeft: 32,
                    ...(!balanceInput.valid ? { borderColor: T.status.red } : {}),
                  }}
                />
              </ManualAffixField>
            </ManualField>
            <button
              type="button"
              aria-pressed={balanceConfirmed}
              disabled={balanceConfirmationDisabled}
              onClick={onConfirmBalance}
              style={confirmationButtonStyle(balanceConfirmationDisabled)}
            >
              {balanceConfirmed ? "Current Balance Confirmed" : "Confirm Current Balance"}
            </button>
          </div>
        ) : (
          <ManagedValueNotice>
            Current balance is managed by Plaid and stays read-only while this connection is healthy.
          </ManagedValueNotice>
        )}
        <ManualFieldGrid>
          <div style={{ display: "grid", gap: 7 }}>
            <ManualField
              label="Current APY"
              hint={!apyInput.valid
                ? <span id={apyErrorId} role="alert" style={{ color: T.status.red }}>{MANUAL_BANK_APY_ERROR}</span>
                : "Manual evidence"}
            >
              <ManualAffixField suffix="%">
                <input
                  type="text"
                  inputMode="decimal"
                  enterKeyHint="done"
                  value={apy}
                  onChange={(event) => onApyChange(event.target.value)}
                  placeholder="4.25"
                  aria-label="APY percentage"
                  aria-invalid={!apyInput.valid}
                  aria-describedby={!apyInput.valid ? apyErrorId : undefined}
                  style={{
                    ...manualEntryMonoInputStyle,
                    paddingRight: 34,
                    ...(!apyInput.valid ? { borderColor: T.status.red } : {}),
                  }}
                />
              </ManualAffixField>
            </ManualField>
            <button
              type="button"
              aria-pressed={apyConfirmed}
              disabled={apyConfirmationDisabled}
              onClick={onConfirmApy}
              style={confirmationButtonStyle(apyConfirmationDisabled)}
            >
              {apyConfirmed ? "Current APY Confirmed" : "Confirm Current APY"}
            </button>
          </div>
          <ManualField label="Notes" hint="Optional and private">
            <input
              value={notes}
              onChange={(event) => onNotesChange(event.target.value)}
              placeholder="Emergency fund"
              aria-label="Account notes"
              style={manualEntryInputStyle}
            />
          </ManualField>
        </ManualFieldGrid>
      </div>
    </ManualEntrySection>
  );
}
