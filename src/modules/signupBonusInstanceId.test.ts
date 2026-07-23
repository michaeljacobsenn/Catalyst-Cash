import { describe, expect, it } from "vitest";

import { createSignupBonusInstanceId } from "./signupBonusInstanceId";
import { normalizeSignupBonuses } from "./signupBonuses";

describe("signup bonus instance identity", () => {
  it("keeps tracker ids unique and independent of catalog definition ids", () => {
    expect(createSignupBonusInstanceId([], 1234)).toBe("signup-bonus-1234");
    expect(createSignupBonusInstanceId([
      { id: "signup-bonus-1234" },
      { id: "signup-bonus-1234-2" },
    ], 1234)).toBe("signup-bonus-1234-3");

    const normalized = normalizeSignupBonuses([
      {
        id: "signup-bonus-1234",
        catalogDefinitionId: "bonus:catalog-definition",
        sourceKind: "catalog",
        cardId: "card-1",
        rewardAmount: 200,
        rewardCurrency: "CASH",
        spendRequired: 500,
      },
      {
        id: "signup-bonus-5678",
        catalogDefinitionId: "bonus:catalog-definition",
        sourceKind: "catalog",
        cardId: "card-2",
        rewardAmount: 200,
        rewardCurrency: "CASH",
        spendRequired: 500,
      },
    ]);

    expect(normalized.map((bonus) => bonus.id)).toEqual(["signup-bonus-1234", "signup-bonus-5678"]);
    expect(normalized.map((bonus) => bonus.catalogDefinitionId)).toEqual([
      "bonus:catalog-definition",
      "bonus:catalog-definition",
    ]);
  });
});
