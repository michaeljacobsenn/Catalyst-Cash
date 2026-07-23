/* @vitest-environment jsdom */

import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  portfolio: { cards: [] as unknown[], bankAccounts: [], renewals: [] },
  loadRewardContext: vi.fn(),
  loadOutcomes: vi.fn(),
  loadSnoozes: vi.fn(),
  loadDispositions: vi.fn(),
  build: vi.fn(),
}));

vi.mock("../contexts/AuditContext.js", () => ({
  useAudit: () => ({ current: null }),
}));
vi.mock("../contexts/PortfolioContext.js", () => ({
  usePortfolio: () => state.portfolio,
}));
vi.mock("../contexts/SettingsContext.js", () => ({
  useSettings: () => ({ financialConfig: { customValuations: {} } }),
}));
vi.mock("../demoReset.js", () => ({
  isDemoFinancialConfig: () => false,
}));
vi.mock("../rewardsDecisionContext.js", () => ({
  isHomeRewardSourceFresh: () => true,
  loadRewardDecisionContext: state.loadRewardContext,
}));
vi.mock("../storedTransactions.js", () => ({
  STORED_TRANSACTIONS_UPDATED_EVENT: "stored-transactions-updated",
}));
vi.mock("../signupBonuses.js", () => ({
  SIGNUP_BONUSES_UPDATED_EVENT: "signup-bonuses-updated",
}));
vi.mock("../subscriptionSavingsOutcomes.js", () => ({
  SUBSCRIPTION_SAVINGS_OUTCOMES_UPDATED_EVENT: "subscription-savings-outcomes-updated",
  loadSubscriptionSavingsOutcomes: state.loadOutcomes,
}));
vi.mock("../tabs/transactionFeed/merchantCategoryRules", () => ({
  MERCHANT_CATEGORY_RULES_UPDATED_EVENT: "merchant-category-rules-updated",
}));
vi.mock("../tabs/renewals/display.js", () => ({
  getAuditSavingsSection: () => null,
}));
vi.mock("../tabs/renewals/savingsModel.js", () => ({
  detectRenewalSavingsOpportunities: () => [],
}));
vi.mock("./dismissals.js", () => ({
  POTENTIAL_OPPORTUNITY_SNOOZES_UPDATED_EVENT: "potential-opportunity-snoozes-updated",
  loadPotentialOpportunitySnoozes: state.loadSnoozes,
  loadPotentialOpportunityDispositions: state.loadDispositions,
  dismissPotentialOpportunity: vi.fn(),
  restoreDismissedPotentialOpportunity: vi.fn(),
  restoreDismissedPotentialOpportunities: vi.fn(),
  markPotentialOpportunityNotRelevant: vi.fn(),
  restoreNotRelevantPotentialOpportunity: vi.fn(),
  restoreNotRelevantPotentialOpportunities: vi.fn(),
}));
vi.mock("./model.js", () => ({
  buildPotentialOpportunities: state.build,
}));

import { usePotentialOpportunities } from "./usePotentialOpportunities";

beforeEach(() => {
  state.portfolio.cards = [];
  state.loadRewardContext.mockReset().mockResolvedValue({
    missedRewards: null,
    signupBonusProgress: [],
  });
  state.loadOutcomes.mockReset().mockResolvedValue([]);
  state.loadSnoozes.mockReset().mockResolvedValue([]);
  state.loadDispositions.mockReset().mockResolvedValue([]);
  state.build.mockReset().mockReturnValue({
    items: [],
    dismissedItems: [],
    notRelevantItems: [],
    excludedDemo: false,
    sourceTypes: [],
    sourceCountBucket: "0",
    dismissedCount: 0,
    notRelevantCount: 0,
  });
});

afterEach(() => {
  cleanup();
});

describe("potential opportunity source refresh", () => {
  it("sources reward and bonus opportunities only from active cards", async () => {
    const activeCard = { id: "active", name: "Active Card", institution: "Bank" };
    state.portfolio.cards = [
      activeCard,
      { id: "cancelled", name: "Cancelled Card", institution: "Bank", isCancelled: true },
      { id: "cancelled-at", name: "Cancelled Card 2", institution: "Bank", cancelledAt: "2026-07-20" },
      { id: "archived", name: "Archived Card", institution: "Bank", archivedAt: "2026-07-20" },
      { id: "inactive", name: "Inactive Card", institution: "Bank", status: "inactive" },
      { id: "debit", name: "Debit Card", institution: "Bank", type: "debit" },
    ];

    renderHook(() => usePotentialOpportunities({ isPro: true }));
    await waitFor(() => expect(state.loadRewardContext).toHaveBeenCalledWith(expect.objectContaining({
      cards: [activeCard],
      includeLinkedSignupBonusProgress: true,
    })));
  });

  it("requests linked welcome-bonus progress only for Pro", async () => {
    const { unmount } = renderHook(() => usePotentialOpportunities({ isPro: false }));
    await waitFor(() => expect(state.loadRewardContext).toHaveBeenCalled());
    expect(state.loadRewardContext).toHaveBeenLastCalledWith(expect.objectContaining({
      includeLinkedSignupBonusProgress: false,
    }));
    unmount();

    state.loadRewardContext.mockClear();
    renderHook(() => usePotentialOpportunities({ isPro: true }));
    await waitFor(() => expect(state.loadRewardContext).toHaveBeenCalled());
    expect(state.loadRewardContext).toHaveBeenLastCalledWith(expect.objectContaining({
      includeLinkedSignupBonusProgress: true,
    }));
  });

  it("refreshes immediately after a welcome-bonus persistence event", async () => {
    renderHook(() => usePotentialOpportunities({ isPro: true }));
    await waitFor(() => expect(state.loadRewardContext).toHaveBeenCalledTimes(1));

    const callsBeforeEvent = state.loadRewardContext.mock.calls.length;
    act(() => {
      window.dispatchEvent(new CustomEvent("signup-bonuses-updated"));
    });
    await waitFor(() => expect(state.loadRewardContext.mock.calls.length).toBeGreaterThan(callsBeforeEvent));
  });

  it("refreshes immediately after a runtime rewards catalog update", async () => {
    renderHook(() => usePotentialOpportunities({ isPro: true }));
    await waitFor(() => expect(state.loadRewardContext).toHaveBeenCalledTimes(1));

    const callsBeforeEvent = state.loadRewardContext.mock.calls.length;
    act(() => {
      window.dispatchEvent(new CustomEvent("catalyst:rewards-runtime-updated"));
    });
    await waitFor(() => expect(state.loadRewardContext.mock.calls.length).toBeGreaterThan(callsBeforeEvent));
  });
});
