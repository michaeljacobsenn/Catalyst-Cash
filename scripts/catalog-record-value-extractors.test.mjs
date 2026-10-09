import { describe, expect, it } from "vitest";

import {
  SUPPORTED_PARSERS,
  SUPPORTED_VALUE_TYPES,
  extractAssertionValue,
} from "./catalog-record-value-extractors.mjs";

const ENTITY = "deposit-insurance:US:FDIC";

const LABELLED = [
  `entity: ${ENTITY}`,
  "agency: FDIC",
  "coverageLimitCents: 25000000",
  "insuredBank: Goldman Sachs Bank USA",
  "asOf: 2026-07-22",
  "routingSupported: true",
  "regions: us-east, us-west",
].join("\n");

const TABLE = [
  `entity: ${ENTITY}`,
  "product | rate | currency",
  "Marcus Savings | 4.25 | USD",
  "Platinum Savings | 3.90 | USD",
].join("\n");

// fieldPath and entityKey are now part of every extraction: the parser must
// resolve the field the assertion is about, inside the block for the entity the
// binding names.
function extract(overrides) {
  const locator = overrides.locator;
  const fieldPath = overrides.fieldPath
    ?? (typeof locator === "string" && locator.includes(": ") ? `/${locator.split(": ")[0]}` : "/agency");
  return extractAssertionValue({
    parser: "labelled-line-v1",
    valueType: "string",
    extractText: LABELLED,
    entityKey: ENTITY,
    fieldPath,
    ...overrides,
  });
}

describe("labelled-line-v1", () => {
  it("reads the value the source actually states", () => {
    expect(extract({ locator: "agency: FDIC" })).toEqual({ ok: true, value: "FDIC" });
    expect(extract({ locator: "coverageLimitCents: 25000000", valueType: "number" }))
      .toEqual({ ok: true, value: 25000000 });
    expect(extract({ locator: "asOf: 2026-07-22", valueType: "iso-date" }))
      .toEqual({ ok: true, value: "2026-07-22" });
    expect(extract({ locator: "routingSupported: true", valueType: "boolean" }))
      .toEqual({ ok: true, value: true });
    expect(extract({ locator: "regions: us-east, us-west", valueType: "string-array" }))
      .toEqual({ ok: true, value: ["us-east", "us-west"] });
  });

  it("fails when the label is absent from the extract", () => {
    expect(extract({ locator: "nonexistent: whatever" }))
      .toEqual({ ok: false, reason: "LABEL_ABSENT_FROM_EXTRACT" });
  });

  it("fails when the label appears more than once", () => {
    // An ambiguous region cannot establish which value the source asserted.
    expect(extractAssertionValue({
      parser: "labelled-line-v1",
      valueType: "string",
      locator: "agency: FDIC",
      extractText: `entity: ${ENTITY}\nagency: FDIC\nagency: NCUA`,
      entityKey: ENTITY,
      fieldPath: "/agency",
    })).toEqual({ ok: false, reason: "LABEL_AMBIGUOUS_IN_EXTRACT" });
  });

  it("fails when the locator disagrees with the line it resolves", () => {
    // The value in the locator is not the value on the line, which is exactly
    // the substitution the old locator-only check let through.
    expect(extract({ locator: "agency: NCUA" }))
      .toEqual({ ok: false, reason: "LOCATOR_DOES_NOT_MATCH_RESOLVED_LINE" });
  });

  it("fails on a locator that is not a labelled line at all", () => {
    expect(extract({ locator: "somewhere in the page" }))
      .toEqual({ ok: false, reason: "LOCATOR_IS_NOT_A_LABELLED_LINE" });
  });
});

describe("value coercion is strict about units and precision", () => {
  it("refuses a number carrying a unit or separator", () => {
    for (const [line, reason] of [
      ["price: $5", "NOT_A_BARE_NUMBER"],
      ["price: 1,200", "NOT_A_BARE_NUMBER"],
      ["price: 5 per million", "NOT_A_BARE_NUMBER"],
      ["price: 5%", "NOT_A_BARE_NUMBER"],
    ]) {
      expect(extractAssertionValue({
        parser: "labelled-line-v1",
        valueType: "number",
        locator: line,
        extractText: `entity: ${ENTITY}\n` + line,
        entityKey: ENTITY,
        fieldPath: "/" + String(line).split(": ")[0],
      }), line).toEqual({ ok: false, reason });
    }
  });

  it("refuses a number whose written precision would not round-trip", () => {
    // 25.10 and 25.1 are the same number but not the same claim about precision.
    expect(extractAssertionValue({
      parser: "labelled-line-v1",
      valueType: "number",
      locator: "rate: 25.10",
      extractText: `entity: ${ENTITY}\nrate: 25.10`,
      entityKey: ENTITY,
      fieldPath: "/rate",
    })).toEqual({ ok: false, reason: "PRECISION_NOT_PRESERVED" });
  });

  it("refuses a malformed date and a non-existent one", () => {
    for (const raw of ["07/22/2026", "2026-7-22", "2026-02-30"]) {
      const line = `asOf: ${raw}`;
      expect(extractAssertionValue({
        parser: "labelled-line-v1",
        valueType: "iso-date",
        locator: line,
        extractText: `entity: ${ENTITY}\n` + line,
        entityKey: ENTITY,
        fieldPath: "/" + String(line).split(": ")[0],
      }).ok, raw).toBe(false);
    }
  });

  it("refuses a boolean that is not a literal", () => {
    for (const raw of ["yes", "TRUE", "1"]) {
      const line = `flag: ${raw}`;
      expect(extractAssertionValue({
        parser: "labelled-line-v1",
        valueType: "boolean",
        locator: line,
        extractText: `entity: ${ENTITY}\n` + line,
        entityKey: ENTITY,
        fieldPath: "/" + String(line).split(": ")[0],
      })).toEqual({ ok: false, reason: "NOT_A_BOOLEAN_LITERAL" });
    }
  });

  it("refuses an array with duplicate items", () => {
    const line = "regions: us-east, us-east";
    expect(extractAssertionValue({
      parser: "labelled-line-v1",
      valueType: "string-array",
      locator: line,
      extractText: `entity: ${ENTITY}\n` + line,
      entityKey: ENTITY,
      fieldPath: "/" + String(line).split(": ")[0],
    })).toEqual({ ok: false, reason: "DUPLICATE_ARRAY_ITEMS" });
  });
});

describe("positional-cell-v1", () => {
  it("resolves a positional locator to a real cell", () => {
    // Positional locators stay valid. What was rejected was a locator no parser
    // could resolve, not positional addressing itself.
    expect(extractAssertionValue({
      parser: "positional-cell-v1",
      valueType: "number",
      locator: "row 2, column 2",
      extractText: TABLE,
      entityKey: ENTITY,
      fieldPath: "/rate",
    })).toEqual({ ok: true, value: 4.25 });
    expect(extractAssertionValue({
      parser: "positional-cell-v1",
      valueType: "string",
      locator: "row 3, column 1",
      extractText: TABLE,
      entityKey: ENTITY,
      fieldPath: "/product",
    })).toEqual({ ok: true, value: "Platinum Savings" });
  });

  it("fails outside the table bounds", () => {
    expect(extractAssertionValue({
      parser: "positional-cell-v1",
      valueType: "string",
      locator: "row 9, column 1",
      extractText: TABLE,
      entityKey: ENTITY,
      fieldPath: "/product",
    })).toEqual({ ok: false, reason: "ROW_OUT_OF_RANGE" });
    expect(extractAssertionValue({
      parser: "positional-cell-v1",
      valueType: "string",
      locator: "row 2, column 9",
      extractText: TABLE,
      entityKey: ENTITY,
      fieldPath: "/product",
    })).toEqual({ ok: false, reason: "COLUMN_OUT_OF_RANGE" });
  });
});

describe("parser registry", () => {
  it("refuses an unsupported parser rather than guessing", () => {
    expect(extractAssertionValue({
      parser: "handwave-v9",
      valueType: "string",
      locator: "agency: FDIC",
      extractText: LABELLED,
      entityKey: ENTITY,
      fieldPath: "/agency",
    })).toEqual({ ok: false, reason: "UNSUPPORTED_PARSER" });
  });

  it("refuses an unsupported value type", () => {
    expect(extract({ locator: "agency: FDIC", valueType: "freeform" }))
      .toEqual({ ok: false, reason: "UNSUPPORTED_VALUE_TYPE" });
  });

  it("refuses a missing locator or extract", () => {
    expect(extract({ locator: "" }).reason).toBe("LOCATOR_MISSING");
    expect(extract({ locator: "agency: FDIC", extractText: null }).reason).toBe("EXTRACT_MISSING");
  });

  it("exports a stable supported set", () => {
    expect(SUPPORTED_PARSERS).toEqual(["labelled-line-v1", "positional-cell-v1"]);
    expect(SUPPORTED_VALUE_TYPES).toContain("number");
    expect(SUPPORTED_VALUE_TYPES).toContain("iso-date");
  });
});

describe("field and entity binding", () => {
  it("refuses a locator that resolves a different field than the assertion", () => {
    // The September 5 probe: an unrelated line carrying the catalog's expected
    // number satisfied the coverage assertion. The field must match.
    expect(extractAssertionValue({
      parser: "labelled-line-v1",
      valueType: "number",
      locator: "unrelatedCoverageLimit: 25000000",
      extractText: `entity: ${ENTITY}\ncoverageLimitCents: 99900000\nunrelatedCoverageLimit: 25000000`,
      entityKey: ENTITY,
      fieldPath: "/coverageLimitCents",
    })).toEqual({ ok: false, reason: "LOCATOR_FIELD_DOES_NOT_MATCH_ASSERTION" });
  });

  it("refuses two fields that happen to carry the same value", () => {
    // Equal values are the case a value-only check cannot separate.
    const text = `entity: ${ENTITY}\nfeeCents: 2500\ncreditCents: 2500`;
    expect(extractAssertionValue({
      parser: "labelled-line-v1",
      valueType: "number",
      locator: "creditCents: 2500",
      extractText: text,
      entityKey: ENTITY,
      fieldPath: "/feeCents",
    })).toEqual({ ok: false, reason: "LOCATOR_FIELD_DOES_NOT_MATCH_ASSERTION" });
  });

  it("refuses an equal-valued row belonging to a different entity", () => {
    const text = [
      "entity: product:a",
      "rateBps: 425",
      "entity: product:b",
      "rateBps: 425",
    ].join("\n");
    // Scoped to product:a, the value is product:a's, not whichever row matched.
    expect(extractAssertionValue({
      parser: "labelled-line-v1",
      valueType: "number",
      locator: "rateBps: 425",
      extractText: text,
      entityKey: "product:a",
      fieldPath: "/rateBps",
    })).toEqual({ ok: true, value: 425 });
    // An entity the capture does not describe cannot borrow the other's row.
    expect(extractAssertionValue({
      parser: "labelled-line-v1",
      valueType: "number",
      locator: "rateBps: 425",
      extractText: text,
      entityKey: "product:c",
      fieldPath: "/rateBps",
    })).toEqual({ ok: false, reason: "ENTITY_NOT_PRESENT_IN_EXTRACT" });
  });

  it("refuses an extract that declares no entity at all", () => {
    expect(extractAssertionValue({
      parser: "labelled-line-v1",
      valueType: "string",
      locator: "agency: FDIC",
      extractText: "agency: FDIC",
      entityKey: ENTITY,
      fieldPath: "/agency",
    })).toEqual({ ok: false, reason: "ENTITY_NOT_DECLARED" });
  });

  it("refuses a positional column whose header is a different field", () => {
    expect(extractAssertionValue({
      parser: "positional-cell-v1",
      valueType: "number",
      locator: "row 2, column 2",
      extractText: TABLE,
      entityKey: ENTITY,
      fieldPath: "/currency",
    })).toEqual({ ok: false, reason: "COLUMN_HEADER_DOES_NOT_MATCH_ASSERTION" });
  });

  it("requires both a field path and an entity key", () => {
    expect(extract({ locator: "agency: FDIC", fieldPath: undefined }).reason).toBe("FIELD_PATH_MISSING");
    expect(extract({ locator: "agency: FDIC", entityKey: undefined }).reason).toBe("ENTITY_KEY_MISSING");
  });
});
