// BRIEF PRIMITIVES — scalar helpers shared by the compact financial brief builders.
//
// Extracted from transport.ts so the card-side summarizers can live in their own
// module without duplicating number, label, and date coercion.

import { getVisibleCardBalance } from "../../portfolio/cardBalances.js";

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

export function cardBalanceValue(card: Card | null | undefined): number {
  return card ? roundMoney(getVisibleCardBalance(card)) : 0;
}

export function cardLimitValue(card: Card | null | undefined): number {
  for (const candidate of [card?._plaidLimit, card?.limit, card?.creditLimit]) {
    const numeric = Number(candidate);
    if (Number.isFinite(numeric) && numeric > 0) return roundMoney(numeric);
  }
  return 0;
}

/**
 * Strips markup and direct identifiers from any label that reaches a prompt. This
 * is the layer that removes email addresses, SSNs, and account numbers; product
 * identity is handled separately by the scrubber.
 */
export function safeContextLabel(value: unknown, fallback = ""): string {
  const sanitized = String(value ?? "")
    .replace(/<[^>]*>/g, "")
    .replace(/\[.*?\]/g, "")
    .replace(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g, "[email]")
    .replace(/\b\d{3}[- ]?\d{2}[- ]?\d{4}\b/g, "[ssn]")
    .replace(/\b(?:\d[ -]?){13,19}\b/g, "[card/account]")
    .replace(/\b\d{9,17}\b/g, "[account]")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 80);
  return sanitized || fallback;
}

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
