import { beforeEach, describe, expect, it, vi } from "vitest";

import { addToHistory, clearSearchHistory, HISTORY_KEY, loadSearchHistory, loadUsedCaps, removeFromHistory, saveUsedCaps, searchHistory, USED_CAPS_KEY } from "./persistence.js";

function makeStore(initial: Record<string, unknown> = {}) {
  const values = new Map(Object.entries(initial));
  return {
    get: vi.fn(async (key: string) => values.get(key)),
    set: vi.fn((key: string, value: unknown) => {
      values.set(key, value);
    }),
  };
}

describe("card wizard persistence", () => {
  beforeEach(async () => {
    await loadSearchHistory(makeStore({ [HISTORY_KEY]: [] }));
  });

  it("loads search history from the data store", async () => {
    const store = makeStore({ [HISTORY_KEY]: [{ name: "Target", category: "shopping" }] });

    await loadSearchHistory(store);

    expect(searchHistory).toEqual([{ name: "Target", category: "shopping" }]);
  });

  it("adds merchants to the front, dedupes by name, and caps history at five", () => {
    const store = makeStore();

    ["A", "B", "C", "D", "E", "F", "C"].forEach((name) => addToHistory({ name, category: "dining" }, store));

    expect(searchHistory.map((merchant) => merchant.name)).toEqual(["C", "F", "E", "D", "B"]);
    expect(store.set).toHaveBeenLastCalledWith(HISTORY_KEY, searchHistory);
  });

  it("removes one merchant from search history and persists the remaining recents", () => {
    const store = makeStore();
    addToHistory({ name: "Target", category: "shopping" }, store);
    addToHistory({ name: "The Stone House Clove Road", category: "dining" }, store);

    removeFromHistory({ name: "Target", category: "shopping" }, store);

    expect(searchHistory.map((merchant) => merchant.name)).toEqual(["The Stone House Clove Road"]);
    expect(store.set).toHaveBeenLastCalledWith(HISTORY_KEY, searchHistory);
  });

  it("clears search history and persists the empty recents list", () => {
    const store = makeStore();
    addToHistory({ name: "Target", category: "shopping" }, store);

    clearSearchHistory(store);

    expect(searchHistory).toEqual([]);
    expect(store.set).toHaveBeenLastCalledWith(HISTORY_KEY, []);
  });

  it("loads and saves used reward caps", async () => {
    const store = makeStore({ [USED_CAPS_KEY]: { "card-1": 250, "card-2": "" } });

    await expect(loadUsedCaps(store)).resolves.toEqual({ "card-1": 250, "card-2": "" });
    saveUsedCaps({ "card-1": 300 }, store);

    expect(store.set).toHaveBeenCalledWith(USED_CAPS_KEY, { "card-1": 300 });
  });

  it("restores an exact $500,000 annual-cap override after a restart-shaped reload", async () => {
    const store = makeStore();

    saveUsedCaps({ platinum: 500_000 }, store);

    await expect(loadUsedCaps(store)).resolves.toEqual({ platinum: 500_000 });
  });

  it("returns empty caps when persistence fails", async () => {
    const store = {
      get: vi.fn(async () => {
        throw new Error("offline");
      }),
      set: vi.fn(),
    };

    await expect(loadUsedCaps(store)).resolves.toEqual({});
  });
});
