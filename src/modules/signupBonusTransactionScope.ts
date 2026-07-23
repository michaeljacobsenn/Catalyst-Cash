import type { Card as PortfolioCard } from "../types/index.js";

export interface SignupBonusTransactionSnapshotStatus {
  kind?: unknown;
  completeItemIds?: unknown;
}

function completeTransactionItemIds(
  snapshot: SignupBonusTransactionSnapshotStatus | null | undefined
) {
  return new Set(
    snapshot?.kind === "full" && Array.isArray(snapshot.completeItemIds)
      ? snapshot.completeItemIds.map((itemId) => String(itemId || "").trim()).filter(Boolean)
      : []
  );
}

function transactionItemId(transaction: unknown) {
  const record = transaction && typeof transaction === "object"
    ? transaction as Record<string, unknown>
    : {};
  return String(record.itemId || record.item_id || record._plaidConnectionId || "").trim();
}

export function isSignupBonusTransactionScopeComplete({
  card,
  transactions = [],
  snapshot,
}: {
  card?: PortfolioCard | null;
  transactions?: unknown[];
  snapshot?: SignupBonusTransactionSnapshotStatus | null;
}) {
  if (!card || card._plaidManualFallback === true) return false;
  const completeItemIds = completeTransactionItemIds(snapshot);
  if (completeItemIds.size === 0) return false;
  const connectionId = String(card._plaidConnectionId || "").trim();
  if (connectionId) return completeItemIds.has(connectionId);

  const cardId = String(card.id || "").trim();
  const linkedScopes = new Set(
    transactions
      .filter((transaction) => {
        const record = transaction && typeof transaction === "object"
          ? transaction as Record<string, unknown>
          : {};
        return cardId && String(record.linkedCardId || "").trim() === cardId;
      })
      .map(transactionItemId)
      .filter(Boolean)
  );
  return linkedScopes.size > 0 && [...linkedScopes].every((itemId) => completeItemIds.has(itemId));
}

export function resolveSignupBonusTransactionScopeCompleteness({
  card,
  transactions = [],
  snapshot,
  sourceFresh,
  sourceScopeOverride = false,
}: {
  card?: PortfolioCard | null;
  transactions?: unknown[];
  snapshot?: SignupBonusTransactionSnapshotStatus | null;
  sourceFresh?: boolean;
  sourceScopeOverride?: boolean;
}): boolean | null {
  if (!sourceFresh) return null;
  if (sourceScopeOverride) return card ? true : false;
  return isSignupBonusTransactionScopeComplete({
    card: card || null,
    transactions,
    snapshot: snapshot || null,
  });
}
