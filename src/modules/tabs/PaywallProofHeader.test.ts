import { describe, expect, it } from "vitest";

import { buildPaybackLabel } from "./PaywallProofHeader.js";

describe("PaywallProofHeader payback comparison", () => {
  it("uses numeric USD StoreKit pricing for the annual payback ratio", () => {
    expect(buildPaybackLabel(25_000, { amount: 119.99, currencyCode: "USD" })).toBe(
      "Tracked value is 2× the annual Pro price",
    );
  });

  it("suppresses the ratio for non-USD pricing instead of applying silent FX", () => {
    expect(buildPaybackLabel(25_000, { amount: 99.99, currencyCode: "EUR" })).toBeNull();
  });

  it("does not parse localized display strings or accept incomplete numeric input", () => {
    expect(buildPaybackLabel(25_000, "119,99 €")).toBeNull();
    expect(buildPaybackLabel(25_000, { amount: 0, currencyCode: "USD" })).toBeNull();
    expect(buildPaybackLabel(25_000, { amount: 119.99, currencyCode: "" })).toBeNull();
  });
});
