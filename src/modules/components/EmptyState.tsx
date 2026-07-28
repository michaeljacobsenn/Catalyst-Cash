import type { ButtonHTMLAttributes, CSSProperties, FC, ReactNode } from "react";
import { T } from "../constants.js";
import { motionTransition } from "./motion.js";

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

export interface EmptyStateActionRailProps {
  children?: ReactNode;
  style?: CSSProperties;
}

export interface EmptyStateActionButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  icon?: ReactNode;
  tone?: string;
  variant?: "primary" | "secondary";
  withDivider?: boolean;
}

const VARIANT_TONE: Record<EmptyStateVariant, string> = {
  firstUse: T.accent.primary,
  noResults: T.status.blue,
  completedTask: T.status.green,
  error: T.status.red,
};

export function EmptyStateActionRail({ children, style }: EmptyStateActionRailProps) {
  return (
    <div
      data-empty-state-action-rail="true"
      style={{
        display: "inline-flex",
        alignItems: "center",
        justifyContent: "center",
        flexWrap: "wrap",
        gap: 0,
        maxWidth: "100%",
        minHeight: T.buttonHeight.sm,
        borderTop: `1px solid ${T.accent.primary}4A`,
        borderBottom: `1px solid ${T.accent.primary}4A`,
        background: "transparent",
        ...style,
      }}
    >
      {children}
    </div>
  );
}

export function EmptyStateActionButton({
  children,
  icon,
  tone = T.accent.primary,
  variant = "primary",
  withDivider = false,
  disabled,
  style,
  type = "button",
  ...props
}: EmptyStateActionButtonProps) {
  const resolvedTone = variant === "primary" ? tone : T.text.secondary;
  return (
    <button
      {...props}
      type={type}
      disabled={disabled}
      className={`hover-btn ${props.className || ""}`.trim()}
      data-empty-state-action-button={variant}
      data-ui-control="empty-state-action"
      style={{
        minHeight: T.buttonHeight.sm,
        padding: "0 15px",
        border: "none",
        borderLeft: withDivider ? `1px solid ${T.border.subtle}` : "none",
        borderRadius: 0,
        background: "transparent",
        color: disabled ? T.text.dim : resolvedTone,
        fontSize: 12,
        fontWeight: 850,
        letterSpacing: "0.02em",
        cursor: disabled ? "not-allowed" : "pointer",
        opacity: disabled ? 0.62 : 1,
        display: "inline-flex",
        alignItems: "center",
        justifyContent: "center",
        gap: 7,
        whiteSpace: "nowrap",
        boxShadow: "none",
        transition: motionTransition(["color", "opacity", "background-color", "transform"], T.motion.fastMs),
        ...style,
      }}
    >
      {icon ? <span aria-hidden="true" style={{ display: "inline-flex", lineHeight: 0 }}>{icon}</span> : null}
      {children}
    </button>
  );
}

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
  const glowAccentDim = isPurpleGlow ? "rgba(155,108,255,0.095)" : "rgba(67,241,154,0.095)";
  const glowAccentSoft = isPurpleGlow ? "rgba(155,108,255,0.036)" : "rgba(67,241,154,0.036)";
  const glowAccentFeather = isPurpleGlow ? "rgba(155,108,255,0.004)" : "rgba(67,241,154,0.004)";
  const glowTop = `radial-gradient(ellipse 52% 42% at 38% 28%, ${tone}0F 0%, ${tone}08 34%, ${tone}02 58%, transparent 78%)`;
  const glowBottom = `radial-gradient(ellipse 58% 48% at 64% 72%, ${glowAccentDim} 0%, ${glowAccentSoft} 38%, ${glowAccentFeather} 64%, transparent 82%)`;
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
        background: "transparent",
        transform: "translate3d(0,0,0)",
        backfaceVisibility: "hidden",
        WebkitBackfaceVisibility: "hidden",
      }}
    >
      {accent ? (
        <div
          aria-hidden="true"
          data-empty-state-glow="ambient"
          style={{
            position: "absolute",
            inset: "-42% -46% -46%",
            background: `${glowTop}, ${glowBottom}`,
            backgroundRepeat: "no-repeat",
            backgroundSize: "132% 116%, 138% 128%",
            backgroundPosition: "center top, center bottom",
            opacity: 0.92,
            pointerEvents: "none",
            transform: "translate3d(0,0,0)",
            backfaceVisibility: "hidden",
            WebkitBackfaceVisibility: "hidden",
            WebkitMaskImage: "radial-gradient(ellipse at center, #000 0%, #000 44%, transparent 80%)",
            maskImage: "radial-gradient(ellipse at center, #000 0%, #000 44%, transparent 80%)",
            zIndex: 0,
          }}
        />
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
          {primaryAction || secondaryAction ? (
            <EmptyStateActionRail>
              {primaryAction ? <EmptyStateActionButton onClick={primaryAction.onClick}>{primaryAction.label}</EmptyStateActionButton> : null}
              {secondaryAction ? <EmptyStateActionButton variant="secondary" withDivider={Boolean(primaryAction)} onClick={secondaryAction.onClick}>{secondaryAction.label}</EmptyStateActionButton> : null}
            </EmptyStateActionRail>
          ) : null}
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
