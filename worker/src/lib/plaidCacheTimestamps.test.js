import { describe, expect, it } from "vitest";

import { getPlaidDatasetTimestamp } from "./plaidCache.js";

function createSyncDb(rows) {
  return {
    prepare() {
      return {
        bind(userId, itemId) {
          return {
            async all() {
              const row = rows.get(`${userId}:${itemId}`) || null;
              return { results: row ? [row] : [] };
            },
            async first() {
              return rows.get(`${userId}:${itemId}`) || null;
            },
          };
        },
      };
    },
  };
}

describe("Plaid dataset timestamps", () => {
  it("prefers dataset metadata timestamps over payload row timestamps", async () => {
    const rows = new Map([
      ["user-1:_plaid_meta:dataset-balances:item-1", { last_synced_at: "2026-06-12 12:30:00" }],
    ]);
    const db = createSyncDb(rows);

    await expect(getPlaidDatasetTimestamp(db, "user-1", "item-1", "balances", {
      last_synced_at: "2026-06-11 09:00:00",
      balances_json: JSON.stringify({ accounts: [{ account_id: "a" }] }),
    })).resolves.toBe(Date.parse("2026-06-12T12:30:00.000Z"));
  });

  it("falls back to the payload row timestamp only when the cached dataset is present", async () => {
    const db = createSyncDb(new Map());

    await expect(getPlaidDatasetTimestamp(db, "user-1", "item-1", "transactions", {
      last_synced_at: "2026-06-11 09:00:00",
      transactions_json: JSON.stringify({ transactions: [{ transaction_id: "t" }] }),
    })).resolves.toBe(Date.parse("2026-06-11T09:00:00.000Z"));

    await expect(getPlaidDatasetTimestamp(db, "user-1", "item-1", "transactions", {
      last_synced_at: "2026-06-11 09:00:00",
      transactions_json: JSON.stringify({ transactions: [] }),
    })).resolves.toBe(0);
  });
});
