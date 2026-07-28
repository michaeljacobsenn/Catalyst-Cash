import { describe, expect, it } from "vitest";
import type { OnboardingProfile } from "../../types/index.js";
import { buildSetupReceipt } from "./setupReceiptModel.js";
import { assessPlanPreviewQuality, buildYourPlanCardItems, createPlanBaseline, parsePlanBaseline } from "./yourPlanModel.js";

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

  it("distinguishes a personal numeric result from inventory or generic setup", () => {
    expect(assessPlanPreviewQuality([
      { id: "escape_debt", title: "Debt plan", body: "Personal estimate", metric: "$8,000", numeric: true },
      { id: "maximize_rewards", title: "Rewards plan", body: "Inventory", metric: "2 cards", numeric: true },
    ])).toEqual({ numericCount: 2, personalValueCount: 1, personalValueReady: true });

    expect(assessPlanPreviewQuality([
      { id: "maximize_rewards", title: "Rewards plan", body: "Inventory", metric: "2 cards", numeric: true },
      { id: "explore", title: "Starter plan", body: "Run an audit" },
    ])).toEqual({ numericCount: 1, personalValueCount: 0, personalValueReady: false });
  });

  it("persists a chosen next action only when it belongs to the saved plan", () => {
    const baseline = createPlanBaseline({
      profile: profile(["cut_subscriptions", "build_savings"]),
      renewals: [{ name: "Streaming", amount: 20, interval: 1, intervalUnit: "months" }],
      selectedActionId: "cut_subscriptions",
    }, "2026-07-06T00:00:00.000Z");

    expect(baseline.nextActionId).toBe("cut_subscriptions");
    expect(parsePlanBaseline(baseline)?.nextActionId).toBe("cut_subscriptions");
    expect(parsePlanBaseline({ ...baseline, nextActionId: "explore" })?.nextActionId).toBeUndefined();
  });

  it("builds an ordered setup receipt from concrete details and keeps focus separate from goals", () => {
    const receipt = buildSetupReceipt({
      profile: profile(["escape_debt", "maximize_rewards"]),
      selectedActionId: "maximize_rewards",
      financialConfig: {
        paycheckStandard: 2400,
        weeklySpendAllowance: 300,
        nonCardDebts: [
          { name: "Loan", balance: 4200 },
          { name: "Empty loan", balance: 0 },
        ],
        emergencyFloor: 1000,
      },
      cards: [
        { id: "card-one", name: "Primary Card", balance: 250 },
        { id: "card-two", name: "Backup Card" },
      ],
      renewals: [
        { name: "Streaming", amount: 20, interval: 1, intervalUnit: "months" },
        { name: "Cancelled", amount: 15, interval: 1, intervalUnit: "months", isCancelled: true },
      ],
    });

    expect(receipt.goals.map(({ id }) => id)).toEqual(["escape_debt", "maximize_rewards"]);
    expect(receipt.includedDetails).toEqual([
      "Paycheck Amount",
      "Weekly Spending Limit",
      "2 Debt Balances",
      "1 Recurring Cost",
      "2 Cards",
      "Checking Floor",
    ]);
    expect(receipt.selectedFocusId).toBe("maximize_rewards");
    expect(receipt.startingPriority).toMatchObject({
      id: "maximize_rewards",
      title: "Protect Interest Before Rewards",
      metric: "$250 Balance",
    });
    expect(receipt.startingPriority?.footnote).toContain("No audit has run.");
    expect(receipt.quality).toEqual({ numericCount: 2, personalValueCount: 1, personalValueReady: true });
  });

  it("turns entered debt rates, minimums, and cash floor into a truthful first priority", () => {
    const receipt = buildSetupReceipt({
      profile: profile(["escape_debt"]),
      financialConfig: {
        currencyCode: "USD",
        emergencyFloor: 1000,
        nonCardDebts: [
          { name: "Medical Plan", balance: 2200, apr: 7.5, minPayment: 90 },
          { name: "Consolidation Loan", balance: 6400, apr: 18, minPayment: 110 },
        ],
      },
    });

    expect(receipt.startingPriority).toMatchObject({
      id: "escape_debt",
      title: "Review Consolidation Loan First",
      metric: "18% APR",
      numeric: true,
    });
    expect(receipt.startingPriority?.body).toContain("highest rate you entered across 2 balances");
    expect(receipt.startingPriority?.body).toContain("$200 in entered monthly minimums");
    expect(receipt.startingPriority?.body).toContain("$1,000 cash floor");
    expect(receipt.startingPriority?.footnote).toBe("Starting priority based only on the details you entered. No audit has run.");
  });

  it("uses the largest active recurring cost as a concrete review priority", () => {
    const receipt = buildSetupReceipt({
      profile: profile(["cut_subscriptions"]),
      financialConfig: { currencyCode: "USD" },
      renewals: [
        { name: "Cell Phone", amount: 75, interval: 1, intervalUnit: "months" },
        { name: "Annual App", amount: 120, interval: 1, intervalUnit: "years" },
        { name: "Cancelled Gym", amount: 90, interval: 1, intervalUnit: "months", isCancelled: true },
      ],
    });

    expect(receipt.startingPriority).toMatchObject({
      id: "cut_subscriptions",
      title: "Review Cell Phone First",
      metric: "$75/mo",
    });
    expect(receipt.startingPriority?.body).toContain("about $900/year");
    expect(receipt.startingPriority?.footnote).toContain("No audit has run.");
  });

  it("withholds unproven annual fees but uses explicit same-currency user confirmations", () => {
    const legacyReceipt = buildSetupReceipt({
      profile: profile(["maximize_rewards"]),
      financialConfig: { currencyCode: "USD" },
      cards: [{ id: "legacy-card", name: "Legacy Card", annualFee: 550 }],
    });
    expect(legacyReceipt.startingPriority).toBeNull();

    const confirmedReceipt = buildSetupReceipt({
      profile: profile(["maximize_rewards"]),
      financialConfig: { currencyCode: "USD" },
      cards: [{
        id: "confirmed-card",
        name: "Confirmed Card",
        annualFee: 95,
        annualFeeSource: "user_confirmed",
        annualFeeCurrencyCode: "USD",
      }],
    });
    expect(confirmedReceipt.startingPriority).toMatchObject({
      id: "maximize_rewards",
      title: "Review Confirmed Card's Fee Value",
      metric: "$95/year",
    });
  });

  it("does not present inventory as personal value and falls back to the first selected focus", () => {
    const receipt = buildSetupReceipt({
      profile: profile(["maximize_rewards", "grow_wealth"]),
      selectedActionId: "escape_debt",
      financialConfig: { track401k: true },
      cards: [{ id: "card-one", name: "Primary Card" }],
    });

    expect(receipt.selectedFocusId).toBe("maximize_rewards");
    expect(receipt.startingPriority).toBeNull();
    expect(receipt.quality.personalValueReady).toBe(false);
  });

  it("uses a linked card balance instead of a stale manual fallback in the setup receipt", () => {
    const receipt = buildSetupReceipt({
      profile: profile(["maximize_rewards"]),
      cards: [{ id: "linked-card", name: "Primary Card", balance: 250, _plaidBalance: 0 }],
    });

    expect(receipt.includedDetails).toEqual(["1 Card"]);
  });

  it("renders nothing for explore-only profiles and rejects malformed baselines", () => {
    expect(buildYourPlanCardItems({ profile: profile(["explore"]) }, null)).toEqual([]);
    expect(parsePlanBaseline(null)).toBeNull();
    expect(parsePlanBaseline({ capturedAt: 123, items: [] })).toBeNull();
  });
});
