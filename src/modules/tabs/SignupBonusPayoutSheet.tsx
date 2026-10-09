import { useEffect, useState } from "react";

import { T } from "../constants.js";
import DatePickerField from "../DatePickerField.js";
import { localIsoDate } from "../dateHelpers.js";
import {
  ManualAffixField,
  ManualEntrySection,
  ManualField,
  ManualFieldGrid,
  manualEntryInputStyle,
  manualEntryMonoInputStyle,
  manualEntryPrimaryActionStyle,
  manualEntrySecondaryActionStyle,
} from "../portfolio/manualEntry.js";
import { restrictedRewardProgram } from "../restrictedRewardCurrencies.js";
import type { SignupBonus } from "../signupBonusTypes.js";
import RewardsConfirmationToggle from "./RewardsConfirmationToggle.js";
import RewardsEntrySheet from "./RewardsEntrySheet.js";

export interface SignupBonusPayoutFormValue {
  postedRewardAmount: string;
  postedAt: string;
}

interface SignupBonusPayoutSheetProps {
  bonus: SignupBonus;
  cardName: string;
  onClose: () => void;
  onConfirm: (value: SignupBonusPayoutFormValue) => Promise<boolean>;
  onRemove?: () => Promise<boolean>;
}

const AMOUNT_PATTERN = /^\d+(?:\.\d{1,6})?$/;

export default function SignupBonusPayoutSheet({
  bonus,
  cardName,
  onClose,
  onConfirm,
  onRemove,
}: SignupBonusPayoutSheetProps) {
  const evidence = bonus.payoutEvidence || null;
  const [postedRewardAmount, setPostedRewardAmount] = useState(
    evidence ? String(evidence.postedRewardAmount) : ""
  );
  const [postedAt, setPostedAt] = useState(evidence?.postedAt || "");
  const [issuerVerified, setIssuerVerified] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const currency = String(bonus.rewardCurrency || "CASH").trim().toUpperCase() || "CASH";
  const isCash = currency === "CASH" || currency === "USD";
  // A merchant-restricted program is shown by its name and restriction, never as a raw token or as cash.
  const restricted = restrictedRewardProgram(currency);
  const unitLabel = restricted?.label ?? currency;

  useEffect(() => {
    setPostedRewardAmount(evidence ? String(evidence.postedRewardAmount) : "");
    setPostedAt(evidence?.postedAt || "");
    setIssuerVerified(false);
    setError(null);
  }, [bonus.id, evidence?.fingerprint, evidence?.postedAt, evidence?.postedRewardAmount]);

  const submit = async () => {
    const amount = postedRewardAmount.trim();
    if (!AMOUNT_PATTERN.test(amount) || Number(amount) <= 0 || !postedAt || postedAt > localIsoDate(new Date()) || !issuerVerified) {
      setError("Enter the exact positive posted amount and date, then confirm you verified both in issuer activity.");
      return;
    }
    setBusy(true);
    setError(null);
    const saved = await onConfirm({ postedRewardAmount: amount, postedAt }).catch(() => false);
    setBusy(false);
    if (!saved) {
      setError("The payout confirmation could not be saved. The tracker remains unchanged.");
    }
  };

  const remove = async () => {
    if (!onRemove) return;
    setBusy(true);
    setError(null);
    const removed = await onRemove().catch(() => false);
    setBusy(false);
    if (!removed) setError("The payout confirmation could not be removed.");
  };

  return (
    <RewardsEntrySheet
      open
      onClose={onClose}
      closeLabel="Close Payout Confirmation"
      eyebrow="Welcome Bonus"
      title={evidence ? "Edit Bonus Payout Confirmation" : "Confirm Bonus Payout"}
      description={`Use the exact reward shown in ${cardName} issuer activity. Reaching the spend target alone is not a payout.`}
      accent={T.status.green}
    >
      <ManualEntrySection
        label="Issuer-Posted Reward"
        description="Copy the final reward quantity and posting date. Do not use the offer amount unless that exact amount posted."
        accent={T.status.green}
        variant="plain"
      >
        <ManualFieldGrid minWidth={140}>
          <ManualField label="Posted Reward Amount" hint="Required">
            <ManualAffixField prefix={isCash ? "$" : undefined} suffix={isCash ? undefined : unitLabel}>
              <input
                aria-label="Posted welcome bonus reward amount"
                inputMode="decimal"
                value={postedRewardAmount}
                onChange={(event) => {
                  setPostedRewardAmount(event.target.value);
                  setIssuerVerified(false);
                  setError(null);
                }}
                style={{
                  ...manualEntryMonoInputStyle,
                  ...(isCash ? { paddingLeft: 30 } : { paddingRight: Math.min(110, 18 + unitLabel.length * 8) }),
                }}
              />
            </ManualAffixField>
          </ManualField>
          <ManualField label="Posted Date" hint="Required">
            <DatePickerField
              value={postedAt}
              onChange={(value) => {
                setPostedAt(value);
                setIssuerVerified(false);
                setError(null);
              }}
              ariaLabel="Welcome bonus posted date"
              title="Select Welcome Bonus Posted Date"
              style={manualEntryInputStyle}
            />
          </ManualField>
        </ManualFieldGrid>
      </ManualEntrySection>

      <RewardsConfirmationToggle
        checked={issuerVerified}
        onChange={(checked) => {
          setIssuerVerified(checked);
          setError(null);
        }}
        ariaLabel="Confirm welcome bonus in issuer activity"
        accent={T.status.green}
      >
        I verified this exact reward and posting date in my issuer account.
      </RewardsConfirmationToggle>

      {restricted ? <div style={{ color: T.text.secondary, fontSize: 10.5, lineHeight: 1.45 }}>{restricted.restriction}</div> : null}
      <div style={{ color: T.text.secondary, fontSize: 10.5, lineHeight: 1.45 }}>
        {isCash
          ? "This is user-confirmed receipt, not independent verification. It stays outside verified Value Proof totals."
          : "Receipt can be confirmed without a current dollar valuation. Any saved dollar value remains an estimate and stays outside verified Value Proof totals."}
      </div>

      {error ? <div role="alert" style={{ color: T.status.red, fontSize: 11, fontWeight: 750, lineHeight: 1.4 }}>{error}</div> : null}

      <div style={{ display: "grid", gridTemplateColumns: "minmax(86px, 0.42fr) minmax(0, 1fr)", gap: 8 }}>
        <button type="button" disabled={busy} onClick={onClose} style={manualEntrySecondaryActionStyle}>
          Cancel
        </button>
        <button type="button" disabled={busy} onClick={() => void submit()} style={manualEntryPrimaryActionStyle(T.status.green)}>
          {busy ? "Saving…" : evidence ? "Save Payout Confirmation" : "Confirm Payout"}
        </button>
      </div>

      {evidence && onRemove ? (
        <button
          type="button"
          disabled={busy}
          onClick={() => void remove()}
          style={{ ...manualEntrySecondaryActionStyle, minHeight: 44, color: T.status.red, borderColor: `${T.status.red}4D` }}
        >
          Remove Confirmation
        </button>
      ) : null}
    </RewardsEntrySheet>
  );
}
