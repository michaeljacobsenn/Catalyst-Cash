import { useId, useMemo } from "react";
import type { ReactNode } from "react";
import { motion, useReducedMotion } from "framer-motion";
import { T } from "../constants.js";
import { getFreedomScorePresentation } from "../dashboard/financialPresentation.js";

export type ScoreRingSize = "sm" | "md" | "lg" | "xl";

export interface ScoreRingProps {
  score: number;
  max?: number;
  size?: ScoreRingSize;
  label?: ReactNode;
  copy?: ReactNode;
}

const RING_STROKE: Record<ScoreRingSize, number> = {
  sm: T.focusRing.width,
  md: T.spacing.xs + 1,
  lg: T.spacing.sm - 2,
  xl: T.spacing.sm,
};

function tierColors(percent: number) {
  const color = getFreedomScorePresentation(percent).color;
  return [color, color];
}

export function ScoreRing({ score, max = 100, size = "md", label, copy }: ScoreRingProps) {
  const dimension = T.ringSize[size];
  const stroke = RING_STROKE[size];
  const radius = dimension / 2 - stroke;
  const circumference = 2 * Math.PI * radius;
  const safeMax = Math.max(1, Number(max) || 100);
  const targetScore = Math.max(0, Math.min(Number(score) || 0, safeMax));
  const percent = targetScore / safeMax;
  const reduceMotion = useReducedMotion();
  const [startColor, endColor] = useMemo(() => tierColors(percent * 100), [percent]);
  const gradientId = `score-ring-gradient-${useId().replace(/:/g, "")}`;
  const strokeDashoffset = circumference - circumference * percent;
  const scoreTextSize = size === "xl" ? T.type["4xl"].fontSize : size === "lg" ? T.type["2xl"].fontSize : size === "md" ? T.type.xl.fontSize : T.type.sm.fontSize;

  return (
    <div style={{ display: label || copy ? "flex" : "inline-flex", alignItems: "center", gap: T.spacing.md, minWidth: 0 }}>
      <div
        data-score-ring-size={size}
        data-score-ring-tone={getFreedomScorePresentation(percent * 100).tone}
        style={{ position: "relative", width: dimension, height: dimension, flexShrink: 0, filter: `drop-shadow(0 ${T.spacing.xs}px ${T.spacing.md}px ${startColor}30)` }}
      >
        <svg width={dimension} height={dimension} viewBox={`0 0 ${dimension} ${dimension}`} style={{ transform: "rotate(-90deg)" }}>
          <defs>
            <linearGradient id={gradientId} x1="0" x2="1" y1="0" y2="1">
              <stop offset="0%" stopColor={startColor} />
              <stop offset="100%" stopColor={endColor} />
            </linearGradient>
          </defs>
          <circle cx={dimension / 2} cy={dimension / 2} r={radius} fill="none" stroke={T.border.default} strokeWidth={stroke} />
          <motion.circle
            data-ring-percent={String(Math.round(percent * 100))}
            cx={dimension / 2}
            cy={dimension / 2}
            r={radius}
            fill="none"
            stroke={`url(#${gradientId})`}
            strokeWidth={stroke}
            strokeLinecap="round"
            strokeDasharray={circumference}
            initial={reduceMotion ? false : { strokeDashoffset: circumference }}
            animate={{ strokeDashoffset }}
            transition={reduceMotion ? { duration: 0 } : { duration: T.motion.presentationMs / 1000, ease: [0.16, 1, 0.3, 1] }}
          />
        </svg>
        <div style={{ position: "absolute", inset: 0, display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", textAlign: "center" }}>
          <div style={{ color: startColor, fontFamily: T.font.mono, fontSize: scoreTextSize, fontWeight: 950, lineHeight: 1, fontVariantNumeric: "tabular-nums", fontFeatureSettings: '"tnum" 1' }}>
            {Math.round(targetScore)}
          </div>
          <div style={{ color: T.text.dim, fontFamily: T.font.mono, fontSize: T.type.xs.fontSize, fontWeight: 800, lineHeight: T.type.xs.lineHeight }}>
            /{safeMax}
          </div>
        </div>
      </div>
      {label || copy ? (
        <div style={{ minWidth: 0 }}>
          {label ? <div style={{ color: T.text.primary, fontSize: T.type.base.fontSize, fontWeight: 850, lineHeight: T.type.base.lineHeight }}>{label}</div> : null}
          {copy ? <div style={{ color: T.text.secondary, fontSize: T.type.sm.fontSize, lineHeight: T.type.sm.lineHeight, marginTop: T.spacing.xs }}>{copy}</div> : null}
        </div>
      ) : null}
    </div>
  );
}

export default ScoreRing;
