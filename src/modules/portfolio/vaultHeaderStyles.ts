import type { CSSProperties } from "react";
import { T } from "../constants.js";

export function vaultSectionFrameStyle(): CSSProperties {
  return {
    padding: 0,
    overflow: "hidden",
    border: `1px solid ${T.border.subtle}`,
    borderRadius: 20,
    background: `linear-gradient(180deg, ${T.bg.card}, ${T.bg.elevated})`,
    boxShadow: `${T.shadow.card}, inset 0 1px 0 rgba(255,255,255,0.045)`,
  };
}

export function vaultHeaderRowStyle(color: string, collapsed: boolean): CSSProperties {
  return {
    minHeight: 76,
    padding: "14px 12px",
    display: "grid",
    gridTemplateColumns: "34px minmax(0, 1fr) minmax(100px, auto)",
    alignItems: "center",
    gap: 8,
    cursor: "pointer",
    userSelect: "none",
    background: `linear-gradient(90deg, ${color}0F, transparent 62%)`,
    borderBottom: collapsed ? "none" : `1px solid ${T.border.subtle}`,
  };
}

export function vaultIconTileStyle(color: string): CSSProperties {
  return {
    width: 34,
    height: 34,
    borderRadius: 11,
    background: `${color}18`,
    border: `1px solid ${color}10`,
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
    boxShadow: `0 0 18px ${color}12`,
  };
}

export function vaultTitleStackStyle(): CSSProperties {
  return {
    minWidth: 0,
    display: "grid",
    gap: 6,
  };
}

export function vaultTitleStyle(): CSSProperties {
  return {
    margin: 0,
    fontSize: 16.5,
    fontWeight: 850,
    color: T.text.prominent || T.text.primary,
    letterSpacing: 0,
    lineHeight: 1.12,
    opacity: 1,
    overflow: "visible",
    textOverflow: "clip",
    whiteSpace: "normal",
    overflowWrap: "break-word",
  };
}

export function vaultMetricRailStyle(): CSSProperties {
  return {
    minWidth: 0,
    display: "flex",
    alignItems: "center",
    gap: 6,
    flexWrap: "wrap",
  };
}

export function vaultMetricPillStyle(color: string, options: { muted?: boolean; maxWidth?: number } = {}): CSSProperties {
  const tone = options.muted ? T.text.secondary : color;
  return {
    height: 24,
    minWidth: 0,
    maxWidth: options.maxWidth || 136,
    padding: "0 9px",
    borderRadius: 999,
    border: `1px solid ${tone}30`,
    background: `${tone}12`,
    color: tone,
    display: "inline-flex",
    alignItems: "center",
    justifyContent: "center",
    gap: 5,
    fontFamily: T.font.mono,
    fontSize: 10,
    fontWeight: 800,
    lineHeight: 1,
    whiteSpace: "nowrap",
    overflow: "hidden",
    textOverflow: "ellipsis",
  };
}

export function vaultValuePillStyle(color: string): CSSProperties {
  return {
    height: 28,
    minWidth: 94,
    width: 104,
    maxWidth: 104,
    padding: "0 8px",
    borderRadius: 999,
    border: `1px solid ${color}34`,
    background: `${color}0E`,
    color,
    display: "inline-flex",
    alignItems: "center",
    justifyContent: "center",
    fontFamily: T.font.mono,
    fontSize: 10.5,
    fontWeight: 850,
    fontVariantNumeric: "tabular-nums",
    lineHeight: 1,
    whiteSpace: "nowrap",
    overflow: "hidden",
    textOverflow: "ellipsis",
  };
}

export function vaultValuePillColumnStyle(color: string): CSSProperties {
  return {
    ...vaultValuePillStyle(color),
    gridColumn: "1",
  };
}

export function vaultHeaderActionsStyle(options: { compact?: boolean } = {}): CSSProperties {
  if (options.compact) {
    return {
      display: "grid",
      gridTemplateColumns: "16px",
      alignItems: "center",
      justifyContent: "flex-end",
      gap: 0,
      minWidth: 16,
    };
  }
  return {
    display: "grid",
    gridTemplateColumns: "104px 24px 16px",
    alignItems: "center",
    justifyContent: "flex-end",
    gap: 5,
    minWidth: 0,
  };
}

export const vaultHeaderChevronStyle: CSSProperties = {
  gridColumn: "3",
  justifySelf: "center",
};

export function vaultIconButtonStyle(color: string, disabled = false): CSSProperties {
  return {
    width: 24,
    height: 24,
    minWidth: 24,
    minHeight: 24,
    borderRadius: 8,
    border: `1px solid ${disabled ? T.border.subtle : `${color}28`}`,
    background: disabled ? `${T.text.muted}10` : `${color}0E`,
    color: disabled ? T.text.muted : color,
    display: "inline-flex",
    alignItems: "center",
    justifyContent: "center",
    padding: 0,
    cursor: disabled ? "not-allowed" : "pointer",
    opacity: disabled ? 0.52 : 1,
  };
}

export function vaultIconButtonColumnStyle(color: string, disabled = false): CSSProperties {
  return {
    ...vaultIconButtonStyle(color, disabled),
    gridColumn: "2",
    justifySelf: "center",
  };
}
