import type { ReactNode } from "react";

import { T } from "../constants.js";

export const EMPTY_STATE_TOP_GAP = T.spacing["2xl"];
export const EMPTY_STATE_FLUSH_TOP_PADDING = 0;

interface EmptyStateTopAnchorProps {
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
