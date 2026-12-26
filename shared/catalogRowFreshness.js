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

/** The longest any row in the section may stay visible after its last successful check. */
export function rowFreshnessWindowDays(section) {
  switch (section) {
    case "PUBLIC_CARD_INCENTIVES":
    case "PUBLIC_WELCOME_BONUSES":
      return 7;
    case "CANCELLATION_LINKS":
    case "REWARDS_CATALOG":
      return 30;
    case "VALUATIONS":
      return 90;
    default:
      return null;
  }
}

/**
 * The longest a section nobody checks row by row may be shown, always as unchecked reference material.
 * These carry no checked dates; the signed catalog can only shorten the limit or switch them off.
 */
export function referenceSectionMaxDays(section) {
  switch (section) {
    case "LOYALTY_PROGRAMS":
    case "NEGOTIATION_TEMPLATES":
      return 365;
    case "PUBLIC_OFFERS":
      return 180;
    default:
      return null;
  }
}

function sectionMaxDays(section) {
  return rowFreshnessWindowDays(section) ?? referenceSectionMaxDays(section);
}

/**
 * The window in force. The signed catalog may shorten a section's window, and 0 switches the section
 * off, but it can never go past the maximum above. Anything unreadable switches the section off.
 */
export function servedWindowDays(freshness, section) {
  const maximum = sectionMaxDays(section);
  if (maximum == null) return null;
  const served = freshness?.windows;
  if (served === undefined) return maximum;
  if (!isPlainObject(served)) return 0;
  if (!Object.hasOwn(served, section)) return maximum;
  return Number.isInteger(served[section]) && served[section] >= 0 ? Math.min(served[section], maximum) : 0;
}

/** The sections the daily job maintains, in canonical order. */
export function automatedCatalogSections() {
  return ["CANCELLATION_LINKS", "PUBLIC_CARD_INCENTIVES", "PUBLIC_WELCOME_BONUSES", "REWARDS_CATALOG"];
}

/** Every section whose window or switch the signed catalog can set, with the window in force. */
export function servedWindows(freshness) {
  return Object.fromEntries([...automatedCatalogSections(), "VALUATIONS",
    "LOYALTY_PROGRAMS", "NEGOTIATION_TEMPLATES", "PUBLIC_OFFERS"]
    .map((section) => [section, servedWindowDays(freshness, section)]));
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
  if (section === "CANCELLATION_LINKS" || section === "REWARDS_CATALOG" || section === "VALUATIONS") {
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

/**
 * Structural errors in a ROW_FRESHNESS section, measured against the catalog that carries it.
 *
 * `strict` is for publishing: nothing unknown may be signed. The app reads without it, so a later
 * catalog can carry new settings or sections without an older app refusing the whole catalog.
 */
export function validateRowFreshness(catalog, options = {}) {
  const freshness = catalog?.[ROW_FRESHNESS_KEY];
  if (!isPlainObject(freshness)
    || freshness.schemaVersion !== ROW_FRESHNESS_SCHEMA_VERSION
    || freshness.type !== ROW_FRESHNESS_TYPE
    || !isPlainObject(freshness.rows)) return ["row_freshness_shape_invalid"];
  const now = referenceMs(options.now);
  const errors = [];
  if (options.strict) {
    for (const key of Object.keys(freshness)) {
      if (!["rows", "schemaVersion", "type", "windows"].includes(key)) errors.push(`row_freshness_field_unknown:${key}`);
    }
    const windows = freshness.windows ?? {};
    if (!isPlainObject(windows)) errors.push("row_freshness_windows_invalid");
    else for (const [section, days] of Object.entries(windows)) {
      const maximum = sectionMaxDays(section);
      if (maximum == null || !Number.isInteger(days) || days < 0 || days > maximum) {
        errors.push(`row_freshness_window_invalid:${section}`);
      }
    }
  }
  for (const section of Object.keys(freshness.rows)) {
    if (!options.strict && rowFreshnessWindowDays(section) == null) continue;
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

/**
 * Whether a check is still inside its section's window. A missing check or unknown section is not.
 * `servedDays` is the signed catalog's window, when the caller has one.
 */
export function isCheckFresh(section, checkedAt, now, servedDays) {
  const maximum = rowFreshnessWindowDays(section);
  const checked = canonicalInstant(checkedAt);
  if (maximum == null || checked == null) return false;
  const days = Math.min(maximum, servedDays ?? maximum);
  if (!(days > 0)) return false;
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
  // Reference sections have a limit but no row checks, so nothing in here can vouch for them.
  const days = rowFreshnessWindowDays(section) && servedWindowDays(freshness, section);
  const checks = freshness?.rows?.[section];
  if (!days || !isPlainObject(checks)) return null;
  const newest = Math.max(...Object.values(checks).map((value) => canonicalInstant(value) ?? -Infinity));
  return Number.isFinite(newest) ? new Date(newest + days * DAY_MS).toISOString() : null;
}
