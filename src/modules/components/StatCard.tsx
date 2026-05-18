import { useState } from "react";
import type { ReactNode } from "react";
import { T } from "../constants.js";
import { TrendIndicator, type TrendDirection } from "./TrendIndicator.js";
import { motionTransition } from "./motion.js";
import { maskCurrencyNode, usePrivacyMode } from "../privacyDisplay.js";

export type StatCardVariant = "default" | "compact" | "wide";

export interface StatCardProps {
  label: ReactNode;
  value: ReactNode;
  descriptor?: ReactNode;
  trend?: { direction: TrendDirection; value?: ReactNode; context?: ReactNode; invertSemantic?: boolean; ariaLabel?: string };
  sparkline?: number[];
  icon?: ReactNode;
  tone?: "primary" | "neutral" | "success";
  variant?: StatCardVariant;
}

function toneColor(tone?: StatCardProps["tone"]) {
  if (tone === "success") return T.status.green;
  if (tone === "primary") return T.accent.primary;
  return T.text.primary;
}

function buildSparkPath(values: number[], width: number, height: number) {
  if (values.length < 2) return "";
  const min = Math.min(...values);
  const max = Math.max(...values);
  const range = max - min || 1;
  return values
    .map((value, index) => {
      const x = (index / (values.length - 1)) * width;
      const y = height - ((value - min) / range) * height;
      return `${index === 0 ? "M" : "L"}${x.toFixed(2)},${y.toFixed(2)}`;
    })
    .join(" ");
}

function Sparkline({ values, color }: { values: number[]; color: string }) {
  const width = T.spacing["2xl"] * 3;
  const height = T.spacing.xl;
  const path = buildSparkPath(values, width, height);
  if (!path) return null;
  return (
    <svg data-sparkline="true" viewBox={`0 0 ${width} ${height}`} width="100%" height={height} aria-hidden="true">
      <defs>
        <linearGradient id="stat-sparkline-gradient" x1="0" x2="1" y1="0" y2="0">
          <stop offset="0%" stopColor={T.accent.primary} />
          <stop offset="100%" stopColor={color} />
        </linearGradient>
      </defs>
      <path d={path} fill="none" stroke="url(#stat-sparkline-gradient)" strokeWidth={Math.max(2, T.focusRing.width - 1)} strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

export function StatCard({ label, value, descriptor, trend, sparkline, icon, tone = "neutral", variant = "default" }: StatCardProps) {
  const privacyMode = usePrivacyMode();
  const [hovered, setHovered] = useState(false);
  const color = toneColor(tone);
  const compact = variant === "compact";
  const renderedValue = maskCurrencyNode(value, privacyMode);
  const renderedDescriptor = maskCurrencyNode(descriptor, privacyMode);

  return (
    <div
      data-stat-variant={variant}
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      style={{
        minWidth: 0,
        display: "grid",
        gap: compact ? T.spacing.xs : T.spacing.sm,
        padding: compact ? T.spacing.sm : T.spacing.md,
        borderRadius: T.radius.md,
        border: `1px solid ${T.border.subtle}`,
        background: `linear-gradient(180deg, ${T.bg.surface}, ${T.bg.card})`,
        boxShadow: hovered ? T.shadow.card : "inset 0 1px 0 rgba(255,255,255,0.026)",
        transform: hovered ? "translateY(-1px)" : "translateY(0)",
        transition: motionTransition(["transform", "box-shadow", "border-color"], T.motion.baseMs),
        gridTemplateColumns: variant === "wide" ? "minmax(0,1fr) minmax(80px, 0.75fr)" : undefined,
        alignItems: variant === "wide" ? "center" : undefined,
      }}
    >
      <div style={{ minWidth: 0, display: "grid", gap: T.spacing.xs }}>
        <div style={{ display: "flex", alignItems: "center", gap: T.spacing.sm, minWidth: 0 }}>
          {icon ? <span style={{ color, display: "inline-flex", lineHeight: 0 }}>{icon}</span> : null}
          <div style={{ color: T.text.dim, fontSize: T.type.xs.fontSize, fontWeight: 850, lineHeight: T.type.xs.lineHeight, textTransform: "uppercase", letterSpacing: "0.08em", overflowWrap: "anywhere" }}>
            {label}
          </div>
        </div>
        <div style={{ color, fontFamily: T.font.mono, fontSize: compact ? T.type.sm.fontSize : T.type.base.fontSize, fontWeight: 950, lineHeight: compact ? T.type.sm.lineHeight : T.type.base.lineHeight, fontVariantNumeric: "tabular-nums", fontFeatureSettings: '"tnum" 1' }}>
          {renderedValue}
        </div>
        {renderedDescriptor ? <div style={{ color: T.text.dim, fontSize: T.type.xs.fontSize, lineHeight: T.type.xs.lineHeight }}>{renderedDescriptor}</div> : null}
        {trend ? <TrendIndicator {...trend} /> : null}
      </div>
      {sparkline?.length ? <Sparkline values={sparkline.slice(0, 12)} color={color} /> : null}
    </div>
  );
}

export default StatCard;
