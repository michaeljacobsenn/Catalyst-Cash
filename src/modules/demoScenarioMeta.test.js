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

  it("keeps the canonical feature checklist aligned with the expanded tour", () => {
    const outline = getDemoFeatureOutline();

    expect(outline.find((section) => section.surface === "Dashboard")?.panels).toEqual(
      expect.arrayContaining(["Achievement badges", "Weekly challenge"])
    );
    expect(outline.find((section) => section.surface === "Budget")?.panels).toContain("30-day cash-flow calendar");
    expect(outline.find((section) => section.surface === "Rewards")?.panels).toEqual(
      expect.arrayContaining(["Loyalty programs", "Card incentives", "Reward caps"])
    );
    expect(outline.find((section) => section.surface === "Portfolio")?.panels).toEqual(
      expect.arrayContaining(["Debt payoff simulator", "What-if sandbox", "Installment debts"])
    );
    expect(outline.find((section) => section.surface === "History and exports")?.panels).toContain("28-week journey");
    expect(outline.find((section) => section.surface === "Bills")?.panels).toEqual(
      expect.arrayContaining(["Collapsible subscription savings", "Lifetime paid and price history", "Dismissible evidence signals", "Review deep links"])
    );
    expect(outline.find((section) => section.surface === "Bills")?.panels).not.toContain("Zombie subscription signal");
  });
});
