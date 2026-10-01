// Plaid sync freshness timestamps as reported to clients: a stored `last_synced_at` is accepted only
// as a real UTC instant written either the SQL way ("YYYY-MM-DD HH:MM:SS[.mmm]", which D1 stores) or
// as ISO 8601 with an offset, with a valid calendar date and clock time, and returned as ISO; any
// other value is null rather than a guess.
const SQL_UTC_TIMESTAMP_PATTERN = /^(\d{4})-(\d{2})-(\d{2}) (\d{2}):(\d{2}):(\d{2})(?:\.(\d{1,3}))?$/;
const ISO_TIMESTAMP_PATTERN = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.(\d{1,3}))?(?:Z|[+-]\d{2}:\d{2})$/;

function hasValidCalendarDate(match) {
  const year = Number(match?.[1]);
  const month = Number(match?.[2]);
  const day = Number(match?.[3]);
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year
    && date.getUTCMonth() === month - 1
    && date.getUTCDate() === day;
}

function hasValidClockTime(match) {
  const hour = Number(match?.[4]);
  const minute = Number(match?.[5]);
  const second = Number(match?.[6]);
  return hour >= 0 && hour <= 23
    && minute >= 0 && minute <= 59
    && second >= 0 && second <= 59;
}

export function normalizePlaidSyncFreshnessTimestamp(value) {
  if (typeof value !== "string" || value.trim() !== value) return null;
  const sqlMatch = SQL_UTC_TIMESTAMP_PATTERN.exec(value);
  const isoMatch = ISO_TIMESTAMP_PATTERN.exec(value);
  const match = sqlMatch || isoMatch;
  if (!match || !hasValidCalendarDate(match) || !hasValidClockTime(match)) return null;
  const candidate = sqlMatch ? value.replace(" ", "T") + "Z" : value;
  const timestamp = Date.parse(candidate);
  return Number.isFinite(timestamp) ? new Date(timestamp).toISOString() : null;
}
