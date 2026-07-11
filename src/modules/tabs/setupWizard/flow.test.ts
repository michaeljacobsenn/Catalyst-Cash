import { describe, expect, it } from "vitest";
import type { OnboardingProfile } from "../../../types/index.js";
import { INTENTS } from "../../onboarding/intents.js";
import { buildWizardFlow, clampWizardStep, getWizardModules } from "./flow.js";

function profile(intents: OnboardingProfile["intents"], allModules = false): OnboardingProfile {
  return {
    version: 1,
    intents,
    moneyFeeling: "stable",
    capturedAt: "2026-07-05T00:00:00.000Z",
    completedModules: [],
    allModules,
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

  it("covers every module via the complete-setup flag, goal modules first", () => {
    const allModules = Array.from(new Set(Object.values(INTENTS).flatMap((definition) => definition.modules))).sort();
    expect([...getWizardModules(profile([], true))].sort()).toEqual(allModules);
    expect(getWizardModules(profile([], true))).toEqual(["debts", "subscriptions", "cards", "safety", "wealth"]);
    // Chosen goals keep their modules at the front; coverage fills in the rest.
    expect(getWizardModules(profile(["grow_wealth"], true))).toEqual(["wealth", "debts", "subscriptions", "cards", "safety"]);
  });

  it("gives Quick Start users with real goals the plan preview before done", () => {
    expect(buildWizardFlow(profile(["cut_subscriptions"]), "quick").map((page) => page.id)).toEqual([
      "welcome",
      "intent",
      "pass1",
      "planPreview",
      "done",
    ]);
  });

  it("adds the trial offer before done when client visibility is eligible", () => {
    expect(buildWizardFlow(profile(["escape_debt"]), "full", { trialEligible: true }).map((page) => page.id)).toEqual([
      "welcome",
      "intent",
      "import",
      "pass1",
      "debts",
      "planPreview",
      "pass3",
      "trialOffer",
      "done",
    ]);
    expect(buildWizardFlow(profile(["escape_debt"]), "full", { trialEligible: false }).map((page) => page.id)).not.toContain("trialOffer");
    expect(buildWizardFlow(profile(["cut_subscriptions"]), "quick", { trialEligible: true }).map((page) => page.id)).toEqual([
      "welcome",
      "intent",
      "pass1",
      "planPreview",
      "trialOffer",
      "done",
    ]);
  });

  it("keeps the trial offer off the explore-only Quick Start path", () => {
    expect(buildWizardFlow(profile(["explore"]), "quick", { trialEligible: true }).map((page) => page.id)).toEqual([
      "welcome",
      "intent",
      "pass1",
      "done",
    ]);
  });

  it("keeps Quick Start shortest for explore-only and no-goal users", () => {
    expect(buildWizardFlow(profile(["explore"]), "quick").map((page) => page.id)).toEqual([
      "welcome",
      "intent",
      "pass1",
      "done",
    ]);
    expect(buildWizardFlow(null, "quick").map((page) => page.id)).toEqual([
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
