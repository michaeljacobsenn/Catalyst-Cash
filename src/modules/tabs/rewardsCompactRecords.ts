import type { CSSProperties } from "react";

import { T } from "../constants.js";
import { sectionListRowStyle } from "../sectionFrame.js";

export const rewardsCompactListStyle: CSSProperties = {
  display: "grid",
  gap: 0,
  minWidth: 0,
};

export const REWARDS_SECTION_SPACING = 14;
export const REWARDS_SECTION_CONTENT_GAP = 10;

export function rewardsSectionBoundaryStyle(gap = REWARDS_SECTION_CONTENT_GAP): CSSProperties {
  return {
    width: "100%",
    minWidth: 0,
    maxWidth: "100%",
    display: "grid",
    gap,
    padding: `0 0 ${REWARDS_SECTION_SPACING}px`,
    borderTop: "none",
    background: "transparent",
    boxShadow: "none",
    overflow: "visible",
    boxSizing: "border-box",
  };
}

export const rewardsSectionHeaderStyle: CSSProperties = {
  minWidth: 0,
  display: "grid",
  gap: 7,
  padding: "10px 12px",
  border: `1px solid ${T.border.subtle}`,
  borderRadius: 12,
  background: T._mode === "light" ? T.bg.surface : `${T.bg.surface}B8`,
  boxShadow: T._mode === "light"
    ? "0 4px 14px rgba(42,56,88,0.05)"
    : "inset 0 1px 0 rgba(255,255,255,0.025)",
};

export const rewardsSectionTitleClusterStyle: CSSProperties = {
  minWidth: 0,
  display: "flex",
  alignItems: "center",
  gap: 10,
  flexWrap: "nowrap",
};

export const rewardsSectionTitleContentStyle: CSSProperties = {
  minWidth: 0,
  display: "grid",
  alignItems: "start",
  gap: 2,
};

export const rewardsSectionTitleStyle: CSSProperties = {
  minWidth: 0,
  color: T.text.primary,
  fontSize: 12.5,
  fontWeight: 850,
  lineHeight: 1.2,
  letterSpacing: "-0.005em",
  whiteSpace: "nowrap",
};

export function rewardsSectionStatusPillStyle(color: string): CSSProperties {
  return {
    color,
    fontFamily: T.font.mono,
    fontSize: 8.5,
    fontWeight: 800,
    lineHeight: 1.2,
    letterSpacing: "0.04em",
    textTransform: "uppercase",
    whiteSpace: "nowrap",
    display: "block",
  };
}

export const rewardsSectionHelperTextStyle: CSSProperties = {
  minWidth: 0,
  paddingLeft: 38,
  color: T.text.secondary,
  fontSize: 11.5,
  fontWeight: 600,
  lineHeight: 1.4,
};

export const rewardsSectionActionClusterStyle: CSSProperties = {
  display: "flex",
  alignItems: "center",
  justifyContent: "flex-end",
  gap: 6,
  minHeight: 30,
  flexShrink: 0,
};

export function rewardsSectionIconStyle(color: string): CSSProperties {
  return {
    width: 28,
    height: 28,
    color,
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
    flexShrink: 0,
    borderRadius: 8,
    border: `1px solid ${color}2E`,
    background: `${color}0D`,
  };
}

export function rewardsSectionActionStyle(color: string): CSSProperties {
  return {
    height: 30,
    minHeight: 30,
    padding: "0 9px",
    borderRadius: 8,
    border: `1px solid ${color}2E`,
    background: `${color}0A`,
    color,
    fontSize: 10.5,
    fontWeight: 900,
    lineHeight: 1,
    boxShadow: "none",
    cursor: "pointer",
    display: "inline-flex",
    alignItems: "center",
    justifyContent: "center",
    gap: 4,
    boxSizing: "border-box",
    whiteSpace: "nowrap",
  };
}

export const rewardsSubgroupToggleStyle: CSSProperties = {
  width: "100%",
  minHeight: 34,
  padding: "11px 0 7px",
  border: "none",
  borderBottom: `1px solid ${T.border.subtle}`,
  background: "transparent",
  color: T.text.dim,
  fontSize: 10,
  fontWeight: 850,
  textTransform: "uppercase",
  letterSpacing: "0.06em",
  fontFamily: T.font.mono,
  boxSizing: "border-box",
  cursor: "pointer",
  display: "flex",
  alignItems: "center",
  justifyContent: "space-between",
  gap: 8,
  textAlign: "left",
};

export const rewardsCompactBrowseShellStyle: CSSProperties = {
  width: "100%",
  minWidth: 0,
  maxWidth: "100%",
  display: "grid",
  gap: 5,
  padding: "8px 0",
  borderTop: `1px solid ${T.border.subtle}`,
  borderBottom: `1px solid ${T.border.subtle}`,
  background: "transparent",
  boxSizing: "border-box",
};

export const rewardsCompactBrowseRowStyle: CSSProperties = {
  ...sectionListRowStyle(),
  gap: 4,
  padding: "8px 0",
  borderTop: `1px solid ${T.border.subtle}`,
};

export const rewardsCompactRecordStyle: CSSProperties = {
  ...sectionListRowStyle(),
  gap: 6,
  padding: "12px 0",
  borderTop: "none",
  borderBottom: `1px solid ${T.border.subtle}`,
};

export const rewardsCompactMetaStyle: CSSProperties = {
  minWidth: 0,
  color: T.text.secondary,
  fontSize: 10,
  lineHeight: 1.3,
  overflow: "hidden",
  textOverflow: "ellipsis",
  whiteSpace: "nowrap",
};

export function rewardsCompactFooterMetaStyle(isNarrowPhone: boolean): CSSProperties {
  if (!isNarrowPhone) return rewardsCompactMetaStyle;
  return {
    ...rewardsCompactMetaStyle,
    overflow: "visible",
    textOverflow: "clip",
    whiteSpace: "normal",
  };
}

export const rewardsCompactRecordFooterStyle: CSSProperties = {
  display: "grid",
  gridTemplateColumns: "minmax(0, 1fr) auto",
  alignItems: "center",
  gap: 8,
  minWidth: 0,
};

export const rewardsCompactActionClusterStyle: CSSProperties = {
  display: "flex",
  alignItems: "center",
  justifyContent: "flex-end",
  gap: 4,
  minWidth: 0,
  flexWrap: "nowrap",
};

export function rewardsCompactInlineActionStyle(color: string): CSSProperties {
  return {
    minHeight: 44,
    padding: "0 8px",
    border: "none",
    borderRadius: 0,
    borderBottom: `1px solid ${color}42`,
    background: "transparent",
    color,
    fontSize: 10.5,
    fontWeight: 900,
    lineHeight: 1,
    cursor: "pointer",
    whiteSpace: "nowrap",
  };
}

export function rewardsCompactTrackButtonStyle(color: string, disabled: boolean): CSSProperties {
  return {
    ...rewardsCompactInlineActionStyle(disabled ? T.text.dim : color),
    minHeight: 44,
    padding: "0 8px",
    opacity: disabled ? 0.6 : 1,
    cursor: disabled ? "not-allowed" : "pointer",
    display: "inline-flex",
    alignItems: "center",
    gap: 4,
    flexShrink: 0,
  };
}

export const rewardsCompactIconButtonStyle: CSSProperties = {
  width: 44,
  height: 44,
  minWidth: 44,
  minHeight: 44,
  padding: 0,
  borderRadius: 0,
  border: "none",
  borderBottom: `1px solid ${T.border.subtle}`,
  background: "transparent",
  color: T.text.secondary,
  display: "grid",
  placeItems: "center",
  cursor: "pointer",
};

export const rewardsCompactProgressTrackStyle: CSSProperties = {
  height: 3,
  borderRadius: 999,
  background: T.border.subtle,
  overflow: "hidden",
};
