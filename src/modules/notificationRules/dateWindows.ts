import { localIsoDate } from "../dateHelpers.js";

// Date windows for notification scheduling.
//
// Comparisons are anchored at UTC noon so a day boundary cannot shift under a
// timezone offset, while the day a rule reports to the user comes from the local
// calendar. parseIsoDate round-trips through UTC deliberately: a value that does
// not survive the round trip was never a real calendar date.

export function toDateOnly(value: Date) {
  return localIsoDate(value);
}

export function parseIsoDate(value: unknown) {
  const text = String(value || "").trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) return null;
  const date = new Date(`${text}T12:00:00Z`);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === text ? date : null;
}

export function daysBetween(left: Date, right: Date) {
  const start = new Date(Date.UTC(left.getUTCFullYear(), left.getUTCMonth(), left.getUTCDate()));
  const end = new Date(Date.UTC(right.getUTCFullYear(), right.getUTCMonth(), right.getUTCDate()));
  return Math.round((end.getTime() - start.getTime()) / 86400000);
}

export function weekKey(date: Date) {
  const copy = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
  const day = copy.getUTCDay() || 7;
  copy.setUTCDate(copy.getUTCDate() - day + 1);
  return copy.toISOString().slice(0, 10);
}
