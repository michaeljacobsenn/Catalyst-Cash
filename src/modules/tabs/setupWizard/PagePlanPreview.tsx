import { useEffect, useMemo, useState } from "react";
import type { Card, CatalystCashConfig, OnboardingProfile, Renewal } from "../../../types/index.js";
import { getIntentDefinitions, INTENTS, type PlanPreviewItem } from "../../onboarding/intents.js";
import { T } from "../../constants.js";
import { trackInteraction } from "../../funnelAnalytics.js";
import { Sparkles } from "../../icons.js";
import UiGlyph from "../../UiGlyph.js";
import { NavRow, WizardCallout, WizardPageLead, WizardSection } from "./primitives.js";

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

function buildPreviewItems({
  profile,
  financialConfig,
  cards,
  renewals,
}: Pick<PagePlanPreviewProps, "profile" | "financialConfig" | "cards" | "renewals">): PlanPreviewItem[] {
  const definitions = getIntentDefinitions(profile);
  const sourceDefinitions = definitions.length > 0 ? definitions : [INTENTS.explore];
  return sourceDefinitions
    .map((definition) => definition.planPreview({ financialConfig, cards, renewals }))
    .filter((item): item is PlanPreviewItem => Boolean(item));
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

      <div style={{ display: "grid", gap: 12 }}>
        {items.map((item) => {
          const definition = INTENTS[item.id];
          return (
            <WizardSection key={item.id} nested style={{ borderTop: `1px solid ${T.border.subtle}`, paddingTop: 14 }}>
              <div style={{ display: "flex", alignItems: "flex-start", gap: 12 }}>
                <div style={{ width: 38, height: 38, borderRadius: 12, display: "grid", placeItems: "center", flexShrink: 0, background: T.accent.primaryDim, border: `1px solid ${T.accent.primary}24` }}>
                  <UiGlyph glyph={definition.glyph} size={18} color={T.accent.primary} />
                </div>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ display: "flex", alignItems: "baseline", gap: 10, flexWrap: "wrap" }}>
                    <h3 style={{ margin: 0, fontSize: 15, fontWeight: 900, color: T.text.primary, lineHeight: 1.2 }}>{item.title}</h3>
                    {item.metric ? <span style={{ fontSize: 18, fontWeight: 950, color: T.accent.primary, fontFamily: T.font.mono }}>{item.metric}</span> : null}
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

export { buildPreviewItems };
