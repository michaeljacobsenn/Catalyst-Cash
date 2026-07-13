import type { CSSProperties, InputHTMLAttributes, ReactNode } from "react";

import { T } from "../../constants.js";
import { haptic } from "../../haptics.js";
import { ArrowLeft, ArrowRight } from "../../icons";
import {
  ManualEntrySteps,
  manualEntryPrimaryActionStyle,
  manualEntrySecondaryActionStyle,
} from "../../portfolio/manualEntry.js";

export const formInputStyle: CSSProperties = {
  flex: 1,
  border: "none",
  background: "transparent",
  color: T.text.primary,
  fontSize: 14,
  fontWeight: 600,
  textAlign: "right",
  outline: "none",
  padding: "0 0 0 6px",
  minWidth: 50,
  minHeight: 0,
  borderRadius: 0,
  boxShadow: "none",
};

export const formValueRailStyle: CSSProperties = {
  width: "100%",
  minWidth: 0,
  display: "flex",
  alignItems: "center",
  justifyContent: "flex-end",
};

export function DollarInput(props: InputHTMLAttributes<HTMLInputElement>) {
  const displayLength = String(props.value ?? props.placeholder ?? "").length;
  const inputWidth = `${Math.min(14, Math.max(4.5, displayLength + 0.5))}ch`;
  return (
    <div data-form-value-rail="money" style={{ ...formValueRailStyle, gap: 4 }}>
      <span style={{ color: T.text.muted, fontSize: 14, fontWeight: 600, flexShrink: 0, userSelect: "none" }}>$</span>
      <input data-align="right" {...props} style={{ ...formInputStyle, flex: "none", width: inputWidth, maxWidth: "calc(100% - 18px)", minWidth: 0, padding: 0, fontVariantNumeric: "tabular-nums", ...props.style }} />
    </div>
  );
}

interface SegmentedControlStep {
  label: string;
  filled?: boolean;
}

interface SegmentedControlProps {
  steps: SegmentedControlStep[];
  currentStep: number;
  onStepChange: (next: number) => void;
  color?: string;
}

export function SegmentedControl({ steps, currentStep, onStepChange, color = T.accent.primary }: SegmentedControlProps) {
  return (
    <div data-manual-add-step-control="true">
      <ManualEntrySteps
        steps={steps}
        currentStep={currentStep}
        accent={color}
        ariaLabel="Account details steps"
        onStepChange={(next) => {
          haptic.selection();
          onStepChange(next);
        }}
      />
    </div>
  );
}

interface ChoiceControlOption {
  value: string;
  label: string;
  icon?: ReactNode;
}

interface ChoiceControlProps {
  ariaLabel: string;
  value: string;
  options: ChoiceControlOption[];
  onChange: (value: string) => void;
  color?: string;
  columns?: number;
}

export function ChoiceControl({
  ariaLabel,
  value,
  options,
  onChange,
  color = T.accent.primary,
  columns = options.length,
}: ChoiceControlProps) {
  return (
    <div
      role="group"
      aria-label={ariaLabel}
      data-manual-add-choice-control="true"
      style={{
        display: "grid",
        gridTemplateColumns: `repeat(${Math.max(1, columns)}, minmax(0, 1fr))`,
        gap: 7,
      }}
    >
      {options.map((option) => {
        const selected = value === option.value;
        return (
          <button
            type="button"
            key={option.value}
            aria-pressed={selected}
            onClick={() => {
              haptic.selection();
              onChange(option.value);
            }}
            style={{
              minHeight: 44,
              padding: "9px 10px",
              border: `1px solid ${selected ? `${color}52` : T.border.subtle}`,
              borderRadius: 13,
              background: selected ? `linear-gradient(180deg, ${color}1C, ${color}0E)` : T.bg.surface,
              color: selected ? color : T.text.secondary,
              fontSize: 11,
              fontWeight: selected ? 850 : 700,
              cursor: "pointer",
              display: "inline-flex",
              alignItems: "center",
              justifyContent: "center",
              gap: 6,
              textTransform: "none",
              boxShadow: selected ? `inset 0 1px 0 ${color}20` : "none",
              transition: "background 160ms ease, border-color 160ms ease, color 160ms ease, transform 160ms ease",
            }}
          >
            {option.icon}
            {option.label}
          </button>
        );
      })}
    </div>
  );
}

interface PrimaryActionButtonProps {
  children: ReactNode;
  disabled?: boolean;
  onClick: () => void;
  color?: string;
}

export function PrimaryActionButton({
  children,
  disabled = false,
  onClick,
  color = T.accent.primary,
}: PrimaryActionButtonProps) {
  return (
    <button
      type="button"
      className="hover-btn"
      onClick={onClick}
      disabled={disabled}
      data-manual-add-primary-action="true"
      style={{
        ...manualEntryPrimaryActionStyle(color),
        width: "100%",
        background: disabled ? T.bg.surface : `linear-gradient(180deg, ${color}28, ${color}14)`,
        borderColor: disabled ? T.border.subtle : `${color}5C`,
        color: disabled ? T.text.muted : color,
        cursor: disabled ? "not-allowed" : "pointer",
        opacity: disabled ? 0.7 : 1,
      }}
    >
      {children}
    </button>
  );
}

interface NavButtonsProps {
  step: number;
  maxStep: number;
  onPrev: () => void;
  onNext: () => void;
  onSubmit: () => void;
  submitLabel: string;
  canSubmit: boolean;
  color?: string;
}

export function NavButtons({
  step,
  maxStep,
  onPrev,
  onNext,
  onSubmit,
  submitLabel,
  canSubmit,
  color = T.accent.primary,
}: NavButtonsProps) {
  return (
    <div data-manual-add-navigation="true" style={{ display: "grid", gridTemplateColumns: step > 0 ? "auto minmax(0, 1fr) auto" : "minmax(0, 1fr) auto", gap: 8, marginTop: 2 }}>
      {step > 0 && (
        <button
          type="button"
          onClick={onPrev}
          style={{
            ...manualEntrySecondaryActionStyle,
            display: "inline-flex",
            alignItems: "center",
            gap: 5,
          }}
        >
          <ArrowLeft size={13} /> Back
        </button>
      )}
      <button
        type="button"
        className="hover-btn"
        onClick={onSubmit}
        disabled={!canSubmit}
        style={{
          ...manualEntryPrimaryActionStyle(color),
          minWidth: 0,
          background: canSubmit ? `linear-gradient(180deg, ${color}28, ${color}14)` : T.bg.surface,
          borderColor: canSubmit ? `${color}5C` : T.border.subtle,
          color: canSubmit ? color : T.text.muted,
          cursor: canSubmit ? "pointer" : "not-allowed",
          opacity: canSubmit ? 1 : 0.7,
        }}
      >
        {submitLabel}
      </button>
      {step < maxStep && (
        <button
          type="button"
          onClick={onNext}
          style={{
            ...manualEntrySecondaryActionStyle,
            borderColor: `${color}45`,
            background: `${color}0D`,
            color,
            display: "inline-flex",
            alignItems: "center",
            gap: 5,
          }}
        >
          Next <ArrowRight size={13} />
        </button>
      )}
    </div>
  );
}
