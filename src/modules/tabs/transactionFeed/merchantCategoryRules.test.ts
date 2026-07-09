import { describe, expect, it } from "vitest";

import {
  MERCHANT_CATEGORY_RULES_KEY,
  applyMerchantCategoryRules,
  buildMerchantCategoryRuleFromTransaction,
  buildMerchantPotentialExclusionRule,
  deleteMerchantCategoryRule,
  findMatchingMerchantCategoryRule,
  findMatchingMerchantPotentialExclusionRule,
  isPotentialExcludedByMerchantRule,
  loadMerchantCategoryRules,
  saveMerchantCategoryRule,
  type MerchantCategoryRule,
} from "./merchantCategoryRules";

function createStore(initial: Record<string, unknown> = {}) {
  const data = new Map(Object.entries(initial));
  return {
    get: async (key: string) => data.get(key),
    set: async (key: string, value: unknown) => {
      data.set(key, value);
    },
    data,
  };
}

function rule(overrides: Partial<MerchantCategoryRule>): MerchantCategoryRule {
  return {
    id: overrides.id || "rule",
    pattern: overrides.pattern || "target",
    matchMode: overrides.matchMode || "contains",
    category: overrides.category || "shopping",
    label: overrides.label || "Shopping",
    createdAt: overrides.createdAt || "2026-06-01T00:00:00.000Z",
    updatedAt: overrides.updatedAt || "2026-06-01T00:00:00.000Z",
    _categoryUserSet: true,
  };
}

describe("merchant category rules", () => {
  it("uses the most specific matching user rule before default categorization", () => {
    const rules = [
      rule({ id: "broad", pattern: "target", category: "shopping" }),
      rule({ id: "specific", pattern: "target optical", category: "health and wellness" }),
      rule({ id: "exact", pattern: "target optical", matchMode: "exact", category: "personal care" }),
    ];
    const transaction = {
      date: "2026-06-01",
      amount: 82,
      category: "Shopping",
      merchantName: "Target Optical",
      description: "Target Optical Store",
    };

    expect(findMatchingMerchantCategoryRule(transaction, rules)).toMatchObject({
      id: "exact",
      category: "personal care",
    });
    expect(applyMerchantCategoryRules([transaction], rules)[0]).toMatchObject({
      category: "personal care",
      originalCategory: "Shopping",
      categoryRuleId: "exact",
      _categoryUserSet: true,
    });
  });

  it("never lets a learned merchant rule overwrite an explicit per-transaction category", () => {
    const transaction = {
      date: "2026-06-01",
      amount: 82,
      category: "personal care",
      merchantName: "Target Optical",
      _categoryUserSet: true,
    };

    expect(applyMerchantCategoryRules([
      transaction,
    ], [rule({ pattern: "target optical", category: "health and wellness" })])).toEqual([transaction]);
  });

  it("builds a persisted rule from the best merchant descriptor", () => {
    expect(
      buildMerchantCategoryRuleFromTransaction(
        {
          date: "2026-06-01",
          amount: 18,
          category: "Dining",
          merchantName: "Sweetgreen",
          description: "SQ *SWEETGREEN",
        },
        "groceries",
        "contains",
        "2026-06-15T12:00:00.000Z"
      )
    ).toMatchObject({
      pattern: "sweetgreen",
      category: "groceries",
      label: "Groceries",
      _categoryUserSet: true,
    });
  });

  it("round-trips rules through the local store and deletes by id", async () => {
    const store = createStore();
    const saved = await saveMerchantCategoryRule(rule({ id: "whole-foods", pattern: "whole foods", category: "groceries" }), store);

    expect(saved).toHaveLength(1);
    expect(await loadMerchantCategoryRules(store)).toEqual([
      expect.objectContaining({ id: "whole-foods", pattern: "whole foods", category: "groceries" }),
    ]);
    expect(store.data.get(MERCHANT_CATEGORY_RULES_KEY)).toHaveLength(1);

    await deleteMerchantCategoryRule("whole-foods", store);
    expect(await loadMerchantCategoryRules(store)).toEqual([]);
  });

  it("stores merchant potential exclusions in the same rule list without recategorizing transactions", async () => {
    const store = createStore();
    const exclusion = buildMerchantPotentialExclusionRule({
      merchantName: "CitySightseeing D.C.",
      label: "CitySightseeing D.C.",
      now: "2026-06-15T12:00:00.000Z",
    });
    expect(exclusion).toBeTruthy();
    const saved = await saveMerchantCategoryRule(exclusion as MerchantCategoryRule, store);
    const transaction = {
      date: "2026-06-01",
      amount: 82,
      category: "Travel",
      merchantName: "CITYSIGHTSEEING DC",
      description: "CitySightseeing D.C. tour",
    };

    expect(saved).toHaveLength(1);
    expect(findMatchingMerchantCategoryRule(transaction, saved)).toBeNull();
    expect(findMatchingMerchantPotentialExclusionRule(transaction, saved)).toMatchObject({
      purpose: "potential_exclusion",
      pattern: "citysightseeing d.c.",
    });
    expect(isPotentialExcludedByMerchantRule(transaction, saved)).toBe(true);
    expect(applyMerchantCategoryRules([transaction], saved)[0]).toEqual(transaction);

    await deleteMerchantCategoryRule(exclusion?.id || "", store);
    expect(isPotentialExcludedByMerchantRule(transaction, await loadMerchantCategoryRules(store))).toBe(false);
  });
});
