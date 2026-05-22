import type { CSSProperties, FC, ReactNode } from "react";
import { T } from "../constants.js";
import { Button } from "./Button.js";

export type EmptyStateVariant = "firstUse" | "noResults" | "completedTask" | "error";
export type EmptyStateGlowTone = "green" | "purple";

interface EmptyStateAction {
  label: string;
  onClick: () => void;
}

interface EmptyStateProps {
  icon?: FC<{ size?: number; color?: string; strokeWidth?: number; style?: CSSProperties }>;
  illustration?: ReactNode;
  illustrationAlt?: string;
  title: string;
  message?: string;
  description?: string;
  action?: ReactNode;
  primaryAction?: EmptyStateAction;
  secondaryAction?: EmptyStateAction;
  teachingHint?: ReactNode;
  variant?: EmptyStateVariant;
  accent?: boolean;
  glowTone?: EmptyStateGlowTone;
  delay?: number;
}

const VARIANT_TONE: Record<EmptyStateVariant, string> = {
  firstUse: T.accent.primary,
  noResults: T.status.blue,
  completedTask: T.status.green,
  error: T.status.red,
};

export default function EmptyState({
  icon: Icon,
  illustration,
  illustrationAlt,
  title,
  message,
  description,
  action,
  primaryAction,
  secondaryAction,
  teachingHint,
  variant = "firstUse",
  accent = true,
  glowTone = "green",
  delay = 0,
}: EmptyStateProps) {
  const tone = glowTone === "purple" && variant === "firstUse" ? T.accent.purple : VARIANT_TONE[variant];
  const body = description || message || "";
  const softTone = accent ? tone : T.text.muted;
  const isPurpleGlow = glowTone === "purple";
  const glowAccentDim = isPurpleGlow ? "rgba(155,108,255,0.18)" : T.accent.emeraldDim;
  const glowAccentSoft = isPurpleGlow ? "rgba(155,108,255,0.08)" : "rgba(67,241,154,0.065)";
  const glowTop = isPurpleGlow
    ? `radial-gradient(ellipse 50% 38% at 40% 18%, ${tone}12 0%, ${tone}07 46%, transparent 82%)`
    : `radial-gradient(ellipse 64% 50% at 28% 14%, ${tone}1F 0%, ${tone}10 44%, transparent 78%)`;
  const glowBottom = isPurpleGlow
    ? `radial-gradient(ellipse 58% 42% at 56% 70%, ${glowAccentDim} 0%, ${glowAccentSoft} 48%, transparent 84%)`
    : `radial-gradient(ellipse 74% 60% at 64% 70%, ${glowAccentDim} 0%, ${glowAccentSoft} 44%, transparent 80%)`;

  return (
    <div
      className="slide-up"
      data-empty-state-variant={variant}
      style={{
        textAlign: "center",
        padding: `${T.spacing["2xl"] + T.spacing.xl}px ${T.spacing.xl}px ${T.spacing["2xl"] + T.spacing.lg}px`,
        animationDelay: `${delay}ms`,
        display: "flex",
        flexDirection: "column",
        alignItems: "center",
        position: "relative",
        overflow: "visible",
        isolation: "isolate",
        width: "100%",
        boxSizing: "border-box",
      }}
    >
      {accent ? (
        <>
          <div
            aria-hidden="true"
            style={{
              position: "absolute",
              top: "0%",
              left: isPurpleGlow ? "14%" : "6%",
              right: isPurpleGlow ? "18%" : "18%",
              height: isPurpleGlow ? "34%" : "42%",
              background: glowTop,
              filter: isPurpleGlow ? "blur(34px)" : "blur(34px)",
              opacity: isPurpleGlow ? 0.86 : 0.72,
              pointerEvents: "none",
              transform: "translateZ(0)",
              zIndex: 0,
            }}
          />
          <div
            aria-hidden="true"
            style={{
              position: "absolute",
              left: isPurpleGlow ? "12%" : "20%",
              right: isPurpleGlow ? "12%" : "-3%",
              bottom: isPurpleGlow ? "-4%" : "-8%",
              height: isPurpleGlow ? "54%" : "48%",
              background: glowBottom,
              filter: isPurpleGlow ? "blur(44px)" : "blur(42px)",
              opacity: isPurpleGlow ? 0.92 : 0.82,
              pointerEvents: "none",
              transform: "translateZ(0)",
              zIndex: 0,
            }}
          />
        </>
      ) : null}
      <div
        role={illustrationAlt ? "img" : undefined}
        aria-label={illustrationAlt}
        style={{
          width: T.ringSize.lg - T.spacing.md,
          height: T.ringSize.lg - T.spacing.md,
          borderRadius: T.radius.xl,
          background: `radial-gradient(circle at 28% 18%, ${softTone}18, transparent 58%), linear-gradient(145deg, ${softTone}12, ${T.bg.card})`,
          border: `1px solid ${softTone}24`,
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          boxShadow: `0 18px 56px ${softTone}0F, ${T.shadow.sm}`,
          marginBottom: T.spacing.xl,
          position: "relative",
          zIndex: 1,
        }}
      >
        {illustration || (Icon ? <Icon aria-hidden="true" size={T.spacing["2xl"] + T.spacing.xs} color={tone} strokeWidth={1.7} /> : null)}
      </div>

      <h3 style={{ fontSize: T.type.xl.fontSize, fontWeight: 850, color: T.text.primary, lineHeight: T.type.xl.lineHeight, margin: 0, letterSpacing: 0, position: "relative", zIndex: 1 }}>
        {title}
      </h3>
      {body ? (
        <p style={{ fontSize: T.type.base.fontSize, color: T.text.secondary, lineHeight: 1.65, maxWidth: T.ringSize.xl * 2, margin: `${T.spacing.sm}px auto 0`, position: "relative", zIndex: 1 }}>
          {body}
        </p>
      ) : null}

      {primaryAction || secondaryAction || action ? (
        <div style={{ display: "inline-flex", alignItems: "center", justifyContent: "center", gap: T.spacing.sm, flexWrap: "wrap", marginTop: T.spacing.xl, position: "relative", zIndex: 1 }}>
          {primaryAction ? <Button variant="primary" onClick={primaryAction.onClick}>{primaryAction.label}</Button> : null}
          {secondaryAction ? <Button variant="secondary" onClick={secondaryAction.onClick}>{secondaryAction.label}</Button> : null}
          {action}
        </div>
      ) : null}

      {teachingHint ? (
        <div style={{ marginTop: T.spacing.lg, color: T.text.dim, fontSize: T.type.xs.fontSize, lineHeight: T.type.xs.lineHeight, maxWidth: T.ringSize.xl * 2, position: "relative", zIndex: 1 }}>
          {teachingHint}
        </div>
      ) : null}
    </div>
  );
}
