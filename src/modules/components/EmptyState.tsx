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
  icon?: FC<{ size?: number; color?: string; strokeWidth?: number; style?: CSSProperties; secondaryColor?: string; accentColor?: string }>;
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
  iconFrame?: boolean;
  iconSize?: number;
  topPadding?: number;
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
  iconFrame = true,
  iconSize,
  topPadding,
  delay = 0,
}: EmptyStateProps) {
  const tone = variant === "firstUse"
    ? (glowTone === "purple" ? T.status.purple : T.accent.emerald)
    : VARIANT_TONE[variant];
  const body = description || message || "";
  const softTone = accent ? tone : T.text.muted;
  const isPurpleGlow = glowTone === "purple";
  const resolvedIconSize = iconSize ?? (iconFrame ? T.spacing["2xl"] + T.spacing.xs : T.ringSize.md - T.spacing.lg);
  const glowAccentDim = isPurpleGlow ? "rgba(155,108,255,0.16)" : T.accent.emeraldDim;
  const glowAccentSoft = isPurpleGlow ? "rgba(155,108,255,0.075)" : "rgba(67,241,154,0.075)";
  const glowTop = `radial-gradient(ellipse 62% 46% at 38% 16%, ${tone}1A 0%, ${tone}0C 46%, transparent 82%)`;
  const glowBottom = `radial-gradient(ellipse 72% 56% at 62% 72%, ${glowAccentDim} 0%, ${glowAccentSoft} 46%, transparent 82%)`;
  const resolvedTopPadding = topPadding ?? (T.spacing["2xl"] + T.spacing.xl);
  const iconDisplayName = Icon ? String((Icon as { displayName?: string }).displayName || "") : "";
  const isCatalystIcon = iconDisplayName.startsWith("Catalyst");
  const iconAccentProps = isCatalystIcon
    ? { secondaryColor: tone, accentColor: T.accent.emerald }
    : {};

  return (
    <div
      className="slide-up"
      data-empty-state-variant={variant}
      style={{
        textAlign: "center",
        padding: `${resolvedTopPadding}px ${T.spacing.xl}px ${T.spacing["2xl"] + T.spacing.lg}px`,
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
              left: "10%",
              right: "14%",
              height: "38%",
              background: glowTop,
              filter: "blur(34px)",
              opacity: isPurpleGlow ? 0.82 : 0.78,
              pointerEvents: "none",
              transform: "translateZ(0)",
              zIndex: 0,
            }}
          />
          <div
            aria-hidden="true"
            style={{
              position: "absolute",
              left: "12%",
              right: "6%",
              bottom: "-6%",
              height: "52%",
              background: glowBottom,
              filter: "blur(42px)",
              opacity: isPurpleGlow ? 0.86 : 0.84,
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
        data-empty-state-icon-frame={iconFrame ? "panel" : "plain"}
        style={{
          width: T.ringSize.lg - T.spacing.md,
          height: T.ringSize.lg - T.spacing.md,
          borderRadius: iconFrame ? T.radius.xl : 0,
          background: iconFrame ? `radial-gradient(circle at 28% 18%, ${softTone}18, transparent 58%), linear-gradient(145deg, ${softTone}12, ${T.bg.card})` : "transparent",
          border: iconFrame ? `1px solid ${softTone}24` : "0",
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          color: tone,
          boxShadow: iconFrame ? `0 18px 56px ${softTone}0F, ${T.shadow.sm}` : "none",
          marginBottom: T.spacing.xl,
          position: "relative",
          zIndex: 1,
        }}
      >
        {illustration || (Icon ? (
          <Icon
            aria-hidden="true"
            size={resolvedIconSize}
            color={isCatalystIcon ? T.text.primary : tone}
            strokeWidth={1.7}
            {...iconAccentProps}
          />
        ) : null)}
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
