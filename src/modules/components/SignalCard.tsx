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
  footer?: ReactNode;
  actionLabel?: string;
  onAction?: () => void;
  onDismiss?: () => void;
  compact?: boolean;
  dense?: boolean;
  flatActions?: boolean;
  actionsBelow?: boolean;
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
  footer,
  actionLabel,
  onAction,
  onDismiss,
  compact = false,
  dense = false,
  flatActions = false,
  actionsBelow = false,
  icon,
  style,
}: SignalCardProps) {
  const privacyMode = usePrivacyMode();
  const meta = SEVERITY_META[severity];
  const Icon = meta.icon;
  const radius = dense ? T.radius.sm : compact ? T.radius.md : T.radius.lg;
  const iconSize = dense ? 14 : compact ? T.spacing.lg : T.radius.lg;
  const iconBoxSize = dense ? 24 : compact ? T.spacing["2xl"] : T.spacing["2xl"] + T.spacing.sm;
  const renderedTitle = maskCurrencyNode(title, privacyMode);
  const renderedDescription = maskCurrencyNode(description, privacyMode);
  const renderedFooter = maskCurrencyNode(footer, privacyMode);
  const renderFooterWithActions = Boolean(renderedFooter && flatActions);
  const renderActionsBelow = Boolean(
    actionsBelow && flatActions && (renderFooterWithActions || (actionLabel && onAction))
  );
  const actionControl = actionLabel && onAction ? (
    flatActions ? (
      <button
        type="button"
        onClick={onAction}
        style={{
          minHeight: 28,
          padding: "0 6px",
          border: "none",
          borderRadius: 0,
          background: "transparent",
          color: meta.color,
          fontFamily: T.font.sans,
          fontSize: 11,
          fontWeight: 900,
          cursor: "pointer",
        }}
      >
        {actionLabel}
      </button>
    ) : (
      <Button size={compact ? "small" : "medium"} variant={severity === "critical" ? "primary" : "secondary"} onClick={onAction}>
        {actionLabel}
      </Button>
    )
  ) : null;
  const dismissControl = onDismiss ? (
    flatActions ? (
      <button
        type="button"
        aria-label="Dismiss signal"
        title="Dismiss"
        onClick={(event) => {
          event.stopPropagation();
          onDismiss();
        }}
        style={{
          width: 28,
          height: 28,
          padding: 0,
          border: "none",
          borderRadius: 0,
          background: "transparent",
          color: T.text.secondary,
          display: "inline-grid",
          placeItems: "center",
          cursor: "pointer",
        }}
      >
        <X size={dense ? 15 : compact ? T.spacing.lg : T.spacing.lg + T.spacing.xs / 2} />
      </button>
    ) : (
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
    )
  ) : null;

  return (
    <div
      data-severity={severity}
      data-compact={compact ? "true" : undefined}
      style={{
        display: "grid",
        gridTemplateColumns: `${iconBoxSize}px minmax(0,1fr) auto`,
        gap: dense ? T.spacing.sm : compact ? T.spacing.xs : T.spacing.md,
        alignItems: compact || dense ? "center" : "start",
        padding: dense ? "6px 8px" : compact ? `${T.spacing.sm - T.spacing.xs / 2}px ${T.spacing.md}px` : T.spacing.md,
        borderRadius: radius,
        border: `1px solid ${meta.color}`,
        background: `linear-gradient(135deg, ${meta.bg}, ${T.bg.elevated})`,
        boxShadow: dense ? "none" : compact ? T.shadow.sm : T.shadow.elevated,
        minWidth: 0,
        ...style,
      }}
    >
      <div
        aria-hidden="true"
        style={{
          width: iconBoxSize,
          height: iconBoxSize,
          borderRadius: dense ? T.radius.sm : compact ? T.radius.md : T.radius.lg,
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
      <div style={{ minWidth: 0, display: "grid", gap: dense ? 2 : compact ? T.spacing.xs / 2 : T.spacing.xs }}>
        <div
          style={{
            color: T.text.primary,
            fontFamily: T.font.sans,
            fontSize: dense ? T.type.xs.fontSize : compact ? T.type.sm.fontSize : T.type.base.fontSize,
            fontWeight: 850,
            lineHeight: dense ? T.type.xs.lineHeight : compact ? T.type.sm.lineHeight : T.type.base.lineHeight,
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
              fontSize: dense ? 11 : compact ? T.type.xs.fontSize : T.type.sm.fontSize,
              lineHeight: dense ? 1.25 : compact ? T.type.xs.lineHeight : T.type.sm.lineHeight,
              overflowWrap: "anywhere",
              whiteSpace: "normal",
            }}
          >
            {renderedDescription}
          </div>
        ) : null}
        {renderedFooter && !renderFooterWithActions ? <div>{renderedFooter}</div> : null}
      </div>
      <div
        data-signal-inline-actions={!renderActionsBelow && renderFooterWithActions ? "true" : undefined}
        style={{ display: "inline-flex", alignItems: "center", gap: dense ? 2 : T.spacing.sm, flexShrink: 0, whiteSpace: "nowrap" }}
      >
        {!renderActionsBelow && renderFooterWithActions ? renderedFooter : null}
        {!renderActionsBelow ? actionControl : null}
        {dismissControl}
      </div>
      {renderActionsBelow ? (
        <div
          data-signal-actions-below="true"
          style={{
            gridColumn: "2 / -1",
            minWidth: 0,
            paddingTop: dense ? 2 : T.spacing.xs,
            borderTop: `1px solid ${T.border.subtle}`,
            display: "flex",
            alignItems: "center",
            justifyContent: "flex-end",
            gap: dense ? T.spacing.xs : T.spacing.sm,
            whiteSpace: "nowrap",
          }}
        >
          {renderedFooter}
          {actionControl}
        </div>
      ) : null}
    </div>
  );
}

export default SignalCard;
