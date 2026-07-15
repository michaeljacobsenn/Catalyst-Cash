import { describe, expect, it } from "vitest";

import {
  buildDashboardNextAction,
  computeScorePercentile,
  hasUsefulDashboardNextAction,
  normalizeDashboardStatus,
  splitDashboardSentences,
} from "./model";

describe("dashboard model helpers", () => {
  it("splits dashboard copy into trimmed sentences", () => {
    expect(splitDashboardSentences(" Protect cash now.  Route $450 to savings!  ")).toEqual([
      "Protect cash now.",
      "Route $450 to savings!",
    ]);
  });

  it("builds a next-action summary with label and amount extraction", () => {
    expect(
      buildDashboardNextAction({
        title: "Route $450 to savings this week.",
        detail: "Keep checking above your floor.",
        amount: null,
      })
    ).toEqual({
      clean: "Route $450 to Savings This Week · Keep checking above your floor.",
      headline: "Route $450 to Savings This Week",
      detail: "Keep checking above your floor.",
      amountMatch: null,
      amount: null,
      label: "Route Now",
    });
  });

  it("keeps a trailing next-action amount out of the detail copy", () => {
    expect(
      buildDashboardNextAction({
        title: "Fund Roth IRA.",
        detail: "Send $2,175.00 from Checking to Roth IRA.",
        amount: "$2,175.00",
      })
    ).toEqual({
      clean: "Fund Roth IRA · Send $2,175.00 from Checking to Roth IRA. · $2,175.00",
      headline: "Fund Roth IRA",
      detail: "Send $2,175.00 from Checking to Roth IRA.",
      amountMatch: "$2,175.00",
      amount: "$2,175.00",
      label: "Best Next Move",
    });
  });

  it("hides next moves that do not add a concrete amount or explanation", () => {
    expect(hasUsefulDashboardNextAction(null)).toBe(false);
    expect(
      hasUsefulDashboardNextAction(
        buildDashboardNextAction({
          title: "Protect near-term obligations.",
          detail: "Review the latest audit before changing today's plan.",
          amount: "$0.00",
        })
      )
    ).toBe(false);
    expect(
      hasUsefulDashboardNextAction(
        buildDashboardNextAction({
          title: "Protect near-term obligations.",
          detail: "Keep rent and utilities reserved before making an extra debt payment.",
          amount: "$1,744.00",
        })
      )
    ).toBe(true);
  });

  it("normalizes status strings and computes percentile bounds", () => {
    expect(normalizeDashboardStatus("green - stable")).toBe("GREEN");
    expect(normalizeDashboardStatus("yellow alert")).toBe("YELLOW");
    expect(normalizeDashboardStatus("")).toBe("UNKNOWN");
    expect(computeScorePercentile(0)).toBe(0);
    expect(computeScorePercentile(80)).toBeGreaterThan(50);
  });
});
