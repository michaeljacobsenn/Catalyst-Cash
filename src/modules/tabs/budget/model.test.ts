import { describe, expect, it } from "vitest";

import {
  buildBudgetPresentationModel,
  formatBudgetCompact,
  formatBudgetMoney,
  normalizeBudgetLabelKey,
} from "./model";

describe("budget presentation model helpers", () => {
  it("formats compact and full budget amounts", () => {
    expect(formatBudgetMoney(42.5)).toBe("$42.50");
    expect(formatBudgetCompact(1540)).toBe("$1.5k");
    expect(formatBudgetCompact(92)).toBe("$92");
  });

  it("normalizes labels for tracked-bill matching", () => {
    expect(normalizeBudgetLabelKey("  Apple-TV+  ")).toBe("apple tv");
    expect(normalizeBudgetLabelKey("Dining & Coffee")).toBe("dining coffee");
  });

  it("builds status groups without changing budget math", () => {
    const model = buildBudgetPresentationModel({
      lines: [
        { id: "groceries", name: "Groceries", amount: 500, bucket: "needs", icon: "cart" },
        { id: "dining", name: "Dining", amount: 120, bucket: "wants", icon: "utensils", needsReview: true },
      ],
      actualSpendByLine: { groceries: 525, dining: 50 },
      hasAudit: true,
      totalAssigned: 620,
      readyToAssign: 80,
      cycleIncome: 700,
      now: new Date("2026-06-15T12:00:00.000Z"),
    });

    expect(model.groups.over.map((entry) => entry.line.id)).toEqual(["groceries"]);
    expect(model.groups.watch.map((entry) => entry.line.id)).toEqual(["dining"]);
    expect(model.status).toBe("over");
    expect(model.totalSpent).toBe(575);
  });
});
