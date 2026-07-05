import { describe, expect, it } from "vitest";
import type { OnboardingProfile } from "../../../types/index.js";
import { buildWizardFlow, clampWizardStep, getWizardModules } from "./flow.js";

function profile(intents: OnboardingProfile["intents"]): OnboardingProfile {
  return {
    version: 1,
    intents,
    moneyFeeling: "stable",
    capturedAt: "2026-07-05T00:00:00.000Z",
    completedModules: [],
  };
}

describe("setup wizard flow", () => {
  it("builds the no-intent full flow without the old Method screen", () => {
    expect(buildWizardFlow(null).map((page) => page.id)).toEqual([
      "welcome",
      "intent",
      "import",
      "pass1",
      "planPreview",
      "pass3",
      "done",
    ]);
  });

  it("dedupes modules across multiple intents in selection order", () => {
    const flow = buildWizardFlow(profile(["escape_debt", "stop_paycheck_cycle", "build_savings"]));
    expect(getWizardModules(profile(["escape_debt", "stop_paycheck_cycle", "build_savings"]))).toEqual(["debts", "safety"]);
    expect(flow.map((page) => page.id)).toEqual([
      "welcome",
      "intent",
      "import",
      "pass1",
      "debts",
      "safety",
      "planPreview",
      "pass3",
      "done",
    ]);
  });

  it("keeps Quick Start short but still asks intent before essentials", () => {
    expect(buildWizardFlow(profile(["cut_subscriptions"]), "quick").map((page) => page.id)).toEqual([
      "welcome",
      "intent",
      "pass1",
      "done",
    ]);
  });

  it("clamps stored draft steps to the rebuilt flow", () => {
    const flow = buildWizardFlow(profile(["maximize_rewards"]));
    expect(clampWizardStep(flow, -1)).toBe(0);
    expect(clampWizardStep(flow, 999)).toBe(flow.length - 1);
  });
});
