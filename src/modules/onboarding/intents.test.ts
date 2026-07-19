import { describe, expect, it } from "vitest";
import type { OnboardingProfile, UserIntentId } from "../../types/index.js";
import { INTENT_ORDER, INTENTS, getIntentDefinitions, getOnboardingPromptLines, getPrimaryIntent } from "./intents.js";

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
      expect(definition.notificationCopy.winback.title).toBeTruthy();
      expect(definition.notificationCopy.winback.body).toBeTruthy();
      expect(definition.notificationCopy.payday.title).toBeTruthy();
      expect(definition.notificationCopy.payday.body).toBeTruthy();
      expect(JSON.stringify(definition.notificationCopy)).not.toMatch(/\$|\d/);
      expect(definition.dashboardPriority.length).toBeGreaterThan(0);
      expect(definition.personalRuleSeed).toBeTruthy();
      expect(definition.planPreview({})).toBeTruthy();
    }
  });

  it("keeps the plan card near the front for every goal intent", () => {
    for (const intent of EXPECTED_INTENTS.filter((id) => id !== "explore")) {
      expect(INTENTS[intent].dashboardPriority.slice(0, 2)).toContain("yourPlan");
    }
  });

  it("defines paywall personalization for every non-explore goal intent", () => {
    const expectedGroups = ["audit", "negotiation", "other", "privacy", "rewards"];
    for (const intent of EXPECTED_INTENTS) {
      const definition = INTENTS[intent];
      if (intent === "explore") {
        expect(definition.paywallGroupOrder).toBeUndefined();
        expect(definition.paywallHighlight).toBeUndefined();
        continue;
      }
      expect([...definition.paywallGroupOrder || []].sort()).toEqual(expectedGroups);
      expect(definition.paywallGroupOrder).toHaveLength(expectedGroups.length);
      expect(definition.paywallHighlight).toBeTruthy();
      expect(definition.paywallHighlight).not.toMatch(/\$|\d|guarantee/i);
    }
  });

  it("never fabricates goal prompt lines from complete-setup coverage alone", () => {
    const profile: OnboardingProfile = {
      version: 1,
      intents: [],
      moneyFeeling: null,
      capturedAt: "2026-07-05T00:00:00.000Z",
      completedModules: [],
      allModules: true,
    };
    expect(getOnboardingPromptLines(profile)).toEqual([]);
    expect(getPrimaryIntent(profile)).toBeNull();
    expect(getIntentDefinitions(profile)).toEqual([]);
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
    expect(INTENTS.build_savings.planPreview({ financialConfig: { paycheckStandard: 1200, payFrequency: "weekly", weeklySpendAllowance: 700, savingsGoals: [{ targetAmount: 2000 }] } })?.metric).toBe("$2,000");
  });

  it("does not invent debt-free timing from paycheck minus variable spending", () => {
    const preview = INTENTS.escape_debt.planPreview({
      financialConfig: {
        currencyCode: "EUR",
        paycheckStandard: 2400,
        payFrequency: "bi-weekly",
        weeklySpendAllowance: 300,
        nonCardDebts: [{ name: "Loan", balance: 4200, minPayment: 0, apr: 0 }],
      },
      today: "2026-07-17",
    });

    expect(preview?.title).toBe("Debt Balance Captured");
    expect(preview?.metric).toContain("€");
    expect(preview?.metric).toContain("4,200");
    expect(preview?.body).toBe("1 balance captured.");
    expect(preview?.footnote).toMatch(/bills.*minimums.*interest/i);
    expect(JSON.stringify(preview)).not.toMatch(/debt-free|\b(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)\b/i);
  });

  it("does not turn paycheck inputs into a premature debt comparison", () => {
    const preview = INTENTS.escape_debt.planPreview({
      financialConfig: {
        incomeType: "hourly",
        hourlyRateNet: 25,
        typicalHours: 80,
        paycheckStandard: 9000,
        nonCardDebts: [{ name: "Loan", balance: 4200, minPayment: 0, apr: 0 }],
      },
    });

    expect(preview?.body).toBe("1 balance captured.");
    expect(JSON.stringify(preview)).not.toMatch(/paycheck|ratio|equivalent/i);
  });

  it("keeps the cash floor and weekly spending cap in separate units", () => {
    const preview = INTENTS.stop_paycheck_cycle.planPreview({
      financialConfig: { currencyCode: "USD", emergencyFloor: 800, weeklySpendAllowance: 300 },
    });

    expect(preview?.metric).toBe("$800");
    expect(preview?.body).toContain("$800 cash floor");
    expect(preview?.body).toContain("$300/week spending cap");
    expect(preview?.metric).not.toContain("1,100");
    expect(preview?.footnote).toMatch(/different units.*bill timing/i);
    expect(INTENTS.stop_paycheck_cycle.checklistSteps).toEqual([
      expect.objectContaining({
        title: "Set a Checking Floor",
        desc: "One protected floor makes paycheck timing less brittle.",
      }),
    ]);
  });

  it("shows a savings target without a date or contribution pace", () => {
    const preview = INTENTS.build_savings.planPreview({
      financialConfig: {
        currencyCode: "USD",
        paycheckStandard: 5000,
        payFrequency: "weekly",
        weeklySpendAllowance: 10,
        savingsGoals: [{ targetAmount: 2000, currentAmount: 500 }],
      },
    });

    expect(preview).toMatchObject({
      title: "Savings Target Captured",
      metric: "$2,000",
      numeric: true,
    });
    expect(preview?.body).toContain("$500 saved");
    expect(preview?.body).toContain("$1,500 to go");
    expect(preview?.footnote).toMatch(/audit checks bills and obligations before estimating timing/i);
    expect(JSON.stringify(preview)).not.toMatch(/\b(?:day|week|month|year)s?\b/i);
  });
});
