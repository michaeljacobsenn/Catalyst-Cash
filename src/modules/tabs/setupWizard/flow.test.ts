import { describe, expect, it } from "vitest";
import type { OnboardingProfile } from "../../../types/index.js";
import { INTENTS } from "../../onboarding/intents.js";
import { buildWizardFlow, clampWizardStep, getWizardDisplayProgress, getWizardModules, getWizardStagePosition, WIZARD_PROGRESS_TOTAL } from "./flow.js";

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
      "done",
    ]);
    expect(flow.find((page) => page.id === "safety")).toMatchObject({
      title: "Cash Safety",
      subtitle: "Protect a checking floor and add a savings goal if it helps.",
    });
  });

  it("covers every module via the complete-setup flag, goal modules first", () => {
    const allModules = Array.from(new Set(Object.values(INTENTS).flatMap((definition) => definition.modules))).sort();
    expect([...getWizardModules(profile([], true))].sort()).toEqual(allModules);
    expect(getWizardModules(profile([], true))).toEqual(["debts", "subscriptions", "cards", "safety"]);
    // Chosen goals keep their modules at the front; coverage fills in the rest.
    expect(getWizardModules(profile(["grow_wealth"], true))).toEqual(["safety", "debts", "subscriptions", "cards"]);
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

  it("keeps display progress monotonic and fixed across optional modules and trial eligibility", () => {
    const flows = [
      buildWizardFlow(null, "full", { trialEligible: false }),
      buildWizardFlow(profile(["escape_debt"]), "full", { trialEligible: true }),
      buildWizardFlow(profile(["grow_wealth"], true), "full", { trialEligible: true }),
      buildWizardFlow(profile(["explore"]), "quick", { trialEligible: true }),
      buildWizardFlow(profile(["cut_subscriptions"]), "quick", { trialEligible: true }),
    ];

    for (const flow of flows) {
      const progress = flow.map((page) => getWizardDisplayProgress(page.id));
      expect(progress.every((item) => item.totalSteps === WIZARD_PROGRESS_TOTAL)).toBe(true);
      expect(progress.map((item) => item.currentStep)).toEqual(
        [...progress.map((item) => item.currentStep)].sort((left, right) => left - right)
      );
      expect(progress[0]).toEqual({ currentStep: 0, totalSteps: 5 });
      expect(progress.at(-1)).toEqual({ currentStep: 4, totalSteps: 5 });
    }

    expect(getWizardDisplayProgress("intent")).toEqual({ currentStep: 1, totalSteps: 5 });
    expect(getWizardDisplayProgress("debts")).toEqual(getWizardDisplayProgress("pass1"));
    expect(getWizardDisplayProgress("trialOffer")).toEqual(getWizardDisplayProgress("planPreview"));
  });

  it("shows honest within-stage progress without counting the optional trial choice", () => {
    const flow = buildWizardFlow(profile(["escape_debt", "build_savings"]), "full", { trialEligible: true });
    expect(getWizardStagePosition(flow, "import")).toBeNull();
    expect(getWizardStagePosition(flow, "pass1")).toEqual({ current: 1, total: 3 });
    expect(getWizardStagePosition(flow, "safety")).toEqual({ current: 3, total: 3 });
    expect(getWizardStagePosition(flow, "planPreview")).toBeNull();
    expect(getWizardStagePosition(flow, "trialOffer")).toBeNull();
  });

  it("clamps stored draft steps to the rebuilt flow", () => {
    const flow = buildWizardFlow(profile(["maximize_rewards"]));
    expect(clampWizardStep(flow, -1)).toBe(0);
    expect(clampWizardStep(flow, 999)).toBe(flow.length - 1);
  });
});
