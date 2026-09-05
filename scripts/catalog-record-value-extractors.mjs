// Supported parsers for turning a resolved source region into a typed value.
//
// This exists because a locator alone proved nothing. The receipt bridge checked
// that an assertion's locator string appeared verbatim in the normalized extract
// and stopped there, so a capture whose text stated a different figure still
// verified as long as the locator quoted that different figure. The delivered
// identity stayed honest, because the value hash derives from the stored record,
// but the claim that a source ever said it did not hold.
//
// The repair is that the value is **derived from the source bytes here**, never
// supplied by the caller. A caller-provided "extracted value" field would only
// relocate the defect: whoever writes the binding would still be asserting what
// the source says. So an extractor receives the exact normalized extract and the
// locator, and returns the value it can actually read. The bridge then requires
// that value's hash to equal the required value hash for the field.
//
// An extraction that is ambiguous, unsupported, or resolves nothing is evidence
// debt. It is never a pass with a caveat.

export const EXTRACTOR_SCHEMA_VERSION = 1;

export const SUPPORTED_VALUE_TYPES = Object.freeze([
  "string",
  "number",
  "boolean",
  "iso-date",
  "string-array",
]);

function extractionFailure(reason) {
  return { ok: false, reason };
}

function extracted(value) {
  return { ok: true, value };
}

// Coercion is deliberately strict. A source that says "0.25 USD" does not
// establish the number 0.25 under a `number` type without a parser that
// understands the unit, so the loose cases fail rather than guess.
function coerce(raw, valueType) {
  if (valueType === "string") {
    return raw.length > 0 ? extracted(raw) : extractionFailure("EMPTY_STRING_VALUE");
  }
  if (valueType === "number") {
    // Reject anything that is not exactly a number literal. "1,200" and "$5" and
    // "5 per million" are all unit or format changes that must not silently
    // become 1200, 5 and 5.
    if (!/^-?(?:0|[1-9]\d*)(?:\.\d+)?$/.test(raw)) return extractionFailure("NOT_A_BARE_NUMBER");
    const value = Number(raw);
    if (!Number.isFinite(value)) return extractionFailure("NOT_FINITE");
    // Guard precision changes: the round trip must be byte-identical, so 25.10
    // does not quietly become 25.1.
    if (String(value) !== raw) return extractionFailure("PRECISION_NOT_PRESERVED");
    return extracted(value);
  }
  if (valueType === "boolean") {
    if (raw === "true") return extracted(true);
    if (raw === "false") return extracted(false);
    return extractionFailure("NOT_A_BOOLEAN_LITERAL");
  }
  if (valueType === "iso-date") {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(raw)) return extractionFailure("NOT_AN_ISO_DATE");
    const parsed = new Date(`${raw}T00:00:00.000Z`);
    if (Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== raw) {
      return extractionFailure("NOT_A_REAL_DATE");
    }
    return extracted(raw);
  }
  if (valueType === "string-array") {
    const items = raw.split(",").map((item) => item.trim()).filter((item) => item.length > 0);
    if (items.length === 0) return extractionFailure("EMPTY_ARRAY_VALUE");
    if (new Set(items).size !== items.length) return extractionFailure("DUPLICATE_ARRAY_ITEMS");
    return extracted(items);
  }
  return extractionFailure("UNSUPPORTED_VALUE_TYPE");
}

/**
 * `label: value` on its own line. The locator is the whole line, so it both
 * names the region and is verifiable as present; the value is whatever follows
 * the first ": " on that exact line in the extract.
 */
function labelledLineV1({ extractText, locator, valueType }) {
  const separator = locator.indexOf(": ");
  if (separator < 1) return extractionFailure("LOCATOR_IS_NOT_A_LABELLED_LINE");
  const label = locator.slice(0, separator);
  const lines = extractText.split("\n");
  const matches = lines.filter((line) => line.startsWith(`${label}: `));
  if (matches.length === 0) return extractionFailure("LABEL_ABSENT_FROM_EXTRACT");
  // Two lines carrying the same label make the region ambiguous, and an
  // ambiguous region cannot establish which value the source asserted.
  if (matches.length > 1) return extractionFailure("LABEL_AMBIGUOUS_IN_EXTRACT");
  if (matches[0] !== locator) return extractionFailure("LOCATOR_DOES_NOT_MATCH_RESOLVED_LINE");
  return coerce(matches[0].slice(label.length + 2), valueType);
}

/**
 * A positional locator: `row <n>, column <m>` over a pipe-delimited table in the
 * extract. Positional locators stay valid precisely because a supported parser
 * resolves them to a real cell; what is rejected is a locator no parser can
 * resolve.
 */
function positionalCellV1({ extractText, locator, valueType }) {
  const match = /^row (\d+), column (\d+)$/.exec(locator);
  if (!match) return extractionFailure("LOCATOR_IS_NOT_A_POSITIONAL_CELL");
  const rowIndex = Number(match[1]) - 1;
  const columnIndex = Number(match[2]) - 1;
  const rows = extractText.split("\n").filter((line) => line.includes("|"));
  if (rowIndex < 0 || rowIndex >= rows.length) return extractionFailure("ROW_OUT_OF_RANGE");
  const cells = rows[rowIndex].split("|").map((cell) => cell.trim());
  if (columnIndex < 0 || columnIndex >= cells.length) return extractionFailure("COLUMN_OUT_OF_RANGE");
  return coerce(cells[columnIndex], valueType);
}

export const VALUE_EXTRACTORS = Object.freeze({
  "labelled-line-v1": labelledLineV1,
  "positional-cell-v1": positionalCellV1,
});

export const SUPPORTED_PARSERS = Object.freeze(Object.keys(VALUE_EXTRACTORS).sort());

/**
 * Derive the value a supported parser actually reads at the locator.
 * Returns `{ok:false, reason}` for anything unsupported or ambiguous; callers
 * must treat that as evidence debt rather than as a soft pass.
 */
export function extractAssertionValue({ parser, valueType, locator, extractText }) {
  if (typeof parser !== "string" || !Object.hasOwn(VALUE_EXTRACTORS, parser)) {
    return extractionFailure("UNSUPPORTED_PARSER");
  }
  if (!SUPPORTED_VALUE_TYPES.includes(valueType)) return extractionFailure("UNSUPPORTED_VALUE_TYPE");
  if (typeof locator !== "string" || locator.length === 0) return extractionFailure("LOCATOR_MISSING");
  if (typeof extractText !== "string") return extractionFailure("EXTRACT_MISSING");
  return VALUE_EXTRACTORS[parser]({ extractText, locator, valueType });
}
