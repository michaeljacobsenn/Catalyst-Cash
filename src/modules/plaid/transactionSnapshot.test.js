import { describe, expect, it } from "vitest";

import { buildTransactionAccountItemMap, reconcileTransactionSnapshot } from "./transactionSnapshot.js";

const NOW = new Date("2026-07-17T12:00:00.000Z");

describe("transaction snapshot reconciliation", () => {
  it("removes rows absent from a proven complete item scope", () => {
    const result = reconcileTransactionSnapshot(
      [
        { id: "removed", itemId: "item-a", date: "2026-07-01" },
        { id: "kept-other", itemId: "item-b", date: "2026-07-01" },
      ],
      [{ id: "current", itemId: "item-a", date: "2026-07-02" }],
      {
        now: NOW,
        snapshot: { kind: "full", completeItemIds: ["item-a"], lastSyncedAt: "2026-07-17T11:00:00Z" },
      }
    );

    expect(result.authoritative).toBe(true);
    expect(result.data.map((transaction) => transaction.id)).toEqual(["current", "kept-other"]);
    expect(result.removedIds).toContain("removed");
  });

  it("allows a complete empty snapshot to clear only its proven account scope", () => {
    const accountItemMap = buildTransactionAccountItemMap([
      { id: "item-a", accounts: [{ plaidAccountId: "account-a" }] },
      { id: "item-b", accounts: [{ plaidAccountId: "account-b" }] },
    ]);
    const result = reconcileTransactionSnapshot(
      [
        { id: "removed", accountId: "account-a", date: "2026-07-01" },
        { id: "kept", accountId: "account-b", date: "2026-07-01" },
      ],
      [],
      {
        now: NOW,
        accountItemMap,
        snapshot: { kind: "full", completeItemIds: ["item-a"], lastSyncedAt: "2026-07-17T11:00:00Z" },
      }
    );

    expect(result.data.map((transaction) => transaction.id)).toEqual(["kept"]);
  });

  it.each([
    [{ kind: "preview", completeItemIds: ["item-a"], lastSyncedAt: "2026-07-17T11:00:00Z" }, null],
    [{ kind: "full", completeItemIds: [], lastSyncedAt: "2026-07-17T11:00:00Z" }, null],
    [
      { kind: "full", completeItemIds: ["item-a"], lastSyncedAt: "2026-07-16T11:00:00Z" },
      { kind: "full", completeItemIds: ["item-a"], lastSyncedAt: "2026-07-17T11:00:00Z" },
    ],
  ])("preserves cached history for preview, partial, or stale snapshots", (snapshot, previousSnapshot) => {
    const result = reconcileTransactionSnapshot(
      [{ id: "cached", itemId: "item-a", date: "2026-07-01" }],
      [{ id: "visible", itemId: "item-a", date: "2026-07-02" }],
      { now: NOW, snapshot, previousSnapshot }
    );

    expect(result.authoritative).toBe(false);
    expect(result.data.map((transaction) => transaction.id)).toEqual(["visible", "cached"]);
  });

  it("removes a replaced pending row before retention pruning", () => {
    const result = reconcileTransactionSnapshot(
      [{ id: "pending-1", itemId: "item-a", date: "2026-07-15", pending: true }],
      [{ id: "posted-1", itemId: "item-a", date: "2026-07-16", pending: false, pendingTransactionId: "pending-1" }],
      { now: NOW, snapshot: { kind: "preview", completeItemIds: [], lastSyncedAt: null } }
    );

    expect(result.data.map((transaction) => transaction.id)).toEqual(["posted-1"]);
    expect(result.pendingReplacements).toEqual([{ pendingId: "pending-1", postedId: "posted-1" }]);
  });
});
