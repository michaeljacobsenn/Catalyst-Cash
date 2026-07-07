import { describe, expect, it } from "vitest";
import type { OnboardingProfile } from "../../types/index.js";
import { buildYourPlanCardItems, createPlanBaseline, parsePlanBaseline } from "./yourPlanModel.js";

function profile(intents: OnboardingProfile["intents"]): OnboardingProfile {
  return {
    version: 1,
    intents,
    moneyFeeling: "stable",
    capturedAt: "2026-07-06T00:00:00.000Z",
    completedModules: [],
  };
}

describe("yourPlanModel", () => {
  it("uses the shared deterministic preview builder and shows changed numeric baselines", () => {
    const onboardingProfile = profile(["cut_subscriptions"]);
    const baseline = createPlanBaseline({
      profile: onboardingProfile,
      renewals: [{ name: "Streaming", amount: 20, interval: 1, intervalUnit: "months" }],
    }, "2026-07-06T00:00:00.000Z");

    const items = buildYourPlanCardItems({
      profile: onboardingProfile,
      renewals: [{ name: "Streaming", amount: 30, interval: 1, intervalUnit: "months" }],
    }, baseline);

    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ metric: "$30/mo", numeric: true, baselineMetric: "$20/mo" });
  });

  it("does not invent a baseline delta for nonnumeric, missing, or newly added metrics", () => {
    const onboardingProfile = profile(["cut_subscriptions", "maximize_rewards"]);
    const baseline = createPlanBaseline({ profile: onboardingProfile, renewals: [], cards: [] });
    const current = buildYourPlanCardItems({
      profile: onboardingProfile,
      renewals: [],
      cards: [{ id: "card-one", name: "Card" }],
    }, baseline);

    expect(current.find((item) => item.id === "cut_subscriptions")?.metric).toBeUndefined();
    expect(current.find((item) => item.id === "cut_subscriptions")?.baselineMetric).toBeUndefined();
    expect(current.find((item) => item.id === "maximize_rewards")?.metric).toBe("1 card");
    expect(current.find((item) => item.id === "maximize_rewards")?.baselineMetric).toBeUndefined();

    const newlyAdded = buildYourPlanCardItems({ profile: profile(["build_savings"]), financialConfig: {} }, baseline);
    expect(newlyAdded[0]?.baselineMetric).toBeUndefined();
  });

  it("renders nothing for explore-only profiles and rejects malformed baselines", () => {
    expect(buildYourPlanCardItems({ profile: profile(["explore"]) }, null)).toEqual([]);
    expect(parsePlanBaseline(null)).toBeNull();
    expect(parsePlanBaseline({ capturedAt: 123, items: [] })).toBeNull();
  });
});
