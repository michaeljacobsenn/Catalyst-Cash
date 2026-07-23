import type { Card } from "../types/index.js";

type CardBalanceEvidence = Pick<Card, "balance" | "balanceObservedAt">;

function observedAtTimestamp(value: Date | string | number) {
  const parsed = value instanceof Date ? new Date(value.getTime()) : new Date(value);
  return Number.isFinite(parsed.getTime()) ? parsed.toISOString() : null;
}

/**
 * Records when a user actually entered or confirmed a manual card balance.
 * Blank or invalid evidence stays explicitly unknown instead of inheriting an
 * older timestamp or being treated as a current zero balance.
 */
export function withManualCardBalanceEvidence<T extends object>(
  card: T,
  balance: Card["balance"],
  observedAt: Date | string | number = new Date()
): T & CardBalanceEvidence {
  const numericBalance = balance === null || balance === undefined || balance === ""
    ? null
    : Number(balance);
  const timestamp = observedAtTimestamp(observedAt);
  if (!Number.isFinite(numericBalance) || !timestamp) {
    return { ...card, balance: Number.isFinite(numericBalance) ? numericBalance : null, balanceObservedAt: null };
  }
  return { ...card, balance: numericBalance, balanceObservedAt: timestamp };
}
