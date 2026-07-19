import { T } from "../../constants.js";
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
  selectedPlan: ProPlanKey | null;
  onSelect: (plan: ProPlanKey) => void;
  compact?: boolean;
}

function planName(plan: ProPlanKey) {
  if (plan === "yearly") return "Annual";
  if (plan === "lifetime") return "Lifetime";
  return "Monthly";
}

function planCadence(pricing: ProPlanChoice) {
  if (pricing.plan === "monthly") return "Billed monthly · cancel anytime";
  if (pricing.plan === "yearly") {
    const monthlyEquivalent = pricing.monthlyEquivalent?.replace("/month", "/mo");
    return monthlyEquivalent ? `Billed annually · ${monthlyEquivalent}` : "Billed annually";
  }
  return pricing.comparisonLabel ? `Pay once · ${pricing.comparisonLabel}` : "One-time purchase";
}

function annualValueChip(pricing: ProPlanChoice) {
  return pricing.savingsLabel || null;
}

export default function PlanOptionGrid({ plans, selectedPlan, onSelect, compact = false }: PlanOptionGridProps) {
  const prefersReducedMotion =
    typeof window !== "undefined" &&
    typeof window.matchMedia === "function" &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  return (
    <div
      role="group"
      aria-label="Pro plan options"
      data-plan-option-grid="true"
      data-plan-option-layout="flat"
      style={{
        marginBottom: 18,
        borderTop: `1px solid ${T.border.subtle}`,
        borderBottom: `1px solid ${T.border.subtle}`,
      }}
    >
      {plans.map((pricing, index) => {
        const active = selectedPlan === pricing.plan;
        const isYearly = pricing.plan === "yearly";
        const name = planName(pricing.plan);
        const annualChip = isYearly ? annualValueChip(pricing) : null;

        return (
          <button
            type="button"
            key={pricing.plan}
            aria-label={`${name} plan${active ? ", selected" : ""}`}
            aria-pressed={active}
            data-plan-option={pricing.plan}
            data-selected={active ? "true" : "false"}
            onClick={() => onSelect(pricing.plan)}
            style={{
              width: "100%",
              minHeight: compact ? 60 : 72,
              display: "grid",
              gridTemplateColumns: "minmax(0, 1fr) auto",
              alignItems: "center",
              gap: 16,
              padding: compact ? "11px 4px" : "14px 4px",
              border: "none",
              borderTop: index > 0 ? `1px solid ${T.border.subtle}` : "none",
              background: active ? `${T.accent.primary}0D` : "transparent",
              boxShadow: active ? `inset 2px 0 0 ${T.accent.primary}` : "none",
              color: T.text.primary,
              cursor: "pointer",
              textAlign: "left",
              transition: prefersReducedMotion ? "none" : "background-color 160ms ease, box-shadow 160ms ease",
            }}
          >
            <span style={{ minWidth: 0 }}>
              <span style={{ display: "flex", alignItems: "center", flexWrap: "wrap", gap: 8 }}>
                <span style={{ color: active ? T.accent.primary : T.text.primary, fontSize: compact ? 13 : 14, fontWeight: 850, letterSpacing: "-0.01em" }}>
                  {name}
                </span>
                {annualChip ? (
                  <span
                    style={{
                      padding: "3px 7px",
                      borderRadius: 999,
                      background: `${T.status.green}14`,
                      color: T.status.green,
                      fontSize: 9.5,
                      fontWeight: 800,
                      lineHeight: 1.2,
                    }}
                  >
                    {annualChip}
                  </span>
                ) : null}
              </span>
              <span style={{ display: "block", marginTop: 4, color: T.text.dim, fontSize: compact ? 10.5 : 11.5, lineHeight: 1.35 }}>
                {planCadence(pricing)}
              </span>
            </span>

            <span
              style={{
                minWidth: 82,
                color: T.text.primary,
                fontSize: compact ? 15 : 17,
                fontWeight: 850,
                fontVariantNumeric: "tabular-nums",
                letterSpacing: "-0.02em",
                lineHeight: 1.15,
                textAlign: "right",
                whiteSpace: "nowrap",
              }}
            >
              {pricing.priceString}
            </span>
          </button>
        );
      })}
    </div>
  );
}
