import { describe, expect, it } from "vitest";
import { deriveEmptyDashboardSetupState } from "./emptyDashboardModel";

describe("deriveEmptyDashboardSetupState", () => {
  it("counts only live Plaid-linked records as connected while preserving every tracked account", () => {
    const state = deriveEmptyDashboardSetupState({
      cards: [
        { id: "manual_card" },
        { id: "linked_card", _plaidAccountId: "plaid_card" },
        { id: "fallback_card", _plaidAccountId: "stale_card", _plaidManualFallback: true },
      ],
      bankAccounts: [
        { id: "manual_bank" },
        { id: "linked_bank", _plaidAccountId: "plaid_bank" },
      ],
      plaidInvestments: [{ id: "inv_1", _plaidAccountId: "plaid_inv" }],
      renewals: [],
      financialConfig: {},
    });

    expect(state.hasConnectedAccounts).toBe(true);
    expect(state.connectedAccountCount).toBe(3);
    expect(state.hasTrackedAccounts).toBe(true);
    expect(state.trackedAccountCount).toBe(6);
    expect(state.completedSteps).toBe(1);
    expect(state.accuracyComplete).toBe(false);
  });

  it("does not describe manually added cards or banks as connected accounts", () => {
    const state = deriveEmptyDashboardSetupState({
      cards: [{ id: "manual_card" }],
      bankAccounts: [{ id: "manual_bank" }],
      financialConfig: {},
    });

    expect(state.hasTrackedAccounts).toBe(true);
    expect(state.trackedAccountCount).toBe(2);
    expect(state.hasConnectedAccounts).toBe(false);
    expect(state.connectedAccountCount).toBe(0);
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
    expect(state.hasTrackedAccounts).toBe(true);
    expect(state.trackedAccountCount).toBe(2);
    expect(state.connectedAccountCount).toBe(0);
    expect(state.trackedInputCount).toBe(4);
    expect(state.completedSteps).toBe(5);
    expect(state.totalSteps).toBe(5);
    expect(state.progressPct).toBe(100);
    expect(state.accuracyComplete).toBe(true);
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
    expect(state.accuracyComplete).toBe(false);
  });

  it("treats debts as goal-specific enrichment instead of a universal accuracy gate", () => {
    const state = deriveEmptyDashboardSetupState({
      cards: [{ id: "card_1" }],
      renewals: [{ id: "ren_1" }],
      financialConfig: {
        paycheckStandard: 900,
        weeklySpendAllowance: 300,
        emergencyFloor: 500,
        onboardingProfile: {
          version: 1,
          intents: ["escape_debt"],
          moneyFeeling: "treading_water",
          capturedAt: "2026-07-05T00:00:00.000Z",
          completedModules: [],
        },
      },
    });

    expect(state.intentChecklistSteps).toEqual([
      expect.objectContaining({ id: "intent-debts", title: "Add your debts", done: false }),
    ]);
    expect(state.completedSteps).toBe(5);
    expect(state.totalSteps).toBe(6);
    expect(state.accuracyComplete).toBe(true);
  });

  it("derives checklist completion for an explicitly selected non-primary intent", () => {
    const state = deriveEmptyDashboardSetupState({
      cards: [{ id: "card_1", balance: 300 }],
      renewals: [],
      checklistIntentId: "cut_subscriptions",
      financialConfig: {
        onboardingProfile: {
          version: 1,
          intents: ["escape_debt", "cut_subscriptions"],
          moneyFeeling: "treading_water",
          capturedAt: "2026-07-05T00:00:00.000Z",
          completedModules: [],
        },
      },
    });

    expect(state.intentChecklistSteps).toEqual([
      expect.objectContaining({ id: "intent-renewals", title: "Add your subscriptions", done: false }),
    ]);
  });
});
