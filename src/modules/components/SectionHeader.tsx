import type { KeyboardEvent, ReactNode } from "react";
import { ChevronDown } from "../icons.js";
import { T } from "../constants.js";
import { Badge } from "../ui.js";
import { motionTransition } from "./motion.js";

export interface SectionHeaderProps {
  title: ReactNode;
  icon?: ReactNode;
  color?: string;
  count?: ReactNode;
  metric?: ReactNode;
  action?: ReactNode;
  collapsible?: boolean;
  expanded?: boolean;
  onToggle?: () => void;
}

export function SectionHeader({
  title,
  icon,
  color = T.accent.primary,
  count,
  metric,
  action,
  collapsible = false,
  expanded = false,
  onToggle,
}: SectionHeaderProps) {
  const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (!collapsible || !onToggle) return;
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      onToggle();
    }
  };

  return (
    <div
      role={collapsible ? "button" : undefined}
      tabIndex={collapsible ? 0 : undefined}
      aria-expanded={collapsible ? expanded : undefined}
      onClick={collapsible ? onToggle : undefined}
      onKeyDown={handleKeyDown}
      data-section-header="true"
      style={{
        minHeight: T.buttonHeight.lg + T.spacing.xl,
        padding: `${T.spacing.md + T.spacing.xs / 2}px ${T.spacing.md}`,
        display: "grid",
        gridTemplateColumns: `${T.buttonHeight.sm - T.spacing.xs / 2}px minmax(0, 1fr) auto`,
        alignItems: "center",
        gap: T.spacing.sm,
        cursor: collapsible ? "pointer" : undefined,
        userSelect: "none",
        background: "transparent",
      }}
    >
      <div style={{ width: T.buttonHeight.sm - T.spacing.xs / 2, height: T.buttonHeight.sm - T.spacing.xs / 2, borderRadius: T.radius.sm - 1, background: `${color}10`, border: `1px solid ${color}18`, display: "flex", alignItems: "center", justifyContent: "center", color }}>
        {icon}
      </div>
      <div style={{ minWidth: 0, display: "grid", gap: T.spacing.xs }}>
        <div style={{ display: "flex", alignItems: "center", gap: T.spacing.sm, minWidth: 0, flexWrap: "wrap" }}>
          <h2 style={{ margin: 0, fontFamily: T.font.sans, fontSize: T.type.lg.fontSize + 0.5, fontWeight: 850, color: T.text.prominent || T.text.primary, lineHeight: T.type.lg.lineHeight, overflowWrap: "break-word" }}>
            {title}
          </h2>
          {count ? <Badge variant="outline" size="sm" style={{ color, borderColor: `${color}35` }}>{count}</Badge> : null}
        </div>
      </div>
      <div style={{ display: "inline-flex", alignItems: "center", justifyContent: "flex-end", gap: T.spacing.sm, minWidth: 0 }}>
        {metric ? (
          <span style={{ height: T.buttonHeight.sm - T.spacing.sm, minWidth: T.buttonHeight.lg * 2, padding: `0 ${T.spacing.sm}px`, borderRadius: 999, border: `1px solid ${color}34`, background: `${color}0E`, color, display: "inline-flex", alignItems: "center", justifyContent: "center", fontFamily: T.font.mono, fontSize: T.type.xs.fontSize, fontWeight: 850, fontVariantNumeric: "tabular-nums", fontFeatureSettings: '"tnum" 1', textTransform: "uppercase", letterSpacing: "0.02em", whiteSpace: "nowrap" }}>
            {metric}
          </span>
        ) : null}
        {action}
        {collapsible ? (
          <button
            type="button"
            aria-label={`${expanded ? "Collapse" : "Expand"} ${String(title)} stack`}
            aria-expanded={expanded}
            onClick={(event) => {
              event.stopPropagation();
              onToggle?.();
            }}
            style={{
              width: T.buttonHeight.sm - T.spacing.sm,
              height: T.buttonHeight.sm - T.spacing.sm,
              border: 0,
              padding: 0,
              borderRadius: T.radius.sm,
              background: "transparent",
              color: T.text.muted,
              display: "inline-flex",
              alignItems: "center",
              justifyContent: "center",
              cursor: "pointer",
            }}
          >
            <ChevronDown
              aria-hidden="true"
              size={T.spacing.lg}
              style={{
                transform: expanded ? "rotate(180deg)" : "rotate(0deg)",
                transition: motionTransition(["transform"], T.motion.baseMs),
              }}
            />
          </button>
        ) : null}
      </div>
    </div>
  );
}

export default SectionHeader;
