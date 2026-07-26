// BRIEF PRIMITIVES — scalar helpers shared by the compact financial brief builders.
//
// Extracted from transport.ts so the card-side summarizers can live in their own
// module without duplicating number, label, and date coercion.

import { sanitizeUntrustedFinancialText } from "../../../../shared/untrustedFinancialData.js";
import { getKnownVisibleCardBalance, getVisibleCardBalance } from "../../portfolio/cardBalances.js";

import type { Card } from "../../../types/index.js";

export function toNumber(value: unknown): number | null {
  if (value == null || (typeof value === "string" && value.trim() === "")) return null;
  const numeric = Number(value);
  return Number.isFinite(numeric) ? numeric : null;
}

export function roundMoney(value: unknown): number {
  const numeric = Number(value);
  if (!Number.isFinite(numeric)) return 0;
  return Math.round(numeric * 100) / 100;
}

export function knownCardBalanceValue(
  card: Card | null | undefined,
  reconnectConnectionIds?: ReadonlySet<string>
): number | null {
  if (!card) return null;
  const value = getKnownVisibleCardBalance(card, reconnectConnectionIds);
  return value == null ? null : roundMoney(value);
}

export function cardBalanceValue(
  card: Card | null | undefined,
  reconnectConnectionIds?: ReadonlySet<string>
): number {
  return card ? roundMoney(getVisibleCardBalance(card, reconnectConnectionIds)) : 0;
}

export function knownCardLimitValue(card: Card | null | undefined): number | null {
  for (const candidate of [card?._plaidLimit, card?.limit, card?.creditLimit]) {
    if (candidate == null) continue;
    const numeric = Number(candidate);
    if (Number.isFinite(numeric) && numeric > 0) return roundMoney(numeric);
  }
  return null;
}

export function cardLimitValue(card: Card | null | undefined): number {
  return knownCardLimitValue(card) ?? 0;
}

/**
 * Strips markup and direct identifiers from any label that reaches a prompt. This
 * is the layer that removes email addresses, SSNs, and account numbers; product
 * identity is handled separately by the scrubber.
 */
export function safeContextLabel(value: unknown, fallback = ""): string {
  return sanitizeUntrustedFinancialText(value, { fallback, maxLength: 80 });
}
