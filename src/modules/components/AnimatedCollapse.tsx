import type { CSSProperties, ReactNode } from "react";

interface AnimatedCollapseProps {
  collapsed: boolean;
  children: ReactNode;
  className?: string;
  style?: CSSProperties;
  innerStyle?: CSSProperties;
}

export default function AnimatedCollapse({
  collapsed,
  children,
  className = "",
  style,
  innerStyle,
}: AnimatedCollapseProps) {
  return (
    <div
      className={`collapse-section measured-collapse${className ? ` ${className}` : ""}`}
      data-collapsed={String(collapsed)}
      aria-hidden={collapsed}
      style={{
        display: "grid",
        gridTemplateRows: collapsed ? "0fr" : "1fr",
        opacity: collapsed ? 0 : 1,
        pointerEvents: collapsed ? "none" : "auto",
        overflow: "hidden",
        transition:
          "grid-template-rows var(--motion-presentation) var(--motion-ease-in-out), opacity var(--motion-state) var(--motion-ease-out)",
        ...style,
      }}
    >
      <div style={{ minHeight: 0, overflow: "hidden", ...innerStyle }}>
        {children}
      </div>
    </div>
  );
}
