// DATE HELPERS — Shared ISO week utilities
// Extracted from AuditContext to eliminate duplication and enable testing.

const ISO_DATE_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;
const DAY_MS = 86_400_000;

function getCalendarParts(value) {
  if (value == null || value === "") return null;
  if (value instanceof Date) {
    if (!Number.isFinite(value.getTime())) return null;
    return { year: value.getFullYear(), month: value.getMonth() + 1, day: value.getDate() };
  }

  const text = String(value).trim();
  const dateOnly = text.match(ISO_DATE_PATTERN);
  if (dateOnly) {
    const year = Number(dateOnly[1]);
    const month = Number(dateOnly[2]);
    const day = Number(dateOnly[3]);
    const validation = new Date(Date.UTC(year, month - 1, day));
    if (
      validation.getUTCFullYear() !== year ||
      validation.getUTCMonth() !== month - 1 ||
      validation.getUTCDate() !== day
    ) return null;
    return { year, month, day };
  }

  const parsed = new Date(text);
  if (!Number.isFinite(parsed.getTime())) return null;
  return { year: parsed.getFullYear(), month: parsed.getMonth() + 1, day: parsed.getDate() };
}

function getIsoWeekParts(value) {
  const parts = getCalendarParts(value);
  if (!parts) return null;

  const thursday = new Date(Date.UTC(parts.year, parts.month - 1, parts.day));
  const weekday = thursday.getUTCDay() || 7;
  thursday.setUTCDate(thursday.getUTCDate() + 4 - weekday);
  const isoYear = thursday.getUTCFullYear();
  const yearStart = new Date(Date.UTC(isoYear, 0, 1));
  const week = Math.ceil(((thursday.getTime() - yearStart.getTime()) / DAY_MS + 1) / 7);
  return { isoYear, week };
}

function getIsoWeekStart(value) {
  const parts = getCalendarParts(value);
  if (!parts) return null;
  const monday = new Date(Date.UTC(parts.year, parts.month - 1, parts.day));
  const weekday = monday.getUTCDay() || 7;
  monday.setUTCDate(monday.getUTCDate() + 1 - weekday);
  return monday.getTime();
}

/**
 * Get the ISO week number for a given date.
 * @param {string|Date} d - Date string or Date object
 * @returns {number} ISO week number (1-53), or NaN for invalid input
 */
export function getISOWeekNum(d) {
  return getIsoWeekParts(d)?.week ?? Number.NaN;
}

/**
 * Get the ISO week string for a given date (e.g. "2026-W10").
 * @param {string|Date} value - Calendar date
 * @returns {string|null} ISO week string or null for invalid input
 */
export function getISOWeek(value) {
  const parts = getIsoWeekParts(value);
  if (!parts) return null;
  return `${parts.isoYear}-W${parts.week.toString().padStart(2, "0")}`;
}

/**
 * Compute the audit streak from history.
 * Returns the number of consecutive ISO weeks with at least one audit.
 * @param {Array} history - Array of audit objects with .date and .isTest
 * @returns {number} Consecutive week streak count
 */
export function computeStreak(history) {
  const weekStarts = [...new Set(
    (history || [])
      .filter((audit) => !audit?.isTest && audit?.date)
      .map((audit) => getIsoWeekStart(audit.date))
      .filter(Number.isFinite)
  )].sort((left, right) => right - left);

  if (!weekStarts.length) return 0;

  let streak = 1;
  for (let index = 1; index < weekStarts.length; index += 1) {
    if (weekStarts[index - 1] - weekStarts[index] !== 7 * DAY_MS) break;
    streak += 1;
  }
  return streak;
}

/**
 * Format a date as its LOCAL calendar day (YYYY-MM-DD).
 * new Date().toISOString() yields the UTC day, which for US users is
 * tomorrow every evening after UTC midnight - anything representing
 * "today" in the UI must use the local day.
 * @param {Date} [date] - Date to format. Defaults to now.
 * @returns {string} Local calendar date as YYYY-MM-DD
 */
export function localIsoDate(date = new Date()) {
  const pad = (n) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}
