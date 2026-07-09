import { describe, expect, it } from "vitest";

import {
  buildLearnedMerchantOptions,
  getMerchantSuggestions,
  resolveMerchantCategorization,
} from "./merchantCategorization";

const learnedRule = {
  id: "target-correction",
  pattern: "target",
  matchMode: "contains" as const,
  category: "dining",
  label: "Dining",
  createdAt: "2026-07-09T12:00:00.000Z",
  updatedAt: "2026-07-09T12:00:00.000Z",
  _categoryUserSet: true as const,
};

describe("card wizard merchant categorization", () => {
  it("puts a past correction ahead of the bundled merchant category", () => {
    const learned = buildLearnedMerchantOptions([learnedRule]);
    expect(resolveMerchantCategorization("Target", learned)).toMatchObject({
      source: "learned",
      merchant: { name: "Target", category: "dining" },
    });
  });

  it("includes learned merchants in type-ahead suggestions", () => {
    const learned = buildLearnedMerchantOptions([{ ...learnedRule, pattern: "corner market", category: "groceries" }]);
    expect(getMerchantSuggestions("corner", learned)).toEqual([
      expect.objectContaining({ name: "Corner Market", category: "groceries" }),
    ]);
  });

  it("resolves known and keyword merchants locally and leaves unknowns for manual category choice", () => {
    expect(resolveMerchantCategorization("Starbucks")).toMatchObject({ source: "instant", merchant: { category: "dining" } });
    expect(resolveMerchantCategorization("Neighborhood Pizza Kitchen")).toMatchObject({ source: "keyword", merchant: { category: "dining" } });
    expect(resolveMerchantCategorization("Zqxv Local Vendor")).toBeNull();
  });
});
