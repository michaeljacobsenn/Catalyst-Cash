import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { parseAnimatableMetric } from "./PagePlanPreview.js";

const source = readFileSync(new URL("./PagePlanPreview.tsx", import.meta.url), "utf8");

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

  it("keeps the title ahead of audit refinement and uses structured plan cards", () => {
    expect(source.indexOf("your plan is ready")).toBeLessThan(source.indexOf("Refined by your first audit"));
    expect(source).toContain("<article");
    expect(source).toContain("Starting signal");
    expect(source).toContain("item.footnote");
    expect(source).toContain("planCardIn");
    expect(source).toContain("reducedMotion ? \"none\"");
  });

  it("keeps a substantive plan-building pre-state and preview telemetry", () => {
    expect(source).toContain("Shaping a calm first view");
    expect(source).toContain("Mapping your priorities");
    expect(source).toContain("setup_plan_preview_shown");
    expect(source).toContain("<AnimatedMetric");
  });
});
