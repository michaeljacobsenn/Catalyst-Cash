import { T } from "../constants.js";
import { BadgeDollarSign, Sparkles, TrendingUp } from "../icons.js";
import type { ValueProofComponent, ValueProofPeriod, ValueProofResult } from "../valueProof/model";

interface PaywallProofHeaderProps {
  display: ValueProofResult;
  headlineTemplates?: unknown[];
  subheadline?: unknown;
  annualPrice: { amount: number; currencyCode: string } | null;
}

const PERIOD_SPECIFIC_TEMPLATE_PATTERN = /\b(?:this year|ytd|year to date|all[- ]time|so far)\b/i;
const DEFAULT_FEATURE_LED_SUBHEADLINE = "Keep the features that help you act faster across audits, rewards, and cash flow.";

const COMPONENT_LABELS: Record<ValueProofComponent, string> = {
  realized_rewards: "Estimated Card Rewards",
  signup_bonus: "Tracked Bonus Progress",
  renewal_savings: "Tracked Renewal Savings",
  move_savings: "Recorded Move Savings",
  missed_rewards: "Potential Rewards Missed",
};

export function formatProofCents(cents: number) {
  const normalized = Math.max(0, Math.round(Number(cents) || 0));
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    minimumFractionDigits: normalized % 100 === 0 ? 0 : 2,
    maximumFractionDigits: normalized % 100 === 0 ? 0 : 2,
  }).format(normalized / 100);
}

function bakedHeadline(period: ValueProofPeriod, amount: string) {
  const template = period === "all_time" ? "Tracked value identified so far: {amount}." : "Tracked value identified this year: {amount}.";
  return template.replace("{amount}", amount);
}

function cleanTemplate(template: unknown, amount: string) {
  const text = String(template || "").trim();
  if (!text.includes("{amount}")) return null;
  if (PERIOD_SPECIFIC_TEMPLATE_PATTERN.test(text)) return null;
  return text.split("{amount}").join(amount);
}

export function buildPaywallProofHeadline(templates: unknown[] | undefined, amount: string, period: ValueProofPeriod) {
  for (const template of templates || []) {
    const rendered = cleanTemplate(template, amount);
    if (rendered) return rendered;
  }
  return bakedHeadline(period, amount);
}

export function buildPaywallProofSubheadline(value: unknown) {
  const text = String(value || "").trim();
  if (!text || text === DEFAULT_FEATURE_LED_SUBHEADLINE) {
    return "Compare the value tracked in your workflow with the extra capacity Pro unlocks.";
  }
  return text;
}

export function buildPaybackLabel(totalFoundCents: number, annualPrice: unknown) {
  if (!annualPrice || typeof annualPrice !== "object") return null;
  const normalizedPrice = annualPrice as { amount?: unknown; currencyCode?: unknown };
  if (String(normalizedPrice.currencyCode || "").trim().toUpperCase() !== "USD") return null;
  const amount = Number(normalizedPrice.amount);
  const annualPriceCents = Number.isFinite(amount) && amount > 0 ? Math.round(amount * 100) : null;
  if (!annualPriceCents) return null;
  const ratio = Math.floor(Math.max(0, Number(totalFoundCents) || 0) / annualPriceCents);
  return ratio >= 1 ? `Non-estimated recorded savings are ${ratio}× the annual Pro price` : null;
}

export function getProofComponentCents(display: ValueProofResult, components: ValueProofComponent[]) {
  const wanted = new Set(components);
  return (display.components || []).reduce((sum, component) => {
    if (!wanted.has(component.component)) return sum;
    return sum + Math.max(0, Math.round(Number(component.foundCents) || 0));
  }, 0);
}

export function getNonEstimatedProofComponentCents(display: ValueProofResult, components: ValueProofComponent[]) {
  const wanted = new Set(components);
  return (display.foundLines || []).reduce((sum, line) => {
    if (!wanted.has(line.component) || line.estimated === true) return sum;
    return sum + Math.max(0, Math.round(Number(line.cents) || 0));
  }, 0);
}

export function buildProofSummaryRows(display: ValueProofResult) {
  return (display.components || [])
    .map((component) => ({
      component: component.component,
      label: COMPONENT_LABELS[component.component] || "Value found",
      cents: Math.max(0, Math.round(Number(component.foundCents) || 0)),
    }))
    .filter((row) => row.cents > 0)
    .sort((left, right) => right.cents - left.cents);
}

export default function PaywallProofHeader({ display, headlineTemplates = [], subheadline, annualPrice }: PaywallProofHeaderProps) {
  const rows = buildProofSummaryRows(display);
  const reconciledFoundCents = rows.reduce((sum, row) => sum + row.cents, 0);
  const recordedSavingsCents = getNonEstimatedProofComponentCents(display, ["renewal_savings", "move_savings"]);
  const amount = formatProofCents(reconciledFoundCents);
  const headline = buildPaywallProofHeadline(headlineTemplates, amount, display.period);
  const paybackLabel = buildPaybackLabel(recordedSavingsCents, annualPrice);

  return (
    <section
      data-paywall-proof-header="true"
      style={{
        marginBottom: 16,
        padding: "14px 0 16px",
        borderBottom: `1px solid ${T.border.subtle}`,
        display: "grid",
        gap: 12,
      }}
    >
      <div style={{ display: "flex", alignItems: "center", justifyContent: "center", gap: 7, color: T.accent.primary, fontSize: 11, fontWeight: 750 }}>
        <Sparkles size={13} strokeWidth={2.3} />
        Proof from your tracked activity
      </div>
      <div style={{ textAlign: "center", display: "grid", gap: 8, justifyItems: "center" }}>
        <h2 style={{ margin: 0, maxWidth: 410, fontSize: 25, fontWeight: 900, color: T.text.primary, lineHeight: 1.08, letterSpacing: 0 }}>
          {headline}
        </h2>
        <div style={{ maxWidth: 390, fontSize: 12.5, color: T.text.secondary, lineHeight: 1.5 }}>
          {buildPaywallProofSubheadline(subheadline)}
        </div>
        <div style={{ display: "inline-flex", alignItems: "center", gap: 7, padding: "6px 10px", borderRadius: 999, border: `1px solid ${T.accent.emerald}30`, background: `${T.accent.emerald}12`, color: T.accent.emerald, fontSize: 11, fontWeight: 850 }}>
          <BadgeDollarSign size={13} strokeWidth={2.4} />
          {paybackLabel || "Estimated and recorded value shown separately"}
        </div>
      </div>

      {rows.length > 0 ? (
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(120px, 1fr))", borderTop: `1px solid ${T.border.subtle}`, borderBottom: `1px solid ${T.border.subtle}` }}>
          {rows.map((row, index) => (
            <div key={row.component} style={{ minWidth: 0, padding: "11px 7px", borderLeft: index > 0 ? `1px solid ${T.border.subtle}` : "none", textAlign: "center" }}>
              <div style={{ display: "flex", alignItems: "center", justifyContent: "center", gap: 5, color: T.text.primary, fontSize: 12, fontWeight: 850, fontVariantNumeric: "tabular-nums" }}>
                <TrendingUp size={12} color={T.accent.primary} strokeWidth={2.3} />
                {formatProofCents(row.cents)}
              </div>
              <div style={{ marginTop: 5, fontSize: 9.5, color: T.text.secondary, lineHeight: 1.25, fontWeight: 750 }}>
                {row.label}
              </div>
            </div>
          ))}
        </div>
      ) : null}

      <div style={{ fontSize: 11, color: T.text.dim, lineHeight: 1.45, textAlign: "center", maxWidth: 390, margin: "0 auto" }}>
        Headline equals the visible rows. Payback comparisons use non-estimated recorded savings only; estimates and potential missed value never count.
      </div>
    </section>
  );
}
