import type { CSSProperties, ReactNode } from "react";
import { AlertCircle, AlertTriangle, CheckCircle2, Info, X } from "../icons.js";
import { T } from "../constants.js";
import { Button } from "./Button";
import { maskCurrencyNode, usePrivacyMode } from "../privacyDisplay.js";

export type SignalSeverity = "info" | "warning" | "critical" | "success";

export interface SignalCardProps {
  severity?: SignalSeverity;
  title: ReactNode;
  description?: ReactNode;
  actionLabel?: string;
  onAction?: () => void;
  onDismiss?: () => void;
  compact?: boolean;
  icon?: ReactNode;
  style?: CSSProperties;
}

const SEVERITY_META = {
  info: { color: T.status.blue, bg: T.status.blueDim, icon: Info },
  warning: { color: T.status.amber, bg: T.status.amberDim, icon: AlertTriangle },
  critical: { color: T.status.red, bg: T.status.redDim, icon: AlertCircle },
  success: { color: T.status.green, bg: T.status.greenDim, icon: CheckCircle2 },
} satisfies Record<SignalSeverity, { color: string; bg: string; icon: typeof Info }>;

export function SignalCard({
  severity = "info",
  title,
  description,
  actionLabel,
  onAction,
  onDismiss,
  compact = false,
  icon,
  style,
}: SignalCardProps) {
  const privacyMode = usePrivacyMode();
  const meta = SEVERITY_META[severity];
  const Icon = meta.icon;
  const radius = compact ? T.radius.md : T.radius.lg;
  const iconSize = compact ? T.spacing.lg : T.radius.lg;
  const iconBoxSize = compact ? T.spacing["2xl"] : T.spacing["2xl"] + T.spacing.sm;
  const renderedTitle = maskCurrencyNode(title, privacyMode);
  const renderedDescription = maskCurrencyNode(description, privacyMode);

  return (
    <div
      data-severity={severity}
      data-compact={compact ? "true" : undefined}
      style={{
        display: "grid",
        gridTemplateColumns: `${iconBoxSize}px minmax(0,1fr) auto`,
        gap: compact ? T.spacing.xs : T.spacing.md,
        alignItems: compact ? "center" : "start",
        padding: compact ? `${T.spacing.sm - T.spacing.xs / 2}px ${T.spacing.md}px` : T.spacing.md,
        borderRadius: radius,
        border: `1px solid ${meta.color}`,
        background: `linear-gradient(135deg, ${meta.bg}, ${T.bg.elevated})`,
        boxShadow: compact ? T.shadow.sm : T.shadow.elevated,
        minWidth: 0,
        ...style,
      }}
    >
      <div
        aria-hidden="true"
        style={{
          width: iconBoxSize,
          height: iconBoxSize,
          borderRadius: compact ? T.radius.md : T.radius.lg,
          display: "grid",
          placeItems: "center",
          background: meta.bg,
          border: `1px solid ${meta.color}`,
          color: meta.color,
          flexShrink: 0,
        }}
      >
        {icon || <Icon size={iconSize} color={meta.color} />}
      </div>
      <div style={{ minWidth: 0, display: "grid", gap: compact ? T.spacing.xs / 2 : T.spacing.xs }}>
        <div
          style={{
            color: T.text.primary,
            fontFamily: T.font.sans,
            fontSize: compact ? T.type.sm.fontSize : T.type.base.fontSize,
            fontWeight: 850,
            lineHeight: compact ? T.type.sm.lineHeight : T.type.base.lineHeight,
            overflowWrap: "anywhere",
            whiteSpace: "normal",
          }}
        >
          {renderedTitle}
        </div>
        {renderedDescription ? (
          <div
            style={{
              color: T.text.secondary,
              fontFamily: T.font.sans,
              fontSize: compact ? T.type.xs.fontSize : T.type.sm.fontSize,
              lineHeight: compact ? T.type.xs.lineHeight : T.type.sm.lineHeight,
              overflowWrap: "anywhere",
              whiteSpace: "normal",
            }}
          >
            {renderedDescription}
          </div>
        ) : null}
      </div>
      <div style={{ display: "inline-flex", alignItems: "center", gap: T.spacing.sm, flexShrink: 0 }}>
        {actionLabel && onAction ? (
          <Button size={compact ? "small" : "medium"} variant={severity === "critical" ? "primary" : "secondary"} onClick={onAction}>
            {actionLabel}
          </Button>
        ) : null}
        {onDismiss ? (
          <Button
            aria-label="Dismiss signal"
            size={compact ? "small" : "medium"}
            variant="icon"
            icon={<X size={compact ? T.spacing.lg : T.spacing.lg + T.spacing.xs / 2} />}
            onClick={(event) => {
              event.stopPropagation();
              onDismiss();
            }}
          />
        ) : null}
      </div>
    </div>
  );
}

export default SignalCard;
