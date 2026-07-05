import { describe, expect, it } from "vitest";
import { buildCSV } from "./helpers.js";

describe("transaction feed CSV safety", () => {
  it("neutralizes spreadsheet formulas in text fields", () => {
    const csv = buildCSV([
      {
        date: "2026-03-03",
        description: '=HYPERLINK("https://example.test")',
        amount: 12.34,
        isCredit: false,
        category: "+SUM(A1:A2)",
        accountName: "-Checking",
        institution: "@Bank",
        pending: false,
      },
    ]);

    expect(csv).toContain('"\'=HYPERLINK(""https://example.test"")"');
    expect(csv).toContain('"\'-Checking"');
    expect(csv).toContain('"\'@Bank"');
  });
});
