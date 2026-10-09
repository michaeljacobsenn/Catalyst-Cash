import type { Card as PortfolioCard } from "../../../types/index.js";

// Reward caps reset on a calendar the card defines, not the viewer's clock. Every
// boundary here is computed in UTC so a device timezone cannot move a transaction
// into or out of a capped period, and a statement close day is clamped to 28 so a
// short month cannot skip a cycle.

export function padDay(value: number) {
  return String(value).padStart(2, "0");
}

export function utcDateKey(value: Date) {
  return `${value.getUTCFullYear()}-${padDay(value.getUTCMonth() + 1)}-${padDay(value.getUTCDate())}`;
}

export function getStatementCycleStart(card: PortfolioCard, referenceDate = new Date()) {
  const closeDay = Number(card?.statementCloseDay);
  if (!Number.isFinite(closeDay) || closeDay <= 0) return null;

  const year = referenceDate.getUTCFullYear();
  const month = referenceDate.getUTCMonth();
  const safeCloseDay = Math.min(closeDay, 28);
  const closeMonth = referenceDate.getUTCDate() > closeDay ? month : month - 1;
  const effectiveClose = new Date(Date.UTC(year, closeMonth, safeCloseDay, 12, 0, 0));
  effectiveClose.setUTCDate(effectiveClose.getUTCDate() + 1);
  return utcDateKey(effectiveClose);
}

export function getPeriodStart(period: string | null | undefined, card: PortfolioCard, referenceDate = new Date()) {
  if (period === "year") {
    return `${referenceDate.getUTCFullYear()}-01-01`;
  }
  if (period === "quarter") {
    const quarterMonth = Math.floor(referenceDate.getUTCMonth() / 3) * 3;
    return `${referenceDate.getUTCFullYear()}-${padDay(quarterMonth + 1)}-01`;
  }
  if (period === "month") {
    return `${referenceDate.getUTCFullYear()}-${padDay(referenceDate.getUTCMonth() + 1)}-01`;
  }
  return getStatementCycleStart(card, referenceDate);
}
