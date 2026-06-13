import type { CSSProperties, InputHTMLAttributes } from "react";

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
      style={{
        display: "flex",
        borderRadius: T.radius.md,
        background: T.bg.card,
        border: `1px solid ${T.border.default}`,
        padding: 2,
        position: "relative",
      }}
    >
      <div
        style={{
          position: "absolute",
          top: 2,
          left: `calc(${currentStep * (100 / steps.length)}% + 2px)`,
          width: `calc(${100 / steps.length}% - 4px)`,
          height: "calc(100% - 4px)",
          borderRadius: T.radius.sm,
          background: `${color}20`,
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
            padding: "7px 0",
            border: "none",
            background: "transparent",
            color: currentStep === idx ? color : T.text.dim,
            fontSize: 10,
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
    <div style={{ display: "flex", gap: 8, marginTop: 4 }}>
      {step > 0 && (
        <button
          type="button"
          onClick={onPrev}
          style={{
            flex: 0.6,
            padding: 12,
            borderRadius: T.radius.sm,
            border: `1px solid ${T.border.default}`,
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
          borderRadius: T.radius.sm,
          border: "none",
          background: canSubmit ? color : T.bg.card,
          color: canSubmit ? "#fff" : T.text.muted,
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
            borderRadius: T.radius.sm,
            border: `1px solid ${T.border.default}`,
            background: "transparent",
            color: T.text.primary,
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
