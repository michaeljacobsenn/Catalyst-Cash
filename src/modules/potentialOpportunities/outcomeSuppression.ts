import { localIsoDate } from "../dateHelpers.js";
import type { SubscriptionSavingsOutcome } from "../subscriptionSavingsOutcomes.js";
import { doesSavingsOutcomeMatchRenewal } from "../subscriptionSavingsOutcomes.js";
import type { RenewalSavingsOpportunity } from "../tabs/renewals/savingsModel.js";

const MAX_ANNUAL_AMOUNT_DRIFT_CENTS = 12;

function calendarDateKey(value: unknown): string | null {
  const raw = String(value || "").trim();
  const key = /^\d{4}-\d{2}-\d{2}$/.test(raw)
    ? raw
    : typeof value === "number" && Number.isFinite(value) && value > 0
      ? localIsoDate(new Date(value))
      : Number.isFinite(Date.parse(raw))
        ? localIsoDate(new Date(raw))
        : "";
  if (!/^\d{4}-\d{2}-\d{2}$/.test(key)) return null;
  const parsed = new Date(`${key}T12:00:00`);
  return localIsoDate(parsed) === key ? key : null;
}

function positiveCents(value: unknown): number | null {
  const cents = Math.round(Number(value));
  return Number.isFinite(cents) && cents > 0 ? cents : null;
}

function resolvedSignalAmountCents(opportunity: RenewalSavingsOpportunity): number | null {
  return positiveCents(
    opportunity.kind === "price_hike"
      ? opportunity.afterCents
      : opportunity.beforeCents
  );
}

function isActiveSavingsOutcome(outcome: SubscriptionSavingsOutcome): boolean {
  return !outcome.endedAt && outcome.verificationStatus !== "reversed";
}

/**
 * Suppress only the exact renewal evidence an active savings outcome resolved.
 * A later signal, a changed amount, or incomplete legacy evidence must remain
 * visible so an old outcome cannot hide future opportunities forever.
 */
export function doesSavingsOutcomeResolveOpportunity(
  outcome: SubscriptionSavingsOutcome,
  opportunity: RenewalSavingsOpportunity
): boolean {
  if (!isActiveSavingsOutcome(outcome)) return false;
  if (!doesSavingsOutcomeMatchRenewal(outcome.renewalId, {
    renewalId: opportunity.renewalId || opportunity.id,
    name: opportunity.name,
  })) {
    return false;
  }

  const outcomeDate = calendarDateKey(outcome.ts);
  const signalDate = calendarDateKey(opportunity.detectedAt);
  if (!outcomeDate || !signalDate || outcomeDate < signalDate) return false;

  const outcomeStartingAmountCents = positiveCents(outcome.beforeCents);
  const signalResolvedAmountCents = resolvedSignalAmountCents(opportunity);
  return (
    outcomeStartingAmountCents !== null &&
    signalResolvedAmountCents !== null &&
    Math.abs(outcomeStartingAmountCents - signalResolvedAmountCents)
      <= MAX_ANNUAL_AMOUNT_DRIFT_CENTS
  );
}

export function filterUnresolvedSavingsOpportunities(
  opportunities: RenewalSavingsOpportunity[],
  outcomes: SubscriptionSavingsOutcome[]
) {
  const activeOutcomes = (Array.isArray(outcomes) ? outcomes : []).filter(
    isActiveSavingsOutcome
  );
  if (activeOutcomes.length === 0) return opportunities;
  return opportunities.filter(
    (opportunity) =>
      !activeOutcomes.some((outcome) =>
        doesSavingsOutcomeResolveOpportunity(outcome, opportunity)
      )
  );
}
