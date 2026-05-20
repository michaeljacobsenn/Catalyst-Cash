import type { CSSProperties } from "react";

import { T } from "../constants.js";

export function rewardsIconTileStyle(color: string, size = 34): CSSProperties {
  return {
    width: size,
    height: size,
    borderRadius: T.radius.sm - 1,
    background: `${color}12`,
    border: `1px solid ${color}18`,
    color,
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
    flexShrink: 0,
  };
}

export function rewardsEyebrowStyle(): CSSProperties {
  return {
    fontSize: 10,
    fontWeight: 850,
    color: T.text.dim,
    textTransform: "uppercase",
    letterSpacing: "0.06em",
    fontFamily: T.font.mono,
  };
}

export function rewardsFormWellStyle(): CSSProperties {
  return {
    display: "grid",
    gap: 10,
    padding: 10,
    borderRadius: T.radius.md,
    border: `1px solid ${T.border.subtle}`,
    background: T.bg.surface,
    boxShadow: "inset 0 1px 0 rgba(255,255,255,0.026)",
  };
}

export function rewardsListRowStyle(): CSSProperties {
  return {
    padding: 12,
    borderRadius: T.radius.md,
    border: `1px solid ${T.border.subtle}`,
    background: `linear-gradient(180deg, ${T.bg.surface}, ${T.bg.card})`,
    display: "grid",
    gap: 10,
    boxShadow: "inset 0 1px 0 rgba(255,255,255,0.026)",
  };
}

export function rewardsMetaPillStyle(): CSSProperties {
  return {
    minHeight: 30,
    display: "flex",
    alignItems: "center",
    gap: 6,
    padding: "0 8px",
    borderRadius: T.radius.sm,
    border: `1px solid ${T.border.subtle}`,
    background: T.bg.surface,
    color: T.text.secondary,
    fontSize: 10,
    fontWeight: 800,
    minWidth: 0,
  };
}
