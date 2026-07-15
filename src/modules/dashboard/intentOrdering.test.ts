import { describe, expect, it } from "vitest";
import { orderDashboardSections } from "./intentOrdering";

const baseSections = [
  { id: "valueProof", content: "value" },
  { id: "opportunities", content: "opportunities" },
  { id: "setupChecklist", content: "setup" },
  { id: "safety", content: "safety" },
  { id: "overview", content: "overview" },
];

describe("orderDashboardSections", () => {
  it("uses the default ROI order when no primary intent is set", () => {
    expect(orderDashboardSections(baseSections, null).map((section) => section.id)).toEqual([
      "overview",
      "safety",
      "opportunities",
      "valueProof",
      "setupChecklist",
    ]);
  });

  it("keeps glanceable money panels ahead of intent-personalized panels", () => {
    const ordered = orderDashboardSections(baseSections, {
      version: 1,
      intents: ["stop_paycheck_cycle"],
      moneyFeeling: "stressed",
      capturedAt: "2026-07-05T00:00:00.000Z",
      completedModules: [],
    });

    expect(ordered.map((section) => section.id)).toEqual([
      "overview",
      "safety",
      "setupChecklist",
      "opportunities",
      "valueProof",
    ]);
  });

  it("puts signals and the interactive weekly decision ahead of deeper context", () => {
    const sections = [
      { id: "achievements", content: "progress" },
      { id: "yourPlan", content: "plan" },
      { id: "overview", content: "accounts" },
      { id: "dailyBrief", content: "weekly" },
      { id: "weeklyFocus", content: "focus" },
      { id: "alerts", content: "signals" },
      { id: "safety", content: "safety" },
    ];

    expect(orderDashboardSections(sections, null).map((section) => section.id)).toEqual([
      "alerts",
      "dailyBrief",
      "weeklyFocus",
      "overview",
      "safety",
      "yourPlan",
      "achievements",
    ]);
  });
});
