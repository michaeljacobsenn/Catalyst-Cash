import { describe, expect, it } from "vitest";

import {
  buildSignupBonusProgressCacheEntry,
  calculateSignupBonusProgress,
} from "./signupBonuses";
import type { SignupBonus, SignupBonusProgressCache } from "./signupBonuses";
import { reconcileSignupBonusProgressCache } from "./signupBonusProgressCache";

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

function completeProgress(trackedSpend: number) {
  return calculateSignupBonusProgress({
    bonus,
    card,
    transactions: trackedSpend > 0 ? [{
      linkedCardId: "card-1",
      amount: trackedSpend,
      date: "2026-07-20",
      category: "Dining",
    }] : [],
    referenceDate: new Date("2026-07-22T12:00:00.000Z"),
    transactionScopeComplete: true,
  });
}

function cacheAt(trackedSpend: number): SignupBonusProgressCache {
  const entry = buildSignupBonusProgressCacheEntry(completeProgress(trackedSpend));
  if (!entry) throw new Error("Expected a positive cache entry");
  return { [bonus.id]: entry };
}

describe("signup bonus progress cache reconciliation", () => {
  it("deletes a stale positive entry when a complete scope proves zero", () => {
    const current = cacheAt(300);
    const next = reconcileSignupBonusProgressCache({
      current,
      progressList: [completeProgress(0)],
      getTransactionScopeCompleteness: () => true,
    });
    expect(next).not.toBe(current);
    expect(next[bonus.id]).toBeUndefined();
  });

  it("replaces a stale higher entry with lower authoritative live spend", () => {
    const current = cacheAt(300);
    const next = reconcileSignupBonusProgressCache({
      current,
      progressList: [completeProgress(100)],
      getTransactionScopeCompleteness: () => true,
    });
    expect(next[bonus.id]?.trackedSpend).toBe(100);
  });

  it.each([false, null])("preserves the cache for a non-authoritative %s scope", (scope) => {
    const current = cacheAt(300);
    const next = reconcileSignupBonusProgressCache({
      current,
      progressList: [completeProgress(100)],
      getTransactionScopeCompleteness: () => scope,
    });
    expect(next).toBe(current);
    expect(next[bonus.id]?.trackedSpend).toBe(300);
  });

  it("returns the same object when authoritative business values are unchanged", () => {
    const progress = completeProgress(100);
    const first = reconcileSignupBonusProgressCache({
      current: cacheAt(300),
      progressList: [progress],
      getTransactionScopeCompleteness: () => true,
    });
    const second = reconcileSignupBonusProgressCache({
      current: first,
      progressList: [progress],
      getTransactionScopeCompleteness: () => true,
    });
    expect(second).toBe(first);
  });
});
