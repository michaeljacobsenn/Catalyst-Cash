import type { ReactNode } from "react";
import { T } from "../constants.js";

export type TrendDirection = "up" | "down" | "flat";

export interface TrendIndicatorProps {
  direction: TrendDirection;
  value?: ReactNode;
  context?: ReactNode;
  invertSemantic?: boolean;
  ariaLabel?: string;
}

function trendColor(direction: TrendDirection, invertSemantic = false) {
  if (direction === "flat") return T.text.dim;
  const positive = direction === "up";
  return positive === !invertSemantic ? T.status.green : T.status.red;
}

function trendIcon(direction: TrendDirection) {
  if (direction === "up") return "▲";
  if (direction === "down") return "▼";
  return "—";
}

export function TrendIndicator({ direction, value, context, invertSemantic = false, ariaLabel }: TrendIndicatorProps) {
  const color = trendColor(direction, invertSemantic);
  return (
    <span
      data-trend-direction={direction}
      data-inverted={invertSemantic ? "true" : undefined}
      aria-label={ariaLabel}
      style={{
        display: "inline-flex",
        alignItems: "center",
        gap: T.spacing.xs,
        color,
        fontFamily: T.font.mono,
        fontSize: T.type.xs.fontSize,
        fontWeight: 850,
        lineHeight: T.type.xs.lineHeight,
        fontVariantNumeric: "tabular-nums",
        fontFeatureSettings: '"tnum" 1',
        whiteSpace: "nowrap",
      }}
    >
      <span aria-hidden="true">{trendIcon(direction)}</span>
      {value ? <span>{value}</span> : null}
      {context ? <span style={{ color: T.text.dim, fontFamily: T.font.sans, fontWeight: 700 }}>{context}</span> : null}
    </span>
  );
}

export default TrendIndicator;
