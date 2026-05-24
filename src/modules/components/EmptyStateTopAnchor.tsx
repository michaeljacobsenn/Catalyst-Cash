import type { HTMLAttributes, ReactNode } from "react";

import { T } from "../constants.js";
import { Zap } from "../icons.js";
import { haptic } from "../haptics.js";

export const EMPTY_STATE_STAGE_MAX_WIDTH = 1024;
export const EMPTY_STATE_ACTION_MIN_WIDTH = 168;
export const EMPTY_STATE_TOP_GAP = T.spacing["2xl"] + T.spacing.md;
export const EMPTY_STATE_FLUSH_TOP_PADDING = 0;

interface EmptyStateTopAnchorProps {
  children: ReactNode;
}

interface EmptyStateProBannerFrameProps extends HTMLAttributes<HTMLDivElement> {
  children: ReactNode;
}

interface EmptyStateDemoActionProps {
  onDemoAudit?: (() => void | Promise<void>) | undefined;
  demoActive?: boolean;
}

export default function EmptyStateTopAnchor({ children }: EmptyStateTopAnchorProps) {
  return (
    <div
      className="fade-in"
      data-empty-state-top-anchor="true"
      style={{
        width: "min(100%, 520px)",
        margin: `${EMPTY_STATE_TOP_GAP}px auto 0`,
        boxSizing: "border-box",
      }}
    >
      {children}
    </div>
  );
}

export function EmptyStateDemoAction({ onDemoAudit, demoActive = false }: EmptyStateDemoActionProps) {
  if (typeof onDemoAudit !== "function") return null;

  return (
    <button
      type="button"
      onClick={() => {
        haptic.light();
        void onDemoAudit();
      }}
      className="hover-btn"
      style={{
        padding: 0,
        borderRadius: 0,
        border: "none",
        borderBottom: `1px solid ${T.accent.primary}66`,
        background: "transparent",
        color: T.accent.primary,
        fontSize: 10.5,
        fontWeight: 800,
        cursor: "pointer",
        display: "inline-flex",
        alignItems: "center",
        justifyContent: "center",
        gap: 5,
        whiteSpace: "nowrap",
        minHeight: 24,
        minWidth: 0,
      }}
    >
      <Zap size={12} strokeWidth={2.2} />
      {demoActive ? "Load next demo" : "Load demo data"}
    </button>
  );
}

export function EmptyStateProBannerFrame({ children, style, ...rest }: EmptyStateProBannerFrameProps) {
  return (
    <div
      {...rest}
      data-empty-state-pro-banner-frame="true"
      style={{
        width: "100%",
        maxWidth: EMPTY_STATE_STAGE_MAX_WIDTH,
        margin: "0 auto",
        padding: `${T.spacing.sm}px ${T.spacing.lg}px`,
        boxSizing: "border-box",
        flexShrink: 0,
        ...style,
      }}
    >
      {children}
    </div>
  );
}
