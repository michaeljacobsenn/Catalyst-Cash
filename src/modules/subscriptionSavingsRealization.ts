import type { Renewal } from "../types/index.js";

import { normalizeMerchantName } from "../../shared/merchantIdentity.js";
import {
  addRenewalInterval,
  normalizeIsoDate,
  normalizeRenewalIntervalAmount,
  normalizeRenewalIntervalUnit,
} from "./renewalSchedule.js";

export interface SavingsOutcomeLike {
  kind?: string | null;
  beforeCents?: number | null;
  afterCents?: number | null;
  cycleSavingsCents?: number | null;
  nextDue?: string | null;
  interval?: number | null;
  intervalUnit?: string | null;
  ts?: number | string | null;
  endedAt?: number | string | null;
  renewalId?: string | null;
  label?: string | null;
  verificationStatus?: string | null;
}

type DateInput = Date | string | number | null | undefined;

function cleanCents(value: unknown) {
  const cents = Math.round(Number(value) || 0);
  return Number.isFinite(cents) ? Math.max(0, cents) : 0;
}

function dateKey(value: DateInput) {
  if (value instanceof Date) return Number.isFinite(value.getTime()) ? value.toISOString().slice(0, 10) : undefined;
  const direct = normalizeIsoDate(typeof value === "string" ? value : undefined);
  if (direct) return direct;
  const parsed = new Date(value ?? Number.NaN);
  return Number.isFinite(parsed.getTime()) ? parsed.toISOString().slice(0, 10) : undefined;
}

function annualizeCycleCents(cycleCents: number, interval?: number | null, intervalUnit?: string | null) {
  const cents = cleanCents(cycleCents);
  if (cents <= 0) return 0;
  const unit = normalizeRenewalIntervalUnit(intervalUnit || undefined);
  const amount = Math.max(1, normalizeRenewalIntervalAmount(Number(interval) || 1, intervalUnit || undefined));
  if (unit === "one-time") return cents;
  if (unit === "days") return Math.round((cents * 365) / amount);
  if (unit === "weeks") return Math.round((cents * 52) / amount);
  if (unit === "years") return Math.round(cents / amount);
  return Math.round((cents * 12) / amount);
}

function cycleCentsFromAnnual(annualCents: number, interval?: number | null, intervalUnit?: string | null) {
  const cents = cleanCents(annualCents);
  if (cents <= 0) return 0;
  const unit = normalizeRenewalIntervalUnit(intervalUnit || undefined);
  const amount = Math.max(1, normalizeRenewalIntervalAmount(Number(interval) || 1, intervalUnit || undefined));
  if (unit === "one-time") return cents;
  if (unit === "days") return Math.round((cents * amount) / 365);
  if (unit === "weeks") return Math.round((cents * amount) / 52);
  if (unit === "years") return Math.round(cents * amount);
  return Math.round((cents * amount) / 12);
}

export function getProjectedAnnualSubscriptionSavingsCents(outcome: SavingsOutcomeLike) {
  return Math.max(0, cleanCents(outcome.beforeCents) - cleanCents(outcome.afterCents));
}

function isCancelledRenewal(renewal: Renewal) {
  return Boolean(renewal.isCancelled || renewal.status === "cancelled" || renewal.cancelledAt);
}

export function resolveSavingsOutcomeRenewal(
  outcome: SavingsOutcomeLike,
  renewals: Renewal[] = []
): Renewal | null {
  const renewalId = String(outcome.renewalId || "").trim();
  const exact = renewalId
    ? renewals.find((renewal) => String(renewal.id || "").trim() === renewalId)
    : null;
  if (exact) return exact;
  if (renewalId) {
    const contentMatches = renewals.filter((renewal) => {
      const merchant = normalizeMerchantName(renewal.name).replace(/[^a-z0-9]+/g, "-");
      const amountCents = Math.round(Math.max(0, Number(renewal.amount) || 0) * 100);
      const interval = Number(renewal.interval) || 1;
      const intervalUnit = String(renewal.intervalUnit || "months").trim().toLowerCase();
      const contentId = `renewal-${merchant}-${amountCents}-${interval}-${intervalUnit}`.replace(/-+/g, "-");
      return renewalId === contentId || renewalId.startsWith(`${contentId}-`);
    });
    if (contentMatches.length === 1) return contentMatches[0] || null;
  }

  const annualSavingsCents = getProjectedAnnualSubscriptionSavingsCents(outcome);
  const beforeCents = cleanCents(outcome.beforeCents);
  const afterCents = cleanCents(outcome.afterCents);
  const candidates = renewals.filter((renewal) => {
    if (outcome.kind === "cancelled" && !isCancelledRenewal(renewal)) return false;
    const annualRenewalCents = annualizeCycleCents(
      Math.round(Math.max(0, Number(renewal.amount) || 0) * 100),
      renewal.interval,
      renewal.intervalUnit
    );
    return [beforeCents, afterCents, annualSavingsCents].includes(annualRenewalCents);
  });

  const outcomeLabel = normalizeMerchantName(String(outcome.label || ""));
  if (outcomeLabel) {
    const labelMatches = candidates.filter((renewal) => normalizeMerchantName(renewal.name) === outcomeLabel);
    if (labelMatches.length === 1) return labelMatches[0] || null;
  }
  return candidates.length === 1 ? candidates[0] || null : null;
}

// Schedule-derived savings are modeled, not realized: no ledger evidence is
// consulted here to verify that a charge was actually avoided.
export function getModeledSubscriptionSavingsToDateCents(
  outcome: SavingsOutcomeLike,
  {
    renewal = null,
    referenceDate = new Date(),
    periodStart,
  }: {
    renewal?: Renewal | null;
    referenceDate?: DateInput;
    periodStart?: DateInput;
  } = {}
) {
  if (outcome.verificationStatus === "reversed") return 0;
  const annualSavingsCents = getProjectedAnnualSubscriptionSavingsCents(outcome);
  if (annualSavingsCents <= 0) return 0;
  const outcomeStart = dateKey(outcome.ts);
  const referenceKey = dateKey(referenceDate);
  if (!outcomeStart || !referenceKey) return 0;

  const nextDue = dateKey(outcome.nextDue || renewal?.nextDue);
  const interval = Number(outcome.interval) || renewal?.interval || 1;
  const intervalUnit = String(outcome.intervalUnit || renewal?.intervalUnit || "months");
  if (!nextDue) return 0;
  const cycleSavingsCents = cleanCents(outcome.cycleSavingsCents) ||
    cycleCentsFromAnnual(annualSavingsCents, interval, intervalUnit);
  if (cycleSavingsCents <= 0) return 0;

  const endedAt = dateKey(outcome.endedAt);
  const cutoff = endedAt && endedAt < referenceKey ? endedAt : referenceKey;
  const periodStartKey = dateKey(periodStart);
  let cursor: string | undefined = nextDue;
  let modeledToDateCents = 0;

  for (let iteration = 0; cursor && cursor < cutoff && iteration < 2400; iteration += 1) {
    if (cursor > outcomeStart && (!periodStartKey || cursor >= periodStartKey)) {
      modeledToDateCents += cycleSavingsCents;
    }
    const next = addRenewalInterval(cursor, interval, intervalUnit);
    if (!next || next === cursor) break;
    cursor = next;
  }
  return modeledToDateCents;
}

export function sumProjectedAnnualSubscriptionSavingsCents(outcomes: SavingsOutcomeLike[] = []) {
  return outcomes.reduce(
    (sum, outcome) => sum + (
      outcome.endedAt || outcome.verificationStatus === "reversed"
        ? 0
        : getProjectedAnnualSubscriptionSavingsCents(outcome)
    ),
    0
  );
}

export function sumModeledSubscriptionSavingsToDateCents(
  outcomes: SavingsOutcomeLike[] = [],
  {
    renewals = [],
    referenceDate = new Date(),
    periodStart,
  }: {
    renewals?: Renewal[];
    referenceDate?: DateInput;
    periodStart?: DateInput;
  } = {}
) {
  return outcomes.reduce((sum, outcome) => {
    const renewal = resolveSavingsOutcomeRenewal(outcome, renewals);
    return sum + getModeledSubscriptionSavingsToDateCents(outcome, { renewal, referenceDate, periodStart });
  }, 0);
}
