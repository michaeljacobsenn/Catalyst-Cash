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

function defaultResult(snoozes: Array<{ id?: string; sourceKey?: string; resumeAt?: string }> = []) {
  const isSnoozed = snoozes.some((record) => record.id === ITEM.id || record.sourceKey === ITEM.sourceKey);
  return {
    items: isSnoozed ? [] : [ITEM],
    dismissedItems: isSnoozed ? [{ ...ITEM, snoozedUntil: "2026-08-20" }] : [],
    notRelevantItems: [],
    excludedDemo: false,
    sourceTypes: isSnoozed ? [] : ["missed_rewards"],
    sourceCountBucket: isSnoozed ? "0" : "1",
    dismissedCount: isSnoozed ? 1 : 0,
    notRelevantCount: 0,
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
  testState.detectRenewals.mockReset().mockReturnValue([]);
  testState.build.mockReset().mockImplementation((input: {
    snoozes?: Array<{ id?: string; sourceKey?: string; resumeAt?: string }>;
  }) => defaultResult(Array.from(input.snoozes || [])));
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe("usePotentialOpportunities source resilience", () => {
  it("silently omits an unavailable first-use reward lane", async () => {
    const { result } = renderHook(() => usePotentialOpportunities({ isPro: true }));

    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.sourceError).toBeNull();
  });

  it("excludes demo-history records from real opportunity sourcing", async () => {
    testState.audit.current = { isDemoHistory: true };
    const { result } = renderHook(() => usePotentialOpportunities({ isPro: true }));

    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(testState.loadRewardContext).not.toHaveBeenCalled();
    expect(testState.build.mock.calls.at(-1)?.[0]).toEqual(
      expect.objectContaining({ excludeDemo: true })
    );
  });

  it("preserves last-good reward evidence after a transient refresh failure", async () => {
    const trustedContext = {
      missedRewards: {
        totalMissedValue: 20,
        sourceStale: false,
        sourceStatus: "fresh",
        sourceFetchedAt: new Date().toISOString(),
      },
      signupBonusProgress: [],
    };
    testState.loadRewardContext
      .mockResolvedValueOnce(trustedContext)
      .mockRejectedValueOnce(new Error("temporary read failure"))
      .mockResolvedValue(trustedContext);
    testState.build.mockImplementation((input: {
      missedRewards?: unknown;
      snoozes?: Array<{ id?: string; sourceKey?: string; resumeAt?: string }>;
    }) => input.missedRewards
      ? defaultResult(Array.from(input.snoozes || []))
      : {
          items: [],
          dismissedItems: [],
          excludedDemo: false,
          sourceTypes: [],
          sourceCountBucket: "0",
          dismissedCount: 0,
        });
    const { result } = renderHook(() => usePotentialOpportunities({ isPro: true }));

    await waitFor(() => expect(result.current.items).toEqual([ITEM]));
    act(() => {
      window.dispatchEvent(new CustomEvent("stored-transactions-updated"));
    });
    await waitFor(() => expect(result.current.sourceError).toContain("could not be refreshed"));
    expect(result.current.items).toEqual([ITEM]);

    act(() => {
      result.current.retrySources();
    });
    await waitFor(() => expect(result.current.sourceError).toBeNull());
    expect(result.current.items).toEqual([ITEM]);
  });

  it("preserves last-good reward evidence when a refresh resolves with stale source data", async () => {
    const trustedContext = {
      missedRewards: {
        totalMissedValue: 20,
        sourceStale: false,
        sourceStatus: "fresh",
        sourceFetchedAt: new Date().toISOString(),
      },
      signupBonusProgress: [],
    };
    testState.loadRewardContext
      .mockResolvedValueOnce(trustedContext)
      .mockResolvedValueOnce({
        missedRewards: { totalMissedValue: 0, sourceStale: true },
        signupBonusProgress: [],
      });
    testState.build.mockImplementation((input: {
      missedRewards?: unknown;
      snoozes?: Array<{ id?: string; sourceKey?: string; resumeAt?: string }>;
    }) => input.missedRewards
      ? defaultResult(Array.from(input.snoozes || []))
      : {
          items: [],
          dismissedItems: [],
          excludedDemo: false,
          sourceTypes: [],
          sourceCountBucket: "0",
          dismissedCount: 0,
        });
    const { result } = renderHook(() => usePotentialOpportunities({ isPro: true }));

    await waitFor(() => expect(result.current.items).toEqual([ITEM]));
    act(() => {
      window.dispatchEvent(new CustomEvent("stored-transactions-updated"));
    });

    await waitFor(() => expect(result.current.sourceError).toContain("could not be refreshed"));
    expect(result.current.items).toEqual([ITEM]);
    expect(testState.build.mock.calls.at(-1)?.[0].missedRewards).toEqual(
      trustedContext.missedRewards
    );
  });

  it("clears old reward evidence when a later successful read says the source is unavailable", async () => {
    const trustedContext = {
      missedRewards: {
        totalMissedValue: 20,
        sourceStale: false,
        sourceStatus: "fresh",
        sourceFetchedAt: new Date().toISOString(),
      },
      signupBonusProgress: [],
    };
    testState.loadRewardContext
      .mockResolvedValueOnce(trustedContext)
      .mockResolvedValueOnce({
        missedRewards: {
          totalMissedValue: 0,
          sourceStale: true,
          sourceStatus: "unavailable",
          sourceFetchedAt: null,
        },
        signupBonusProgress: [],
      });
    testState.build.mockImplementation((input: {
      missedRewards?: unknown;
      snoozes?: Array<{ id?: string; sourceKey?: string; resumeAt?: string }>;
    }) => input.missedRewards
      ? defaultResult(Array.from(input.snoozes || []))
      : {
          items: [],
          dismissedItems: [],
          excludedDemo: false,
          sourceTypes: [],
          sourceCountBucket: "0",
          dismissedCount: 0,
        });
    const { result } = renderHook(() => usePotentialOpportunities({ isPro: true }));

    await waitFor(() => expect(result.current.items).toEqual([ITEM]));
    act(() => {
      window.dispatchEvent(new CustomEvent("stored-transactions-updated"));
    });

    await waitFor(() => expect(result.current.items).toEqual([]));
    expect(result.current.sourceError).toBeNull();
    expect(testState.build.mock.calls.at(-1)?.[0]).not.toHaveProperty("missedRewards");
  });

  it("fails closed for renewal evidence until outcomes have a trustworthy read", async () => {
    const renewalOpportunity = {
      id: "price-hike:streaming",
      kind: "price_hike",
      source: "local",
      renewalId: "streaming",
      name: "Streaming",
      cadence: "monthly",
      beforeCents: 1000,
      afterCents: 1500,
      annualDeltaCents: 6000,
      detectedAt: "2026-07-20",
      confidence: "high",
    };
    testState.detectRenewals.mockReturnValue([renewalOpportunity]);
    testState.loadOutcomes
      .mockRejectedValueOnce(new Error("read unavailable"))
      .mockResolvedValue([]);
    const { result } = renderHook(() => usePotentialOpportunities({ isPro: true }));

    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(testState.build.mock.calls.at(-1)?.[0].renewalSavingsOpportunities).toEqual([]);

    act(() => {
      window.dispatchEvent(new CustomEvent("subscription-savings-outcomes-updated"));
    });
    await waitFor(() => {
      expect(testState.build.mock.calls.at(-1)?.[0].renewalSavingsOpportunities).toEqual([
        renewalOpportunity,
      ]);
    });
  });

  it("removes resolved renewal evidence after the savings-outcome event", async () => {
    const renewalOpportunity = {
      id: "price-hike:streaming",
      kind: "price_hike",
      source: "local",
      renewalId: "streaming",
      name: "Streaming",
      cadence: "monthly",
      beforeCents: 1000,
      afterCents: 1500,
      annualDeltaCents: 6000,
      detectedAt: "2026-07-20",
      confidence: "high",
    };
    testState.detectRenewals.mockReturnValue([renewalOpportunity]);
    testState.loadOutcomes
      .mockResolvedValueOnce([])
      .mockResolvedValue([{
        kind: "negotiated",
        renewalId: "streaming",
        beforeCents: 1500,
        afterCents: 1200,
        ts: Date.parse("2026-07-21T12:00:00Z"),
      }]);
    const { result } = renderHook(() => usePotentialOpportunities({ isPro: true }));

    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(testState.build.mock.calls.at(-1)?.[0].renewalSavingsOpportunities).toEqual([
      renewalOpportunity,
    ]);

    act(() => {
      window.dispatchEvent(new CustomEvent("subscription-savings-outcomes-updated"));
    });

    await waitFor(() => {
      expect(testState.build.mock.calls.at(-1)?.[0].renewalSavingsOpportunities).toEqual([]);
    });
  });
});
