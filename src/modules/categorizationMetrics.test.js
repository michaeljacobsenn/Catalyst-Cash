import { describe, expect, it, vi } from "vitest";

import {
  CATEGORIZATION_METRICS_KEY,
  loadCategorizationSnapshot,
  recordCategorizationSnapshot,
} from "./categorizationMetrics.js";

describe("categorization metrics persistence", () => {
  it("persists only aggregate outcome counts", async () => {
    const store = { get: vi.fn(), set: vi.fn(async () => {}) };
    const base = [
      { id: "one", description: "Private Merchant", category: "Dining" },
      { id: "two", description: "Another Private Merchant", category: "" },
    ];

    await recordCategorizationSnapshot(base, base, store, "2026-07-09T18:00:00.000Z");

    expect(store.set).toHaveBeenCalledWith(CATEGORIZATION_METRICS_KEY, {
      version: 1,
      counts: { kept: 1, corrected: 0, unassigned: 1 },
      total: 2,
      hitRate: 0.5,
      recordedAt: "2026-07-09T18:00:00.000Z",
    });
    expect(JSON.stringify(store.set.mock.calls[0][1])).not.toContain("Private Merchant");
  });

  it("fails closed to an empty aggregate when local storage is unavailable", async () => {
    const store = { get: vi.fn(async () => { throw new Error("unavailable"); }) };
    await expect(loadCategorizationSnapshot(store)).resolves.toEqual({
      version: 1,
      counts: { kept: 0, corrected: 0, unassigned: 0 },
      total: 0,
      hitRate: null,
    });
  });
});
