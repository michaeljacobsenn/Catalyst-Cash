import { describe, expect, it, vi } from "vitest";

import { CARD_INCENTIVES_KEY } from "./cardIncentives.js";
import {
  pruneCardIncentiveReferencesForActiveCards,
  pruneStoredCardIncentiveReferencesForActiveCards,
} from "./cardIncentiveCleanup.js";

const base = {
  definitionId: "incentive:test",
  kind: "earnings_match",
  cardName: "Test Card",
  issuer: "Issuer",
  status: "tracking",
  createdAt: "2026-07-13T20:00:00.000Z",
  updatedAt: "2026-07-13T20:00:00.000Z",
};

describe("card incentive card-deletion cleanup", () => {
  it("removes incentives for deleted cards and keeps active-card progress", () => {
    const data = {
      [CARD_INCENTIVES_KEY]: [
        { ...base, id: "deleted", cardId: "card-deleted" },
        { ...base, id: "kept", cardId: "card-kept" },
      ],
    };

    expect(
      pruneCardIncentiveReferencesForActiveCards(data, [{ id: "card-kept" }])
    ).toEqual({
      changed: true,
      removedCount: 1,
      removedIds: ["deleted"],
    });
    expect(data[CARD_INCENTIVES_KEY]).toEqual([
      expect.objectContaining({ id: "kept", cardId: "card-kept" }),
    ]);
  });

  it("persists cleanup through the storage seam used by portfolio rehydration", async () => {
    const values = new Map<string, unknown>([
      [CARD_INCENTIVES_KEY, [{ ...base, id: "deleted", cardId: "card-deleted" }]],
    ]);
    const storage = {
      get: vi.fn(async (key: string) => values.get(key)),
      set: vi.fn(async (key: string, value: unknown) => {
        values.set(key, value);
      }),
    };

    await expect(
      pruneStoredCardIncentiveReferencesForActiveCards(storage, [])
    ).resolves.toMatchObject({ changed: true, removedCount: 1 });
    expect(storage.set).toHaveBeenCalledWith(CARD_INCENTIVES_KEY, []);
  });
});
