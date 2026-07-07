import { beforeEach, describe, expect, it, vi } from "vitest";

const store = vi.hoisted(() => new Map<string, unknown>());
vi.mock("../utils.js", () => ({
  db: {
    get: vi.fn(async (key: string) => store.get(key) ?? null),
    set: vi.fn(async (key: string, value: unknown) => { store.set(key, value); }),
  },
}));

import { getYourPlanCardVisible, setYourPlanCardVisible, YOUR_PLAN_CARD_HIDDEN_KEY } from "./yourPlanPreferences.js";

describe("your plan card preference", () => {
  beforeEach(() => store.clear());

  it("defaults visible and persists the hidden inverse", async () => {
    await expect(getYourPlanCardVisible()).resolves.toBe(true);
    await expect(setYourPlanCardVisible(false)).resolves.toBe(false);
    expect(store.get(YOUR_PLAN_CARD_HIDDEN_KEY)).toBe(true);
    await expect(getYourPlanCardVisible()).resolves.toBe(false);
    await expect(setYourPlanCardVisible(true)).resolves.toBe(true);
    expect(store.get(YOUR_PLAN_CARD_HIDDEN_KEY)).toBe(false);
  });
});
