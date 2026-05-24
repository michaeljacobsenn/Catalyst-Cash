import type { HTMLAttributes, ReactNode } from "react";

import { T } from "../constants.js";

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

export function EmptyStateProBannerFrame({ children, style, ...rest }: EmptyStateProBannerFrameProps) {
  return (
    <div
      {...rest}
      data-empty-state-pro-banner-frame="true"
      style={{
        width: "100%",
        maxWidth: EMPTY_STATE_STAGE_MAX_WIDTH,
        margin: "0 auto",
        padding: `${T.spacing.sm}px ${T.spacing.lg}px 0`,
        boxSizing: "border-box",
        flexShrink: 0,
        ...style,
      }}
    >
      {children}
    </div>
  );
}
