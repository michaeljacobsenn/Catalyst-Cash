import { useMemo, type Dispatch, type SetStateAction } from "react";

import type { Card as PortfolioCard } from "../../types/index.js";
import type { ManualCardIncentiveType } from "../cardIncentives.js";
import { T } from "../constants.js";
import DatePickerField from "../DatePickerField.js";
import { Check } from "../icons";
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
import SearchableSelect from "../SearchableSelect.js";
import RewardsConfirmationToggle from "./RewardsConfirmationToggle.js";
import RewardsEntrySheet from "./RewardsEntrySheet.js";
import type {
  ManualCardIncentiveForm,
  ManualEditorState,
} from "./cardIncentivesPanelModel.js";

const MANUAL_TYPE_OPTIONS: Array<{ value: ManualCardIncentiveType; label: string }> = [
  { value: "statement_credit", label: "Statement credit" },
  { value: "spend_bonus", label: "Spending bonus" },
  { value: "earnings_match", label: "Earnings match" },
  { value: "rate_boost", label: "Temporary rate boost" },
  { value: "other", label: "Other issuer incentive" },
];

const selectButtonStyle = {
  ...manualEntryInputStyle,
  padding: "0 14px",
  textAlign: "left",
  boxShadow: "none",
} as const;

interface ManualCardIncentiveSheetProps {
  activeCreditCards: PortfolioCard[];
  editor: ManualEditorState;
  form: ManualCardIncentiveForm;
  setForm: Dispatch<SetStateAction<ManualCardIncentiveForm>>;
  closeEditor: () => void;
  onBack?: () => void;
  saveManual: () => Promise<void>;
  confirmManualPosting: () => Promise<void>;
}

export default function ManualCardIncentiveSheet({
  activeCreditCards,
  editor,
  form,
  setForm,
  closeEditor,
  onBack,
  saveManual,
  confirmManualPosting,
}: ManualCardIncentiveSheetProps) {
  const cardOptions = useMemo(
    () =>
      activeCreditCards.map((card) => ({
        value: String(card.id),
        label: card.nickname || card.name,
        group: card.institution || card.issuer || "Cards",
      })),
    [activeCreditCards]
  );

  return (
    <RewardsEntrySheet
      open
      onClose={closeEditor}
      {...(onBack ? { onBack, backLabel: "Back to browse incentives" } : {})}
      eyebrow="Card incentive"
      title={
        editor.mode === "confirm"
          ? "Confirm issuer posting"
          : editor.mode === "edit"
            ? "Edit card incentive"
            : "Add card incentive"
      }
      description={
        editor.mode === "confirm"
          ? "Realized value is recorded only from the amount you confirm in the issuer account."
          : "Add an issuer program that is not in Browse. Manual entries are user-provided and are not catalog verified."
      }
      accent={T.status.green}
    >
      {editor.mode === "confirm" ? (
        <>
          <ManualEntrySection
            label="Issuer-confirmed payout"
            description="Copy the final posted amount and posting date from your card account."
            accent={T.status.green}
            variant="plain"
          >
            <ManualFieldGrid minWidth={140}>
              <ManualField label="Posted amount" hint="Required">
                <ManualAffixField prefix="$">
                  <input
                    aria-label="Manual incentive posted amount"
                    inputMode="decimal"
                    value={form.postedAmount}
                    onChange={(event) =>
                      setForm((value) => ({ ...value, postedAmount: event.target.value }))
                    }
                    style={{ ...manualEntryMonoInputStyle, paddingLeft: 30 }}
                  />
                </ManualAffixField>
              </ManualField>
              <ManualField label="Posted date" hint="Required">
                <DatePickerField
                  value={form.postedAt}
                  onChange={(postedAt) => setForm((value) => ({ ...value, postedAt }))}
                  ariaLabel="Manual incentive posted date"
                  title="Select manual incentive posted date"
                  style={manualEntryInputStyle}
                />
              </ManualField>
            </ManualFieldGrid>
          </ManualEntrySection>
          <div style={{ display: "grid", gridTemplateColumns: "minmax(86px, 0.4fr) minmax(0, 1fr)", gap: 8 }}>
            <button type="button" onClick={closeEditor} style={manualEntrySecondaryActionStyle}>
              Cancel
            </button>
            <button
              type="button"
              onClick={() => void confirmManualPosting()}
              style={manualEntryPrimaryActionStyle(T.status.green)}
            >
              Confirm posted payout
            </button>
          </div>
        </>
      ) : (
        <>
          <ManualEntrySection
            label="Program"
            description="Choose the Vault card and describe the issuer incentive exactly as it appears in your account."
            accent={T.status.green}
            variant="plain"
          >
            <div style={{ display: "grid", gap: 11, paddingTop: 2 }}>
              <ManualFieldGrid minWidth={145}>
                <ManualField label="Card" hint="Required">
                  <SearchableSelect
                    options={cardOptions}
                    value={form.cardId || null}
                    onChange={(cardId) => setForm((value) => ({ ...value, cardId }))}
                    placeholder="Choose card"
                    searchPlaceholder="Search cards"
                    forceSheet
                    buttonStyle={selectButtonStyle}
                  />
                </ManualField>
                <ManualField label="Type" hint="Required">
                  <select
                    aria-label="Card incentive type"
                    data-native-select="true"
                    value={form.manualType}
                    onChange={(event) =>
                      setForm((value) => ({
                        ...value,
                        manualType: event.currentTarget.value as ManualCardIncentiveType,
                      }))
                    }
                    style={{
                      ...selectButtonStyle,
                      appearance: "auto",
                      WebkitAppearance: "menulist",
                    }}
                  >
                    {MANUAL_TYPE_OPTIONS.map((option) => (
                      <option key={option.value} value={option.value}>
                        {option.label}
                      </option>
                    ))}
                  </select>
                </ManualField>
              </ManualFieldGrid>
              <ManualField label="Program name" hint="Required">
                <input
                  value={form.title}
                  onChange={(event) =>
                    setForm((value) => ({ ...value, title: event.target.value }))
                  }
                  placeholder="Annual travel credit or spend $500, get $50"
                  aria-label="Manual incentive name"
                  style={manualEntryInputStyle}
                />
              </ManualField>
            </div>
          </ManualEntrySection>

          <ManualEntrySection
            label="Value and timing"
            description="Value is an estimate until you confirm the issuer posting. Dates are optional."
            accent={T.status.green}
            variant="plain"
            style={{ paddingTop: 13, borderTop: `1px solid ${T.border.subtle}` }}
          >
            <div style={{ display: "grid", gap: 11, paddingTop: 2 }}>
              <ManualField label="Estimated value" hint="Optional">
                <ManualAffixField prefix="$">
                  <input
                    inputMode="decimal"
                    value={form.estimatedValue}
                    onChange={(event) =>
                      setForm((value) => ({ ...value, estimatedValue: event.target.value }))
                    }
                    placeholder="50"
                    aria-label="Manual incentive estimated value"
                    style={{ ...manualEntryMonoInputStyle, paddingLeft: 30 }}
                  />
                </ManualAffixField>
              </ManualField>
              <ManualFieldGrid minWidth={140}>
                <ManualField label="Starts" hint="Optional">
                  <DatePickerField
                    value={form.startsAt}
                    onChange={(startsAt) => setForm((value) => ({ ...value, startsAt }))}
                    placeholder="Optional"
                    ariaLabel="Manual incentive start date"
                    title="Select manual incentive start date"
                    style={manualEntryInputStyle}
                  />
                </ManualField>
                <ManualField label="Deadline" hint="Optional">
                  <DatePickerField
                    value={form.deadlineAt}
                    onChange={(deadlineAt) => setForm((value) => ({ ...value, deadlineAt }))}
                    placeholder="Optional"
                    ariaLabel="Manual incentive deadline"
                    title="Select manual incentive deadline"
                    style={manualEntryInputStyle}
                  />
                </ManualField>
              </ManualFieldGrid>
            </div>
          </ManualEntrySection>

          <ManualField label="Note" hint="Optional">
            <input
              value={form.notes}
              onChange={(event) =>
                setForm((value) => ({ ...value, notes: event.target.value }))
              }
              placeholder="Enrollment steps, spend requirement, exclusions"
              aria-label="Manual incentive note"
              style={manualEntryInputStyle}
            />
          </ManualField>

          <RewardsConfirmationToggle
            checked={form.eligibilityConfirmed}
            onChange={(eligibilityConfirmed) =>
              setForm((value) => ({ ...value, eligibilityConfirmed }))
            }
            ariaLabel="Confirm manual incentive details"
            accent={T.status.green}
          >
            I confirmed this card is eligible and copied the program details from the issuer account.
          </RewardsConfirmationToggle>

          <div style={{ display: "grid", gridTemplateColumns: "minmax(86px, 0.4fr) minmax(0, 1fr)", gap: 8 }}>
            <button type="button" onClick={closeEditor} style={manualEntrySecondaryActionStyle}>
              Cancel
            </button>
            <button
              type="button"
              onClick={() => void saveManual()}
              style={manualEntryPrimaryActionStyle(T.status.green)}
            >
              <Check size={13} />
              {editor.mode === "edit" ? "Save changes" : "Save incentive"}
            </button>
          </div>
        </>
      )}
    </RewardsEntrySheet>
  );
}
