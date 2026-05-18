import type { CSSProperties } from "react";

import { T } from "../constants.js";

export const REWARDS_SECTION_INSET = "inset 0 1px 0 rgba(255,255,255,0.045)";

export function rewardsSectionFrameStyle(options: { accent?: string; padding?: string | number } = {}): CSSProperties {
  return {
    padding: options.padding ?? 16,
    borderRadius: T.radius.lg,
    border: `1px solid ${T.border.subtle}`,
    background: `linear-gradient(180deg, ${options.accent ? `${options.accent}08` : T.bg.card}, ${T.bg.elevated})`,
    boxShadow: `${T.shadow.card}, ${REWARDS_SECTION_INSET}`,
  };
}

export function rewardsInsetStyle(options: { accent?: string; selected?: boolean } = {}): CSSProperties {
  const accent = options.accent || T.accent.primary;
  return {
    borderRadius: T.radius.md,
    border: `1px solid ${options.selected ? `${accent}34` : T.border.subtle}`,
    background: options.selected
      ? `linear-gradient(180deg, ${accent}10, ${T.bg.surface})`
      : `linear-gradient(180deg, ${T.bg.surface}, ${T.bg.card})`,
    boxShadow: "inset 0 1px 0 rgba(255,255,255,0.035)",
  };
}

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
