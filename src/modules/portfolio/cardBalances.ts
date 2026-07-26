// Shared Plaid-aware card balance semantics. Every surface that shows a card
// total (Portfolio, Finances at a Glance, …) must sum the same per-card figure
// or the app quotes two different debts for the same profile.

export type BalanceCarrier = {
  balance?: number | string | null;
  _plaidBalance?: number | null;
  _plaidManualFallback?: boolean;
  _plaidConnectionId?: string | null;
};

/**
 * The balance a card surface should display: the live Plaid balance when the
 * card is link-managed, the manual balance when the card is manual, opted back
 * to manual, or its connection needs reconnecting (stale Plaid data).
 */
export function getKnownVisibleCardBalance(
  card: BalanceCarrier,
  reconnectConnectionIds?: ReadonlySet<string>,
): number | null {
  const needsReconnect = !!(
    card._plaidConnectionId && reconnectConnectionIds?.has(card._plaidConnectionId)
  );
  const usesManualFallback = !!card._plaidManualFallback || needsReconnect;
  const rawBalance = !usesManualFallback && card._plaidBalance != null
    ? card._plaidBalance
    : card.balance;
  if (rawBalance == null || (typeof rawBalance === "string" && rawBalance.trim() === "")) {
    return null;
  }
  const parsed = Number(rawBalance);
  return Number.isFinite(parsed) ? parsed : null;
}

export function getVisibleCardBalance(
  card: BalanceCarrier,
  reconnectConnectionIds?: ReadonlySet<string>,
): number {
  return getKnownVisibleCardBalance(card, reconnectConnectionIds) ?? 0;
}

export function sumVisibleCardBalances(
  cards: BalanceCarrier[],
  reconnectConnectionIds?: ReadonlySet<string>,
): number {
  return (cards || []).reduce(
    (sum, card) => sum + getVisibleCardBalance(card, reconnectConnectionIds),
    0,
  );
}
