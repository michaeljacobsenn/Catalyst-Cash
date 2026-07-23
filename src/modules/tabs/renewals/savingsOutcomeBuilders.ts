import type { Renewal } from "../../../types/index.js";
import type { SubscriptionSavingsOutcome } from "../../subscriptionSavingsOutcomes.js";

import { normalizeIsoDate } from "../../renewalSchedule.js";
import { getStableRenewalSavingsId } from "../../subscriptionSavingsOutcomes.js";
import { amountToCents, annualizeRenewalCents } from "./savingsModel";

function scheduleFields(renewal: Renewal, cycleSavingsCents: number) {
  const nextDue = normalizeIsoDate(renewal.nextDue);
  return {
    cycleSavingsCents,
    ...(nextDue ? { nextDue } : {}),
    interval: Math.max(1, Math.round(Number(renewal.interval) || 1)),
    intervalUnit: String(renewal.intervalUnit || "months").trim().toLowerCase(),
  };
}

export function buildCancelledSavingsOutcome(
  renewal: Renewal,
  ts: number = Date.now()
): SubscriptionSavingsOutcome {
  const cycleSavingsCents = amountToCents(renewal.amount);
  return {
    kind: "cancelled",
    renewalId: getStableRenewalSavingsId(renewal),
    label: renewal.name,
    beforeCents: annualizeRenewalCents(cycleSavingsCents, renewal.interval, renewal.intervalUnit),
    afterCents: 0,
    ts,
    verificationStatus: "action_recorded",
    ...scheduleFields(renewal, cycleSavingsCents),
  };
}

export function buildNegotiatedSavingsOutcome(
  renewal: Renewal,
  nextAmount: number,
  ts: number = Date.now()
): SubscriptionSavingsOutcome | null {
  const beforeCycleCents = amountToCents(renewal.amount);
  const afterCycleCents = amountToCents(nextAmount);
  if (afterCycleCents >= beforeCycleCents) return null;
  return {
    kind: "negotiated",
    renewalId: getStableRenewalSavingsId(renewal),
    label: renewal.name,
    beforeCents: annualizeRenewalCents(beforeCycleCents, renewal.interval, renewal.intervalUnit),
    afterCents: annualizeRenewalCents(afterCycleCents, renewal.interval, renewal.intervalUnit),
    ts,
    verificationStatus: "action_recorded",
    ...scheduleFields(renewal, beforeCycleCents - afterCycleCents),
  };
}
