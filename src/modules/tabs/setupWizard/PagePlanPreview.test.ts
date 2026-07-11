import { describe, expect, it } from "vitest";
import { parseAnimatableMetric } from "./PagePlanPreview.js";

describe("parseAnimatableMetric", () => {
  it("parses currency, count, and duration metrics", () => {
    expect(parseAnimatableMetric("$12,400")).toEqual({ prefix: "$", value: 12400, decimals: 0, suffix: "" });
    expect(parseAnimatableMetric("$85/mo")).toEqual({ prefix: "$", value: 85, decimals: 0, suffix: "/mo" });
    expect(parseAnimatableMetric("14 weeks")).toEqual({ prefix: "", value: 14, decimals: 0, suffix: " weeks" });
    expect(parseAnimatableMetric("3 cards")).toEqual({ prefix: "", value: 3, decimals: 0, suffix: " cards" });
  });

  it("keeps word-led metrics like payoff months static", () => {
    expect(parseAnimatableMetric("Aug 2027")).toBeNull();
  });
});
