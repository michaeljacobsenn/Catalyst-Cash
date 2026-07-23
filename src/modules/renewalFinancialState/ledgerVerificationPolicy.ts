export const RENEWAL_LEDGER_OBSERVATION_MAX_AGE_MS = 36 * 60 * 60 * 1000;
export const RENEWAL_LEDGER_FUTURE_SKEW_MS = 5 * 60 * 1000;
export const RENEWAL_CANCELLATION_EARLY_WINDOW_DAYS = 3;
export const RENEWAL_CANCELLATION_LATE_WINDOW_DAYS = 7;
export const MAX_RENEWAL_LEDGER_VERIFIED_CENTS = 100_000_000_000;

function dateAtNoonUtc(value: string) {
  return Date.parse(`${value}T12:00:00.000Z`);
}

export function addUtcDays(value: string, days: number) {
  const parsed = dateAtNoonUtc(value);
  if (!Number.isFinite(parsed)) return "";
  const next = new Date(parsed);
  next.setUTCDate(next.getUTCDate() + days);
  return next.toISOString().slice(0, 10);
}

export function buildCancellationAbsenceWindow(nextDue: string) {
  const dueDate = String(nextDue || "").slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dueDate) || !Number.isFinite(dateAtNoonUtc(dueDate))) return null;
  const start = addUtcDays(dueDate, -RENEWAL_CANCELLATION_EARLY_WINDOW_DAYS);
  const end = addUtcDays(dueDate, RENEWAL_CANCELLATION_LATE_WINDOW_DAYS);
  return start && end ? { start, end } : null;
}

export function isFreshLedgerObservation(value: unknown, nowMs = Date.now()) {
  const parsed = Date.parse(String(value || ""));
  return Number.isFinite(parsed) &&
    parsed <= nowMs + RENEWAL_LEDGER_FUTURE_SKEW_MS &&
    parsed >= nowMs - RENEWAL_LEDGER_OBSERVATION_MAX_AGE_MS;
}
