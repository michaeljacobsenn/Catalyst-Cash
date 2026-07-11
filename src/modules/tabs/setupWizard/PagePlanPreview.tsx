import { useEffect, useMemo, useRef, useState } from "react";
import type { Card, CatalystCashConfig, OnboardingProfile, Renewal } from "../../../types/index.js";
import { buildPreviewItems } from "../../dashboard/yourPlanModel.js";
import { INTENTS } from "../../onboarding/intents.js";
import { T } from "../../constants.js";
import { trackInteraction } from "../../funnelAnalytics.js";
import { Sparkles } from "../../icons.js";
import UiGlyph from "../../UiGlyph.js";
import { NavRow, WizardPageLead, WizardSection } from "./primitives.js";

const METRIC_PATTERN = /^([$€£]?)([\d,]+(?:\.\d+)?)(.*)$/;

/** Split a metric like "$12,400", "14 weeks", or "3 cards" into an animatable
 * number plus its affixes. Metrics that lead with words ("Aug 2027") stay static. */
export function parseAnimatableMetric(metric: string): { prefix: string; value: number; decimals: number; suffix: string } | null {
  const match = METRIC_PATTERN.exec(metric.trim());
  if (!match) return null;
  const prefix = match[1] ?? "";
  const rawNumber = match[2] ?? "";
  const suffix = match[3] ?? "";
  const value = Number(rawNumber.replace(/,/g, ""));
  if (!rawNumber || !Number.isFinite(value)) return null;
  const decimals = rawNumber.split(".")[1]?.length ?? 0;
  return { prefix, value, decimals, suffix };
}

function formatMetricValue(value: number, decimals: number) {
  return value.toLocaleString("en-US", { minimumFractionDigits: decimals, maximumFractionDigits: decimals });
}

const COUNT_UP_MS = 750;

function AnimatedMetric({ metric, reducedMotion }: { metric: string; reducedMotion: boolean }) {
  const parsed = useMemo(() => parseAnimatableMetric(metric), [metric]);
  const [display, setDisplay] = useState(() => (reducedMotion || !parsed ? metric : `${parsed.prefix}${formatMetricValue(0, parsed.decimals)}${parsed.suffix}`));
  const frameRef = useRef<number | null>(null);

  useEffect(() => {
    if (reducedMotion || !parsed) {
      setDisplay(metric);
      return;
    }
    const start = performance.now();
    const tick = (now: number) => {
      const progress = Math.min(1, (now - start) / COUNT_UP_MS);
      const eased = 1 - Math.pow(1 - progress, 3);
      setDisplay(`${parsed.prefix}${formatMetricValue(parsed.value * eased, parsed.decimals)}${parsed.suffix}`);
      if (progress < 1) {
        frameRef.current = requestAnimationFrame(tick);
      } else {
        setDisplay(metric);
      }
    };
    frameRef.current = requestAnimationFrame(tick);
    return () => {
      if (frameRef.current != null) cancelAnimationFrame(frameRef.current);
    };
  }, [metric, parsed, reducedMotion]);

  return <>{display}</>;
}

interface PagePlanPreviewProps {
  profile: OnboardingProfile | null;
  financialConfig: Partial<CatalystCashConfig>;
  cards: Card[];
  renewals: Renewal[];
  preferredName?: string;
  reducedMotion?: boolean;
  onNext: () => void;
  onBack: () => void;
}

export function PagePlanPreview({
  profile,
  financialConfig,
  cards,
  renewals,
  preferredName,
  reducedMotion = false,
  onNext,
  onBack,
}: PagePlanPreviewProps) {
  const [ready, setReady] = useState(reducedMotion);
  const items = useMemo(() => buildPreviewItems({ profile, financialConfig, cards, renewals }), [profile, financialConfig, cards, renewals]);
  const numericCards = items.filter((item) => item.numeric).length;
  const name = String(preferredName || "").trim();

  useEffect(() => {
    void trackInteraction("setup_plan_preview_shown", { intentCount: profile?.intents?.length || 0, numericCards });
  }, [numericCards, profile?.intents?.length]);

  useEffect(() => {
    if (reducedMotion) {
      setReady(true);
      return;
    }
    const timer = window.setTimeout(() => setReady(true), 900);
    return () => window.clearTimeout(timer);
  }, [reducedMotion]);

  if (!ready) {
    return (
      <div>
        <WizardPageLead title="Building your plan...">
          Turning your answers into the first useful version of your dashboard.
        </WizardPageLead>
        <WizardSection style={{ overflow: "hidden", position: "relative" }}>
          <style>{`
            @keyframes planBuildPulse { 0%, 100% { opacity: 0.34; transform: scaleX(0.55); } 50% { opacity: 0.9; transform: scaleX(1); } }
          `}</style>
          <div style={{ display: "grid", gridTemplateColumns: "44px 1fr", gap: 14, alignItems: "center", padding: "8px 0 15px" }}>
            <div style={{ width: 44, height: 44, display: "grid", placeItems: "center", borderRadius: 14, border: `1px solid ${T.accent.primary}30`, background: `${T.accent.primary}0D` }}>
              <Sparkles size={21} color={T.accent.primary} />
            </div>
            <div>
              <div style={{ color: T.text.primary, fontSize: 13, fontWeight: 850 }}>Shaping a calm first view</div>
              <div style={{ marginTop: 4, color: T.text.secondary, fontSize: 11.5, lineHeight: 1.45 }}>Priorities first, estimates second, noise left out.</div>
            </div>
          </div>
          <div style={{ display: "grid", gap: 9, borderTop: `1px solid ${T.border.subtle}`, paddingTop: 14 }}>
            {["Mapping your priorities", "Grounding the first estimates", "Preparing your dashboard"].map((label, index) => (
              <div key={label} style={{ display: "grid", gridTemplateColumns: "7px 1fr", gap: 10, alignItems: "center", color: T.text.dim, fontSize: 11.5 }}>
                <span style={{ width: 6, height: 6, borderRadius: "50%", background: index === 0 ? T.accent.primary : T.border.default }} />
                {label}
              </div>
            ))}
          </div>
          <div style={{ height: 2, marginTop: 16, background: T.border.subtle, overflow: "hidden" }}>
            <div style={{ width: "68%", height: "100%", transformOrigin: "left", background: T.accent.primary, animation: "planBuildPulse 1.1s ease-in-out infinite" }} />
          </div>
        </WizardSection>
      </div>
    );
  }

  return (
    <div>
      <WizardPageLead title={name ? `${name}, your plan is ready` : "Your plan is ready"}>
        Grounded starting points from your answers. Your first audit sharpens every estimate — no AI call needed here.
      </WizardPageLead>

      <style>{`
        @keyframes planCardIn { from { opacity: 0; transform: translateY(10px); } to { opacity: 1; transform: translateY(0); } }
      `}</style>
      <div style={{ display: "grid", gap: 12 }}>
        {items.map((item, index) => {
          const definition = INTENTS[item.id];
          return (
            <article
              key={item.id}
              style={{
                padding: "16px 16px 15px",
                border: `1px solid ${T.border.subtle}`,
                borderRadius: 16,
                background: T.bg.card,
                opacity: reducedMotion ? 1 : 0,
                animation: reducedMotion ? "none" : `planCardIn 0.36s cubic-bezier(0.2, 0.8, 0.2, 1) ${index * 0.14}s forwards`,
              }}
            >
              <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
                <div style={{ width: 36, height: 36, borderRadius: 11, display: "grid", placeItems: "center", flexShrink: 0, background: T.accent.primaryDim, border: `1px solid ${T.accent.primary}20` }}>
                  <UiGlyph glyph={definition.glyph} size={17} color={T.accent.primary} />
                </div>
                <h3 style={{ margin: 0, flex: 1, minWidth: 0, color: T.text.primary, fontSize: 15.5, fontWeight: 850, letterSpacing: "-0.01em", lineHeight: 1.25 }}>{item.title}</h3>
              </div>

              {item.metric ? (
                <div style={{ marginTop: 14, paddingTop: 13, borderTop: `1px solid ${T.border.subtle}`, display: "flex", alignItems: "baseline", justifyContent: "space-between", gap: 12 }}>
                  <span style={{ color: T.text.dim, fontSize: 11.5, fontWeight: 650 }}>Starting estimate</span>
                  <span style={{ color: T.text.primary, fontSize: 24, fontWeight: 850, letterSpacing: "-0.02em", lineHeight: 1.1, fontVariantNumeric: "tabular-nums" }}>
                    <AnimatedMetric metric={item.metric} reducedMotion={reducedMotion} />
                  </span>
                </div>
              ) : null}

              <p style={{ margin: "12px 0 0", color: T.text.secondary, fontSize: 12, lineHeight: 1.55 }}>{item.body}</p>
              {item.footnote ? (
                <div style={{ marginTop: 9, color: T.text.muted, fontSize: 10.5, lineHeight: 1.45 }}>
                  {item.footnote}
                </div>
              ) : null}
            </article>
          );
        })}
      </div>

      <NavRow onBack={onBack} onNext={onNext} nextLabel="Continue" />
    </div>
  );
}

export { buildPreviewItems } from "../../dashboard/yourPlanModel.js";
