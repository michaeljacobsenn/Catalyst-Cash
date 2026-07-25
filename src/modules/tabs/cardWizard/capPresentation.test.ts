import { describe, expect, it } from "vitest";

import { formatCapPeriodLong, formatCapPeriodShort } from "./capPresentation.js";

describe("reward cap period presentation", () => {
  it.each([
    ["month", "mo", "calendar month"],
    ["quarter", "qtr", "calendar quarter"],
    ["statement", "statement", "statement cycle"],
    ["year", "yr", "calendar year"],
    [null, "cycle", "cycle"],
  ])("formats %s without hiding calendar semantics", (period, shortLabel, longLabel) => {
    expect(formatCapPeriodShort(period)).toBe(shortLabel);
    expect(formatCapPeriodLong(period)).toBe(longLabel);
  });
});
