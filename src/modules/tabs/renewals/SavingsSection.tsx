import type { RenewalSavingsOpportunity } from "./savingsModel";
import type { SubscriptionSavingsOutcome } from "../../subscriptionSavingsOutcomes.js";
import type { Renewal } from "../../../types/index.js";

import { T } from "../../constants.js";
import { ChevronDown, PiggyBank } from "../../icons";
import { sumProjectedAnnualSubscriptionSavingsCents, sumRealizedSubscriptionSavingsCents } from "../../subscriptionSavingsRealization.js";
import { fmt } from "../../utils.js";

interface SavingsSectionProps {
  opportunities: RenewalSavingsOpportunity[];
  outcomes: SubscriptionSavingsOutcome[];
  renewals?: Renewal[];
  referenceDate?: Date | string | number;
  privacyMode?: boolean;
  expanded?: boolean;
  onExpandedChange?: (expanded: boolean) => void;
  onManageOpportunity?: (opportunity: RenewalSavingsOpportunity) => void;
  onCancelOpportunity?: (opportunity: RenewalSavingsOpportunity) => void;
  onNegotiateOpportunity?: (opportunity: RenewalSavingsOpportunity) => void;
  onRecordNegotiatedOpportunity?: (opportunity: RenewalSavingsOpportunity) => void;
}

function InlineAction({ children, onClick }: { children: string; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      style={{
        minHeight: 26,
        padding: "0 4px",
        border: "none",
        borderRadius: 0,
        background: "transparent",
        color: T.accent.primary,
        fontFamily: T.font.sans,
        fontSize: 11,
        fontWeight: 900,
        cursor: "pointer",
      }}
    >
      {children}
    </button>
  );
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
  expanded = false,
  onExpandedChange,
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
      data-subscription-savings="true"
      style={{
        borderTop: `1px solid ${T.border.subtle}`,
        borderBottom: `1px solid ${T.border.subtle}`,
        padding: `${T.spacing.xs}px 0`,
        marginBottom: T.spacing.sm,
        display: "grid",
        gap: expanded ? T.spacing.xs : 0,
      }}
    >
      <button
        type="button"
        aria-expanded={expanded}
        aria-controls="subscription-savings-opportunities"
        onClick={() => onExpandedChange?.(!expanded)}
        style={{
          width: "100%",
          minHeight: 44,
          padding: "4px 0",
          border: "none",
          borderRadius: 0,
          background: "transparent",
          color: T.text.primary,
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          gap: T.spacing.sm,
          textAlign: "left",
          cursor: onExpandedChange ? "pointer" : "default",
        }}
      >
        <span style={{ display: "flex", alignItems: "center", gap: T.spacing.sm, minWidth: 0 }}>
          <span
            style={{
              width: 24,
              height: 24,
              borderRadius: 12,
              border: `1px solid ${T.accent.emerald}35`,
              display: "inline-flex",
              alignItems: "center",
              justifyContent: "center",
              color: T.accent.emerald,
              flex: "0 0 auto",
            }}
          >
            <PiggyBank size={13} color={T.accent.emerald} aria-hidden="true" />
          </span>
          <span style={{ minWidth: 0 }}>
            <span style={{ display: "block", color: T.text.primary, fontSize: T.type.sm.fontSize, fontWeight: 900 }}>
              Subscription savings
            </span>
            <span style={{ display: "block", color: T.text.dim, fontSize: 11, lineHeight: 1.25 }}>
              Realized {privacyMode ? "Private" : formatCents(realizedCents)}
              {hasSavings ? ` · projected ${privacyMode ? "Private" : formatCents(projectedAnnualCents)}/yr` : ""}
            </span>
          </span>
        </span>
        <span style={{ display: "inline-flex", alignItems: "center", gap: 6, flex: "0 0 auto" }}>
          {visibleOpportunities.length > 0 ? (
            <span style={{ color: T.text.secondary, fontSize: 11, fontWeight: 850 }}>
              {visibleOpportunities.length} review{visibleOpportunities.length === 1 ? "" : "s"}
            </span>
          ) : null}
          <ChevronDown
            size={15}
            aria-hidden="true"
            style={{ color: T.text.secondary, transform: expanded ? "rotate(180deg)" : "none", transition: "transform 160ms ease" }}
          />
        </span>
      </button>

      {expanded && visibleOpportunities.length > 0 ? (
        <div id="subscription-savings-opportunities" style={{ display: "grid", gap: 0 }}>
          {visibleOpportunities.map((opportunity) => {
            const canActOnRenewal = opportunity.renewalIndex != null;
            return (
              <div
                key={opportunity.id}
                style={{
                  display: "grid",
                  gridTemplateColumns: "minmax(0, 1fr) auto",
                  gap: T.spacing.sm,
                  alignItems: "center",
                  padding: "8px 0",
                  borderTop: `1px solid ${T.border.subtle}`,
                }}
              >
                <div style={{ minWidth: 0, display: "grid", gap: 2 }}>
                  <div style={{ color: T.text.primary, fontSize: 12, fontWeight: 850, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                    {opportunity.name}
                  </div>
                  <div style={{ color: T.text.secondary, fontSize: 11, lineHeight: 1.25 }}>
                    {opportunityDetail(opportunity)}
                    <span style={{ color: T.accent.emerald, fontWeight: 850 }}>
                      {` · ${privacyMode ? "Potential savings hidden" : `${formatCents(opportunity.annualDeltaCents)}/yr`}`}
                    </span>
                  </div>
                </div>
                <div style={{ display: "flex", alignItems: "center", gap: 2, flexWrap: "wrap", justifyContent: "flex-end" }}>
                  {canActOnRenewal && onManageOpportunity ? (
                    <InlineAction onClick={() => onManageOpportunity(opportunity)}>Manage</InlineAction>
                  ) : null}
                  {canActOnRenewal && onNegotiateOpportunity ? (
                    <InlineAction onClick={() => onNegotiateOpportunity(opportunity)}>Script</InlineAction>
                  ) : null}
                  {canActOnRenewal && onRecordNegotiatedOpportunity ? (
                    <InlineAction onClick={() => onRecordNegotiatedOpportunity(opportunity)}>Negotiated</InlineAction>
                  ) : null}
                  {canActOnRenewal && onCancelOpportunity ? (
                    <InlineAction onClick={() => onCancelOpportunity(opportunity)}>Cancelled</InlineAction>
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
