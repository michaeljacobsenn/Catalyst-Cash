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
  it("preserves dashboard order when no primary intent is set", () => {
    expect(orderDashboardSections(baseSections, null).map((section) => section.id)).toEqual([
      "valueProof",
      "opportunities",
      "setupChecklist",
      "safety",
      "overview",
    ]);
  });

  it("floats sections from the primary intent priority list", () => {
    const ordered = orderDashboardSections(baseSections, {
      version: 1,
      intents: ["stop_paycheck_cycle"],
      moneyFeeling: "stressed",
      capturedAt: "2026-07-05T00:00:00.000Z",
      completedModules: [],
    });

    expect(ordered.map((section) => section.id)).toEqual([
      "safety",
      "setupChecklist",
      "overview",
      "valueProof",
      "opportunities",
    ]);
  });
});
