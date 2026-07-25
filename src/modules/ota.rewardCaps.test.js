import { describe, expect, it } from "vitest";

import { validateCatalogPayload } from "./ota.js";

describe("OTA reward cap payload validation", () => {
  it("accepts the exact $500,000 annual cap boundary", () => {
    expect(validateCatalogPayload({
      "Boundary Card": {
        currency: "POINTS",
        "catch-all": 1,
        caps: {
          flight: { amount: 500_000, period: "year" },
        },
      },
    })).toBe(true);
  });

  it.each([
    null,
    false,
    "",
    "500000",
    Number.POSITIVE_INFINITY,
    500_000.01,
  ])("rejects malformed or oversized scalar caps: %p", (amount) => {
    expect(validateCatalogPayload({
      "Invalid Cap Card": {
        currency: "POINTS",
        "catch-all": 1,
        caps: { flight: amount },
        capPeriods: { flight: "year" },
      },
    })).toBe(false);
  });

  it("rejects malformed structured caps and unsupported periods", () => {
    expect(validateCatalogPayload({
      "String Structured Cap Card": {
        currency: "POINTS",
        "catch-all": 1,
        caps: { flight: { amount: "500000", period: "year" } },
      },
    })).toBe(false);
    expect(validateCatalogPayload({
      "Unknown Period Card": {
        currency: "POINTS",
        "catch-all": 1,
        caps: { flight: { amount: 500_000, period: "lifetime" } },
      },
    })).toBe(false);
    expect(validateCatalogPayload({
      "Invalid Cap Period Map Card": {
        currency: "POINTS",
        "catch-all": 1,
        caps: { flight: 500_000 },
        capPeriods: { flight: "calendar-year" },
      },
    })).toBe(false);
  });
});
