/* @vitest-environment jsdom */

import { beforeEach, describe, expect, it, vi } from "vitest";

const storage = vi.hoisted(() => new Map<string, unknown>());

vi.mock("../utils.js", () => ({
  db: {
    get: vi.fn(async (key: string) => storage.get(key)),
    set: vi.fn(async (key: string, value: unknown) => {
      storage.set(key, value);
    }),
    del: vi.fn(async (key: string) => {
      storage.delete(key);
    }),
  },
}));

import {
  dismissPotentialOpportunity,
  loadDismissedPotentialOpportunityIds,
  loadSuppressedPotentialOpportunityIds,
  permanentlySuppressPotentialOpportunity,
  restoreDismissedPotentialOpportunity,
} from "./dismissals";

beforeEach(() => {
  storage.clear();
});

describe("potential opportunity display preferences", () => {
  it("restores one dismissed item without changing the others", async () => {
    await dismissPotentialOpportunity("missed-rewards");
    await dismissPotentialOpportunity("welcome-bonus");

    expect(await restoreDismissedPotentialOpportunity("missed-rewards")).toEqual(["welcome-bonus"]);
    expect(await loadDismissedPotentialOpportunityIds()).toEqual(["welcome-bonus"]);
    expect(await loadSuppressedPotentialOpportunityIds()).toEqual([]);
  });

  it("moves delete-forever items from dismissals to the persisted suppression key", async () => {
    await dismissPotentialOpportunity("missed-rewards");
    await dismissPotentialOpportunity("welcome-bonus");

    await expect(permanentlySuppressPotentialOpportunity("missed-rewards")).resolves.toEqual({
      dismissedIds: ["welcome-bonus"],
      suppressedIds: ["missed-rewards"],
    });
    expect(storage.get("potential-opportunity-dismissals")).toEqual(["welcome-bonus"]);
    expect(storage.get("potential-opportunity-suppressions")).toEqual(["missed-rewards"]);
  });
});
