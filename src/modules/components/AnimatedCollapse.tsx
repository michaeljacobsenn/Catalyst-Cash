import { type CSSProperties, type ReactNode, useLayoutEffect, useRef, useState } from "react";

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
  const innerRef = useRef<HTMLDivElement | null>(null);
  const [height, setHeight] = useState<number | null>(null);

  useLayoutEffect(() => {
    const node = innerRef.current;
    if (!node) return undefined;

    const updateHeight = () => {
      setHeight(node.scrollHeight);
    };

    updateHeight();

    if (typeof ResizeObserver === "undefined") return undefined;
    const observer = new ResizeObserver(updateHeight);
    observer.observe(node);
    return () => observer.disconnect();
  }, [children]);

  return (
    <div
      className={`collapse-section measured-collapse${className ? ` ${className}` : ""}`}
      data-collapsed={String(collapsed)}
      style={{
        height: collapsed ? 0 : height == null ? "auto" : height,
        maxHeight: collapsed ? 0 : "none",
        opacity: collapsed ? 0 : 1,
        pointerEvents: collapsed ? "none" : "auto",
        overflow: "hidden",
        transition:
          "height 320ms cubic-bezier(0.16, 1, 0.3, 1), opacity 220ms ease",
        ...style,
      }}
    >
      <div ref={innerRef} style={innerStyle}>
        {children}
      </div>
    </div>
  );
}
