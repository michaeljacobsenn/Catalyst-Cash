/* @vitest-environment jsdom */
import { cleanup, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const testState = vi.hoisted(() => ({
  loadRewardContext: vi.fn(),
  build: vi.fn(),
}));

vi.mock("../contexts/AuditContext.js", () => ({
  useAudit: () => ({ current: null }),
}));
vi.mock("../contexts/PortfolioContext.js", () => ({
  usePortfolio: () => ({ cards: [], bankAccounts: [], renewals: [] }),
}));
vi.mock("../contexts/SettingsContext.js", () => ({
  useSettings: () => ({ financialConfig: { customValuations: {} } }),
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
  loadSubscriptionSavingsOutcomes: vi.fn().mockResolvedValue([]),
  doesSavingsOutcomeMatchRenewal: () => false,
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
  loadPotentialOpportunitySnoozes: vi.fn().mockResolvedValue([]),
  loadPotentialOpportunityDispositions: vi.fn().mockResolvedValue([]),
  dismissPotentialOpportunity: vi.fn(),
  restoreDismissedPotentialOpportunity: vi.fn(),
  restoreDismissedPotentialOpportunities: vi.fn(),
  markPotentialOpportunityNotRelevant: vi.fn(),
  restoreNotRelevantPotentialOpportunity: vi.fn(),
  restoreNotRelevantPotentialOpportunities: vi.fn(),
}));
vi.mock("./model.js", () => ({
  buildPotentialOpportunities: testState.build,
}));

import { usePotentialOpportunities } from "./usePotentialOpportunities";

const EMPTY_RESULT = {
  items: [],
  dismissedItems: [],
  notRelevantItems: [],
  excludedDemo: false,
  sourceTypes: [],
  sourceCountBucket: "0",
  dismissedCount: 0,
  notRelevantCount: 0,
};

beforeEach(() => {
  testState.loadRewardContext.mockReset();
  testState.build.mockReset().mockReturnValue(EMPTY_RESULT);
});

afterEach(cleanup);

describe("usePotentialOpportunities reward sources", () => {
  it("excludes stale reward evidence before it reaches the Home model", async () => {
    testState.loadRewardContext.mockResolvedValue({
      missedRewards: { totalMissedValue: 99, sourceStale: true },
      signupBonusProgress: [{ bonus: { id: "stale-bonus" } }],
    });
    const { result } = renderHook(() => usePotentialOpportunities({ isPro: true }));

    await waitFor(() => expect(result.current.loading).toBe(false));
    const latestInput = testState.build.mock.calls.at(-1)?.[0] as Record<string, unknown>;
    expect(latestInput).not.toHaveProperty("missedRewards");
    expect(latestInput).not.toHaveProperty("signupBonusProgress");
    expect(result.current.sourceError).toContain("could not be refreshed");
  });

  it("keeps manual welcome-bonus progress when transaction evidence is unavailable", async () => {
    const manualProgress = {
      bonus: {
        id: "manual-bonus",
        cardId: "manual-card",
        endDate: "2026-08-20",
      },
      dataStatus: "missing",
      manualSpent: 300,
      trackedSpend: 0,
    };
    testState.loadRewardContext.mockResolvedValue({
      missedRewards: {
        totalMissedValue: 0,
        sourceStale: true,
        sourceStatus: "unavailable",
        sourceFetchedAt: null,
      },
      signupBonusProgress: [manualProgress],
    });
    const { result } = renderHook(() => usePotentialOpportunities({ isPro: true }));

    await waitFor(() => expect(result.current.loading).toBe(false));
    const latestInput = testState.build.mock.calls.at(-1)?.[0] as Record<string, unknown>;
    expect(latestInput).not.toHaveProperty("missedRewards");
    expect(latestInput.signupBonusProgress).toEqual([manualProgress]);
    expect(result.current.sourceError).toBeNull();
  });
});
