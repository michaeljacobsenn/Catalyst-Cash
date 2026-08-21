import type { Renewal } from "../../types/index.js";
import { localIsoDate } from "../dateHelpers.js";
import { addRenewalInterval } from "../renewalSchedule.js";

import { describeFutureMatchingStatus, resolveFutureMatchingRule } from "./futureMatching.js";
import { transactionDate } from "./normalize.js";
import type {
  RenewalLedgerCadencePolicy,
  RenewalLedgerLinkStoreV1,
  RenewalLedgerMatchResult,
} from "./types.js";

const DAY_MS = 24 * 60 * 60 * 1000;
const MAX_CADENCE_STEPS = 4800;

export type ExpectedChargeReviewOutcome = "waived" | "still_expected";

export interface ExpectedChargeReviewCandidate {
  renewalId: string;
  renewalIndex: number;
  renewal: Renewal;
  expectedDate: string;
  daysLate: number;
}

interface ExpectedChargeLedgerState {
  loading: boolean;
  ready: boolean;
  stale: boolean;
  error: unknown;
  coverageComplete: boolean;
}

function isoDate(value: unknown) {
  const normalized = String(value || "").slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(normalized)) return "";
  return Number.isFinite(Date.parse(`${normalized}T12:00:00Z`)) ? normalized : "";
}

function daysBetween(later: string, earlier: string) {
  const laterTime = Date.parse(`${later}T12:00:00Z`);
  const earlierTime = Date.parse(`${earlier}T12:00:00Z`);
  if (!Number.isFinite(laterTime) || !Number.isFinite(earlierTime)) return Number.NaN;
  return Math.round((laterTime - earlierTime) / DAY_MS);
}

function reviewedCalendarDate(value: string) {
  const normalized = String(value || "").trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(normalized)) return isoDate(normalized);
  const parsed = new Date(normalized);
  return Number.isNaN(parsed.getTime()) ? "" : localIsoDate(parsed);
}

function latestExpectedDate(cadence: RenewalLedgerCadencePolicy, today: string) {
  let cursor = isoDate(cadence.anchorDate);
  if (!cursor || cursor > today) return "";
  for (let step = 0; step < MAX_CADENCE_STEPS; step += 1) {
    const next = addRenewalInterval(cursor, cadence.interval, cadence.intervalUnit);
    if (!next || next <= cursor) return "";
    if (next > today) return cursor;
    cursor = next;
  }
  return "";
}

function cadencePeriodForToday(
  store: RenewalLedgerLinkStoreV1,
  renewal: Renewal,
  renewalId: string,
  today: string
) {
  const record = store.byRenewalId[renewalId];
  if (!record) return null;
  if (describeFutureMatchingStatus({ record, renewal, today, storeHealthy: true }).status !== "on") {
    return null;
  }
  const rule = resolveFutureMatchingRule(record, renewal);
  if (!rule || rule.state !== "on") return null;
  const period = rule.periods.find((candidate) =>
    candidate.startDate <= today && (!candidate.endDate || candidate.endDate >= today)
  );
  return period || null;
}

function hasObservedCharge(
  renewalId: string,
  expectedDate: string,
  dayWindow: number,
  matches: RenewalLedgerMatchResult
) {
  return (matches.byRenewalId.get(renewalId) || []).some((match) => {
    if (match.renewalId !== renewalId) return false;
    if (match.state !== "linked" && match.state !== "suggested") return false;
    const transaction = matches.transactionsById.get(match.transactionId);
    const observedDate = transaction ? transactionDate(transaction) : "";
    const distance = Math.abs(daysBetween(observedDate, expectedDate));
    return Number.isFinite(distance) && distance <= Math.max(0, dayWindow);
  });
}

function reviewAlreadyHandled(renewal: Renewal, expectedDate: string, today: string) {
  const review = renewal.expectedChargeReview;
  if (!review || review.expectedDate !== expectedDate) return false;
  if (review.outcome === "waived") return true;
  const reviewedOn = isoDate(review.reviewedOn) || reviewedCalendarDate(review.reviewedAt);
  return review.outcome === "still_expected" && reviewedOn >= today;
}

export function findExpectedChargeReviewCandidates({
  renewals,
  store,
  matches,
  ledgerState,
  storeHealthy,
  today = localIsoDate(),
}: {
  renewals: Renewal[];
  store: RenewalLedgerLinkStoreV1;
  matches: RenewalLedgerMatchResult;
  ledgerState: ExpectedChargeLedgerState;
  storeHealthy: boolean;
  today?: string;
}): ExpectedChargeReviewCandidate[] {
  const todayKey = isoDate(today);
  if (
    !todayKey ||
    !storeHealthy ||
    ledgerState.loading ||
    !ledgerState.ready ||
    ledgerState.stale ||
    Boolean(ledgerState.error) ||
    !ledgerState.coverageComplete
  ) {
    return [];
  }

  const renewalIdCounts = new Map<string, number>();
  for (const renewal of renewals) {
    const renewalId = String(renewal?.id || "").trim();
    if (renewalId) renewalIdCounts.set(renewalId, (renewalIdCounts.get(renewalId) || 0) + 1);
  }

  const candidates: ExpectedChargeReviewCandidate[] = [];
  for (let renewalIndex = 0; renewalIndex < renewals.length; renewalIndex += 1) {
    const renewal = renewals[renewalIndex];
    const renewalId = String(renewal?.id || "").trim();
    if (!renewal || !renewalId || renewalIdCounts.get(renewalId) !== 1) continue;
    const period = cadencePeriodForToday(store, renewal, renewalId, todayKey);
    if (!period) continue;
    const expectedDate = latestExpectedDate(period.basis.cadence, todayKey);
    const daysLate = daysBetween(todayKey, expectedDate);
    if (!expectedDate || daysLate < 1 || daysLate > 3) continue;
    if (expectedDate < period.startDate || (period.endDate && expectedDate > period.endDate)) continue;
    if (period.basis.cadence.expectedEndDate && expectedDate > period.basis.cadence.expectedEndDate) continue;
    if (reviewAlreadyHandled(renewal, expectedDate, todayKey)) continue;
    if (hasObservedCharge(renewalId, expectedDate, period.basis.cadence.dayWindow, matches)) continue;
    candidates.push({ renewalId, renewalIndex, renewal, expectedDate, daysLate });
  }

  return candidates.sort(
    (left, right) =>
      right.daysLate - left.daysLate ||
      left.renewal.name.localeCompare(right.renewal.name)
  );
}

export function applyExpectedChargeReview(
  renewal: Renewal,
  candidate: Pick<ExpectedChargeReviewCandidate, "expectedDate">,
  outcome: ExpectedChargeReviewOutcome,
  reviewedAt = new Date().toISOString()
): Renewal {
  const next: Renewal = {
    ...renewal,
    expectedChargeReview: {
      expectedDate: candidate.expectedDate,
      outcome,
      reviewedAt,
      reviewedOn: reviewedCalendarDate(reviewedAt),
    },
  };
  if (outcome !== "waived") return next;

  const projectedNextDue = addRenewalInterval(
    candidate.expectedDate,
    renewal.interval,
    renewal.intervalUnit
  );
  const currentNextDue = isoDate(renewal.nextDue);
  if (projectedNextDue && (!currentNextDue || currentNextDue <= candidate.expectedDate)) {
    next.nextDue = projectedNextDue;
  }
  return next;
}
