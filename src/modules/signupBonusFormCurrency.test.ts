import { describe, expect, it } from "vitest";

import { resolveSignupBonusFormRewardCurrency } from "./signupBonusFormCurrency";

describe("signup bonus form reward currency", () => {
  it("preserves a cash catalog offer on a points-earning card", () => {
    expect(resolveSignupBonusFormRewardCurrency({
      sourceKind: "catalog",
      formRewardCurrency: "CASH",
      cardId: "freedom-unlimited",
      inferredCardCurrency: "CHASE_UR",
    })).toBe("CASH");
  });

  it("fails closed when a catalog offer has no reward denomination", () => {
    expect(resolveSignupBonusFormRewardCurrency({
      sourceKind: "catalog",
      formRewardCurrency: "",
      inferredCardCurrency: "CHASE_UR",
    })).toBeNull();
  });

  it("preserves an existing manual tracker or infers for a new card", () => {
    expect(resolveSignupBonusFormRewardCurrency({
      sourceKind: "manual",
      cardId: "card-1",
      existingCardId: "card-1",
      existingRewardCurrency: "AMEX_MR",
      inferredCardCurrency: "CASH",
    })).toBe("AMEX_MR");
    expect(resolveSignupBonusFormRewardCurrency({
      sourceKind: "manual",
      cardId: "card-2",
      existingCardId: "card-1",
      inferredCardCurrency: "CASH",
    })).toBe("CASH");
  });

  it("honors an explicit manual cash override on a points card", () => {
    expect(resolveSignupBonusFormRewardCurrency({
      sourceKind: "manual",
      formRewardCurrency: "CASH",
      cardId: "freedom-unlimited",
      inferredCardCurrency: "CHASE_UR",
    })).toBe("CASH");
  });
});
