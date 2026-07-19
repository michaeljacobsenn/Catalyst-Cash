import { describe, expect, it } from "vitest";
import type { UserIntentId } from "../../types/index.js";
import { promoteIntent, updateIntentSelection } from "./IntentSelector.js";

describe("intent selection behavior", () => {
  it("toggles selection on tap, including deselecting a secondary goal in one tap", () => {
    let intents: UserIntentId[] = [];
    intents = updateIntentSelection(intents, "escape_debt");
    intents = updateIntentSelection(intents, "build_savings");
    expect(intents).toEqual(["escape_debt", "build_savings"]);

    intents = updateIntentSelection(intents, "build_savings");
    expect(intents).toEqual(["escape_debt"]);

    intents = updateIntentSelection(intents, "escape_debt");
    expect(intents).toEqual([]);
  });

  it("allows every real goal while preserving selection order", () => {
    const goals: UserIntentId[] = [
      "escape_debt",
      "stop_paycheck_cycle",
      "cut_subscriptions",
      "maximize_rewards",
      "build_savings",
      "grow_wealth",
    ];
    const intents = goals.reduce<UserIntentId[]>((current, goal) => updateIntentSelection(current, goal), []);
    expect(intents).toEqual(goals);
  });

  it("keeps explore exclusive with real goals", () => {
    expect(updateIntentSelection(["escape_debt", "build_savings"], "explore")).toEqual(["explore"]);
    expect(updateIntentSelection(["explore"], "escape_debt")).toEqual(["escape_debt"]);
    expect(updateIntentSelection(["explore"], "explore")).toEqual([]);
  });

  it("promotes a selected goal to primary only via the explicit affordance", () => {
    const intents: UserIntentId[] = ["escape_debt", "build_savings", "grow_wealth"];
    expect(promoteIntent(intents, "grow_wealth")).toEqual(["grow_wealth", "escape_debt", "build_savings"]);
    expect(promoteIntent(intents, "escape_debt")).toEqual(intents);
    expect(promoteIntent(intents, "cut_subscriptions")).toEqual(intents);
  });
});
