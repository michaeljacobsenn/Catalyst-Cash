import { describe, expect, it } from "vitest";

import {
  advanceExpiredDate,
  fmtDate,
  fmtLongDate,
  fmtMoney,
  parseCurrency,
  stripPaycheckParens,
} from "./format.js";

describe("format utilities", () => {
  it("parses and formats currency-like values", () => {
    expect(parseCurrency("($500.00)")).toBe(-500);
    expect(fmtMoney("1234.5")).toBe("$1,234.50");
    expect(fmtMoney("not money")).toBe("—");
  });

  it("formats short and long date labels", () => {
    expect(fmtDate("2024-01-15")).toBe("01-15-2024");
    expect(fmtLongDate("2024-01-15")).toBe("January 15, 2024");
  });

  it("advances expired recurrence dates and strips paycheck parentheticals", () => {
    expect(advanceExpiredDate("2025-01-15", 1, "months", "2026-03-01") >= "2026-03-01").toBe(true);
    expect(stripPaycheckParens("Pre-Paycheck (before deposit)\nPost-Paycheck (after deposit)")).toBe(
      "Pre-Paycheck\nPost-Paycheck"
    );
  });
});
