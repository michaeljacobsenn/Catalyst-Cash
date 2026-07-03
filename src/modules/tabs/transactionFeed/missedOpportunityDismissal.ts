import type { MissedOpportunitySummary } from "./types.js";

export const MISSED_OPPORTUNITY_DISMISSAL_KEY = "ledger-missed-opportunity-dismissal-v1";
export const MISSED_OPPORTUNITY_REOPEN_VALUE_CENTS = 100;

export interface MissedOpportunityDismissal {
  badTxns: number;
  totalMissedCents: number;
  dismissedAt: string;
}

function normalizeCount(value: unknown) {
  return Math.max(0, Math.round(Number(value) || 0));
}

function missedValueCents(value: unknown) {
  return Math.max(0, Math.round((Number(value) || 0) * 100));
}

export function createMissedOpportunityDismissal(
  summary: MissedOpportunitySummary,
  now = new Date()
): MissedOpportunityDismissal {
  return {
    badTxns: normalizeCount(summary.badTxns),
    totalMissedCents: missedValueCents(summary.totalMissedValue),
    dismissedAt: now.toISOString(),
  };
}

export function shouldShowMissedOpportunity(
  summary: MissedOpportunitySummary,
  dismissal: MissedOpportunityDismissal | null
) {
  const badTxns = normalizeCount(summary.badTxns);
  const totalMissedCents = missedValueCents(summary.totalMissedValue);
  if (badTxns === 0 || totalMissedCents === 0) return false;
  if (!dismissal) return true;
  if (badTxns > dismissal.badTxns) return true;
  return totalMissedCents >= dismissal.totalMissedCents + MISSED_OPPORTUNITY_REOPEN_VALUE_CENTS;
}

function resolveStorage(storage?: Storage | null) {
  if (storage !== undefined) return storage;
  return typeof window === "undefined" ? null : window.localStorage;
}

export function readMissedOpportunityDismissal(storage?: Storage | null): MissedOpportunityDismissal | null {
  try {
    const raw = resolveStorage(storage)?.getItem(MISSED_OPPORTUNITY_DISMISSAL_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<MissedOpportunityDismissal>;
    if (!parsed.dismissedAt) return null;
    return {
      badTxns: normalizeCount(parsed.badTxns),
      totalMissedCents: normalizeCount(parsed.totalMissedCents),
      dismissedAt: String(parsed.dismissedAt),
    };
  } catch {
    return null;
  }
}

export function writeMissedOpportunityDismissal(
  dismissal: MissedOpportunityDismissal,
  storage?: Storage | null
) {
  try {
    resolveStorage(storage)?.setItem(MISSED_OPPORTUNITY_DISMISSAL_KEY, JSON.stringify(dismissal));
  } catch {
    // Dismissal is a convenience; storage failures should not break Ledger.
  }
}
