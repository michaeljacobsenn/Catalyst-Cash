import { describe, expect, it } from "vitest";
import { allowsNumericInsertion, sanitizeNumericValue } from "./numericInputGuard.js";

describe("allowsNumericInsertion", () => {
  it("accepts digit runs regardless of decimal support", () => {
    expect(allowsNumericInsertion("8400", "", true)).toBe(true);
    expect(allowsNumericInsertion("18", "4", false)).toBe(true);
  });

  it("accepts a pasted decimal like an APR from a statement", () => {
    expect(allowsNumericInsertion("18.9", "", true)).toBe(true);
    expect(allowsNumericInsertion(".99", "", true)).toBe(true);
    expect(allowsNumericInsertion("7.50", "", true)).toBe(true);
  });

  it("accepts a lone dot only once", () => {
    expect(allowsNumericInsertion(".", "18", true)).toBe(true);
    expect(allowsNumericInsertion(".", "18.9", true)).toBe(false);
    expect(allowsNumericInsertion("0.5", "18.", true)).toBe(false);
  });

  it("rejects decimals when the field is integer-only", () => {
    expect(allowsNumericInsertion("18.9", "", false)).toBe(false);
    expect(allowsNumericInsertion(".", "", false)).toBe(false);
  });

  it("rejects junk, multiple dots, and commas (sanitizer would corrupt them)", () => {
    expect(allowsNumericInsertion("abc", "", true)).toBe(false);
    expect(allowsNumericInsertion("1.2.3", "", true)).toBe(false);
    expect(allowsNumericInsertion("18,9", "", true)).toBe(false);
  });
});

describe("sanitizeNumericValue", () => {
  it("strips junk and keeps only the last dot", () => {
    expect(sanitizeNumericValue("1,000", true)).toBe("1000");
    expect(sanitizeNumericValue("1.2.3", true)).toBe("12.3");
    expect(sanitizeNumericValue("18.9", true)).toBe("18.9");
  });

  it("drops dots entirely for integer fields", () => {
    expect(sanitizeNumericValue("18.9", false)).toBe("189");
  });
});
