import { describe, expect, it } from "vitest";

import { applyRecurringSeriesCategories } from "./recurringCategoryInheritance.js";

function transaction(id, date, category, extra = {}) {
  return {
    id,
    date,
    amount: 19.99,
    description: "StreamBox Premium",
    merchantName: "StreamBox Premium",
    category,
    ...extra,
  };
}

describe("recurring category inheritance", () => {
  it("applies the recurring series category to an unassigned occurrence", () => {
    const result = applyRecurringSeriesCategories([
      transaction("jan", "2026-01-03", "Subscriptions"),
      transaction("feb", "2026-02-03", "Subscriptions"),
      transaction("mar", "2026-03-03", ""),
    ]);

    expect(result[2]).toMatchObject({ category: "Subscriptions", _categorySource: "recurring_series" });
  });

  it("lets an explicit transaction correction define the series without overwriting that transaction", () => {
    const corrected = transaction("feb", "2026-02-03", "Entertainment", { _categoryUserSet: true });
    const result = applyRecurringSeriesCategories([
      transaction("jan", "2026-01-03", "Subscriptions"),
      corrected,
      transaction("mar", "2026-03-03", "Subscriptions"),
    ]);

    expect(result.map(item => item.category)).toEqual(["Entertainment", "Entertainment", "Entertainment"]);
    expect(result[1]).toBe(corrected);
  });
});
