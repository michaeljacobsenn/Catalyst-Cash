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
export function getVisibleCardBalance(
  card: BalanceCarrier,
  reconnectConnectionIds?: ReadonlySet<string>,
): number {
  const needsReconnect = !!(
    card._plaidConnectionId && reconnectConnectionIds?.has(card._plaidConnectionId)
  );
  const usesManualFallback = !!card._plaidManualFallback || needsReconnect;
  if (!usesManualFallback && card._plaidBalance != null) {
    return Number(card._plaidBalance) || 0;
  }
  const manual = typeof card.balance === "string" ? parseFloat(card.balance) : card.balance ?? 0;
  return Number.isFinite(Number(manual)) ? Number(manual) || 0 : 0;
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
