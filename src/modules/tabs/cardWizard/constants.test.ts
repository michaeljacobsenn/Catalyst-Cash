import { describe, expect, it } from "vitest";

import { QUICK_CATEGORIES, REWARD_CATEGORY_LABELS } from "./constants.js";

describe("card wizard constants", () => {
  it("keeps quick category metadata available for the picker", () => {
    expect(QUICK_CATEGORIES.map((category) => category.id)).toEqual([
      "dining",
      "groceries",
      "gas",
      "travel",
      "transit",
      "online_shopping",
      "streaming",
      "wholesale_clubs",
      "drugstores",
    ]);
    expect(QUICK_CATEGORIES.every((category) => category.icon && category.color && category.bg)).toBe(true);
  });

  it("maps reward category ids to user-facing labels", () => {
    expect(REWARD_CATEGORY_LABELS.dining).toBe("Dining");
    expect(REWARD_CATEGORY_LABELS.online_shopping).toBe("Online shopping");
    expect(REWARD_CATEGORY_LABELS["catch-all"]).toBe("Everywhere else");
  });
});
