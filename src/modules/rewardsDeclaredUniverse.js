function dateKey(value) {
  if (!value) return null;
  const parsed = new Date(value);
  return Number.isFinite(parsed.getTime()) ? parsed.toISOString().slice(0, 10) : null;
}

function exactTime(value) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value)) return null;
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) && new Date(parsed).toISOString() === value ? parsed : null;
}

function closedState(card) {
  const status = String(card?.status || "").trim().toLowerCase();
  const closed = Boolean(card?.isCancelled || card?.cancelledAt || card?.archivedAt
    || card?.isArchived === true
    || ["archived", "cancelled", "canceled", "inactive"].includes(status));
  return { closed, effectiveAt: card?.cancelledAt || card?.archivedAt || null };
}

export function wasRewardsCardOwnedOn(card, transactionDate) {
  const transactionKey = dateKey(transactionDate);
  const ownedSinceKey = dateKey(card?.ownedSince);
  if (!transactionKey || !ownedSinceKey) return true;
  return ownedSinceKey <= transactionKey;
}

export function resolveTransactionTimeRewardsUniverse(cards, transactionDate, resolveCardKey) {
  const transactionKey = dateKey(transactionDate);
  if (!Array.isArray(cards) || !transactionKey || typeof resolveCardKey !== "function") return null;
  const transactionTime = exactTime(transactionDate);
  const resolved = [];
  const ids = new Set();
  const recordKeys = new Set();
  for (const card of cards) {
    const cardId = String(card?.id || "").trim();
    const recordKey = resolveCardKey(card?.name);
    const ownedSinceKey = dateKey(card?.ownedSince);
    if (!cardId || ids.has(cardId) || !recordKey || recordKeys.has(recordKey)
      || !ownedSinceKey || card?.ownedSinceEstimated === true) return null;
    ids.add(cardId);
    recordKeys.add(recordKey);
    if (ownedSinceKey === transactionKey) {
      const ownedTime = exactTime(card?.ownedSince);
      if (transactionTime === null || ownedTime === null) return null;
      if (ownedTime > transactionTime) continue;
    } else if (ownedSinceKey > transactionKey) continue;
    const closure = closedState(card);
    if (closure.closed) {
      const closedKey = dateKey(closure.effectiveAt);
      if (!closedKey) return null;
      if (closedKey === transactionKey) {
        const closeTime = exactTime(closure.effectiveAt);
        if (transactionTime === null || closeTime === null) return null;
        if (closeTime <= transactionTime) continue;
      } else if (closedKey < transactionKey) continue;
    }
    resolved.push(card);
  }
  return resolved;
}
