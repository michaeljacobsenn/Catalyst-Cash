/* @vitest-environment jsdom */

import React from "react";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { dbSet, dbStore, estimateRewardCapUsage, getRewardTransactionsForMode } = vi.hoisted(() => ({
  dbSet: vi.fn(),
  dbStore: new Map<string, unknown>(),
  estimateRewardCapUsage: vi.fn(),
  getRewardTransactionsForMode: vi.fn(),
}));

vi.mock("../../utils.js", () => ({
  db: {
    async get(key: string) {
      return dbStore.get(key) ?? null;
    },
    async set(key: string, value: unknown) {
      return dbSet(key, value);
    },
  },
}));

vi.mock("./demoRewards.js", () => ({
  getRewardTransactionsForMode,
  isDemoRewardsFinancialConfig: () => false,
}));

vi.mock("../transactionFeed/helpers.js", () => ({
  estimateRewardCapUsage,
}));

import {
  SIGNUP_BONUS_PROGRESS_CACHE_KEY,
  buildSignupBonusProgressCacheEntry,
  calculateSignupBonusProgress,
} from "../../signupBonuses.js";
import type { SignupBonus } from "../../signupBonuses.js";
import { REWARDS_RUNTIME_UPDATED_EVENT } from "../../rewardsRuntime.js";
import {
  isSignupBonusTransactionSourceFresh,
  useSignupBonusProgress,
} from "./useSignupBonusProgress";

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const card = {
  id: "card-1",
  institution: "Issuer",
  name: "Card",
  type: "credit" as const,
  _plaidConnectionId: "item-a",
};

const bonus: SignupBonus = {
  id: "bonus-1",
  cardId: "card-1",
  cardName: "Card",
  rewardAmount: 300,
  rewardCurrency: "CASH",
  spendRequired: 1_000,
  startDate: "2026-07-01",
  endDate: "2026-09-01",
  manualSpent: 0,
};
const referenceDate = new Date("2026-07-22T12:00:00.000Z");
const activeCreditCards = [card];
const customValuations = {};
const financialConfig = {};
const signupBonuses = [bonus];

function Harness({ calculationDate = referenceDate }: { calculationDate?: Date }) {
  const state = useSignupBonusProgress({
    activeCreditCards,
    customValuations,
    financialConfig,
    proEnabled: true,
    referenceDate: calculationDate,
    signupBonuses,
  });
  const item = state.signupBonusProgress[0];
  return (
    <div
      data-tracked-spend={item?.trackedSpend ?? "pending"}
      data-status={item?.dataStatus || "pending"}
      data-cache-has-bonus={state.progressCache[bonus.id] ? "true" : "false"}
      data-scope-complete={String(state.getTransactionScopeCompleteness(card, bonus))}
    />
  );
}

let container: HTMLDivElement | null = null;
let root: Root | null = null;

beforeEach(() => {
  dbStore.clear();
  dbSet.mockReset();
  dbSet.mockImplementation(async (key: string, value: unknown) => {
    dbStore.set(key, value);
    return true;
  });
  estimateRewardCapUsage.mockReset();
  estimateRewardCapUsage.mockReturnValue({});
  getRewardTransactionsForMode.mockReset();
  getRewardTransactionsForMode.mockResolvedValue({
    source: "stored",
    data: [],
    fetchedAt: new Date().toISOString(),
    stale: false,
    transactionSnapshot: { kind: "full", completeItemIds: ["item-a"] },
    scopeCompleteOverride: false,
  });
  const staleProgress = calculateSignupBonusProgress({
    bonus,
    card,
    transactions: [{
      linkedCardId: "card-1",
      amount: 300,
      date: "2026-07-20",
      category: "Dining",
    }],
    referenceDate: new Date("2026-07-22T12:00:00.000Z"),
    transactionScopeComplete: true,
  });
  const staleEntry = buildSignupBonusProgressCacheEntry(staleProgress);
  if (!staleEntry) throw new Error("Expected stale cache fixture");
  dbStore.set(SIGNUP_BONUS_PROGRESS_CACHE_KEY, { [bonus.id]: staleEntry });
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  if (root) act(() => root?.unmount());
  root = null;
  container?.remove();
  container = null;
});

describe("useSignupBonusProgress", () => {
  it("checks stored-source freshness against wall-clock time, not the frozen calculation date", () => {
    const storedSource = {
      source: "stored" as const,
      fetchedAt: "2026-07-22T12:00:00.000Z",
      stale: false,
    };

    expect(
      isSignupBonusTransactionSourceFresh(
        storedSource,
        new Date("2026-07-22T12:01:00.000Z")
      )
    ).toBe(true);
    expect(
      isSignupBonusTransactionSourceFresh(
        storedSource,
        new Date("2026-07-30T12:01:00.000Z")
      )
    ).toBe(false);
  });

  it("keeps a fresh stored snapshot complete when financial calculations use a frozen date", async () => {
    act(() => {
      root?.render(<Harness calculationDate={new Date("2026-01-01T12:00:00.000Z")} />);
    });

    await waitFor(() => {
      const output = container?.firstElementChild as HTMLElement | null;
      expect(output?.dataset.scopeComplete).toBe("true");
    });
  });

  it("uses a complete empty snapshot as live zero and evicts stale positive cache", async () => {
    act(() => {
      root?.render(<Harness />);
    });
    await waitFor(() => {
      const output = container?.firstElementChild as HTMLElement | null;
      expect(output?.dataset.trackedSpend).toBe("0");
      expect(output?.dataset.status).toBe("live");
      expect(output?.dataset.cacheHasBonus).toBe("false");
    });
    expect(
      (dbStore.get(SIGNUP_BONUS_PROGRESS_CACHE_KEY) as Record<string, unknown>)[bonus.id]
    ).toBeUndefined();
  });

  it("uses the calculation date for cap windows and refreshes after a runtime catalog update", async () => {
    const calculationDate = new Date("2026-02-15T12:00:00.000Z");
    act(() => {
      root?.render(<Harness calculationDate={calculationDate} />);
    });

    await waitFor(() => {
      expect(estimateRewardCapUsage).toHaveBeenCalledWith(
        activeCreditCards,
        [],
        calculationDate
      );
    });
    const callsBeforeUpdate = getRewardTransactionsForMode.mock.calls.length;

    act(() => {
      window.dispatchEvent(new Event(REWARDS_RUNTIME_UPDATED_EVENT));
    });

    await waitFor(() => {
      expect(getRewardTransactionsForMode.mock.calls.length).toBeGreaterThan(callsBeforeUpdate);
      expect(estimateRewardCapUsage).toHaveBeenLastCalledWith(
        activeCreditCards,
        [],
        calculationDate
      );
    });
  });

  it("retains a failed cache correction and retries until persistence succeeds", async () => {
    dbSet.mockResolvedValueOnce(false);

    act(() => {
      root?.render(<Harness />);
    });
    await waitFor(() => {
      const output = container?.firstElementChild as HTMLElement | null;
      expect(output?.dataset.cacheHasBonus).toBe("false");
      expect(dbSet).toHaveBeenCalledTimes(1);
    });
    expect(
      (dbStore.get(SIGNUP_BONUS_PROGRESS_CACHE_KEY) as Record<string, unknown>)[bonus.id]
    ).toBeDefined();

    await waitFor(() => {
      expect(dbSet).toHaveBeenCalledTimes(2);
      expect(
        (dbStore.get(SIGNUP_BONUS_PROGRESS_CACHE_KEY) as Record<string, unknown>)[bonus.id]
      ).toBeUndefined();
    }, { timeout: 2_500 });
  });
});
