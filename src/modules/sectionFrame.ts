import type { CSSProperties } from "react";

import { T } from "./constants.js";

function sectionColorAlpha(color: string, alphaHex: string): string {
  if (/^#[0-9a-f]{6}$/i.test(color)) return `${color}${alphaHex}`;
  const alpha = Number.parseInt(alphaHex, 16);
  const percent = Number.isFinite(alpha) ? Math.round((alpha / 255) * 1000) / 10 : 100;
  return `color-mix(in srgb, ${color} ${percent}%, transparent)`;
}

// Semantic flat-section tones:
// green = cash/safe/positive, red = debt/over, amber = watch/bills,
// purple = primary/AI/action, growth-mint = investments.
export const SECTION_TONES = {
  cash: T.status.green,
  debt: T.status.red,
  watch: T.status.amber,
  bills: T.status.amber,
  primary: T.accent.primary,
  action: T.accent.primary,
  investments: T.accent.portfolioAsset || T.accent.emerald,
  neutral: T.border.default,
} as const;

export const SECTION_ROW_MIN_HEIGHT = 52;
export const SECTION_ROW_PADDING_BLOCK = 10;

export function sectionRowRhythmStyle(options: {
  minHeight?: number;
  paddingBlock?: number;
  paddingInline?: number;
} = {}): CSSProperties {
  const paddingBlock = options.paddingBlock ?? SECTION_ROW_PADDING_BLOCK;
  const paddingInline = options.paddingInline ?? 0;
  return {
    minHeight: options.minHeight ?? SECTION_ROW_MIN_HEIGHT,
    padding: `${paddingBlock}px ${paddingInline}px`,
    display: "grid",
    alignContent: "center",
    boxSizing: "border-box",
  };
}

export function sectionIconTileStyle(color: string, size = 34): CSSProperties {
  return {
    width: size,
    height: size,
    borderRadius: T.radius.sm - 1,
    background: sectionColorAlpha(color, "12"),
    border: `1px solid ${sectionColorAlpha(color, "18")}`,
    color,
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
    flexShrink: 0,
  };
}

export function sectionEyebrowStyle(): CSSProperties {
  return {
    fontSize: 10,
    fontWeight: 850,
    color: T.text.dim,
    textTransform: "uppercase",
    letterSpacing: "0.06em",
    fontFamily: T.font.mono,
  };
}

export function sectionFormWellStyle(): CSSProperties {
  return {
    display: "grid",
    gap: 10,
    padding: 10,
    borderRadius: T.radius.md,
    border: `1px solid ${T.border.subtle}`,
    background: T.bg.surface,
    boxShadow: "none",
  };
}

export function sectionListRowStyle(): CSSProperties {
  return {
    ...sectionRowRhythmStyle({ paddingBlock: 12 }),
    borderTop: `1px solid ${T.border.subtle}`,
    borderRadius: 0,
    background: "transparent",
    gap: 10,
    boxShadow: "none",
  };
}

export function sectionOpenStyle(tone: string, options: { gap?: number; padding?: string } = {}): CSSProperties {
  const separatorAlpha = tone === T.status.purple || tone === T.accent.primary ? "52" : "32";
  return {
    display: "grid",
    gap: options.gap ?? 12,
    padding: options.padding ?? "16px 0 0",
    borderTop: `1px solid ${sectionColorAlpha(tone, separatorAlpha)}`,
    background: "transparent",
    boxShadow: "none",
  };
}

export function sectionMetricCellStyle(_tone?: string): CSSProperties {
  return {
    minWidth: 0,
    padding: "10px 0",
    borderTop: `1px solid ${T.border.subtle}`,
    background: "transparent",
    boxShadow: "none",
  };
}

export function sectionMetaPillStyle(): CSSProperties {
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
