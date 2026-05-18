import type { ReactNode } from "react";
import { T } from "../constants.js";
import { motionTransition } from "./motion.js";
import { SectionHeader } from "./SectionHeader.js";

export interface CollapsibleGroupProps {
  title: ReactNode;
  icon?: ReactNode;
  color?: string;
  count?: ReactNode;
  metric?: ReactNode;
  action?: ReactNode;
  expanded: boolean;
  onToggle: () => void;
  children?: ReactNode;
  nested?: boolean;
}

export function CollapsibleGroup({
  title,
  icon,
  color = T.accent.primary,
  count,
  metric,
  action,
  expanded,
  onToggle,
  children,
  nested = false,
}: CollapsibleGroupProps) {
  return (
    <div
      data-collapsible-group="true"
      data-expanded={expanded ? "true" : "false"}
      style={{
        minWidth: 0,
        overflow: "hidden",
        border: nested ? "none" : `1px solid ${T.border.subtle}`,
        borderRadius: nested ? 0 : T.radius.lg,
        background: nested ? "transparent" : `linear-gradient(180deg, ${T.bg.card}, ${T.bg.elevated})`,
        boxShadow: nested ? "none" : `${T.shadow.card}, inset 0 1px 0 rgba(255,255,255,0.045)`,
      }}
    >
      <SectionHeader title={title} icon={icon} color={color} count={count} metric={metric} action={action} collapsible expanded={expanded} onToggle={onToggle} />
      <div
        data-collapsible-body="true"
        style={{
          display: expanded ? "block" : "none",
          borderTop: expanded && !nested ? `1px solid ${T.border.subtle}` : undefined,
          background: expanded ? `${color}05` : undefined,
          animation: expanded ? `fadeIn ${T.motion.baseMs}ms ${T.motion.easeOut}` : undefined,
          transition: motionTransition(["opacity", "transform"], T.motion.baseMs),
        }}
      >
        <div style={{ paddingLeft: nested ? T.spacing.lg : 0 }}>
          {children}
        </div>
      </div>
    </div>
  );
}

export default CollapsibleGroup;
