import type { RenewalSavingsOpportunity } from "./savingsModel";
import type { SubscriptionSavingsOutcome } from "../../subscriptionSavingsOutcomes.js";
import type { Renewal } from "../../../types/index.js";

import { Button } from "../../components/Button.js";
import { T } from "../../constants.js";
import { PiggyBank } from "../../icons";
import { sumProjectedAnnualSubscriptionSavingsCents, sumRealizedSubscriptionSavingsCents } from "../../subscriptionSavingsRealization.js";
import { fmt } from "../../utils.js";

interface SavingsSectionProps {
  opportunities: RenewalSavingsOpportunity[];
  outcomes: SubscriptionSavingsOutcome[];
  renewals?: Renewal[];
  referenceDate?: Date | string | number;
  privacyMode?: boolean;
  onManageOpportunity?: (opportunity: RenewalSavingsOpportunity) => void;
  onCancelOpportunity?: (opportunity: RenewalSavingsOpportunity) => void;
  onNegotiateOpportunity?: (opportunity: RenewalSavingsOpportunity) => void;
  onRecordNegotiatedOpportunity?: (opportunity: RenewalSavingsOpportunity) => void;
}

function formatCents(cents: number) {
  return fmt(Math.max(0, Math.round(cents || 0)) / 100);
}

function percentLabel(value?: number) {
  const number = Number(value);
  return Number.isFinite(number) ? `${Math.round(number * 1000) / 10}%` : null;
}

function opportunityDetail(opportunity: RenewalSavingsOpportunity) {
  if (opportunity.kind === "bundle") {
    const serviceCount = opportunity.serviceCount ? `${opportunity.serviceCount} services` : "multiple services";
    return `Review ${serviceCount}; potential delta ${formatCents(opportunity.annualDeltaCents)}/yr.`;
  }
  const pct = percentLabel(opportunity.pctIncrease);
  const before = opportunity.previousCycleCents != null ? formatCents(opportunity.previousCycleCents) : null;
  const after = opportunity.currentCycleCents != null ? formatCents(opportunity.currentCycleCents) : null;
  const amountText = before && after ? `${before} to ${after}` : "higher charge";
  return `${pct ? `${pct} increase, ` : ""}${amountText} ${opportunity.cadence}.`;
}

export default function SavingsSection({
  opportunities,
  outcomes,
  renewals = [],
  referenceDate = new Date(),
  privacyMode = false,
  onManageOpportunity,
  onCancelOpportunity,
  onNegotiateOpportunity,
  onRecordNegotiatedOpportunity,
}: SavingsSectionProps) {
  const projectedAnnualCents = sumProjectedAnnualSubscriptionSavingsCents(outcomes);
  const realizedCents = sumRealizedSubscriptionSavingsCents(outcomes, { renewals, referenceDate });
  const hasSavings = projectedAnnualCents > 0 || realizedCents > 0;
  const visibleOpportunities = opportunities.slice(0, 5);
  if (!hasSavings && visibleOpportunities.length === 0) return null;

  return (
    <section
      aria-label="Subscription savings"
      style={{
        borderTop: `1px solid ${T.border.subtle}`,
        borderBottom: `1px solid ${T.border.subtle}`,
        padding: `${T.spacing.md}px 0`,
        marginBottom: T.spacing.md,
        display: "grid",
        gap: T.spacing.sm,
      }}
    >
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: T.spacing.md, flexWrap: "wrap" }}>
        <div style={{ display: "flex", alignItems: "center", gap: T.spacing.sm, minWidth: 0 }}>
          <span
            style={{
              width: 28,
              height: 28,
              borderRadius: 14,
              border: `1px solid ${T.accent.emerald}35`,
              display: "inline-flex",
              alignItems: "center",
              justifyContent: "center",
              color: T.accent.emerald,
              flex: "0 0 auto",
            }}
          >
            <PiggyBank size={15} color={T.accent.emerald} aria-hidden="true" />
          </span>
          <div style={{ minWidth: 0 }}>
            <div style={{ color: T.text.primary, fontSize: T.type.base.fontSize, fontWeight: 900 }}>
              {hasSavings ? `Projected annual reduction ${privacyMode ? "Private" : formatCents(projectedAnnualCents)}/yr` : "Subscription savings"}
            </div>
            <div style={{ color: T.text.dim, fontSize: T.type.xs.fontSize, lineHeight: T.type.xs.lineHeight }}>
              Realized {privacyMode ? "Private" : formatCents(realizedCents)} so far · counted only after each renewal date passes.
            </div>
          </div>
        </div>
        {visibleOpportunities.length > 0 ? (
          <span style={{ color: T.text.secondary, fontSize: T.type.xs.fontSize, fontWeight: 850 }}>
            {visibleOpportunities.length} review{visibleOpportunities.length === 1 ? "" : "s"}
          </span>
        ) : null}
      </div>

      {visibleOpportunities.length > 0 ? (
        <div style={{ display: "grid", gap: T.spacing.xs }}>
          {visibleOpportunities.map((opportunity) => {
            const canActOnRenewal = opportunity.renewalIndex != null;
            return (
              <div
                key={opportunity.id}
                style={{
                  display: "grid",
                  gridTemplateColumns: "minmax(0, 1fr)",
                  gap: T.spacing.sm,
                  alignItems: "center",
                  padding: `${T.spacing.sm}px 0`,
                  borderTop: `1px solid ${T.border.subtle}`,
                }}
              >
                <div style={{ minWidth: 0, display: "grid", gap: 3 }}>
                  <div style={{ color: T.text.primary, fontSize: T.type.sm.fontSize, fontWeight: 850, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                    {opportunity.name}
                  </div>
                  <div style={{ color: T.text.secondary, fontSize: T.type.xs.fontSize, lineHeight: T.type.xs.lineHeight }}>
                    {opportunityDetail(opportunity)}
                  </div>
                  <div style={{ color: T.accent.emerald, fontSize: T.type.xs.fontSize, fontWeight: 850 }}>
                    {privacyMode ? "Potential savings hidden" : `${formatCents(opportunity.annualDeltaCents)}/yr opportunity`}
                  </div>
                </div>
                <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap", justifyContent: "flex-end" }}>
                  {canActOnRenewal && onManageOpportunity ? (
                    <Button variant="secondary" size="small" onClick={() => onManageOpportunity(opportunity)}>
                      Manage
                    </Button>
                  ) : null}
                  {canActOnRenewal && onNegotiateOpportunity ? (
                    <Button variant="tertiary" size="small" onClick={() => onNegotiateOpportunity(opportunity)}>
                      Script
                    </Button>
                  ) : null}
                  {canActOnRenewal && onRecordNegotiatedOpportunity ? (
                    <Button variant="tertiary" size="small" onClick={() => onRecordNegotiatedOpportunity(opportunity)}>
                      Negotiated
                    </Button>
                  ) : null}
                  {canActOnRenewal && onCancelOpportunity ? (
                    <Button variant="tertiary" size="small" onClick={() => onCancelOpportunity(opportunity)}>
                      Cancelled
                    </Button>
                  ) : null}
                </div>
              </div>
            );
          })}
        </div>
      ) : null}
    </section>
  );
}
