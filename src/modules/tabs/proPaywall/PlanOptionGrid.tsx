import { T } from "../../constants.js";
import { Check, Sparkles } from "../../icons.js";
import type { ProPlanKey, ProPlanPresentation } from "./pricing.js";

export type ProPlanChoice = Pick<
  ProPlanPresentation,
  "plan" | "priceString" | "periodLabel" | "monthlyEquivalent" | "savingsLabel" | "comparisonLabel" | "introLabel"
>;

export const FALLBACK_PRO_PLAN_CHOICES: ProPlanChoice[] = [
  { plan: "monthly", priceString: "View price", periodLabel: "monthly in Pro", monthlyEquivalent: null, savingsLabel: null, comparisonLabel: null, introLabel: null },
  { plan: "yearly", priceString: "View price", periodLabel: "yearly in Pro", monthlyEquivalent: null, savingsLabel: null, comparisonLabel: null, introLabel: null },
  { plan: "lifetime", priceString: "View price", periodLabel: "one-time in Pro", monthlyEquivalent: null, savingsLabel: null, comparisonLabel: null, introLabel: null },
];

interface PlanOptionGridProps {
  plans: ProPlanChoice[];
  selectedPlan: ProPlanKey;
  onSelect: (plan: ProPlanKey) => void;
  compact?: boolean;
}
export default function PlanOptionGrid({ plans, selectedPlan, onSelect, compact = false }: PlanOptionGridProps) {
  const columns = plans.length === 1 ? "1fr" : `repeat(${plans.length}, minmax(0, 1fr))`;

  return (
    <>
      <style>{`
        @keyframes pricingShimmer {
          0% { transform: translateX(-100%) rotate(-12deg); }
          100% { transform: translateX(210%) rotate(-12deg); }
        }
      `}</style>
      <div data-plan-option-grid="true" style={{ display: "grid", gridTemplateColumns: columns, gap: compact ? 7 : 10, marginBottom: 14, alignItems: "stretch" }}>
        {plans.map((pricing) => {
          const plan = pricing.plan;
          const active = selectedPlan === plan;
          const isYearly = plan === "yearly";
          const isLifetime = plan === "lifetime";
          const accent = isYearly ? T.accent.emerald : isLifetime ? T.status.amber : T.accent.primary;
          const name = isYearly ? "Annual" : isLifetime ? "Lifetime" : "Monthly";

          return (
            <button
              type="button"
              key={plan}
              aria-label={`${name} plan${active ? ", selected" : ""}`}
              aria-pressed={active}
              onClick={() => onSelect(plan)}
              style={{
                minWidth: 0,
                minHeight: compact ? 148 : 176,
                height: "100%",
                padding: `0 ${compact ? 6 : 8}px 12px`,
                borderRadius: 16,
                border: active ? `1.5px solid ${accent}` : `1px solid ${isYearly ? `${accent}40` : T.border.default}`,
                background: active
                  ? `linear-gradient(180deg, ${accent}12, ${T.bg.card} 54%, transparent)`
                  : isYearly
                    ? `linear-gradient(180deg, ${accent}08, ${T.bg.card} 52%, transparent)`
                    : T.bg.card,
                color: T.text.primary,
                cursor: "pointer",
                display: "flex",
                flexDirection: "column",
                alignItems: "center",
                gap: 5,
                overflow: "hidden",
                position: "relative",
                textAlign: "center",
                boxShadow: active ? `0 0 0 1px ${accent}18, inset 0 1px 0 rgba(255,255,255,0.04)` : "inset 0 1px 0 rgba(255,255,255,0.03)",
                transform: active ? "translateY(-2px)" : "none",
                transition: "transform 0.28s cubic-bezier(0.16, 1, 0.3, 1), border-color 0.25s ease, background 0.25s ease",
                boxSizing: "border-box",
              }}
            >
              {isYearly ? (
                <div
                  style={{
                    width: `calc(100% + ${compact ? 12 : 16}px)`,
                    minHeight: 34,
                    margin: `0 -${compact ? 6 : 8}px 4px`,
                    padding: "6px 5px 7px",
                    borderRadius: "14px 14px 0 0",
                    background: `linear-gradient(135deg, ${accent}, ${accent}D0)`,
                    color: "rgba(0,0,0,0.75)",
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "center",
                    gap: 4,
                    fontFamily: T.font.mono,
                    fontSize: compact ? 7.5 : 9,
                    fontWeight: 900,
                    letterSpacing: compact ? "0.04em" : "0.08em",
                    textTransform: "uppercase",
                    boxSizing: "border-box",
                    position: "relative",
                    zIndex: 1,
                  }}
                >
                  <Sparkles size={9} color="rgba(0,0,0,0.7)" strokeWidth={2.5} />
                  <span>{pricing.savingsLabel || "Annual"}</span>
                </div>
              ) : (
                <div style={{ height: 34, minHeight: 34 }} />
              )}

              {isYearly ? (
                <span
                  aria-hidden="true"
                  style={{
                    position: "absolute",
                    top: -20,
                    left: -38,
                    width: 42,
                    height: 240,
                    background: "linear-gradient(90deg, transparent, rgba(255,255,255,0.07), transparent)",
                    animation: "pricingShimmer 4s ease-in-out 1.5s infinite",
                    pointerEvents: "none",
                  }}
                />
              ) : null}

              {active ? (
                <span
                  aria-hidden="true"
                  style={{
                    position: "absolute",
                    top: isYearly ? 40 : 11,
                    right: 8,
                    width: 19,
                    height: 19,
                    borderRadius: "50%",
                    background: accent,
                    display: "grid",
                    placeItems: "center",
                    zIndex: 2,
                  }}
                >
                  <Check size={10} color={isYearly || isLifetime ? "rgba(0,0,0,0.7)" : "#fff"} strokeWidth={3} />
                </span>
              ) : null}

              <div style={{ color: active ? T.text.primary : T.text.secondary, fontSize: compact ? 11.5 : 13, fontWeight: 850 }}>{name}</div>
              <div style={{ maxWidth: "100%", color: active ? accent : T.text.primary, fontFamily: T.font.mono, fontSize: compact ? 16 : 22, fontWeight: 900, letterSpacing: "-0.04em", lineHeight: 1.05, overflowWrap: "anywhere" }}>{pricing.priceString}</div>
              <div style={{ color: T.text.dim, fontSize: compact ? 8.5 : 10, fontWeight: 700, lineHeight: 1.25 }}>{pricing.periodLabel}</div>

              {isYearly && pricing.monthlyEquivalent ? (
                <div style={{ padding: "4px 7px", border: `1px solid ${accent}20`, background: `${accent}12`, color: accent, fontFamily: T.font.mono, fontSize: compact ? 8.5 : 10.5, fontWeight: 800, lineHeight: 1 }}>
                  {pricing.monthlyEquivalent}
                </div>
              ) : null}
              {isLifetime ? (
                <div style={{ marginTop: 2, color: accent, fontFamily: T.font.mono, fontSize: compact ? 7 : 8.5, fontWeight: 900, letterSpacing: "0.08em", textTransform: "uppercase" }}>Pay once</div>
              ) : null}
              {plan === "monthly" ? (
                <div style={{ marginTop: 2, color: T.accent.primary, fontFamily: T.font.mono, fontSize: compact ? 7.5 : 9.5, fontWeight: 850 }}>Cancel anytime</div>
              ) : null}
              {isLifetime && pricing.comparisonLabel ? (
                <div style={{ color: T.text.muted, fontFamily: T.font.mono, fontSize: compact ? 7 : 8.5, lineHeight: 1.15 }}>{pricing.comparisonLabel}</div>
              ) : null}
            </button>
          );
        })}
      </div>
    </>
  );
}
