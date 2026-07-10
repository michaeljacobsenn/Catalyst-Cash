import { describe, expect, it } from "vitest";

import { buildCategorizationAggregate, normalizeCategorizationAggregate } from "./categorizationMetrics.js";

describe("categorization metrics", () => {
  it("counts kept, corrected, and never-assigned outcomes without retaining transaction details", () => {
    const base = [
      { id: "kept", description: "Coffee Place", category: "Dining" },
      { id: "corrected", description: "Corner Market", category: "Shopping" },
      { id: "unassigned", description: "Local Vendor", category: "" },
    ];
    const categorized = [
      base[0],
      { ...base[1], category: "Groceries", _categoryUserSet: true },
      { ...base[2], category: "Services", _categoryUserSet: true },
    ];

    const aggregate = buildCategorizationAggregate(base, categorized);

    expect(aggregate).toEqual({
      version: 1,
      counts: { kept: 1, corrected: 1, unassigned: 1 },
      total: 3,
      hitRate: 1 / 3,
    });
    expect(JSON.stringify(aggregate)).not.toContain("Coffee Place");
    expect(JSON.stringify(aggregate)).not.toContain("Corner Market");
    expect(JSON.stringify(aggregate)).not.toContain("Local Vendor");
  });

  it("normalizes malformed stored counts instead of trusting persisted input", () => {
    expect(normalizeCategorizationAggregate({ counts: { kept: 4.8, corrected: -2, unassigned: "2" } })).toEqual({
      version: 1,
      counts: { kept: 4, corrected: 0, unassigned: 2 },
      total: 6,
      hitRate: 4 / 6,
    });
  });
});
