import type { CSSProperties, FC, ReactNode } from "react";
import { T } from "../constants.js";
import { Button } from "./Button.js";

export type EmptyStateVariant = "firstUse" | "noResults" | "completedTask" | "error";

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
  delay = 0,
}: EmptyStateProps) {
  const tone = VARIANT_TONE[variant];
  const body = description || message || "";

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
        overflow: "hidden",
        borderRadius: T.radius.xl,
        background: accent ? `radial-gradient(circle at 28% 0%, ${tone}12, transparent 34%), radial-gradient(circle at 82% 90%, ${T.accent.emeraldDim}, transparent 30%)` : undefined,
      }}
    >
      <div
        role={illustrationAlt ? "img" : undefined}
        aria-label={illustrationAlt}
        style={{
          width: T.ringSize.lg - T.spacing.md,
          height: T.ringSize.lg - T.spacing.md,
          borderRadius: T.radius.xl,
          background: `linear-gradient(145deg, ${tone}18, ${T.bg.card})`,
          border: `1px solid ${tone}28`,
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          boxShadow: `0 0 ${T.ringSize.sm}px ${tone}18, ${T.shadow.card}`,
          marginBottom: T.spacing.xl,
        }}
      >
        {illustration || (Icon ? <Icon aria-hidden="true" size={T.spacing["2xl"] + T.spacing.xs} color={tone} strokeWidth={1.7} /> : null)}
      </div>

      <h3 style={{ fontSize: T.type.xl.fontSize, fontWeight: 850, color: T.text.primary, lineHeight: T.type.xl.lineHeight, margin: 0, letterSpacing: 0 }}>
        {title}
      </h3>
      {body ? (
        <p style={{ fontSize: T.type.base.fontSize, color: T.text.secondary, lineHeight: 1.65, maxWidth: T.ringSize.xl * 2, margin: `${T.spacing.sm}px auto 0` }}>
          {body}
        </p>
      ) : null}

      {primaryAction || secondaryAction || action ? (
        <div style={{ display: "inline-flex", alignItems: "center", justifyContent: "center", gap: T.spacing.sm, flexWrap: "wrap", marginTop: T.spacing.xl }}>
          {primaryAction ? <Button variant="primary" onClick={primaryAction.onClick}>{primaryAction.label}</Button> : null}
          {secondaryAction ? <Button variant="secondary" onClick={secondaryAction.onClick}>{secondaryAction.label}</Button> : null}
          {action}
        </div>
      ) : null}

      {teachingHint ? (
        <div style={{ marginTop: T.spacing.lg, color: T.text.dim, fontSize: T.type.xs.fontSize, lineHeight: T.type.xs.lineHeight, maxWidth: T.ringSize.xl * 2 }}>
          {teachingHint}
        </div>
      ) : null}
    </div>
  );
}
