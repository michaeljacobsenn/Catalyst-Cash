import { useEffect, useMemo, useState } from "react";
import type { ReactNode } from "react";
import { T } from "../constants.js";
import { Badge } from "../ui.js";
import { DynamicFitText } from "./DynamicFitText.js";
import { motionTransition, prefersReducedMotion } from "./motion.js";
import { maskCurrencyNode, usePrivacyMode } from "../privacyDisplay.js";

export type HeroMetricSize = "sm" | "md" | "lg" | "xl";
export type HeroMetricEmphasis = "normal" | "high";

export interface HeroMetricProps {
  label: ReactNode;
  value: number | string;
  support?: ReactNode;
  progressPct?: number;
  progressLabel?: ReactNode;
  pill?: ReactNode;
  pillVariant?: "gray" | "green" | "amber" | "red" | "blue" | "purple" | "teal" | "gold" | "outline" | "success" | null;
  size?: HeroMetricSize;
  gradient?: boolean;
  emphasis?: HeroMetricEmphasis;
  backgroundAccent?: boolean;
  formatter?: (value: number) => ReactNode;
}

const HERO_FIT_STEPS: Record<HeroMetricSize, Array<keyof typeof T.type>> = {
  sm: ["heroSm", "3xl", "2xl"],
  md: ["heroMd", "4xl", "3xl", "2xl"],
  lg: ["heroLg", "4xl", "3xl", "2xl"],
  xl: ["heroXl", "5xl", "4xl", "3xl", "2xl"],
};

function getHeroFitSteps(size: HeroMetricSize) {
  return HERO_FIT_STEPS[size].map((token) => T.type[token]);
}

function formatValue(value: number | string, formatter?: (value: number) => ReactNode) {
  if (typeof value !== "number" || !Number.isFinite(value)) return value;
  if (formatter) return formatter(value);
  return Math.round(value).toLocaleString();
}

export function HeroMetric({
  label,
  value,
  support,
  progressPct,
  progressLabel,
  pill,
  pillVariant = "outline",
  size = "md",
  gradient = false,
  emphasis = "normal",
  backgroundAccent = false,
  formatter,
}: HeroMetricProps) {
  const privacyMode = usePrivacyMode();
  const numericValue = typeof value === "number" && Number.isFinite(value) ? value : null;
  const [displayValue, setDisplayValue] = useState(() => (numericValue == null || prefersReducedMotion() ? value : 0));
  const clampedProgress = Math.max(0, Math.min(100, Number(progressPct || 0)));

  useEffect(() => {
    if (numericValue == null || prefersReducedMotion()) {
      setDisplayValue(value);
      return undefined;
    }
    const from = 0;
    const to = numericValue;
    const duration = T.motion.slowMs * 2;
    const start = performance.now();
    let frame = 0;
    const tick = (now: number) => {
      const elapsed = Math.min((now - start) / duration, 1);
      const eased = 1 - (1 - elapsed) ** 3;
      setDisplayValue(from + (to - from) * eased);
      if (elapsed < 1) frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [numericValue, value]);

  const renderedValue = useMemo(() => maskCurrencyNode(formatValue(displayValue, formatter), privacyMode), [displayValue, formatter, privacyMode]);
  const renderedSupport = useMemo(() => maskCurrencyNode(support, privacyMode), [support, privacyMode]);

  return (
    <div
      data-hero-size={size}
      data-emphasis={emphasis}
      style={{
        position: "relative",
        minWidth: 0,
        overflow: "visible",
        borderRadius: backgroundAccent ? T.radius.lg : undefined,
        padding: backgroundAccent ? T.spacing.md : 0,
        background: backgroundAccent ? T.bg.card : undefined,
      }}
    >
      <div style={{ display: "grid", gridTemplateColumns: "minmax(0,1fr) auto", gap: T.spacing.md, alignItems: "start" }}>
        <div style={{ minWidth: 0 }}>
          <div style={{ color: T.text.dim, fontSize: T.type.xs.fontSize, fontWeight: 850, lineHeight: T.type.xs.lineHeight, textTransform: "uppercase", letterSpacing: 0, fontFamily: T.font.mono }}>
            {label}
          </div>
          <DynamicFitText
            data-count-up={numericValue == null ? undefined : "true"}
            dataRole="hero-metric"
            steps={getHeroFitSteps(size)}
            title={typeof renderedValue === "string" ? renderedValue : undefined}
            style={{
              marginTop: T.spacing.xs,
              color: gradient ? "transparent" : T.text.primary,
              background: gradient ? T.accent.gradient : undefined,
              WebkitBackgroundClip: gradient ? "text" : undefined,
              backgroundClip: gradient ? "text" : undefined,
              fontFamily: T.font.display,
              fontWeight: 950,
              fontVariantNumeric: "tabular-nums",
              fontFeatureSettings: '"tnum" 1',
              textShadow: emphasis === "high" ? `0 2px 18px ${T.accent.primaryGlow}` : undefined,
            }}
          >
            {renderedValue}
          </DynamicFitText>
          {renderedSupport ? (
            <div style={{ marginTop: T.spacing.xs, color: T.text.secondary, fontFamily: T.font.sans, fontSize: T.type.sm.fontSize, lineHeight: T.type.sm.lineHeight, overflowWrap: "anywhere" }}>
              {renderedSupport}
            </div>
          ) : null}
        </div>
        {pill ? (pillVariant ? <Badge variant={pillVariant} size="sm">{pill}</Badge> : pill) : null}
      </div>
      {progressPct != null ? (
        <div style={{ display: "grid", gap: T.spacing.xs, marginTop: T.spacing.md }}>
          <div aria-hidden="true" style={{ height: T.spacing.sm, borderRadius: T.radius.xl, background: T.bg.surface, border: `1px solid ${T.border.subtle}`, overflow: "hidden" }}>
            <div
              data-progress-pct={String(Math.round(clampedProgress))}
              style={{
                height: "100%",
                width: `${clampedProgress}%`,
                minWidth: clampedProgress > 0 ? T.spacing.sm : 0,
                borderRadius: T.radius.xl,
                background: T.accent.gradient,
                transition: motionTransition(["width"], T.motion.slowMs),
              }}
            />
          </div>
          {progressLabel ? <div style={{ color: T.text.dim, fontSize: T.type.xs.fontSize, lineHeight: T.type.xs.lineHeight }}>{progressLabel}</div> : null}
        </div>
      ) : null}
    </div>
  );
}

export default HeroMetric;
