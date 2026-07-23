/* @vitest-environment jsdom */
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const testState = vi.hoisted(() => ({
  audit: { current: null as unknown },
  portfolio: { cards: [] as unknown[], bankAccounts: [] as unknown[], renewals: [] as unknown[] },
  settings: { financialConfig: { customValuations: {} } },
  loadRewardContext: vi.fn(),
  loadOutcomes: vi.fn(),
  loadSnoozes: vi.fn(),
  loadDispositions: vi.fn(),
  dismiss: vi.fn(),
  restoreOne: vi.fn(),
  restoreAll: vi.fn(),
  markNotRelevant: vi.fn(),
  restoreNotRelevantOne: vi.fn(),
  restoreNotRelevantAll: vi.fn(),
  resetPreferences: vi.fn(),
  detectRenewals: vi.fn(),
  build: vi.fn(),
}));

vi.mock("../contexts/AuditContext.js", () => ({
  useAudit: () => testState.audit,
}));
vi.mock("../contexts/PortfolioContext.js", () => ({
  usePortfolio: () => testState.portfolio,
}));
vi.mock("../contexts/SettingsContext.js", () => ({
  useSettings: () => testState.settings,
}));
vi.mock("../demoReset.js", () => ({
  isDemoFinancialConfig: () => false,
}));
vi.mock("../rewardsDecisionContext.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../rewardsDecisionContext.js")>()),
  loadRewardDecisionContext: testState.loadRewardContext,
}));
vi.mock("../storedTransactions.js", () => ({
  STORED_TRANSACTIONS_UPDATED_EVENT: "stored-transactions-updated",
}));
vi.mock("../signupBonuses.js", () => ({
  SIGNUP_BONUSES_UPDATED_EVENT: "signup-bonuses-updated",
}));
vi.mock("../subscriptionSavingsOutcomes.js", () => ({
  SUBSCRIPTION_SAVINGS_OUTCOMES_UPDATED_EVENT: "subscription-savings-outcomes-updated",
  loadSubscriptionSavingsOutcomes: testState.loadOutcomes,
  doesSavingsOutcomeMatchRenewal: (
    renewalId: string,
    renewal: { renewalId?: string; id?: string }
  ) => renewalId === renewal.renewalId || renewalId === renewal.id,
}));
vi.mock("../tabs/transactionFeed/merchantCategoryRules", () => ({
  MERCHANT_CATEGORY_RULES_UPDATED_EVENT: "merchant-category-rules-updated",
}));
vi.mock("../tabs/renewals/display.js", () => ({
  getAuditSavingsSection: () => null,
}));
vi.mock("../tabs/renewals/savingsModel.js", () => ({
  detectRenewalSavingsOpportunities: testState.detectRenewals,
}));
vi.mock("./dismissals.js", () => ({
  POTENTIAL_OPPORTUNITY_SNOOZES_UPDATED_EVENT: "potential-opportunity-snoozes-updated",
  loadPotentialOpportunitySnoozes: testState.loadSnoozes,
  loadPotentialOpportunityDispositions: testState.loadDispositions,
  dismissPotentialOpportunity: testState.dismiss,
  restoreDismissedPotentialOpportunity: testState.restoreOne,
  restoreDismissedPotentialOpportunities: testState.restoreAll,
  markPotentialOpportunityNotRelevant: testState.markNotRelevant,
  restoreNotRelevantPotentialOpportunity: testState.restoreNotRelevantOne,
  restoreNotRelevantPotentialOpportunities: testState.restoreNotRelevantAll,
  resetPotentialOpportunityPreferences: testState.resetPreferences,
}));
vi.mock("./model.js", () => ({
  buildPotentialOpportunities: testState.build,
}));

import type { PotentialOpportunityItem } from "./model";
import { usePotentialOpportunities } from "./usePotentialOpportunities";

const ITEM: PotentialOpportunityItem = {
  id: "missed-rewards:evidence",
  sourceKey: "missed-rewards:habit",
  sourceType: "missed_rewards",
  title: "Review Better Card Choices",
  detail: "Two matched purchases have a material modeled rewards delta.",
  actionLabel: "Review Ledger rows",
  action: "review_best_card",
  amountCents: 1200,
  observedAt: "2026-07-21",
  rankScore: 80,
};

function resultForSnoozes(snoozes: Array<{
  id?: string;
  sourceKey?: string;
  resumeAt?: string;
}> = [], referenceTime?: string, dispositions: Array<{ id?: string; status?: string }> = []) {
  const referenceTimeMs = new Date(String(referenceTime || "")).getTime();
  const isSnoozed = snoozes.some((record) => {
    if (record.id !== ITEM.id && record.sourceKey !== ITEM.sourceKey) return false;
    const resumeAtMs = new Date(String(record.resumeAt || "")).getTime();
    return !Number.isFinite(referenceTimeMs) || !Number.isFinite(resumeAtMs) || resumeAtMs > referenceTimeMs;
  });
  const isNotRelevant = dispositions.some((record) =>
    record.status === "not_relevant" && record.id === ITEM.id
  );
  return {
    items: isSnoozed || isNotRelevant ? [] : [ITEM],
    dismissedItems: isSnoozed && !isNotRelevant ? [{ ...ITEM, snoozedUntil: "2026-08-20" }] : [],
    notRelevantItems: isNotRelevant ? [ITEM] : [],
    excludedDemo: false,
    sourceTypes: isSnoozed ? [] : ["missed_rewards"],
    sourceCountBucket: isSnoozed ? "0" : "1",
    dismissedCount: isSnoozed ? 1 : 0,
    notRelevantCount: isNotRelevant ? 1 : 0,
  };
}

beforeEach(() => {
  testState.audit.current = null;
  testState.portfolio.cards = [];
  testState.portfolio.bankAccounts = [];
  testState.portfolio.renewals = [];
  testState.loadRewardContext.mockReset().mockResolvedValue({
    missedRewards: null,
    signupBonusProgress: [],
    transactionsStale: false,
  });
  testState.loadOutcomes.mockReset().mockResolvedValue([]);
  testState.loadSnoozes.mockReset().mockResolvedValue([]);
  testState.loadDispositions.mockReset().mockResolvedValue([]);
  testState.dismiss.mockReset();
  testState.restoreOne.mockReset();
  testState.restoreAll.mockReset();
  testState.markNotRelevant.mockReset();
  testState.restoreNotRelevantOne.mockReset();
  testState.restoreNotRelevantAll.mockReset();
  testState.resetPreferences.mockReset();
  testState.detectRenewals.mockReset().mockReturnValue([]);
  testState.build.mockReset().mockImplementation((input: {
    referenceTime?: string;
    snoozes?: Array<{ id?: string; sourceKey?: string; resumeAt?: string }>;
    dispositions?: Array<{ id?: string; status?: string }>;
    pinnedSourceKey?: string | null;
  }) => resultForSnoozes(Array.from(input.snoozes || []), input.referenceTime, Array.from(input.dispositions || [])));
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe("usePotentialOpportunities", () => {
  it("keeps the last-good panel visible when a snooze write fails", async () => {
    testState.dismiss.mockRejectedValue(new Error("write failed"));
    const { result } = renderHook(() => usePotentialOpportunities({ isPro: true }));

    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.items).toEqual([ITEM]);

    await act(async () => {
      await result.current.dismissOpportunity(ITEM);
    });

    expect(result.current.items).toEqual([ITEM]);
    expect(result.current.unavailable).toBe(false);
    expect(result.current.preferenceError).toContain("Could not snooze");
    expect(result.current.recentlySnoozedItem).toBeNull();
  });

  it("supports successful snooze plus transient undo with the full stable identity", async () => {
    const record = {
      id: ITEM.id,
      sourceKey: ITEM.sourceKey,
      snoozedAt: "2026-07-21T12:00:00.000Z",
      resumeAt: "2099-08-20T12:00:00.000Z",
    };
    testState.dismiss.mockResolvedValue([record]);
    testState.restoreOne.mockResolvedValue([]);
    const { result } = renderHook(() => usePotentialOpportunities({ isPro: true }));

    await waitFor(() => expect(result.current.loading).toBe(false));
    await act(async () => {
      await result.current.dismissOpportunity(ITEM);
    });

    expect(testState.dismiss).toHaveBeenCalledWith(ITEM);
    expect(result.current.items).toEqual([]);
    expect(result.current.recentlySnoozedItem).toEqual({
      ...ITEM,
      snoozedUntil: record.resumeAt,
    });

    await act(async () => {
      await result.current.restoreDismissedOpportunity(ITEM);
    });
    expect(testState.restoreOne).toHaveBeenCalledWith(
      expect.objectContaining({
        id: ITEM.id,
        sourceKey: ITEM.sourceKey,
      })
    );
    expect(result.current.items).toEqual([ITEM]);
    expect(result.current.recentlySnoozedItem).toBeNull();
    expect(testState.build).toHaveBeenLastCalledWith(expect.objectContaining({
      pinnedSourceKey: ITEM.sourceKey,
    }));

    act(() => {
      result.current.consumeRestoredOpportunityPin(ITEM.sourceKey);
    });
    expect(testState.build).toHaveBeenLastCalledWith(expect.objectContaining({
      pinnedSourceKey: null,
    }));
  });

  it("supports an exact-evidence Not Relevant disposition and explicit restore", async () => {
    const disposition = {
      id: ITEM.id,
      sourceKey: ITEM.sourceKey,
      status: "not_relevant",
      recordedAt: "2026-07-21T12:00:00.000Z",
      expiresAt: "2027-07-22T12:00:00.000Z",
    };
    testState.markNotRelevant.mockResolvedValue([disposition]);
    testState.restoreNotRelevantOne.mockResolvedValue([]);
    const { result } = renderHook(() => usePotentialOpportunities({ isPro: true }));
    await waitFor(() => expect(result.current.loading).toBe(false));

    await act(async () => {
      await result.current.markNotRelevantOpportunity(ITEM);
    });
    expect(result.current.items).toEqual([]);
    expect(result.current.notRelevantItems).toEqual([ITEM]);
    expect(result.current.recentlyNotRelevantItem).toEqual(ITEM);

    await act(async () => {
      await result.current.restoreNotRelevantOpportunity(ITEM);
    });
    expect(result.current.items).toEqual([ITEM]);
    expect(result.current.recentlyNotRelevantItem).toBeNull();
  });

  it("resurfaces a same-day snooze at its exact saved instant", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-07-21T12:00:00.000Z"));
    testState.loadSnoozes.mockResolvedValue([{
      id: ITEM.id,
      sourceKey: ITEM.sourceKey,
      snoozedAt: "2026-07-21T11:55:00.000Z",
      resumeAt: "2026-07-21T12:15:00.000Z",
    }]);
    const { result } = renderHook(() => usePotentialOpportunities({ isPro: true }));

    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(result.current.loading).toBe(false);
    expect(result.current.items).toEqual([]);

    await act(async () => {
      vi.advanceTimersByTime(15 * 60 * 1000 + 100);
      await Promise.resolve();
    });
    expect(result.current.items).toEqual([ITEM]);
  });

  it("fails closed on the first preference read and recovers through retry", async () => {
    testState.loadSnoozes
      .mockRejectedValueOnce(new Error("read failed"))
      .mockResolvedValue([]);
    const { result } = renderHook(() => usePotentialOpportunities({ isPro: true }));

    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.unavailable).toBe(true);
    expect(result.current.items).toEqual([]);

    act(() => {
      result.current.retryPreferences();
    });
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.unavailable).toBe(false);
    expect(result.current.items).toEqual([ITEM]);
  });

  it("recovers an unreadable preference store only after an explicit verified reset", async () => {
    testState.loadSnoozes.mockRejectedValue(new Error("unsupported or corrupt"));
    testState.resetPreferences.mockResolvedValue(undefined);
    const { result } = renderHook(() => usePotentialOpportunities({ isPro: true }));

    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.unavailable).toBe(true);
    expect(result.current.items).toEqual([]);

    await act(async () => {
      await result.current.resetPreferences();
    });

    expect(testState.resetPreferences).toHaveBeenCalledTimes(1);
    expect(result.current.unavailable).toBe(false);
    expect(result.current.preferenceError).toBeNull();
    expect(result.current.items).toEqual([ITEM]);
  });

  it("stays fail-closed when an explicit preference reset cannot be verified", async () => {
    testState.loadSnoozes.mockRejectedValue(new Error("unsupported or corrupt"));
    testState.resetPreferences.mockRejectedValue(new Error("delete failed"));
    const { result } = renderHook(() => usePotentialOpportunities({ isPro: true }));

    await waitFor(() => expect(result.current.loading).toBe(false));
    await act(async () => {
      await result.current.resetPreferences();
    });

    expect(result.current.unavailable).toBe(true);
    expect(result.current.items).toEqual([]);
    expect(result.current.preferenceError).toContain("No financial data was changed");
  });

});
