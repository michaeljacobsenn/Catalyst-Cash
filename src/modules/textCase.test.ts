import { describe, expect, it } from "vitest";

import { titleCaseHeading } from "./textCase.js";

describe("titleCaseHeading", () => {
  it("title-cases headings while preserving short connectors and acronyms", () => {
    expect(titleCaseHeading("protect near-term obligations.")).toBe("Protect Near-Term Obligations.");
    expect(titleCaseHeading("make an extra debt payment")).toBe("Make an Extra Debt Payment");
    expect(titleCaseHeading("ask AI about APR and cash flow")).toBe("Ask AI About APR and Cash Flow");
  });

  it("handles empty and non-word values safely", () => {
    expect(titleCaseHeading(null)).toBe("");
    expect(titleCaseHeading("$1,744.00")).toBe("$1,744.00");
  });
});
