import { describe, expect, it } from "vitest";

import { getDemoFeatureOutline, getDemoScenarioMeta } from "./demoScenarioMeta.js";

describe("demo scenario meta", () => {
  it("surfaces the 2.1.2 personalization story in the tour outline", () => {
    const outline = getDemoFeatureOutline();

    expect(outline.find((section) => section.surface === "Your Plan")?.panels).toEqual(
      expect.arrayContaining(["Setup baseline", "Goal progress", "Primary goal focus"])
    );
    expect(outline.find((section) => section.surface === "Ask AI")?.panels).toEqual(
      expect.arrayContaining(["Goal-aware answers", "Money-feeling tone"])
    );
  });

  it("calls out Your Plan progress on later demo stages", () => {
    for (const scenarioId of ["debt_reset", "steady_builder", "wealth_builder"]) {
      expect(getDemoScenarioMeta(scenarioId).highlights).toEqual(
        expect.arrayContaining([expect.objectContaining({ surface: "Your Plan" })])
      );
    }
  });
});
