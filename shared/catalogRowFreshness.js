// Per-row freshness for the daily catalog.
//
// The signed daily catalog carries one ROW_FRESHNESS section that says when each automated row was
// last confirmed against its official page. The Worker checks it before signing and the app reads it
// to decide which rows to show, so one missed day ages rows out individually instead of taking the
// whole catalog down.

const DAY_MS = 24 * 60 * 60 * 1000;
const FUTURE_SKEW_MS = 5 * 60 * 1000;

export const ROW_FRESHNESS_KEY = "ROW_FRESHNESS";
export const ROW_FRESHNESS_TYPE = "catalog-row-freshness";
export const ROW_FRESHNESS_SCHEMA_VERSION = 1;

/** How long a row stays visible after its last successful check. */
export function rowFreshnessWindowDays(section) {
  switch (section) {
    case "PUBLIC_CARD_INCENTIVES":
    case "PUBLIC_WELCOME_BONUSES":
      return 7;
    case "CANCELLATION_LINKS":
    case "REWARDS_CATALOG":
      return 30;
    default:
      return null;
  }
}

/** The sections the daily job maintains, in canonical order. */
export function automatedCatalogSections() {
  return ["CANCELLATION_LINKS", "PUBLIC_CARD_INCENTIVES", "PUBLIC_WELCOME_BONUSES", "REWARDS_CATALOG"];
}

function isPlainObject(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

function canonicalInstant(value) {
  if (typeof value !== "string") return null;
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) && new Date(parsed).toISOString() === value ? parsed : null;
}

function referenceMs(now) {
  return now instanceof Date ? now.getTime() : Number.isFinite(now) ? now : Date.now();
}

/** A section's rows keyed by their stable identity, or null when the section is malformed. */
export function catalogSectionRows(section, payload) {
  if (section === "CANCELLATION_LINKS" || section === "REWARDS_CATALOG") {
    return isPlainObject(payload) ? new Map(Object.entries(payload)) : null;
  }
  if (!Array.isArray(payload)) return null;
  const rows = new Map();
  for (const row of payload) {
    if (!isPlainObject(row) || typeof row.id !== "string" || !row.id || rows.has(row.id)) return null;
    rows.set(row.id, row);
  }
  return rows;
}

/** Structural errors in a ROW_FRESHNESS section, measured against the catalog that carries it. */
export function validateRowFreshness(catalog, options = {}) {
  const freshness = catalog?.[ROW_FRESHNESS_KEY];
  if (!isPlainObject(freshness)
    || Object.keys(freshness).sort().join() !== "rows,schemaVersion,type"
    || freshness.schemaVersion !== ROW_FRESHNESS_SCHEMA_VERSION
    || freshness.type !== ROW_FRESHNESS_TYPE
    || !isPlainObject(freshness.rows)) return ["row_freshness_shape_invalid"];
  const now = referenceMs(options.now);
  const errors = [];
  for (const section of Object.keys(freshness.rows)) {
    const checks = freshness.rows[section];
    const rows = rowFreshnessWindowDays(section) == null ? null : catalogSectionRows(section, catalog[section]);
    if (!rows || !isPlainObject(checks)) {
      errors.push(`row_freshness_section_invalid:${section}`);
      continue;
    }
    for (const [rowId, checkedAt] of Object.entries(checks)) {
      const checked = canonicalInstant(checkedAt);
      if (!rows.has(rowId)) errors.push(`row_freshness_row_unknown:${section}:${rowId}`);
      else if (checked == null) errors.push(`row_freshness_time_invalid:${section}:${rowId}`);
      else if (checked > now + FUTURE_SKEW_MS) errors.push(`row_freshness_time_future:${section}:${rowId}`);
    }
  }
  return errors;
}

/** When this row was last confirmed, as a canonical instant, or null when it never was. */
export function rowCheckedAt(freshness, section, rowId) {
  const checks = freshness?.rows?.[section];
  const value = isPlainObject(checks) && Object.hasOwn(checks, rowId) ? checks[rowId] : null;
  return canonicalInstant(value) == null ? null : value;
}

/** Whether a check is still inside its section's window. A missing check or unknown section is not. */
export function isCheckFresh(section, checkedAt, now) {
  const days = rowFreshnessWindowDays(section);
  const checked = canonicalInstant(checkedAt);
  if (days == null || checked == null) return false;
  const ageMs = referenceMs(now) - checked;
  return ageMs >= -FUTURE_SKEW_MS && ageMs <= days * DAY_MS;
}

/** The instant after which nothing in the catalog is inside its window, or null when nothing is. */
export function catalogFreshUntil(catalog) {
  const ends = automatedCatalogSections()
    .map((section) => sectionFreshUntil(catalog?.[ROW_FRESHNESS_KEY], section)).filter(Boolean).sort();
  return ends.at(-1) ?? null;
}

/** The instant after which every row in the section is out of its window, or null when it has none. */
export function sectionFreshUntil(freshness, section) {
  const days = rowFreshnessWindowDays(section);
  const checks = freshness?.rows?.[section];
  if (days == null || !isPlainObject(checks)) return null;
  const newest = Math.max(...Object.values(checks).map((value) => canonicalInstant(value) ?? -Infinity));
  return Number.isFinite(newest) ? new Date(newest + days * DAY_MS).toISOString() : null;
}
