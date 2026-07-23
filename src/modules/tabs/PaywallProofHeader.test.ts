import { describe, expect, it } from "vitest";

import { buildPaybackLabel, buildProofSummaryRows, getNonEstimatedProofComponentCents, getProofComponentCents } from "./PaywallProofHeader.js";

describe("PaywallProofHeader payback comparison", () => {
  it("uses numeric USD StoreKit pricing for the annual payback ratio", () => {
    expect(buildPaybackLabel(25_000, { amount: 119.99, currencyCode: "USD" })).toBe(
      "Non-estimated recorded savings are 2× the annual Pro price",
    );
  });

  it("keeps estimated and potential value out of the payback numerator", () => {
    const display = {
      period: "ytd" as const,
      totalFoundCents: 35_000,
      totalMissedCents: 5_000,
      components: [
        { component: "realized_rewards" as const, foundCents: 25_000, missedCents: 0, lines: [] },
        { component: "renewal_savings" as const, foundCents: 10_000, missedCents: 0, lines: [] },
        { component: "missed_rewards" as const, foundCents: 0, missedCents: 5_000, lines: [] },
      ],
      foundLines: [],
      missedLines: [],
      excludedDemo: false,
    };

    const rows = buildProofSummaryRows(display);
    expect(rows.reduce((sum, row) => sum + row.cents, 0)).toBe(35_000);
    expect(rows.map((row) => row.label)).toEqual(["Estimated Card Rewards", "Tracked Renewal Savings"]);
    expect(getProofComponentCents(display, ["renewal_savings", "move_savings"])).toBe(10_000);
    expect(buildPaybackLabel(10_000, { amount: 119.99, currencyCode: "USD" })).toBeNull();
  });

  it("excludes estimated renewal lines from price-payback claims", () => {
    const display = {
      period: "all_time" as const,
      totalFoundCents: 30_000,
      totalMissedCents: 0,
      components: [],
      foundLines: [
        { id: "renewal", component: "renewal_savings" as const, kind: "found" as const, cents: 20_000, label: "Renewal", detail: "Estimated", source: "Test", estimated: true },
        { id: "move", component: "move_savings" as const, kind: "found" as const, cents: 10_000, label: "Move", detail: "Recorded", source: "Test" },
      ],
      missedLines: [],
      excludedDemo: false,
    };

    expect(getNonEstimatedProofComponentCents(display, ["renewal_savings", "move_savings"])).toBe(10_000);
    expect(buildPaybackLabel(10_000, { amount: 119.99, currencyCode: "USD" })).toBeNull();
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
