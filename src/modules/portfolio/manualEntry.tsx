import type { CSSProperties, ReactNode } from "react";

import { T } from "../constants.js";
import { CheckCircle2, Lock, Sparkles } from "../icons";

const surfaceShadow = T._mode === "light"
  ? "0 18px 44px rgba(42, 56, 88, 0.10), inset 0 1px 0 rgba(255,255,255,0.84)"
  : "0 18px 44px rgba(0,0,0,0.22), inset 0 1px 0 rgba(255,255,255,0.035)";

export const manualEntryInputStyle: CSSProperties = {
  width: "100%",
  minWidth: 0,
  minHeight: 48,
  padding: "12px 14px",
  borderRadius: 14,
  border: `1px solid ${T.border.default}`,
  background: T.bg.surface,
  color: T.text.primary,
  fontSize: 16,
  fontWeight: 700,
  outline: "none",
  boxSizing: "border-box",
  boxShadow: T._mode === "light"
    ? "inset 0 1px 0 rgba(255,255,255,0.82), 0 5px 15px rgba(42,56,88,0.06)"
    : "inset 0 1px 0 rgba(255,255,255,0.025)",
};

export const manualEntryMonoInputStyle: CSSProperties = {
  ...manualEntryInputStyle,
  fontFamily: T.font.mono,
  fontVariantNumeric: "tabular-nums",
};

export const manualEntryDialogSurfaceStyle: CSSProperties = {
  overflow: "visible",
  gap: 16,
  padding: 0,
  borderRadius: 0,
  border: "none",
  background: "transparent",
  boxShadow: "none",
};

interface ManualEntrySurfaceProps {
  children: ReactNode;
  title?: ReactNode;
  description?: ReactNode;
  eyebrow?: ReactNode;
  accent?: string;
  compact?: boolean;
  style?: CSSProperties;
}

export function ManualEntrySurface({
  children,
  title,
  description,
  eyebrow = "Manual entry",
  accent = T.accent.primary,
  compact = false,
  style,
}: ManualEntrySurfaceProps) {
  return (
    <div
      data-manual-entry-surface="true"
      style={{
        position: "relative",
        overflow: "hidden",
        display: "grid",
        gap: compact ? 12 : 16,
        padding: compact ? 14 : 18,
        borderRadius: compact ? 18 : 22,
        border: `1px solid ${accent}2E`,
        background: `radial-gradient(circle at 100% 0%, ${accent}14, transparent 34%), linear-gradient(180deg, ${T.bg.elevated}, ${T.bg.card})`,
        boxShadow: surfaceShadow,
        ...style,
      }}
    >
      {(title || description) && (
        <div style={{ display: "grid", gridTemplateColumns: "auto minmax(0, 1fr)", alignItems: "start", gap: 11 }}>
          <span
            aria-hidden="true"
            style={{
              width: 34,
              height: 34,
              borderRadius: 12,
              display: "inline-flex",
              alignItems: "center",
              justifyContent: "center",
              color: accent,
              border: `1px solid ${accent}32`,
              background: `${accent}12`,
              boxShadow: `0 8px 20px ${accent}12`,
            }}
          >
            <Sparkles size={15} strokeWidth={2.2} />
          </span>
          <div style={{ minWidth: 0 }}>
            <div style={{ color: accent, fontFamily: T.font.mono, fontSize: 9, fontWeight: 900, letterSpacing: "0.11em", textTransform: "uppercase", marginBottom: 3 }}>
              {eyebrow}
            </div>
            {title && <div style={{ color: T.text.primary, fontSize: compact ? 15 : 17, fontWeight: 900, lineHeight: 1.16, letterSpacing: "-0.018em" }}>{title}</div>}
            {description && <div style={{ color: T.text.secondary, fontSize: 11.5, fontWeight: 600, lineHeight: 1.45, marginTop: 4, maxWidth: 560 }}>{description}</div>}
          </div>
        </div>
      )}
      {children}
    </div>
  );
}

interface ManualEntryStep {
  label: string;
  description?: string;
  filled?: boolean;
}

interface ManualEntryStepsProps {
  steps: ManualEntryStep[];
  currentStep: number;
  onStepChange: (step: number) => void;
  accent?: string;
  ariaLabel?: string;
  variant?: "segmented" | "line";
}

export function ManualEntrySteps({
  steps,
  currentStep,
  onStepChange,
  accent = T.accent.primary,
  ariaLabel = "Entry steps",
  variant = "segmented",
}: ManualEntryStepsProps) {
  const isLine = variant === "line";
  return (
    <div
      role="tablist"
      aria-label={ariaLabel}
      data-manual-entry-steps="true"
      data-variant={variant}
      style={{
        display: "grid",
        gridTemplateColumns: `repeat(${steps.length}, minmax(0, 1fr))`,
        gap: isLine ? 0 : 6,
        padding: isLine ? 0 : 5,
        borderRadius: isLine ? 0 : 17,
        borderWidth: isLine ? "0 0 1px" : 1,
        borderStyle: "solid",
        borderColor: T.border.subtle,
        background: isLine ? "transparent" : T._mode === "light" ? `${T.bg.surface}D9` : `${T.bg.base}9C`,
      }}
    >
      {steps.map((step, index) => {
        const active = currentStep === index;
        return (
          <button
            type="button"
            role="tab"
            aria-selected={active}
            key={`${step.label}-${index}`}
            onClick={() => onStepChange(index)}
            style={{
              minWidth: 0,
              minHeight: isLine ? 46 : 48,
              padding: isLine ? "9px 4px 10px" : "7px 4px",
              borderRadius: isLine ? 0 : 13,
              borderWidth: isLine ? "0 0 2px" : 1,
              borderStyle: "solid",
              borderColor: active ? (isLine ? accent : `${accent}38`) : "transparent",
              background: isLine ? "transparent" : active ? `linear-gradient(180deg, ${accent}1A, ${accent}0D)` : "transparent",
              color: active ? T.text.primary : T.text.secondary,
              cursor: "pointer",
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              gap: 5,
              transition: "background 160ms ease, border-color 160ms ease, color 160ms ease, transform 160ms ease",
              boxShadow: !isLine && active ? `inset 0 1px 0 ${accent}20` : "none",
            }}
          >
            <span
              aria-hidden="true"
              style={{
                width: 18,
                height: 18,
                flexShrink: 0,
                borderRadius: 999,
                display: "inline-flex",
                alignItems: "center",
                justifyContent: "center",
                border: `1px solid ${active || step.filled ? `${accent}55` : T.border.default}`,
                background: active ? accent : step.filled ? `${accent}14` : "transparent",
                color: active ? "#fff" : step.filled ? accent : T.text.dim,
                fontFamily: T.font.mono,
                fontSize: 8.5,
                fontWeight: 900,
              }}
            >
              {step.filled && !active ? <CheckCircle2 size={10} strokeWidth={2.5} /> : index + 1}
            </span>
            <span style={{ minWidth: 0, textAlign: "left" }}>
              <span style={{ display: "block", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", fontSize: 10.5, fontWeight: active ? 850 : 720, lineHeight: 1.15 }}>
                {step.label}
              </span>
              {step.description && (
                <span style={{ display: "block", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", color: active ? T.text.secondary : T.text.dim, fontSize: 8.5, fontWeight: 650, marginTop: 2 }}>
                  {step.description}
                </span>
              )}
            </span>
          </button>
        );
      })}
    </div>
  );
}

interface ManualEntrySectionProps {
  children: ReactNode;
  label?: ReactNode;
  description?: ReactNode;
  accent?: string;
  variant?: "panel" | "plain";
  style?: CSSProperties;
}

export function ManualEntrySection({ children, label, description, accent = T.accent.primary, variant = "panel", style }: ManualEntrySectionProps) {
  const isPlain = variant === "plain";
  return (
    <section data-manual-entry-section="true" data-variant={variant} style={{ display: "grid", gap: isPlain ? 10 : 7, ...style }}>
      {(label || description) && (
        <div style={{ padding: isPlain ? 0 : "0 3px", display: "grid", gap: 2 }}>
          {label && <div style={{ color: T.text.primary, fontSize: 12, fontWeight: 850, letterSpacing: "-0.005em" }}>{label}</div>}
          {description && <div style={{ color: T.text.dim, fontSize: 10.5, fontWeight: 600, lineHeight: 1.4 }}>{description}</div>}
        </div>
      )}
      <div
        style={{
          overflow: "visible",
          borderRadius: isPlain ? 0 : 17,
          border: isPlain ? "none" : `1px solid ${T.border.subtle}`,
          background: isPlain ? "transparent" : T._mode === "light" ? `${T.bg.surface}E8` : `${T.bg.surface}88`,
          boxShadow: isPlain ? "none" : `inset 3px 0 0 ${accent}55, inset 0 1px 0 rgba(255,255,255,0.025)`,
        }}
      >
        {children}
      </div>
    </section>
  );
}

interface ManualEntryRowProps {
  children: ReactNode;
  label?: ReactNode;
  hint?: ReactNode;
  isLast?: boolean;
  style?: CSSProperties;
}

export function ManualEntryRow({ children, label, hint, isLast = false, style }: ManualEntryRowProps) {
  return (
    <div
      data-manual-entry-row="true"
      style={{
        display: "grid",
        gridTemplateColumns: label ? "minmax(120px, 0.85fr) minmax(0, 1.15fr)" : "minmax(0, 1fr)",
        alignItems: "center",
        gap: 12,
        padding: "12px 14px 12px 16px",
        minHeight: 62,
        borderBottom: isLast ? "none" : `1px solid ${T.border.subtle}`,
        ...style,
      }}
    >
      {label && (
        <div style={{ minWidth: 0 }}>
          <div style={{ color: T.text.primary, fontSize: 12, fontWeight: 780, lineHeight: 1.25 }}>{label}</div>
          {hint && <div style={{ color: T.text.dim, fontSize: 9.5, fontWeight: 600, lineHeight: 1.3, marginTop: 2 }}>{hint}</div>}
        </div>
      )}
      <div style={{ minWidth: 0, width: "100%" }}>{children}</div>
    </div>
  );
}

interface ManualFieldProps {
  children: ReactNode;
  label: ReactNode;
  hint?: ReactNode;
  style?: CSSProperties;
}

export function ManualField({ children, label, hint, style }: ManualFieldProps) {
  return (
    <label style={{ minWidth: 0, display: "grid", alignContent: "start", gap: 6, ...style }}>
      <span style={{ display: "flex", alignItems: "flex-start", justifyContent: "space-between", gap: 8, minWidth: 0, minHeight: 22, padding: "0 2px" }}>
        <span style={{ color: T.text.secondary, fontSize: 10, fontWeight: 850, letterSpacing: "0.035em", lineHeight: 1.2 }}>{label}</span>
        {hint && <span style={{ color: T.text.dim, fontSize: 9, fontWeight: 650, lineHeight: 1.2, textAlign: "right" }}>{hint}</span>}
      </span>
      <span style={{ display: "block", minWidth: 0 }}>{children}</span>
    </label>
  );
}

interface ManualFieldGridProps {
  children: ReactNode;
  minWidth?: number;
  style?: CSSProperties;
}

export function ManualFieldGrid({ children, minWidth = 150, style }: ManualFieldGridProps) {
  return (
    <div style={{ display: "grid", gridTemplateColumns: `repeat(auto-fit, minmax(min(100%, ${minWidth}px), 1fr))`, gap: 11, minWidth: 0, ...style }}>
      {children}
    </div>
  );
}

interface ManualAffixFieldProps {
  children: ReactNode;
  prefix?: ReactNode;
  suffix?: ReactNode;
  style?: CSSProperties;
}

export function ManualAffixField({ children, prefix, suffix, style }: ManualAffixFieldProps) {
  return (
    <span style={{ position: "relative", display: "block", minWidth: 0, ...style }}>
      {prefix && <span aria-hidden="true" style={{ position: "absolute", zIndex: 1, left: 14, top: "50%", transform: "translateY(-50%)", color: T.text.dim, fontFamily: T.font.mono, fontSize: 13, fontWeight: 800, pointerEvents: "none" }}>{prefix}</span>}
      {children}
      {suffix && <span aria-hidden="true" style={{ position: "absolute", zIndex: 1, right: 14, top: "50%", transform: "translateY(-50%)", color: T.text.dim, fontFamily: T.font.mono, fontSize: 12, fontWeight: 800, pointerEvents: "none" }}>{suffix}</span>}
    </span>
  );
}

interface ManagedValueNoticeProps {
  children: ReactNode;
  accent?: string;
}

export function ManagedValueNotice({ children, accent = T.status.blue }: ManagedValueNoticeProps) {
  return (
    <div style={{ display: "flex", alignItems: "flex-start", gap: 9, padding: "11px 12px", borderRadius: 14, border: `1px solid ${accent}28`, background: `${accent}0D`, color: T.text.secondary, fontSize: 10.5, fontWeight: 650, lineHeight: 1.42 }}>
      <Lock size={13} color={accent} strokeWidth={2.2} style={{ flexShrink: 0, marginTop: 1 }} />
      <span>{children}</span>
    </div>
  );
}

export const manualEntryPrimaryActionStyle = (accent = T.accent.primary): CSSProperties => ({
  minHeight: 46,
  padding: "11px 16px",
  borderRadius: 14,
  border: `1px solid ${accent}5C`,
  background: `linear-gradient(180deg, ${accent}28, ${accent}14)`,
  color: accent,
  fontSize: 11.5,
  fontWeight: 900,
  cursor: "pointer",
  display: "inline-flex",
  alignItems: "center",
  justifyContent: "center",
  gap: 7,
  boxShadow: `inset 0 1px 0 ${accent}24, 0 8px 20px ${accent}10`,
});

export const manualEntrySecondaryActionStyle: CSSProperties = {
  minHeight: 46,
  padding: "11px 14px",
  borderRadius: 14,
  border: `1px solid ${T.border.default}`,
  background: T._mode === "light" ? `${T.bg.surface}CC` : "transparent",
  color: T.text.secondary,
  fontSize: 11,
  fontWeight: 780,
  cursor: "pointer",
};
