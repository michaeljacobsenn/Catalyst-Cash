// The reviewed, per-record statement of where each required fact is read from an issuer page.
//
// A pilot record's plan requires every typed field to be proven (`requiredAssertions`). An
// issuer page does not print those fields: it prints "4% cash back on other eligible gas", not
// `/gas 4`, and "$7,000", not `7000`, and never our review date. The spec says, per field, which
// of four bases it rests on, and the builder refuses a record whose spec does not cover exactly
// its required fields:
//
//   * ISSUER_STATED            — the value is printed on the page, read through a template
//                                authored against the real bytes (number, grouped number or
//                                exact text);
//   * DERIVED_FROM_ISSUER_TEXT — one of our string tokens (`CASH`, `costco`) derived from an
//                                exact issuer wording the spec declares ("cash back", "Costco");
//                                never a number, never a monetary fact;
//   * ISSUER_STATED_REVIEWED_ALIAS — the record's product name, where the issuer prints its own
//                                name for the product and never the catalog's: the printed name
//                                must be one of the reader's reviewed aliases for this record and
//                                source, and it proves only the catalog name (`/cardKey`);
//   * TRANSPORT_RECEIPT        — the URL we requested, proven by the signed transport receipt;
//   * INTERNAL_REVIEW_METADATA — our own review date, carried and labelled as ours, never
//                                presented as something the issuer said.
//
// Templates are matched against the page as the accepted proof reads it (source-visible text,
// presentation marks removed). Every statement a template finds must decode to one value, and
// that value must be the plan's: otherwise the record is refused as MISSING, CONTRADICTORY or
// CHANGED before a locator is built or anything is signed.
import { createHash } from "node:crypto";

export const PILOT_PROOF_SPEC_TYPE = "catalog-record-pilot-proof-spec";
export const PILOT_PROOF_BASES = Object.freeze({
  ISSUER_STATED: "ISSUER_STATED",
  DERIVED_FROM_ISSUER_TEXT: "DERIVED_FROM_ISSUER_TEXT",
  ISSUER_STATED_REVIEWED_ALIAS: "ISSUER_STATED_REVIEWED_ALIAS",
  TRANSPORT_RECEIPT: "TRANSPORT_RECEIPT",
  INTERNAL_REVIEW_METADATA: "INTERNAL_REVIEW_METADATA",
});
const ISSUER_ENCODINGS = new Set(["CANONICAL_JSON_SCALAR", "EXACT_STRING", "GROUPED_DECIMAL_NUMBER"]);
const INTERNAL_REVIEW_FIELDS = new Set(["/lastReviewed", "/verifiedAt"]);
// The identity fields a reviewed alias may prove; the reader's own table decides which names.
const IDENTITY_ALIAS_FIELDS = new Set(["/cardKey"]);
const PLACEHOLDER = "{value}";
const HASH = /^[a-f0-9]{64}$/u;
const TERM_VALUE = /^[A-Za-z0-9_]{1,64}$/u;
const GROUPED_DECIMAL = /^[1-9]\d{0,2}(?:,\d{3})+(?:\.\d+)?$/u;
const PRESENTATION_MARKS = /[\u00ae\u2120\u2122]/u;
// The accepted proof's reserved structure delimiters: never part of an authored statement.
const STRUCTURE_DELIMITERS = Object.freeze(["\u001e", "\u001f"]);
const MAX_TEMPLATE_LENGTH = 512;
// A reviewer's statement of what the page is. A dedicated read of a whole page is only honest for a
// page about one product; a listing names other products the plan may not know.
const PAGE_SHAPES = new Set(["SINGLE_PRODUCT", "SHARED"]);
const MAX_TEMPLATES = 4;

const fail = (code, detail) => {
  throw Object.assign(new TypeError("pilot proof spec: " + code + (detail ? ": " + detail : "")), { code });
};
const plain = (value) => Boolean(value) && typeof value === "object" && !Array.isArray(value);
const exactKeys = (value, keys) => plain(value)
  && JSON.stringify(Object.keys(value).sort()) === JSON.stringify([...keys].sort());
const canonical = (value) => Array.isArray(value) ? "[" + value.map(canonical).join(",") + "]"
  : plain(value) ? "{" + Object.keys(value).sort().map((key) => JSON.stringify(key) + ":" + canonical(value[key])).join(",") + "}"
    : JSON.stringify(value);
const escapeRegExp = (value) => value.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&");
const recordKey = (row) => row.surfaceId + "\u0000" + row.recordId;

function auditedText(value) {
  return typeof value === "string" && value.length > 0 && value.length <= MAX_TEMPLATE_LENGTH
    && value.trim() === value && value.replace(/\s+/gu, " ") === value && !PRESENTATION_MARKS.test(value)
    && !STRUCTURE_DELIMITERS.some((delimiter) => value.includes(delimiter));
}

function validateTemplates(entry, where) {
  if (!Array.isArray(entry.templates) || entry.templates.length < 1 || entry.templates.length > MAX_TEMPLATES
    || new Set(entry.templates).size !== entry.templates.length) fail("PILOT_PROOF_SPEC_INVALID", `${where}.templates`);
  for (const template of entry.templates) {
    const parts = typeof template === "string" ? template.split(PLACEHOLDER) : [];
    if (!auditedText(template) || parts.length !== 2
      // Free text is only safe between two fixed pieces of wording; a number may sit at an edge.
      || (entry.encoding === "EXACT_STRING" && (parts[0] === "" || parts[1] === ""))
      || (parts[0] === "" && parts[1] === "")) fail("PILOT_PROOF_SPEC_INVALID", `${where}.templates: ${template}`);
  }
}

function validateAssertionEntry(entry, where) {
  if (!plain(entry) || typeof entry.fieldPath !== "string" || !entry.fieldPath.startsWith("/")) {
    fail("PILOT_PROOF_SPEC_INVALID", where);
  }
  switch (entry.basis) {
    case PILOT_PROOF_BASES.ISSUER_STATED:
      if (!exactKeys(entry, ["basis", "encoding", "fieldPath", "templates"]) || !ISSUER_ENCODINGS.has(entry.encoding)) {
        fail("PILOT_PROOF_SPEC_INVALID", where);
      }
      validateTemplates(entry, where);
      return;
    case PILOT_PROOF_BASES.DERIVED_FROM_ISSUER_TEXT: {
      if (!exactKeys(entry, ["basis", "encoding", "fieldPath", "renderings", "templates"]) || entry.encoding !== "DECLARED_TERM"
        || !plain(entry.renderings) || Object.keys(entry.renderings).length < 1
        || Object.entries(entry.renderings).some(([rendering, value]) => !auditedText(rendering) || rendering.includes(PLACEHOLDER)
          || typeof value !== "string" || !TERM_VALUE.test(value))) fail("PILOT_PROOF_SPEC_INVALID", where);
      validateTemplates(entry, where);
      return;
    }
    case PILOT_PROOF_BASES.ISSUER_STATED_REVIEWED_ALIAS: {
      if (!exactKeys(entry, ["aliases", "basis", "encoding", "fieldPath", "templates"])
        || entry.encoding !== "REVIEWED_IDENTITY_ALIAS" || !IDENTITY_ALIAS_FIELDS.has(entry.fieldPath)
        || !plain(entry.aliases) || Object.keys(entry.aliases).length < 1
        || Object.entries(entry.aliases).some(([alias, value]) => !auditedText(alias) || alias.includes(PLACEHOLDER)
          || !auditedText(value) || value === alias)
        || new Set(Object.values(entry.aliases)).size !== 1) fail("PILOT_PROOF_SPEC_INVALID", where);
      validateTemplates(entry, where);
      return;
    }
    case PILOT_PROOF_BASES.TRANSPORT_RECEIPT:
    case PILOT_PROOF_BASES.INTERNAL_REVIEW_METADATA:
      if (!exactKeys(entry, ["basis", "fieldPath"])) fail("PILOT_PROOF_SPEC_INVALID", where);
      if (entry.basis === PILOT_PROOF_BASES.INTERNAL_REVIEW_METADATA && !INTERNAL_REVIEW_FIELDS.has(entry.fieldPath)) {
        fail("PILOT_PROOF_SPEC_INVALID", `${where}: only a review date can be internal metadata`);
      }
      return;
    default:
      fail("PILOT_PROOF_SPEC_INVALID", `${where}.basis`);
  }
}

/** The spec, validated in full and frozen; anything outside the pinned shape refuses. */
export function validatePilotProofSpec(spec) {
  if (!exactKeys(spec, ["records", "schemaVersion", "type"]) || spec.schemaVersion !== 1 || spec.type !== PILOT_PROOF_SPEC_TYPE
    || !Array.isArray(spec.records) || spec.records.length < 1) fail("PILOT_PROOF_SPEC_INVALID", "header");
  const seen = new Set();
  for (const [index, record] of spec.records.entries()) {
    const where = `records[${index}]`;
    if (!exactKeys(record, ["assertions", "authoredAgainst", "pageShape", "recordId", "sourceUrl", "surfaceId"])
      || !PAGE_SHAPES.has(record.pageShape)
      || typeof record.surfaceId !== "string" || typeof record.recordId !== "string"
      || typeof record.sourceUrl !== "string" || !record.sourceUrl.startsWith("https://")
      || !exactKeys(record.authoredAgainst, ["finalUrl", "rawSha256", "retainedPackage", "retrievedAt"])
      || !HASH.test(record.authoredAgainst.rawSha256 || "") || typeof record.authoredAgainst.retainedPackage !== "string"
      || !Number.isFinite(Date.parse(record.authoredAgainst.retrievedAt)) || typeof record.authoredAgainst.finalUrl !== "string"
      || !Array.isArray(record.assertions) || record.assertions.length < 1) fail("PILOT_PROOF_SPEC_INVALID", where);
    if (seen.has(recordKey(record))) fail("PILOT_PROOF_SPEC_INVALID", `${where}: duplicate record`);
    seen.add(recordKey(record));
    const fields = new Set();
    for (const [position, entry] of record.assertions.entries()) {
      validateAssertionEntry(entry, `${where}.assertions[${position}]`);
      if (fields.has(entry.fieldPath)) fail("PILOT_PROOF_SPEC_INVALID", `${where}: ${entry.fieldPath} twice`);
      fields.add(entry.fieldPath);
    }
  }
  return Object.freeze(structuredClone(spec));
}

export function pilotProofSpecSha256(bytes) {
  return createHash("sha256").update(bytes).digest("hex");
}

/** The spec entry for one record, or null. */
export function pilotProofSpecRecord(spec, record) {
  return spec.records.find((entry) => recordKey(entry) === recordKey(record)) ?? null;
}

// Mirrors the accepted proof's own occurrence rules, so the occurrence the builder names is the
// one the reader will find; the reader's own resolution afterwards is what actually decides.
function exactOccurrences(haystack, needle) {
  const indices = [];
  let cursor = 0;
  while (cursor <= haystack.length - needle.length) {
    const index = haystack.indexOf(needle, cursor);
    if (index < 0) break;
    indices.push(index);
    cursor = index + Math.max(needle.length, 1);
  }
  return indices;
}

function typedOccurrences(haystack, needle) {
  const startsWithWord = /^[\p{L}\p{N}]/u.test(needle);
  const endsWithWord = /[\p{L}\p{N}]$/u.test(needle);
  const pattern = new RegExp((startsWithWord ? "(?<![\\p{L}\\p{N}])" : "") + escapeRegExp(needle)
    + (endsWithWord ? "(?![\\p{L}\\p{N}])" : ""), "gu");
  return [...haystack.matchAll(pattern)].map((match) => match.index);
}

function valuePattern(entry) {
  switch (entry.encoding) {
    case "CANONICAL_JSON_SCALAR": return "(?<![\\p{L}\\p{N}.,])(-?\\d+(?:\\.\\d+)?|true|false)(?![\\p{N}])";
    case "GROUPED_DECIMAL_NUMBER": return "(?<![\\p{L}\\p{N}.,])([1-9]\\d{0,2}(?:,\\d{3})+(?:\\.\\d+)?)(?![\\p{N}])";
    case "EXACT_STRING": return "(.+?)";
    case "DECLARED_TERM":
    case "REVIEWED_IDENTITY_ALIAS":
      // Each wording is a whole token: "cash back" does not match inside "nocash back".
      return "(" + Object.keys(entryWordings(entry)).sort((left, right) => right.length - left.length || (left < right ? -1 : 1))
        .map((rendering) => (/^[\p{L}\p{N}]/u.test(rendering) ? "(?<![\\p{L}\\p{N}])" : "") + escapeRegExp(rendering)
          + (/[\p{L}\p{N}]$/u.test(rendering) ? "(?![\\p{L}\\p{N}])" : "")).join("|") + ")";
    default: return fail("PILOT_PROOF_SPEC_INVALID", entry.encoding);
  }
}

// A declared term's renderings, or a reviewed alias's names: exact issuer wordings, each standing for one value.
const entryWordings = (entry) => entry.encoding === "REVIEWED_IDENTITY_ALIAS" ? entry.aliases : entry.renderings;

function decode(entry, valueText) {
  switch (entry.encoding) {
    case "EXACT_STRING": return { ok: true, value: valueText };
    case "DECLARED_TERM":
    case "REVIEWED_IDENTITY_ALIAS": return Object.hasOwn(entryWordings(entry), valueText)
      ? { ok: true, value: entryWordings(entry)[valueText] } : { ok: false };
    case "GROUPED_DECIMAL_NUMBER": {
      if (!GROUPED_DECIMAL.test(valueText)) return { ok: false };
      const value = Number(valueText.replaceAll(",", ""));
      return Number.isFinite(value) ? { ok: true, value } : { ok: false };
    }
    case "CANONICAL_JSON_SCALAR": {
      let value;
      try { value = JSON.parse(valueText); } catch { return { ok: false }; }
      return canonical(value) === valueText ? { ok: true, value } : { ok: false };
    }
    default: return { ok: false };
  }
}

function templateMatches(entry, template, scopeText) {
  const [before, after] = template.split(PLACEHOLDER);
  // A statement starts and ends at a token boundary: "for the first" does not match inside
  // "before the first", nor "/gas" inside "/caps/gas".
  const start = /^[\p{L}\p{N}_/-]/u.test(before) ? "(?<![\\p{L}\\p{N}_/-])" : "";
  const end = /[\p{L}\p{N}_]$/u.test(after) ? "(?![\\p{L}\\p{N}_])" : "";
  const pattern = new RegExp(start + escapeRegExp(before) + valuePattern(entry) + escapeRegExp(after) + end, "gu");
  return [...scopeText.matchAll(pattern)].map((match) => ({
    template, index: match.index, context: match[0], valueText: match[1], valueOffset: before.length,
    decoded: decode(entry, match[1]),
  }));
}

/**
 * Read one issuer-page fact the way the spec says it is printed, and decide it.
 *
 * Returns the locator inputs for the reader, and the evidence behind them. Refuses with
 * `PILOT_PROOF_FACT_MISSING` (the primary statement is absent), `…_CONTRADICTORY` (two
 * statements the spec names decode differently), `…_UNREADABLE` (a statement's value cannot be
 * decoded) or `…_CHANGED` (the page states one value and the plan another — a material change,
 * reported with both values).
 */
export function readPilotPageFact({ entry, assertion, scopeText, recordId }) {
  const where = `${recordId}:${assertion.fieldPath}`;
  const matches = entry.templates.map((template) => templateMatches(entry, template, scopeText));
  const primary = matches[0];
  const all = matches.flat();
  if (primary.length === 0) {
    throw Object.assign(new TypeError(`pilot proof: PILOT_PROOF_FACT_MISSING: ${where}: "${entry.templates[0]}" is not on the page`),
      { code: "PILOT_PROOF_FACT_MISSING", recordId, fieldPath: assertion.fieldPath });
  }
  const unreadable = all.find((match) => !match.decoded.ok);
  if (unreadable) {
    throw Object.assign(new TypeError(`pilot proof: PILOT_PROOF_FACT_UNREADABLE: ${where}: "${unreadable.valueText}"`),
      { code: "PILOT_PROOF_FACT_UNREADABLE", recordId, fieldPath: assertion.fieldPath });
  }
  const values = [...new Set(all.map((match) => canonical(match.decoded.value)))];
  if (values.length > 1) {
    throw Object.assign(new TypeError(`pilot proof: PILOT_PROOF_FACT_CONTRADICTORY: ${where}: the page states ${values.join(" and ")}`),
      { code: "PILOT_PROOF_FACT_CONTRADICTORY", recordId, fieldPath: assertion.fieldPath, observed: values });
  }
  if (values[0] !== canonical(assertion.value)) {
    throw Object.assign(new TypeError(`pilot proof: PILOT_PROOF_FACT_CHANGED: ${where}: the page states ${values[0]}, the plan ${canonical(assertion.value)}`),
      { code: "PILOT_PROOF_FACT_CHANGED", recordId, fieldPath: assertion.fieldPath, observed: values[0], expected: canonical(assertion.value) });
  }
  const chosen = primary[0];
  const contextOccurrence = exactOccurrences(scopeText, chosen.context).indexOf(chosen.index);
  const valueOccurrence = typedOccurrences(chosen.context, chosen.valueText).indexOf(chosen.valueOffset);
  if (contextOccurrence < 0 || valueOccurrence < 0) {
    throw Object.assign(new TypeError(`pilot proof: PILOT_PROOF_OCCURRENCE_UNRESOLVED: ${where}`),
      { code: "PILOT_PROOF_OCCURRENCE_UNRESOLVED", recordId, fieldPath: assertion.fieldPath });
  }
  return {
    locatorInputs: {
      context: chosen.context, contextOccurrence, valueText: chosen.valueText, valueOccurrence,
      valueEncoding: entry.encoding,
      declaredValue: entry.encoding === "DECLARED_TERM" || entry.encoding === "REVIEWED_IDENTITY_ALIAS" ? chosen.decoded.value : null,
    },
    evidence: Object.freeze({
      fieldPath: assertion.fieldPath, basis: entry.basis, encoding: entry.encoding, context: chosen.context,
      valueText: chosen.valueText, statements: all.length, templatesMatched: matches.filter((found) => found.length > 0).length,
    }),
  };
}

/**
 * Check a record's spec entry against the plan record it proves: the same source, and exactly
 * one entry per required field, on a basis that field's role allows.
 */
export function assertPilotProofSpecCovers(entry, record, sourceUrl) {
  const where = `${record.surfaceId}/${record.recordId}`;
  if (!entry) fail("PILOT_PROOF_SPEC_MISSING", where);
  if (entry.sourceUrl !== sourceUrl) fail("PILOT_PROOF_SPEC_SOURCE_MISMATCH", `${where}: spec ${entry.sourceUrl}, captured ${sourceUrl}`);
  const siblings = record.sourceSiblingRosters?.find((roster) => roster.url === sourceUrl)?.siblings ?? [];
  if ((entry.pageShape === "SINGLE_PRODUCT") !== (siblings.length === 0)) {
    fail("PILOT_PROOF_SPEC_PAGE_SHAPE_MISMATCH", `${where}: the spec says ${entry.pageShape}; the plan gives ${siblings.length} sibling record(s) on this source`);
  }
  const required = record.requiredAssertions.map((assertion) => assertion.fieldPath).sort();
  const specified = entry.assertions.map((assertion) => assertion.fieldPath).sort();
  if (JSON.stringify(required) !== JSON.stringify(specified)) {
    const missing = required.filter((field) => !specified.includes(field));
    const extra = specified.filter((field) => !required.includes(field));
    fail("PILOT_PROOF_SPEC_INCOMPLETE", `${where}: missing ${missing.join(",") || "none"}; not required ${extra.join(",") || "none"}`);
  }
  for (const assertion of record.requiredAssertions) {
    const spec = entry.assertions.find((candidate) => candidate.fieldPath === assertion.fieldPath);
    // Our review date is never read off an issuer page, even if a page happened to print one.
    const allowed = INTERNAL_REVIEW_FIELDS.has(assertion.fieldPattern)
      ? spec.basis === PILOT_PROOF_BASES.INTERNAL_REVIEW_METADATA
      : spec.basis === PILOT_PROOF_BASES.TRANSPORT_RECEIPT ? assertion.role === "SOURCE_URL"
      : spec.basis === PILOT_PROOF_BASES.INTERNAL_REVIEW_METADATA ? assertion.role === "LIFECYCLE_SOURCE"
        : spec.basis === PILOT_PROOF_BASES.DERIVED_FROM_ISSUER_TEXT
          ? assertion.role === "SOURCE_FACT" && assertion.type === "string"
        : spec.basis === PILOT_PROOF_BASES.ISSUER_STATED_REVIEWED_ALIAS
          ? assertion.role === "SOURCE_FACT" && assertion.type === "string" && IDENTITY_ALIAS_FIELDS.has(assertion.fieldPattern)
          // A page may print a URL (a terms link); the transport receipt proves only the one fetched.
          : true;
    if (!allowed) fail("PILOT_PROOF_SPEC_BASIS_NOT_ALLOWED", `${where}${assertion.fieldPath}: ${spec.basis} for a ${assertion.role}`);
  }
}
