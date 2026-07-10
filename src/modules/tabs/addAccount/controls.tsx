import type { CSSProperties, InputHTMLAttributes, ReactNode } from "react";

import { T } from "../../constants.js";
import { haptic } from "../../haptics.js";
import { CheckCircle2 } from "../../icons";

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

export function DollarInput(props: InputHTMLAttributes<HTMLInputElement>) {
  return (
    <div style={{ display: "flex", alignItems: "center", flex: 1, gap: 4, minWidth: 0 }}>
      <span style={{ color: T.text.muted, fontSize: 14, fontWeight: 600, flexShrink: 0, userSelect: "none" }}>$</span>
      <input data-align="right" {...props} style={{ ...formInputStyle, padding: 0, ...props.style }} />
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
    <div
      data-manual-add-step-control="true"
      style={{
        display: "flex",
        background: "transparent",
        borderTop: `1px solid ${T.border.subtle}`,
        borderBottom: `1px solid ${T.border.subtle}`,
        position: "relative",
      }}
    >
      <div
        style={{
          position: "absolute",
          bottom: -1,
          left: `${currentStep * (100 / steps.length)}%`,
          width: `${100 / steps.length}%`,
          height: 2,
          background: color,
          transition: "left 0.25s cubic-bezier(0.4, 0, 0.2, 1)",
          zIndex: 0,
        }}
      />
      {steps.map((step, idx) => (
        <button
          type="button"
          key={idx}
          onClick={() => {
            haptic.selection();
            onStepChange(idx);
          }}
          style={{
            flex: 1,
            padding: "10px 0 9px",
            border: "none",
            background: "transparent",
            color: currentStep === idx ? color : T.text.dim,
            fontSize: 10.5,
            fontWeight: currentStep === idx ? 800 : 600,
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
          {step.filled && currentStep !== idx && <CheckCircle2 size={9} style={{ opacity: 0.6 }} />}
          {step.label}
        </button>
      ))}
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
        borderTop: `1px solid ${T.border.subtle}`,
        borderBottom: `1px solid ${T.border.subtle}`,
      }}
    >
      {options.map((option, index) => {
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
              minHeight: 38,
              padding: "8px 10px",
              border: "none",
              borderLeft: index % columns === 0 ? "none" : `1px solid ${T.border.subtle}`,
              borderRadius: 0,
              background: selected ? `${color}12` : "transparent",
              color: selected ? color : T.text.secondary,
              fontSize: 11,
              fontWeight: selected ? 850 : 700,
              cursor: "pointer",
              display: "inline-flex",
              alignItems: "center",
              justifyContent: "center",
              gap: 6,
              textTransform: "none",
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
        width: "100%",
        minHeight: 44,
        padding: "12px 16px",
        borderRadius: 0,
        border: "none",
        borderTop: `1px solid ${disabled ? T.border.subtle : `${color}70`}`,
        borderBottom: `1px solid ${disabled ? T.border.subtle : `${color}70`}`,
        background: disabled ? "transparent" : `${color}10`,
        color: disabled ? T.text.muted : color,
        fontSize: 12,
        fontWeight: 850,
        cursor: disabled ? "not-allowed" : "pointer",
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
    <div data-manual-add-navigation="true" style={{ display: "flex", gap: 8, marginTop: 4 }}>
      {step > 0 && (
        <button
          type="button"
          onClick={onPrev}
          style={{
            flex: 0.6,
            padding: 12,
            borderRadius: 0,
            border: "none",
            borderTop: `1px solid ${T.border.subtle}`,
            borderBottom: `1px solid ${T.border.subtle}`,
            background: "transparent",
            color: T.text.dim,
            fontSize: 11,
            cursor: "pointer",
            fontWeight: 600,
          }}
        >
          ← Back
        </button>
      )}
      <button
        type="button"
        className="hover-btn"
        onClick={onSubmit}
        disabled={!canSubmit}
        style={{
          flex: 1,
          padding: 12,
          borderRadius: 0,
          border: "none",
          borderTop: `1px solid ${canSubmit ? color : T.border.subtle}`,
          borderBottom: `1px solid ${canSubmit ? color : T.border.subtle}`,
          background: canSubmit ? `${color}12` : "transparent",
          color: canSubmit ? color : T.text.muted,
          fontSize: 12,
          fontWeight: 800,
          cursor: canSubmit ? "pointer" : "not-allowed",
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          gap: 6,
        }}
      >
        {submitLabel}
      </button>
      {step < maxStep && (
        <button
          type="button"
          onClick={onNext}
          style={{
            flex: 0.6,
            padding: 12,
            borderRadius: 0,
            border: "none",
            borderTop: `1px solid ${color}70`,
            borderBottom: `1px solid ${color}70`,
            background: `${color}10`,
            color,
            fontSize: 11,
            fontWeight: 700,
            cursor: "pointer",
          }}
        >
          Next →
        </button>
      )}
    </div>
  );
}
