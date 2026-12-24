import type { RenewalSavingsOpportunity } from "./savingsModel";
import type { SubscriptionSavingsOutcome } from "../../subscriptionSavingsOutcomes.js";
import type { Renewal } from "../../../types/index.js";

import { T } from "../../constants.js";
import { ChevronDown, PiggyBank } from "../../icons";
import {
  sumModeledSubscriptionSavingsToDateCents,
  sumProjectedAnnualSubscriptionSavingsCents,
} from "../../subscriptionSavingsRealization.js";
import { fmt } from "../../utils.js";
import OfficialSourceNote from "../OfficialSourceNote.js";

interface SavingsSectionProps {
  opportunities: RenewalSavingsOpportunity[];
  outcomes: SubscriptionSavingsOutcome[];
  renewals?: Renewal[];
  referenceDate?: Date | string | number;
  privacyMode?: boolean;
  expanded?: boolean;
  onExpandedChange?: (expanded: boolean) => void;
  focusedOpportunityId?: string | null;
  onManageOpportunity?: (opportunity: RenewalSavingsOpportunity) => void;
  canManageOpportunity?: (opportunity: RenewalSavingsOpportunity) => boolean;
  /** The day the official link behind Manage was last checked. */
  manageLinkCheckedAt?: (opportunity: RenewalSavingsOpportunity) => string | null;
  onCancelOpportunity?: (opportunity: RenewalSavingsOpportunity) => void;
  onNegotiateOpportunity?: (opportunity: RenewalSavingsOpportunity) => void;
  canNegotiateOpportunity?: (opportunity: RenewalSavingsOpportunity) => boolean;
  onRecordNegotiatedOpportunity?: (opportunity: RenewalSavingsOpportunity) => void;
}

function InlineAction({ children, onClick, ariaLabel }: { children: string; onClick: () => void; ariaLabel: string }) {
  return (
    <button
      type="button"
      aria-label={ariaLabel}
      onClick={onClick}
      style={{
        minHeight: 44,
        padding: "0 8px",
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

function opportunityDetail(opportunity: RenewalSavingsOpportunity, privacyMode: boolean) {
  if (opportunity.kind === "bundle") {
    const serviceCount = opportunity.serviceCount ? `${opportunity.serviceCount} services` : "multiple services";
    return privacyMode
      ? `Review ${serviceCount}; potential annual delta hidden.`
      : `Review ${serviceCount}; potential delta ${formatCents(opportunity.annualDeltaCents)}/yr.`;
  }
  const pct = percentLabel(opportunity.pctIncrease);
  const before = opportunity.previousCycleCents != null ? formatCents(opportunity.previousCycleCents) : null;
  const after = opportunity.currentCycleCents != null ? formatCents(opportunity.currentCycleCents) : null;
  if (privacyMode) {
    return `${pct ? `${pct} increase` : "Higher charge"}; before and after amounts hidden (${opportunity.cadence}).`;
  }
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
  focusedOpportunityId = null,
  onManageOpportunity,
  canManageOpportunity,
  manageLinkCheckedAt,
  onCancelOpportunity,
  onNegotiateOpportunity,
  canNegotiateOpportunity,
  onRecordNegotiatedOpportunity,
}: SavingsSectionProps) {
  const projectedAnnualCents = sumProjectedAnnualSubscriptionSavingsCents(outcomes);
  const modeledToDateCents = sumModeledSubscriptionSavingsToDateCents(outcomes, { renewals, referenceDate });
  const hasSavings = projectedAnnualCents > 0 || modeledToDateCents > 0;
  const focusedOpportunity = focusedOpportunityId
    ? opportunities.find((opportunity) => (opportunity.renewalId || opportunity.id) === focusedOpportunityId)
    : null;
  const visibleOpportunities = focusedOpportunity
    ? [focusedOpportunity, ...opportunities.filter((opportunity) => opportunity.id !== focusedOpportunity.id)].slice(0, 5)
    : opportunities.slice(0, 5);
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
              Subscription Savings
            </span>
            <span style={{ display: "block", color: T.text.dim, fontSize: 11, lineHeight: 1.25 }}>
              Modeled to Date {privacyMode ? "Private" : formatCents(modeledToDateCents)}
              {hasSavings ? ` · Projected ${privacyMode ? "Private" : formatCents(projectedAnnualCents)}/yr` : ""}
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
            const opportunityTargetId = opportunity.renewalId || opportunity.id;
            const isFocused = Boolean(focusedOpportunityId && opportunityTargetId === focusedOpportunityId);
            return (
              <div
                key={opportunity.id}
                data-savings-opportunity-target={opportunityTargetId}
                data-savings-opportunity-focused={isFocused ? "true" : undefined}
                role="group"
                aria-label={`Savings opportunity: ${opportunity.name}`}
                tabIndex={isFocused ? -1 : undefined}
                style={{
                  display: "grid",
                  gridTemplateColumns: "minmax(0, 1fr) auto",
                  gap: T.spacing.sm,
                  alignItems: "center",
                  padding: "8px 6px",
                  borderTop: `1px solid ${T.border.subtle}`,
                  borderRadius: 6,
                  background: isFocused ? `${T.accent.emerald}0A` : "transparent",
                  boxShadow: isFocused ? `inset 3px 0 0 ${T.accent.emerald}` : "none",
                  scrollMarginTop: 72,
                }}
              >
                <div style={{ minWidth: 0, display: "grid", gap: 2 }}>
                  <div style={{ color: T.text.primary, fontSize: 12, fontWeight: 850, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                    {opportunity.name}
                  </div>
                  <div style={{ color: T.text.secondary, fontSize: 11, lineHeight: 1.25 }}>
                    {opportunityDetail(opportunity, privacyMode)}
                    <span style={{ color: T.accent.emerald, fontWeight: 850 }}>
                      {` · ${privacyMode ? "Potential savings hidden" : `${formatCents(opportunity.annualDeltaCents)}/yr`}`}
                    </span>
                  </div>
                </div>
                <div style={{ display: "flex", alignItems: "center", gap: 2, flexWrap: "wrap", justifyContent: "flex-end" }}>
                  {canActOnRenewal && manageLinkCheckedAt?.(opportunity) ? (
                    <span style={{ color: T.text.secondary, fontSize: 10 }}>
                      Link <OfficialSourceNote checkedAt={manageLinkCheckedAt(opportunity)} subject={opportunity.name} />
                    </span>
                  ) : null}
                  {canActOnRenewal && onManageOpportunity && (canManageOpportunity?.(opportunity) ?? true) ? (
                    <InlineAction ariaLabel={`Manage ${opportunity.name}`} onClick={() => onManageOpportunity(opportunity)}>Manage</InlineAction>
                  ) : null}
                  {canActOnRenewal && onNegotiateOpportunity && (canNegotiateOpportunity?.(opportunity) ?? true) ? (
                    <InlineAction ariaLabel={`Open negotiation script for ${opportunity.name}`} onClick={() => onNegotiateOpportunity(opportunity)}>Script</InlineAction>
                  ) : null}
                  {canActOnRenewal && onRecordNegotiatedOpportunity ? (
                    <InlineAction ariaLabel={`Record negotiated outcome for ${opportunity.name}`} onClick={() => onRecordNegotiatedOpportunity(opportunity)}>Negotiated</InlineAction>
                  ) : null}
                  {canActOnRenewal && onCancelOpportunity ? (
                    <InlineAction ariaLabel={`Record ${opportunity.name} as cancelled`} onClick={() => onCancelOpportunity(opportunity)}>Cancelled</InlineAction>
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
