import type { CSSProperties } from "react";

import { T } from "../constants.js";

export interface RewardsMetricStripItem {
  label: string;
  value: string;
  detail: string;
  tone: string;
}

export default function RewardsMetricStrip({
  name,
  metrics,
}: {
  name: string;
  metrics: RewardsMetricStripItem[];
}) {
  return (
    <div
      data-rewards-metric-grid={name}
      style={{
        display: "grid",
        gridTemplateColumns: `repeat(${metrics.length}, minmax(0, 1fr))`,
        borderTop: `1px solid ${T.border.subtle}`,
        borderBottom: `1px solid ${T.border.subtle}`,
        minWidth: 0,
      }}
    >
      {metrics.map((metric, index) => (
        <div
          key={metric.label}
          data-rewards-metric-cell={name}
          style={{
            minWidth: 0,
            padding: "9px 8px 8px",
            borderLeft: index > 0 ? `1px solid ${T.border.subtle}` : "none",
          }}
        >
          <div style={labelStyle}>{metric.label}</div>
          <div
            style={{
              marginTop: 4,
              fontSize: "clamp(12px, 3.7vw, 15px)",
              fontWeight: 950,
              color: metric.tone,
              lineHeight: 1.08,
              overflowWrap: "anywhere",
              fontFamily: T.font.mono,
            }}
          >
            {metric.value}
          </div>
          <div style={detailStyle}>{metric.detail}</div>
        </div>
      ))}
    </div>
  );
}

const labelStyle: CSSProperties = {
  fontSize: 8,
  fontWeight: 850,
  color: T.text.dim,
  textTransform: "uppercase",
  letterSpacing: "0.045em",
  lineHeight: 1.2,
  fontFamily: T.font.mono,
  overflowWrap: "anywhere",
};

const detailStyle: CSSProperties = {
  marginTop: 3,
  fontSize: 9,
  color: T.text.secondary,
  lineHeight: 1.25,
  display: "-webkit-box",
  WebkitLineClamp: 2,
  WebkitBoxOrient: "vertical",
  overflow: "hidden",
};
