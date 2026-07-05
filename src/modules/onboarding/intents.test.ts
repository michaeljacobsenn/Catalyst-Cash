import { describe, expect, it } from "vitest";
import type { OnboardingProfile, UserIntentId } from "../../types/index.js";
import { FULL_SETUP_INTENTS } from "./fullSetup.js";
import { INTENT_ORDER, INTENTS, getIntentDefinitions, getPrimaryIntent } from "./intents.js";

const EXPECTED_INTENTS: UserIntentId[] = [
  "escape_debt",
  "stop_paycheck_cycle",
  "cut_subscriptions",
  "maximize_rewards",
  "build_savings",
  "grow_wealth",
  "explore",
];

describe("onboarding intent registry", () => {
  it("defines every supported intent with downstream fields", () => {
    expect(INTENT_ORDER).toEqual(EXPECTED_INTENTS);
    for (const intent of EXPECTED_INTENTS) {
      const definition = INTENTS[intent];
      expect(definition.id).toBe(intent);
      expect(definition.label).toBeTruthy();
      expect(definition.sub).toBeTruthy();
      expect(definition.glyph).toBeTruthy();
      expect(definition.promptLine).toBeTruthy();
      expect(definition.notificationCopy.title).toBeTruthy();
      expect(definition.notificationCopy.body).toBeTruthy();
      expect(definition.dashboardPriority.length).toBeGreaterThan(0);
      expect(definition.personalRuleSeed).toBeTruthy();
      expect(definition.planPreview({})).toBeTruthy();
    }
  });

  it("keeps the complete setup shortcut under four intents while covering every module", () => {
    const targetModules = Array.from(new Set(Object.values(INTENTS).flatMap((definition) => definition.modules))).sort();
    const shortcutModules = Array.from(new Set(FULL_SETUP_INTENTS.flatMap((intent) => INTENTS[intent].modules))).sort();

    expect(FULL_SETUP_INTENTS.length).toBeLessThanOrEqual(4);
    expect(shortcutModules).toEqual(targetModules);
  });

  it("keeps first selected intent as primary and drops unknown ids", () => {
    const profile = {
      version: 1,
      intents: ["cut_subscriptions", "escape_debt", "cut_subscriptions", "missing" as UserIntentId],
      moneyFeeling: "stressed",
      capturedAt: "2026-07-05T00:00:00.000Z",
      completedModules: [],
    } satisfies OnboardingProfile;

    expect(getPrimaryIntent(profile)).toBe("cut_subscriptions");
    expect(getIntentDefinitions(profile).map((definition) => definition.id)).toEqual(["cut_subscriptions", "escape_debt"]);
  });

  it("produces deterministic numeric previews only when inputs are present", () => {
    expect(INTENTS.cut_subscriptions.planPreview({ renewals: [] })?.numeric).toBeUndefined();
    expect(INTENTS.cut_subscriptions.planPreview({ renewals: [{ name: "Streaming", amount: 20, interval: 1, intervalUnit: "months" }] })?.metric).toBe("$20/mo");
    expect(INTENTS.build_savings.planPreview({ financialConfig: { paycheckStandard: 1200, payFrequency: "weekly", weeklySpendAllowance: 700, savingsGoals: [{ targetAmount: 2000 }] } })?.metric).toBe("4 weeks");
  });
});
