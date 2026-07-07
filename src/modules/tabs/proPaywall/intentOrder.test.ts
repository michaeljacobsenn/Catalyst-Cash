import { describe, expect, it } from "vitest";
import type { UserIntentId } from "../../../types/index.js";
import { INTENT_ORDER, INTENTS } from "../../onboarding/intents.js";
import { PAYWALL_CONTEXT, orderUnlocksForDisplay } from "./copy.js";
import { resolvePaywallPersonalization } from "./intentOrder.js";

const REMOTE_ORDER = ["audit", "negotiation", "rewards", "privacy"];
const EXPECTED_INTENT_ORDER: Record<Exclude<UserIntentId, "explore">, string[]> = {
  escape_debt: ["audit", "negotiation", "privacy", "rewards", "other"],
  stop_paycheck_cycle: ["audit", "negotiation", "privacy", "rewards", "other"],
  cut_subscriptions: ["negotiation", "audit", "rewards", "privacy", "other"],
  maximize_rewards: ["rewards", "audit", "negotiation", "privacy", "other"],
  build_savings: ["audit", "privacy", "negotiation", "rewards", "other"],
  grow_wealth: ["audit", "privacy", "rewards", "negotiation", "other"],
};

function profile(intents: UserIntentId[], allModules = false) {
  return { intents, allModules };
}

function unlockIds(featureOrder: unknown) {
  return orderUnlocksForDisplay(featureOrder).map((unlock) => unlock.id);
}

describe("paywall intent personalization resolver", () => {
  it("keeps flag-off ordering byte-identical to today's remote feature order for every context and profile", () => {
    const today = unlockIds(REMOTE_ORDER);
    for (const source of Object.keys(PAYWALL_CONTEXT)) {
      expect(source).toBeTruthy();
      for (const intent of INTENT_ORDER) {
        const resolved = resolvePaywallPersonalization({
          featureOrder: REMOTE_ORDER,
          profile: profile([intent], true),
          flagEnabled: false,
        });
        expect(resolved.order).toBe(REMOTE_ORDER);
        expect(resolved.highlight).toBe("");
        expect(resolved.applied).toBe(false);
        expect(unlockIds(resolved.order)).toEqual(today);
      }
    }
  });

  it("applies the primary non-explore goal order and highlight when the flag is on", () => {
    for (const intent of Object.keys(EXPECTED_INTENT_ORDER) as Exclude<UserIntentId, "explore">[]) {
      const resolved = resolvePaywallPersonalization({
        featureOrder: REMOTE_ORDER,
        profile: profile([intent, "explore"], true),
        flagEnabled: true,
      });
      expect(resolved.order).toEqual(EXPECTED_INTENT_ORDER[intent]);
      expect(resolved.highlight).toBe(INTENTS[intent].paywallHighlight);
      expect(resolved.applied).toBe(true);
    }
  });

  it("falls through to remote order for no goal, explore, and complete-setup-only profiles", () => {
    for (const savedProfile of [null, profile([]), profile(["explore"]), profile([], true)]) {
      const resolved = resolvePaywallPersonalization({
        featureOrder: REMOTE_ORDER,
        profile: savedProfile,
        flagEnabled: true,
      });
      expect(resolved.order).toBe(REMOTE_ORDER);
      expect(resolved.highlight).toBe("");
      expect(resolved.applied).toBe(false);
      expect(unlockIds(resolved.order)).toEqual(unlockIds(REMOTE_ORDER));
    }
  });
});
