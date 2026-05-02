import { describe, expect, it } from "vitest";

import {
  SIGNUP_BONUS_NOTIFIED_KEY,
  SIGNUP_BONUS_PROGRESS_CACHE_KEY,
  SIGNUP_BONUSES_KEY,
  pruneSignupBonusReferencesForActiveCards,
} from "./signupBonusCleanup.js";

describe("signup bonus Plaid cleanup", () => {
  it("removes only orphaned Plaid bonus references and keeps real manual cards", () => {
    const data = {
      [SIGNUP_BONUSES_KEY]: [
        { id: "deleted-bonus", cardId: "plaid_deleted_card", rewardAmount: 90000, spendRequired: 3000 },
        { id: "kept-bonus", cardId: "plaid_kept_card", rewardAmount: 60000, spendRequired: 4000 },
        { id: "manual-bonus", cardId: "manual_card", rewardAmount: 200, spendRequired: 1000 },
      ],
      [SIGNUP_BONUS_PROGRESS_CACHE_KEY]: {
        "deleted-bonus": { bonusId: "deleted-bonus", cardId: "plaid_deleted_card", trackedSpend: 120 },
        "kept-bonus": { bonusId: "kept-bonus", cardId: "plaid_kept_card", trackedSpend: 80 },
      },
      [SIGNUP_BONUS_NOTIFIED_KEY]: {
        "deleted-bonus": 1770000000000,
        "kept-bonus": 1770000000001,
      },
    };

    const result = pruneSignupBonusReferencesForActiveCards(data, [
      { id: "plaid_kept_card", _plaidManualFallback: true, _plaidDetachedReason: "user_keep_manual" },
      { id: "manual_card" },
    ]);

    expect(result).toEqual(
      expect.objectContaining({
        changed: true,
        removedBonusCount: 1,
        removedCardIds: ["plaid_deleted_card"],
        removedBonusIds: ["deleted-bonus"],
      })
    );
    expect(data[SIGNUP_BONUSES_KEY].map((bonus) => bonus.id)).toEqual(["kept-bonus", "manual-bonus"]);
    expect(Object.keys(data[SIGNUP_BONUS_PROGRESS_CACHE_KEY])).toEqual(["kept-bonus"]);
    expect(Object.keys(data[SIGNUP_BONUS_NOTIFIED_KEY])).toEqual(["kept-bonus"]);
  });
});
