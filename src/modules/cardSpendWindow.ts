// CARD SPEND WINDOW — per-card spend attribution over a rolling window.
//
// Domain-level rather than chat-level: the weekly audit needs the same rollup to
// judge whether a fee card is actually used, and duplicating the rule would let
// the two surfaces disagree about which cards count as dormant.

import type { Card } from "../types/index.js";
import type { TransactionRecord } from "./tabs/transactionFeed/types";

export function normalizeTransactionDate(value: unknown): string | null {
  const normalized = String(value || "").slice(0, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(normalized) ? normalized : null;
}

/** Whole days from one YYYY-MM-DD date to another; null when either is unparseable. */
export function daysBetween(fromStr: string, toStr: string): number | null {
  const from = new Date(`${String(fromStr).slice(0, 10)}T12:00:00Z`);
  const to = new Date(`${String(toStr).slice(0, 10)}T12:00:00Z`);
  if (!Number.isFinite(from.getTime()) || !Number.isFinite(to.getTime())) return null;
  return Math.round((to.getTime() - from.getTime()) / 86400000);
}

export interface CardSpendRollup {
  spend: number;
  count: number;
  lastUsedDate: string | null;
}

const CARD_SPEND_LOOKBACK_DAYS = 90;
const DEFAULT_MAX_LEDGER_STALENESS_DAYS = 7;

export interface CardSpendWindowOptions {
  /** When the ledger was successfully observed, not merely when a row posted. */
  observedAt?: string | null | undefined;
  /** Connections whose absence of new rows cannot be trusted while disconnected. */
  reconnectConnectionIds?: ReadonlySet<string> | undefined;
  /** Maximum age at which a complete ledger observation can prove zero spend. */
  maxStalenessDays?: number | undefined;
}

/** True when the card has Plaid linkage markers, regardless of connection health. */
export function hasTransactionFeed(card: Card | null | undefined): boolean {
  return Boolean(card?._plaidAccountId || card?._plaidConnectionId);
}

/** True only when the card's feed is linked and not known to need reconnection. */
export function hasCurrentTransactionFeed(
  card: Card | null | undefined,
  reconnectConnectionIds?: ReadonlySet<string>
): boolean {
  if (!hasTransactionFeed(card)) return false;
  const connectionId = card?._plaidConnectionId ? String(card._plaidConnectionId) : "";
  return !connectionId || !reconnectConnectionIds?.has(connectionId);
}

function hasFreshLedgerCoverage(
  observedAt: string | null | undefined,
  todayStr: string,
  maxStalenessDays: number
): boolean {
  const observedDate = normalizeTransactionDate(observedAt);
  if (!observedDate) return false;
  const ageDays = daysBetween(observedDate, todayStr);
  return ageDays != null && ageDays >= 0 && ageDays <= maxStalenessDays;
}

/**
 * Rolls retained transactions up per card. Transactions already carry
 * linkedCardId; without this rollup the ledger only reached the AI as anonymous
 * category totals, so "which cards do I actually use" was unanswerable.
 * Refunds and statement credits are excluded so a big refund cannot read as use.
 *
 * A card is present in the result only when its spend is *knowable*: it has
 * in-window activity, or a recent successful ledger observation covers a healthy
 * feed that would have reported activity. A stale, failed, missing, or reconnecting
 * feed cannot prove zero. Absent means unknown, never "unused" — a manual card the
 * user swipes without importing transactions must not look dormant.
 */
export function summarizeCardSpend(
  transactions: TransactionRecord[] | null | undefined,
  todayStr: string,
  cards: Card[] | null | undefined = [],
  options: CardSpendWindowOptions = {}
): Map<string, CardSpendRollup> {
  const ledger = Array.isArray(transactions) ? transactions : [];
  const rollup = new Map<string, CardSpendRollup>();
  const everAttributed = new Set<string>();
  const configuredMaxStaleness = Number(options.maxStalenessDays);
  const maxStalenessDays =
    Number.isFinite(configuredMaxStaleness) && configuredMaxStaleness >= 0
      ? configuredMaxStaleness
      : DEFAULT_MAX_LEDGER_STALENESS_DAYS;
  const hasFreshCoverage = hasFreshLedgerCoverage(
    options.observedAt,
    todayStr,
    maxStalenessDays
  );

  for (const transaction of ledger) {
    const cardId = transaction?.linkedCardId ? String(transaction.linkedCardId) : "";
    if (!cardId) continue;
    everAttributed.add(cardId);
    const date = normalizeTransactionDate(transaction?.date);
    if (!date) continue;
    const age = daysBetween(date, todayStr);
    if (age == null || age < 0 || age > CARD_SPEND_LOOKBACK_DAYS) continue;
    const current = rollup.get(cardId) || { spend: 0, count: 0, lastUsedDate: null };
    if (!transaction?.isCredit) {
      current.spend += Math.abs(Number(transaction?.amount) || 0);
      current.count += 1;
      if (!current.lastUsedDate || date > current.lastUsedDate) current.lastUsedDate = date;
    }
    rollup.set(cardId, current);
  }

  // Seed explicit zeros only after a fresh successful observation. Row count is
  // not coverage: a valid empty response proves zero for a healthy linked feed,
  // while a stale nonempty cache or failed load proves nothing about dormancy.
  if (hasFreshCoverage) {
    for (const card of Array.isArray(cards) ? cards : []) {
      const cardId = card?.id ? String(card.id) : "";
      if (!cardId || rollup.has(cardId)) continue;
      const connectionId = card?._plaidConnectionId ? String(card._plaidConnectionId) : "";
      if (connectionId && options.reconnectConnectionIds?.has(connectionId)) continue;
      if (hasCurrentTransactionFeed(card, options.reconnectConnectionIds) || everAttributed.has(cardId)) {
        rollup.set(cardId, { spend: 0, count: 0, lastUsedDate: null });
      }
    }
  }

  return rollup;
}
