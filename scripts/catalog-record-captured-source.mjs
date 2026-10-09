// Derive a proposed record value from bytes a controlled capture actually
// returned, using the existing exact extractor and nothing else.
//
// Why this file exists: the first Apple Card A3 slice set the changed value
// first and then generated capture bytes that agreed with it. Every hash in
// that packet closed, but the evidence was a restatement of the proposal, so
// the run could not fail in the one way that matters — the source saying
// something the proposal does not. Here the order is reversed. Bytes arrive
// from the transport and capture path; the value is read out of them; the
// proposal is whatever was read. A caller cannot supply a value, an "extracted"
// field, or a success flag, and there is no fallback that invents one.
//
// ZERO AUTHORITATIVE CREDIT. The bytes these functions read are fabricated at
// the transport fixture boundary. Deriving a value from a fabricated document
// proves the derivation is wired to the document; it proves nothing about the
// real product.

import { extractAssertionValue } from "./catalog-record-value-extractors.mjs";
import { isPlainObject } from "./catalog-maintenance-adapter-contracts.mjs";

export const CAPTURED_SOURCE_SCHEMA_VERSION = 1;

// The runtime's HTML normalizer collapses every run of whitespace to a single
// space, so a captured extract has no lines at all. A source that wants
// line-structured facts to survive that normalization has to carry its own
// record separator. This one is purely syntactic: the transform below knows
// nothing about fields, labels, or values, and cannot introduce, remove, or
// alter a figure — it only decides where lines end.
export const CAPTURED_RECORD_LINE_SEPARATOR = " ;; ";

/**
 * Restore the line structure of a captured extract. The input is the exact byte
 * string a verified capture returned; the output is the same characters with
 * the declared record separator replaced by newlines.
 */
export function restoreCapturedRecordLines(bytes) {
  const text = Buffer.isBuffer(bytes)
    ? new TextDecoder("utf-8", { fatal: true }).decode(bytes)
    : bytes;
  if (typeof text !== "string") {
    throw new TypeError("captured extract must be bytes or a string");
  }
  if (text.includes("\n")) {
    // A capture that already carries newlines did not come through the
    // runtime's normalizer. Restoring separators on top of that would produce a
    // line structure that no declared transform explains.
    throw new Error("captured extract already contains line breaks");
  }
  return text.split(CAPTURED_RECORD_LINE_SEPARATOR).join("\n");
}

function derivationFailure(reason, fieldPath = null) {
  return { ok: false, reason, fieldPath };
}

function valueTypeFor(assertion) {
  return assertion.type === "number" ? "number" : "string";
}

/**
 * Find the one line a locator could be for. This is a fail-closed pre-scan, not
 * the read: zero or several candidate lines is evidence debt, and the value
 * itself is still produced by `extractAssertionValue` against the exact bytes.
 * A line picked from the wrong entity block is rejected by that extractor,
 * because it resolves the locator inside the declared entity's region only.
 */
function locatorCandidates(extractText, fieldName) {
  return extractText.split("\n").filter((line) => line.startsWith(`${fieldName}: `));
}

// Only `labelled-line-v1` is derived from here. `positional-cell-v1` resolves a
// cell by row and column, so a derivation would have to decide which row belongs
// to the record before reading anything — a separate identity problem that this
// slice does not solve and must not paper over.
const DERIVATION_PARSER = "labelled-line-v1";

/**
 * Read every field the record's proof policy requires out of the captured
 * extract and return the proposed value those readings imply.
 *
 * Fields the policy does not assert are carried over from the operational
 * record unchanged; the capture is not asked to establish them and the
 * proposal does not claim it did. The returned `locators` are the exact lines
 * the extractor resolved, so a binding built from them cites the region that
 * actually produced the value.
 */
export function deriveRecordValueFromCapturedExtract({
  operationalValue,
  requiredAssertions,
  entityKey,
  extractText,
} = {}) {
  if (!isPlainObject(operationalValue)) {
    throw new TypeError("operationalValue must be a record value object");
  }
  if (!Array.isArray(requiredAssertions) || requiredAssertions.length === 0) {
    throw new TypeError("requiredAssertions must be a non-empty array");
  }
  if (typeof entityKey !== "string" || entityKey.length === 0) {
    throw new TypeError("entityKey is required");
  }
  if (typeof extractText !== "string" || extractText.length === 0) {
    throw new TypeError("extractText is required");
  }
  const value = structuredClone(operationalValue);
  const locators = {};
  const derivedFields = [];
  for (const assertion of requiredAssertions) {
    const fieldPath = assertion.fieldPath;
    const fieldName = String(fieldPath).replace(/^\//, "");
    if (!Object.hasOwn(operationalValue, fieldName)) {
      return derivationFailure("ASSERTED_FIELD_ABSENT_FROM_RECORD", fieldPath);
    }
    const candidates = locatorCandidates(extractText, fieldName);
    if (candidates.length === 0) return derivationFailure("LABEL_ABSENT_FROM_EXTRACT", fieldPath);
    if (candidates.length > 1) return derivationFailure("LABEL_AMBIGUOUS_IN_EXTRACT", fieldPath);
    const locator = candidates[0];
    const extraction = extractAssertionValue({
      parser: DERIVATION_PARSER,
      valueType: valueTypeFor(assertion),
      locator,
      extractText,
      fieldPath,
      entityKey,
    });
    if (!extraction.ok) return derivationFailure(extraction.reason, fieldPath);
    value[fieldName] = extraction.value;
    locators[fieldPath] = locator;
    derivedFields.push(fieldName);
  }
  const carriedFields = Object.keys(operationalValue)
    .filter((key) => !derivedFields.includes(key))
    .sort();
  return {
    ok: true,
    value,
    locators,
    derivedFields: derivedFields.sort(),
    carriedFields,
  };
}
