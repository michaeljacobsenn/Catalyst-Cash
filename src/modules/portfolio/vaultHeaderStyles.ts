import type { CSSProperties } from "react";
import { T } from "../constants.js";
import { SECTION_TONES, sectionOpenStyle, sectionRowRhythmStyle } from "../sectionFrame.js";

export const VAULT_ROW_ICON_SIZE = 30;
export const VAULT_ROW_LEFT = 22;
export const VAULT_ROW_GAP = 8;
export const VAULT_PAGE_GUTTER = `clamp(${T.spacing.md + 2}px, 3.6vw, ${T.spacing.xl}px)`;

export function vaultColorAlpha(color: string, alphaHex: string): string {
  if (/^#[0-9a-f]{6}$/i.test(color)) return `${color}${alphaHex}`;
  const alpha = Number.parseInt(alphaHex, 16);
  const percent = Number.isFinite(alpha) ? Math.round((alpha / 255) * 1000) / 10 : 100;
  return `color-mix(in srgb, ${color} ${percent}%, transparent)`;
}

export function vaultAssetHeaderAccent(): string {
  return T.accent.portfolioAsset || T.status.green;
}

export function vaultDebtHeaderAccent(): string {
  return vaultCreditHeaderAccent();
}

export function vaultCreditHeaderAccent(): string {
  return T.accent.portfolioCredit || "#E8B048";
}

export function vaultHeaderSurfaceBackground(_color: string): string {
  return "transparent";
}

// Debt red is reserved for balances that are actually owed; zero totals stay
// quiet and credit balances (negative) read as good news.
export function vaultBalanceTone(total: number, debtTone: string): string {
  if (total > 0.009) return debtTone;
  if (total < -0.009) return T.accent.emerald;
  return T.text.muted;
}

export function vaultTitleMetaTokenStyle(token: string, index: number, syncIsStale: boolean): CSSProperties {
  if (token.startsWith("Planned")) {
    return { color: T.accent.emerald, opacity: 0.95, whiteSpace: "nowrap" };
  }
  if (token.startsWith("Sync ") || token === "Synced") {
    return { color: syncIsStale ? T.status.amber : T.text.muted, opacity: syncIsStale ? 0.95 : 0.82, whiteSpace: "nowrap" };
  }
  return { color: index === 0 ? T.text.secondary : T.text.muted, opacity: index === 0 ? 0.9 : 0.82, whiteSpace: "nowrap" };
}

export function vaultSectionFrameStyle(tone: string = SECTION_TONES.neutral): CSSProperties {
  return {
    ...sectionOpenStyle(tone, { gap: 0, padding: "0" }),
    overflow: "hidden",
    position: "relative",
    marginInline: `calc(-1 * ${VAULT_PAGE_GUTTER})`,
    marginBottom: 0,
    borderTop: `1px solid ${T.border.default}`,
  };
}

export function vaultHeaderRowStyle(color: string, collapsed: boolean): CSSProperties {
  return {
    ...sectionRowRhythmStyle({ minHeight: 56, paddingBlock: 10, paddingInline: VAULT_ROW_LEFT }),
    gridTemplateColumns: `${VAULT_ROW_ICON_SIZE}px minmax(0, 1fr) minmax(92px, auto)`,
    alignItems: "center",
    gap: VAULT_ROW_GAP,
    cursor: "pointer",
    userSelect: "none",
    background: vaultHeaderSurfaceBackground(color),
    borderBottom: collapsed ? "none" : `1px solid ${vaultColorAlpha(T.border.subtle, "66")}`,
  };
}

export function vaultIconTileStyle(color: string): CSSProperties {
  return {
    width: VAULT_ROW_ICON_SIZE,
    height: VAULT_ROW_ICON_SIZE,
    borderRadius: 9,
    background: vaultColorAlpha(color, "10"),
    border: `1px solid ${vaultColorAlpha(color, "0E")}`,
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
    boxShadow: "none",
  };
}

// One contained unit per institution: the rounded, accent-railed container
// wraps the banner AND its child rows, so accounts read as children of the
// institution instead of siblings stacked at equal depth. (A styled banner
// alone fails: rows render full-bleed below an inset band, i.e. wider than
// their "parent", and group boundaries stay ambiguous.)
export function vaultInstitutionGroupStyle(accent: string): CSSProperties {
  return {
    marginInline: 10,
    marginBlock: 6,
    borderRadius: 10,
    border: `1px solid ${vaultColorAlpha(accent, "1F")}`,
    borderLeft: `3px solid ${vaultColorAlpha(accent, "8C")}`,
    background: vaultColorAlpha(T.text.primary, "04"),
    overflow: "hidden",
  };
}

// Header band inside the group container: tinted above the container body so
// it reads as the group's header, handing off to child rows via a divider.
export function vaultInstitutionBannerStyle(accent: string, options: { expanded?: boolean } = {}): CSSProperties {
  return {
    ...vaultEntityRowStyle(),
    // Replace the whole shorthand rather than layering a paddingLeft longhand
    // on top — mixing the two trips React's conflicting-style warning.
    padding: "7px 12px 7px 14px",
    background: vaultColorAlpha(T.text.primary, "0A"),
    borderBottom: options.expanded ? `1px solid ${vaultColorAlpha(accent, "1F")}` : "none",
  };
}

export function vaultEntityRowStyle(): CSSProperties {
  return {
    width: "100%",
    minHeight: 46,
    padding: `7px 12px 7px ${VAULT_ROW_LEFT}px`,
    border: "none",
    background: "transparent",
    color: T.text.primary,
    cursor: "pointer",
    display: "grid",
    gridTemplateColumns: `${VAULT_ROW_ICON_SIZE}px minmax(0, 1fr) auto`,
    gap: VAULT_ROW_GAP,
    alignItems: "center",
    textAlign: "left",
  };
}

export function vaultEntityIconStyle(color: string): CSSProperties {
  return {
    width: VAULT_ROW_ICON_SIZE,
    height: VAULT_ROW_ICON_SIZE,
    minWidth: VAULT_ROW_ICON_SIZE,
    minHeight: VAULT_ROW_ICON_SIZE,
    borderRadius: 9,
    background: `${color}10`,
    border: `1px solid ${color}20`,
    boxShadow: "none",
  };
}

export function vaultLeafRowStyle(last = false): CSSProperties {
  return {
    paddingTop: 7,
    paddingRight: 12,
    paddingBottom: 7,
    paddingLeft: VAULT_ROW_LEFT,
    borderBottom: last ? "none" : `1px solid ${vaultColorAlpha(T.border.subtle, "40")}`,
  };
}

export function vaultLeafEditorStyle(): CSSProperties {
  return {
    paddingTop: 8,
    paddingRight: 12,
    paddingBottom: 8,
    paddingLeft: VAULT_ROW_LEFT,
  };
}

export function vaultTitleStackStyle(): CSSProperties {
  return {
    minWidth: 0,
    display: "grid",
    gap: 4,
  };
}

export function vaultTitleStyle(): CSSProperties {
  return {
    margin: 0,
    fontSize: 15.5,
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
  const lightMode = T._mode === "light";
  return {
    height: 20,
    minWidth: 0,
    maxWidth: options.maxWidth || 136,
    padding: "0 7px",
    borderRadius: 999,
    border: `1px solid ${lightMode ? T.border.subtle : vaultColorAlpha(tone, "30")}`,
    background: lightMode ? T.bg.surface : vaultColorAlpha(tone, "12"),
    color: lightMode ? T.text.dim : tone,
    display: "inline-flex",
    alignItems: "center",
    justifyContent: "center",
    gap: 5,
    fontFamily: T.font.mono,
    fontSize: 9,
    fontWeight: 800,
    lineHeight: 1,
    whiteSpace: "nowrap",
    overflow: "visible",
  };
}

export function vaultValuePillStyle(color: string): CSSProperties {
  const lightMode = T._mode === "light";
  return {
    height: 24,
    minWidth: 88,
    width: 98,
    maxWidth: 98,
    padding: "0 8px",
    borderRadius: 999,
    border: `1px solid ${lightMode ? T.border.subtle : vaultColorAlpha(color, "34")}`,
    background: lightMode ? T.bg.surface : vaultColorAlpha(color, "0E"),
    color: lightMode ? T.text.secondary : color,
    display: "inline-flex",
    alignItems: "center",
    justifyContent: "center",
    fontFamily: T.font.mono,
    fontSize: 9.5,
    fontWeight: 850,
    fontVariantNumeric: "tabular-nums",
    lineHeight: 1,
    whiteSpace: "nowrap",
    overflow: "visible",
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
    border: `1px solid ${disabled ? T.border.subtle : vaultColorAlpha(color, "28")}`,
    background: disabled ? vaultColorAlpha(T.text.muted, "10") : vaultColorAlpha(color, "0E"),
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
