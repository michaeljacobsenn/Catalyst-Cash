import { describe, expect, it } from "vitest";
import { deriveEmptyDashboardSetupState } from "./emptyDashboardModel";

describe("deriveEmptyDashboardSetupState", () => {
  it("treats banks and plaid investments as connected accounts, not just cards", () => {
    const state = deriveEmptyDashboardSetupState({
      cards: [],
      bankAccounts: [{ id: "bank_1" }],
      plaidInvestments: [{ id: "inv_1" }],
      renewals: [],
      financialConfig: {},
    });

    expect(state.hasConnectedAccounts).toBe(true);
    expect(state.connectedAccountCount).toBe(2);
    expect(state.completedSteps).toBe(0);
  });

  it("tracks dashboard setup progress with the same foundation inputs as settings", () => {
    const state = deriveEmptyDashboardSetupState({
      cards: [{ id: "card_1" }],
      bankAccounts: [{ id: "bank_1" }],
      renewals: [{ id: "ren_1" }, { id: "ren_2" }],
      financialConfig: {
        paycheckStandard: 900,
        weeklySpendAllowance: 300,
        emergencyFloor: 500,
      },
    });

    expect(state.hasProfile).toBe(true);
    expect(state.hasIncome).toBe(true);
    expect(state.hasWeeklySpendingLimit).toBe(true);
    expect(state.hasEmergencyFloor).toBe(true);
    expect(state.hasTrackedCards).toBe(true);
    expect(state.connectedAccountCount).toBe(2);
    expect(state.connectedInputCount).toBe(4);
    expect(state.completedSteps).toBe(5);
    expect(state.totalSteps).toBe(5);
    expect(state.progressPct).toBe(100);
  });

  it("appends primary-intent checklist steps and counts completed intent inputs", () => {
    const state = deriveEmptyDashboardSetupState({
      cards: [{ id: "card_1", balance: 300 }],
      bankAccounts: [],
      renewals: [],
      financialConfig: {
        onboardingProfile: {
          version: 1,
          intents: ["escape_debt", "build_savings"],
          moneyFeeling: "treading_water",
          capturedAt: "2026-07-05T00:00:00.000Z",
          completedModules: [],
        },
      },
    });

    expect(state.intentChecklistSteps).toEqual([
      expect.objectContaining({ id: "intent-debts", title: "Add your debts", done: true }),
    ]);
    expect(state.completedSteps).toBe(2);
    expect(state.totalSteps).toBe(6);
  });
});
