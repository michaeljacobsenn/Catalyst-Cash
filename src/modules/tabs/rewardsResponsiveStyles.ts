import type { CSSProperties } from "react";

export const rewardsResponsivePanelStyle: CSSProperties = {
  width: "100%",
  minWidth: 0,
  maxWidth: "100%",
  overflow: "hidden",
  boxSizing: "border-box",
};

export const rewardsResponsiveBrowseStyle: CSSProperties = {
  width: "100%",
  minWidth: 0,
  maxWidth: "100%",
  overflow: "hidden",
  boxSizing: "border-box",
};

export const rewardsResponsiveHeaderStyle: CSSProperties = {
  position: "relative",
  display: "grid",
  gridTemplateColumns: "minmax(0, 1fr) auto",
  alignItems: "center",
  gap: 10,
  paddingRight: 32,
  minWidth: 0,
  maxWidth: "100%",
};

export const rewardsCatalogRowHeaderStyle: CSSProperties = {
  display: "grid",
  gridTemplateColumns: "minmax(0, 1fr) auto",
  alignItems: "center",
  gap: 10,
  minWidth: 0,
  maxWidth: "100%",
};

export const rewardsCatalogRowIdentityStyle: CSSProperties = {
  display: "grid",
  gridTemplateColumns: "28px minmax(0, 1fr)",
  alignItems: "center",
  gap: 8,
  minWidth: 0,
};

export const rewardsCatalogNoteTextStyle: CSSProperties = {
  minWidth: 0,
  overflowWrap: "anywhere",
};

export const rewardsHorizontalRailStyle: CSSProperties = {
  width: "100%",
  minWidth: 0,
  maxWidth: "100%",
  overflowX: "auto",
  overscrollBehaviorX: "contain",
  WebkitOverflowScrolling: "touch",
};
