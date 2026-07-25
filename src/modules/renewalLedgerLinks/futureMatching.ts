import type { Renewal } from "../../types/index.js";

import type {
  FutureMatchingBasis,
  FutureMatchingPeriod,
  FutureMatchingPeriodClosedBy,
  FutureMatchingPeriodOpenedBy,
  FutureMatchingRule,
  RenewalLedgerCadencePolicy,
  RenewalLedgerLinkRecord,
} from "./types.js";

const DAY_MS = 24 * 60 * 60 * 1000;
const LEGACY_PERIOD_START = "1970-01-01";

export function cadenceDays(cadence: RenewalLedgerCadencePolicy) {
  const interval = Math.max(1, cadence.interval);
  const unit = cadence.intervalUnit.toLowerCase();
  if (unit.startsWith("day")) return interval;
  if (unit.startsWith("week")) return interval * 7;
  if (unit.startsWith("year")) return interval * 365;
  return interval * 30.4375;
}

function dayDistance(left: string, right: string) {
  const a = Date.parse(`${left}T12:00:00Z`);
  const b = Date.parse(`${right}T12:00:00Z`);
  return Number.isFinite(a) && Number.isFinite(b) ? Math.abs(Math.round((a - b) / DAY_MS)) : Infinity;
}

export function cadencePolicyMatches(cadence: RenewalLedgerCadencePolicy, date: string) {
  if (cadence.expectedEndDate && date > cadence.expectedEndDate) return false;
  const anchor = cadence.anchorDate;
  if (!anchor) return true;
  const distance = dayDistance(anchor, date);
  if (!Number.isFinite(distance)) return false;
  const cycle = cadenceDays(cadence);
  const remainder = distance % cycle;
  return Math.min(remainder, cycle - remainder) <= cadence.dayWindow;
}

export function dayBefore(isoDate: string) {
  const parsed = Date.parse(`${isoDate}T12:00:00Z`);
  if (!Number.isFinite(parsed)) return "";
  return new Date(parsed - DAY_MS).toISOString().slice(0, 10);
}

export function renewalPaymentSourceId(renewal: Renewal | undefined | null) {
  return String(renewal?.chargedToId || renewal?.linkedCardId || "").trim();
}

function normalizedIntervalUnit(value: unknown) {
  return String(value || "").trim().toLowerCase();
}

export function renewalAllowsFutureMatching(renewal: Renewal | undefined | null) {
  if (!renewal) return false;
  if (renewal.isCancelled || renewal.status === "cancelled") return false;
  if (renewal.status === "paused" || renewal.status === "skipped") return false;
  if (renewal.archivedAt || renewal.isExpired) return false;
  const interval = Number(renewal.interval);
  const unit = normalizedIntervalUnit(renewal.intervalUnit).replace(/[\s_-]+/g, "");
  return Number.isFinite(interval) && interval > 0 && !unit.startsWith("onetime");
}

function inactiveRenewalDate(renewal: Renewal | undefined | null) {
  if (!renewal) return "";
  const raw = renewal.isCancelled || renewal.status === "cancelled"
    ? renewal.cancelledAt
    : renewal.status === "paused"
      ? renewal.pausedAt
      : renewal.status === "skipped"
        ? renewal.skippedAt || renewal.skipDate
        : renewal.archivedAt;
  const date = String(raw || "").slice(0, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(date) && Number.isFinite(Date.parse(`${date}T12:00:00Z`))
    ? date
    : "";
}

function inactiveRenewalBlocksCandidate(
  renewal: Renewal | undefined | null,
  candidateDate: string
) {
  if (renewalAllowsFutureMatching(renewal)) return false;
  const inactiveFrom = inactiveRenewalDate(renewal);
  return !inactiveFrom || candidateDate >= inactiveFrom;
}

function normalizedPriceHistory(renewal: Renewal | undefined | null) {
  return (Array.isArray(renewal?.priceHistory) ? renewal.priceHistory : [])
    .map((point) => ({
      effectiveAt: String(point?.effectiveAt || "").slice(0, 10),
      amountCents: Math.round(Number(point?.amount) * 100),
    }))
    .filter((point) =>
      /^\d{4}-\d{2}-\d{2}$/.test(point.effectiveAt) &&
      Number.isFinite(Date.parse(`${point.effectiveAt}T12:00:00Z`)) &&
      Number.isFinite(point.amountCents) &&
      point.amountCents >= 0
    )
    .sort((left, right) => left.effectiveAt.localeCompare(right.effectiveAt));
}

export function renewalExpectedAmountCentsAt(
  renewal: Renewal | undefined | null,
  date: string,
  fallbackCents: number
) {
  const fallback = Math.max(0, Math.round(Number(fallbackCents) || 0));
  const history = normalizedPriceHistory(renewal);
  const historical = [...history].reverse().find((point) => point.effectiveAt <= date);
  if (historical) return historical.amountCents;
  if (history.length > 0) return fallback;
  const current = Math.round(Number(renewal?.amount) * 100);
  return Number.isFinite(current) && current >= 0 ? current : fallback;
}

function futureMatchingBasisNeedsReview(
  basis: FutureMatchingBasis,
  renewal: Renewal | undefined | null
) {
  if (!basis.paymentSourceId) return true;
  if (basis.merchantKeys.length === 0 && basis.merchantEntityIds.length === 0) return true;
  const currentSource = renewalPaymentSourceId(renewal);
  if (currentSource && currentSource !== basis.paymentSourceId) return true;
  if (!renewal) return true;
  const interval = Math.max(1, Math.round(Number(renewal.interval) || 1));
  if (interval !== basis.cadence.interval) return true;
  if (normalizedIntervalUnit(renewal.intervalUnit) !== normalizedIntervalUnit(basis.cadence.intervalUnit)) return true;
  const nextDue = String(renewal.nextDue || "").slice(0, 10);
  if (nextDue && !cadencePolicyMatches(basis.cadence, nextDue)) return true;
  return basis.amountPolicy.expectedCycleCents <= 0 || basis.amountPolicy.toleranceCents <= 0;
}

export function futureMatchingRuleNeedsReview(
  record: RenewalLedgerLinkRecord,
  renewal: Renewal | undefined | null
) {
  const rule = resolveFutureMatchingRule(record, renewal);
  if (!rule || rule.state !== "on" || futureMatchingTimelineCorrupt(rule)) return false;
  const openPeriod = rule.periods.find((period) => !period.endDate);
  return Boolean(openPeriod && futureMatchingBasisNeedsReview(openPeriod.basis, renewal));
}

export function buildFutureMatchingBasis(
  record: Pick<RenewalLedgerLinkRecord, "merchantKeys" | "merchantEntityIds" | "cadence" | "amountPolicy">,
  renewal: Renewal | undefined | null,
  evidenceSourceId = ""
): FutureMatchingBasis {
  return {
    paymentSourceId: renewalPaymentSourceId(renewal) || String(evidenceSourceId || "").trim(),
    merchantKeys: [...record.merchantKeys],
    merchantEntityIds: [...record.merchantEntityIds],
    cadence: { ...record.cadence },
    amountPolicy: { ...record.amountPolicy },
  };
}

export function resolveFutureMatchingRule(
  record: RenewalLedgerLinkRecord,
  renewal: Renewal | undefined | null
): FutureMatchingRule | null {
  if (record.futureMatching) return record.futureMatching;
  if (record.mode !== "confirmed_series" || !record.futureMatchingApproved) return null;
  return {
    state: "on",
    periods: [{
      startDate: LEGACY_PERIOD_START,
      basis: buildFutureMatchingBasis(record, renewal),
      openedBy: "legacy_migration",
      updatedAt: record.updatedAt,
    }],
  };
}

export function futureMatchingTimelineCorrupt(rule: FutureMatchingRule) {
  const periods = [...rule.periods].sort((left, right) => left.startDate.localeCompare(right.startDate));
  for (let index = 0; index < periods.length; index += 1) {
    const period = periods[index];
    if (!period) return true;
    if (!period.startDate) return true;
    if (period.endDate && period.endDate < period.startDate) return true;
    if (!period.endDate && index < periods.length - 1) return true;
    const next = periods[index + 1];
    if (next && period.endDate && next.startDate <= period.endDate) return true;
  }
  return false;
}

function periodCovering(rule: FutureMatchingRule, date: string): FutureMatchingPeriod | null {
  for (const period of rule.periods) {
    if (date < period.startDate) continue;
    if (period.endDate && date > period.endDate) continue;
    return period;
  }
  return null;
}

export type FutureMatchingDenial =
  | "no_rule"
  | "user_disabled"
  | "corrupt_timeline"
  | "not_in_period"
  | "inactive_expense"
  | "rule_needs_review"
  | "missing_payment_source"
  | "payment_source_changed"
  | "merchant_mismatch"
  | "cadence_mismatch"
  | "amount_outlier";

export interface FutureMatchingEvaluation {
  allowed: boolean;
  reason: "approved" | FutureMatchingDenial;
  period: FutureMatchingPeriod | null;
}

export interface FutureMatchingCandidate {
  date: string;
  amountCents: number;
  merchantKey: string;
  merchantEntityId: string;
  paymentSourceId: string;
}

function denial(reason: FutureMatchingDenial, period: FutureMatchingPeriod | null = null): FutureMatchingEvaluation {
  return { allowed: false, reason, period };
}

export function evaluateFutureMatching({
  record,
  renewal,
  candidate,
}: {
  record: RenewalLedgerLinkRecord;
  renewal: Renewal | undefined | null;
  candidate: FutureMatchingCandidate;
}): FutureMatchingEvaluation {
  if (record.mode !== "confirmed_series") return denial("no_rule");
  const rule = resolveFutureMatchingRule(record, renewal);
  if (!rule) return denial("no_rule");
  if (futureMatchingTimelineCorrupt(rule)) return denial("corrupt_timeline");
  const period = periodCovering(rule, candidate.date);
  if (!period) return denial(rule.state === "on" ? "not_in_period" : "user_disabled");
  // Disabling tracking is non-retroactive: dates inside properly closed
  // periods keep their approval, but an open period only grants matching
  // while the rule is still on.
  if (!period.endDate && rule.state !== "on") return denial("user_disabled", period);
  if (!period.endDate && inactiveRenewalBlocksCandidate(renewal, candidate.date)) {
    return denial("inactive_expense", period);
  }
  if (!period.endDate && futureMatchingBasisNeedsReview(period.basis, renewal)) {
    return denial("rule_needs_review", period);
  }
  const basis = period.basis;
  const merchantMatches =
    (candidate.merchantKey && basis.merchantKeys.includes(candidate.merchantKey)) ||
    (candidate.merchantEntityId && basis.merchantEntityIds.includes(candidate.merchantEntityId));
  if (!merchantMatches) return denial("merchant_mismatch", period);
  // Source identity is symmetric: a basis that pinned a source requires that
  // exact source, and a charge that carries one cannot match a basis reviewed
  // without any. Only when no source identity existed on either side does the
  // reviewed merchant/cadence/amount basis stand alone.
  if (basis.paymentSourceId || candidate.paymentSourceId) {
    if (!basis.paymentSourceId || !candidate.paymentSourceId) return denial("missing_payment_source", period);
    if (basis.paymentSourceId !== candidate.paymentSourceId) return denial("payment_source_changed", period);
  }
  if (!cadencePolicyMatches(basis.cadence, candidate.date)) return denial("cadence_mismatch", period);
  const expectedAtDate = renewalExpectedAmountCentsAt(
    renewal,
    candidate.date,
    basis.amountPolicy.expectedCycleCents
  );
  const amountDeltas = normalizedPriceHistory(renewal).length > 0
    ? [Math.abs(candidate.amountCents - expectedAtDate)]
    : [
        Math.abs(candidate.amountCents - basis.amountPolicy.expectedCycleCents),
        Math.abs(candidate.amountCents - expectedAtDate),
      ];
  const reviewedAmountTolerance = basis.amountPolicy.behavior === "variable"
    ? Math.max(500, Math.round(Math.max(1, expectedAtDate) * 0.5))
    : Math.max(200, Math.round(Math.max(1, expectedAtDate) * 0.15));
  if (Math.min(...amountDeltas) > reviewedAmountTolerance) {
    return denial("amount_outlier", period);
  }
  return { allowed: true, reason: "approved", period };
}

export type FutureMatchingStatus = "on" | "off" | "paused" | "review" | "scheduled" | "unavailable" | "none";

export function describeFutureMatchingStatus({
  record,
  renewal,
  today,
  storeHealthy = true,
}: {
  record: RenewalLedgerLinkRecord | undefined | null;
  renewal: Renewal | undefined | null;
  today: string;
  storeHealthy?: boolean;
}): { status: FutureMatchingStatus; scheduledStartDate?: string } {
  if (!storeHealthy) return { status: "unavailable" };
  if (!record || record.mode !== "confirmed_series") return { status: "none" };
  const rule = resolveFutureMatchingRule(record, renewal);
  if (!rule) return { status: record.futureMatching ? "off" : "none" };
  if (rule.state !== "on") return { status: "off" };
  if (futureMatchingTimelineCorrupt(rule)) return { status: "unavailable" };
  if (!renewalAllowsFutureMatching(renewal)) return { status: "paused" };
  const currentPeriod = periodCovering(rule, today);
  if (currentPeriod) {
    if (!currentPeriod.endDate && futureMatchingBasisNeedsReview(currentPeriod.basis, renewal)) {
      return { status: "review" };
    }
    return { status: "on" };
  }
  const upcoming = rule.periods
    .filter((period) => period.startDate > today)
    .sort((left, right) => left.startDate.localeCompare(right.startDate))[0];
  if (upcoming) return { status: "scheduled", scheduledStartDate: upcoming.startDate };
  return { status: "paused" };
}

export function withFutureMatchingApproved(
  record: RenewalLedgerLinkRecord,
  {
    renewal,
    startDate,
    openedBy = "user_approval",
    now,
    evidenceSourceId = "",
    basis,
  }: {
    renewal: Renewal | undefined | null;
    startDate: string;
    openedBy?: FutureMatchingPeriodOpenedBy;
    now: string;
    evidenceSourceId?: string;
    basis?: FutureMatchingBasis;
  }
): RenewalLedgerLinkRecord {
  // A legacy boolean approval covered all history; superseding it must not
  // silently un-confirm charges it was auto-linking, so it materializes as an
  // explicit all-history period before the new reviewed period closes it.
  const rule = record.futureMatching || (
    record.mode === "confirmed_series" && record.futureMatchingApproved
      ? {
          state: "on" as const,
          periods: [{
            startDate: LEGACY_PERIOD_START,
            basis: buildFutureMatchingBasis(record, renewal, evidenceSourceId),
            openedBy: "legacy_migration" as const,
            updatedAt: now,
          }],
        }
      : { state: "on" as const, periods: [] }
  );
  const periods: FutureMatchingPeriod[] = [];
  for (const period of rule.periods) {
    if (period.endDate) {
      if (period.endDate < startDate) periods.push(period);
      else if (period.startDate < startDate) periods.push({ ...period, endDate: dayBefore(startDate), updatedAt: now });
      continue;
    }
    if (period.startDate >= startDate) continue;
    periods.push({ ...period, endDate: dayBefore(startDate), closedBy: "superseded", updatedAt: now });
  }
  periods.push({
    startDate,
    basis: basis ? {
      ...basis,
      merchantKeys: [...basis.merchantKeys],
      merchantEntityIds: [...basis.merchantEntityIds],
      cadence: { ...basis.cadence },
      amountPolicy: { ...basis.amountPolicy },
    } : buildFutureMatchingBasis(record, renewal, evidenceSourceId),
    openedBy,
    updatedAt: now,
  });
  return {
    ...record,
    mode: "confirmed_series",
    futureMatchingApproved: true,
    futureMatching: { state: "on", periods },
    updatedAt: now,
  };
}

export function withFutureMatchingClosed(
  record: RenewalLedgerLinkRecord,
  {
    renewal,
    endDate,
    closedBy,
    now,
  }: {
    renewal: Renewal | undefined | null;
    endDate: string;
    closedBy: FutureMatchingPeriodClosedBy;
    now: string;
  }
): RenewalLedgerLinkRecord {
  const rule = resolveFutureMatchingRule(record, renewal);
  if (!rule) {
    if (closedBy !== "user_disabled") return record;
    return {
      ...record,
      futureMatchingApproved: false,
      futureMatching: { state: "off", userDisabledAt: now, periods: record.futureMatching?.periods || [] },
      updatedAt: now,
    };
  }
  const periods = rule.periods.flatMap((period) => {
    if (period.endDate) return [period];
    if (endDate < period.startDate) return [];
    return [{ ...period, endDate, closedBy, updatedAt: now }];
  });
  const state = closedBy === "user_disabled" ? "off" as const : rule.state;
  return {
    ...record,
    futureMatchingApproved: false,
    futureMatching: {
      state,
      ...(closedBy === "user_disabled" ? { userDisabledAt: now } : rule.userDisabledAt ? { userDisabledAt: rule.userDisabledAt } : {}),
      periods,
    },
    updatedAt: now,
  };
}

export function hasOpenFutureMatchingPeriod(record: RenewalLedgerLinkRecord) {
  const rule = record.futureMatching;
  return Boolean(rule && rule.state === "on" && rule.periods.some((period) => !period.endDate));
}
