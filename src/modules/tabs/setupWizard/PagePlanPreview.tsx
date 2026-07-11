import { useEffect, useMemo, useRef, useState } from "react";
import type { Card, CatalystCashConfig, OnboardingProfile, Renewal } from "../../../types/index.js";
import { buildPreviewItems } from "../../dashboard/yourPlanModel.js";
import { INTENTS } from "../../onboarding/intents.js";
import { T } from "../../constants.js";
import { trackInteraction } from "../../funnelAnalytics.js";
import { Sparkles } from "../../icons.js";
import UiGlyph from "../../UiGlyph.js";
import { NavRow, WizardCallout, WizardPageLead, WizardSection } from "./primitives.js";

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
          Turning your answers into the first useful version of the dashboard.
        </WizardPageLead>
        <WizardSection>
          <div style={{ display: "grid", placeItems: "center", minHeight: 180, color: T.accent.primary }}>
            <Sparkles size={36} color={T.accent.primary} />
          </div>
        </WizardSection>
      </div>
    );
  }

  return (
    <div>
      <WizardCallout tone="success">
        <div style={{ fontSize: 12, fontWeight: 850, color: T.accent.emerald, marginBottom: 4 }}>What your answers unlocked</div>
        <div style={{ fontSize: 12, color: T.text.secondary, lineHeight: 1.5 }}>
          Catalyst will refine every estimate with your first audit. Nothing here requires an AI call.
        </div>
      </WizardCallout>

      <WizardPageLead title={name ? `${name}, your plan is ready` : "Your plan is ready"}>
        The weekly loop is simple: set the facts, run an audit, act on the best next move.
      </WizardPageLead>

      <style>{`
        @keyframes planCardIn { from { opacity: 0; transform: translateY(10px); } to { opacity: 1; transform: translateY(0); } }
      `}</style>
      <div style={{ display: "grid", gap: 12 }}>
        {items.map((item, index) => {
          const definition = INTENTS[item.id];
          return (
            <WizardSection
              key={item.id}
              nested
              style={{
                borderTop: `1px solid ${T.border.subtle}`,
                paddingTop: 14,
                opacity: reducedMotion ? 1 : 0,
                animation: reducedMotion ? "none" : `planCardIn 0.36s cubic-bezier(0.2, 0.8, 0.2, 1) ${index * 0.14}s forwards`,
              }}
            >
              <div style={{ display: "flex", alignItems: "flex-start", gap: 12 }}>
                <div style={{ width: 38, height: 38, borderRadius: 12, display: "grid", placeItems: "center", flexShrink: 0, background: T.accent.primaryDim, border: `1px solid ${T.accent.primary}24` }}>
                  <UiGlyph glyph={definition.glyph} size={18} color={T.accent.primary} />
                </div>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ display: "flex", alignItems: "baseline", gap: 10, flexWrap: "wrap" }}>
                    <h3 style={{ margin: 0, fontSize: 15, fontWeight: 900, color: T.text.primary, lineHeight: 1.2 }}>{item.title}</h3>
                    {item.metric ? (
                      <span style={{ fontSize: 18, fontWeight: 950, color: T.accent.primary, fontFamily: T.font.mono }}>
                        <AnimatedMetric metric={item.metric} reducedMotion={reducedMotion} />
                      </span>
                    ) : null}
                  </div>
                  <p style={{ margin: "6px 0 0", fontSize: 12, color: T.text.secondary, lineHeight: 1.5 }}>{item.body}</p>
                  {item.footnote ? <div style={{ marginTop: 7, fontSize: 10, color: T.text.dim, fontFamily: T.font.mono }}>{item.footnote}</div> : null}
                </div>
              </div>
            </WizardSection>
          );
        })}
      </div>

      <NavRow onBack={onBack} onNext={onNext} nextLabel="Continue" />
    </div>
  );
}

export { buildPreviewItems } from "../../dashboard/yourPlanModel.js";
