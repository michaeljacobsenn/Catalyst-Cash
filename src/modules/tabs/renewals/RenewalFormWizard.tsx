import type { CSSProperties } from "react";

import type { BankAccount, Card as PortfolioCard } from "../../../types/index.js";

import { Check, CheckCircle2 } from "../../icons";
import { T } from "../../constants.js";
import { haptic } from "../../haptics.js";

import {
  RenewalDetailsFields,
  RenewalPaymentFields,
  RenewalScheduleFields,
} from "./editorSections";
import type { RenewalDraftState } from "./model";

interface CategorySelectOption {
  value: string;
  label: string;
}

interface RenewalFormWizardProps {
  value: RenewalDraftState;
  onChange: (patch: Partial<RenewalDraftState>) => void;
  step: number;
  onStepChange: (updater: number | ((step: number) => number)) => void;
  cards: PortfolioCard[];
  bankAccounts: BankAccount[];
  formInputStyle: CSSProperties;
  categorySelectOptions: CategorySelectOption[];
  variant: "add" | "edit";
  submitLabel: string;
  submitDisabled?: boolean;
  onSubmit: () => void;
  onCancel: () => void;
}

export default function RenewalFormWizard({
  value,
  onChange,
  step,
  onStepChange,
  cards,
  bankAccounts,
  formInputStyle,
  categorySelectOptions,
  variant,
  submitLabel,
  submitDisabled = false,
  onSubmit,
  onCancel,
}: RenewalFormWizardProps) {
  const tabs = [
    { label: "Details", filled: !!(value.name || value.amount || value.category) },
    { label: "Schedule", filled: !!(value.intervalUnit || value.nextDue) },
    { label: "Payment", filled: !!(value.chargedTo || value.chargedToId || (variant === "add" && value.source)) },
  ];
  const isAdd = variant === "add";
  const buttonPadding = isAdd ? 12 : 10;
  const footerColumns = !isAdd && step < 2 ? 3 : 2;

  return (
    <div style={{ width: "100%", minWidth: 0, maxWidth: "100%", overflowX: "hidden", display: "flex", flexDirection: "column", gap: isAdd ? 12 : 8 }}>
      <div
        style={{
          display: "grid",
          gridTemplateColumns: "repeat(3, minmax(0, 1fr))",
          borderRadius: 0,
          background: "transparent",
          border: "none",
          borderTop: `1px solid ${T.border.subtle}`,
          borderBottom: `1px solid ${T.border.subtle}`,
          padding: 0,
          position: "relative",
        }}
      >
        <div
          style={{
            position: "absolute",
            top: 2,
            left: `calc(${step * 33.33}% + 2px)`,
            width: "calc(33.33% - 4px)",
            height: "calc(100% - 4px)",
            borderRadius: 0,
            background: T.accent.primaryDim,
            transition: "left 0.25s cubic-bezier(0.4, 0, 0.2, 1)",
            zIndex: 0,
          }}
        />
        {tabs.map((tab, idx) => (
          <button
            type="button"
            key={isAdd ? tab.label : idx}
            onClick={() => {
              haptic.selection();
              onStepChange(idx);
            }}
            style={{
              minWidth: 0,
              padding: "8px 0",
              border: "none",
              background: "transparent",
              color: step === idx ? T.accent.primary : T.text.dim,
              fontSize: 10,
              fontWeight: step === idx ? 800 : 600,
              cursor: "pointer",
              fontFamily: T.font.mono,
              position: "relative",
              zIndex: 1,
              transition: "color 0.2s",
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              gap: 4,
            }}
          >
            {tab.filled && step !== idx && <CheckCircle2 size={9} style={{ opacity: 0.6 }} />}
            {tab.label}
          </button>
        ))}
      </div>

      {step === 0 && (
        <RenewalDetailsFields
          value={value}
          onChange={onChange}
          formInputStyle={formInputStyle}
          categorySelectOptions={categorySelectOptions}
        />
      )}
      {step === 1 && (
        <RenewalScheduleFields
          value={value}
          onChange={onChange}
          formInputStyle={formInputStyle}
        />
      )}
      {step === 2 && (
        <RenewalPaymentFields
          value={value}
          onChange={onChange}
          cards={cards}
          bankAccounts={bankAccounts}
          formInputStyle={formInputStyle}
        />
      )}

      <div
        data-add-renewal-footer={isAdd ? "true" : undefined}
        style={{
          width: "100%",
          minWidth: 0,
          display: "grid",
          gridTemplateColumns: `repeat(${footerColumns}, minmax(0, 1fr))`,
          gap: 8,
          marginTop: isAdd ? 4 : 2,
        }}
      >
        {step === 0 && (
          <button
            type="button"
            onClick={onCancel}
            className="btn-secondary"
            style={{
              width: "100%",
              minWidth: 0,
              minHeight: 44,
              padding: buttonPadding,
              fontSize: 11,
            }}
          >
            Cancel
          </button>
        )}
        {step > 0 && (
          <button
            type="button"
            onClick={() => {
              haptic.selection();
              onStepChange((currentValue) => currentValue - 1);
            }}
            aria-label="Previous page"
            className="btn-secondary"
            style={{
              width: "100%",
              minWidth: 0,
              minHeight: 44,
              padding: buttonPadding,
              fontSize: 11,
            }}
          >
            ← Back
          </button>
        )}
        <button
          type="button"
          onClick={() => {
            if (isAdd && step < 2) {
              haptic.selection();
              onStepChange((currentValue) => currentValue + 1);
              return;
            }
            onSubmit();
          }}
          disabled={submitDisabled}
          className="hover-lift"
          style={{
            width: "100%",
            minWidth: 0,
            minHeight: 44,
            padding: buttonPadding,
            borderRadius: 0,
            border: "none",
            borderTop: `1px solid ${T.accent.primary}44`,
            borderBottom: `1px solid ${T.accent.primary}44`,
            background: "transparent",
            color: submitDisabled ? T.text.muted : T.accent.primary,
            fontSize: 11,
            fontWeight: 800,
            cursor: submitDisabled ? "not-allowed" : "pointer",
            display: isAdd ? undefined : "flex",
            alignItems: isAdd ? undefined : "center",
            justifyContent: isAdd ? undefined : "center",
            gap: isAdd ? undefined : 6,
          }}
        >
          {isAdd ? null : <Check size={12} />}
          {isAdd && step < 2 ? "Next →" : submitLabel}
        </button>
        {!isAdd && step < 2 && (
          <button
            type="button"
            onClick={() => {
              haptic.selection();
              onStepChange((currentValue) => currentValue + 1);
            }}
            aria-label="Next page"
            className="btn-secondary"
            style={{ width: "100%", minWidth: 0, minHeight: 44, padding: buttonPadding, fontSize: 11 }}
          >
            Next →
          </button>
        )}
      </div>
    </div>
  );
}
