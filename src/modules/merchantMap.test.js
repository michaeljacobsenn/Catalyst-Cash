import { beforeEach, describe, expect, it, vi } from "vitest";

const { values } = vi.hoisted(() => ({ values: new Map() }));

vi.mock("./utils.js", () => ({
  db: {
    get: vi.fn(async key => values.get(key)),
    set: vi.fn(async (key, value) => values.set(key, value)),
  },
}));

const { categorize, categorizeBatch, forget, learn } = await import("./merchantMap.js");

describe("merchant map learning", () => {
  beforeEach(() => {
    values.clear();
  });

  it("applies one user correction to the next matching transaction", async () => {
    await learn("Corner Market", "Dining");

    await expect(categorize("Corner Market")).resolves.toEqual({ category: "Dining", confidence: "high" });
    await expect(categorize("CORNER MARKET #104")).resolves.toEqual({ category: "Dining", confidence: "medium" });
  });

  it("loads once per batch and removes deleted learned preferences", async () => {
    await learn("Neighborhood Books", "Shopping");
    const result = await categorizeBatch([
      { description: "Neighborhood Books" },
      { description: "NEIGHBORHOOD BOOKS EAST" },
    ]);
    expect(result.get("Neighborhood Books")).toEqual({ category: "Shopping", confidence: "high" });
    expect(result.get("NEIGHBORHOOD BOOKS EAST")).toEqual({ category: "Shopping", confidence: "medium" });

    await forget("Neighborhood Books");
    await expect(categorize("Neighborhood Books")).resolves.toBeNull();
  });
});
