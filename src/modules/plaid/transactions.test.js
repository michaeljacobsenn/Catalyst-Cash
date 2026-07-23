import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const testState = vi.hoisted(() => ({
  connections: [],
  status: null,
  stored: null,
  logWarn: vi.fn(),
  migratePendingTransactionDecision: vi.fn(),
}));

vi.mock("../logger.js", () => ({
  log: {
    info: vi.fn(),
    warn: testState.logWarn,
  },
}));

vi.mock("../renewalLedgerLinks/actions.js", () => ({
  migratePendingTransactionDecision: testState.migratePendingTransactionDecision,
}));

vi.mock("../merchantMap.js", () => ({
  categorizeBatch: vi.fn(async () => new Map()),
}));

vi.mock("./connectionState.js", () => ({
  getConnections: vi.fn(async () => testState.connections),
}));

vi.mock("./syncBackend.js", () => ({
  fetchCachedSyncStatus: vi.fn(async () => testState.status),
}));

vi.mock("../storedTransactions.js", () => ({
  TRANSACTIONS_STORAGE_KEY: "plaid-transactions",
  loadStoredTransactionsState: vi.fn(async () => ({
    ...testState.stored,
    loading: false,
    ready: true,
    stale: false,
    error: null,
  })),
  persistStoredTransactionSnapshot: vi.fn(async (payload) => {
    testState.stored = payload;
    return payload;
  }),
}));

vi.mock("../recurringCategoryInheritance.js", () => ({
  applyRecurringSeriesCategories: vi.fn((transactions) => transactions),
}));

import { fetchAllTransactions } from "./transactions.js";

describe("Plaid transaction fetching", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-07-17T12:00:00.000Z"));
    testState.logWarn.mockReset();
    testState.migratePendingTransactionDecision.mockReset().mockResolvedValue(null);
    testState.connections = [{
      id: "item-a",
      institutionName: "Example Bank",
      accounts: [{ plaidAccountId: "account-a", name: "Checking", subtype: "checking" }],
    }];
    testState.status = {
      hasData: true,
      transactions: {
        transactions: [{
          transaction_id: "visible",
          account_id: "account-a",
          date: "2026-07-16",
          amount: 12,
          pending: false,
          name: "Visible transaction",
        }],
      },
      transactionSnapshot: {
        kind: "full",
        completeItemIds: ["item-a"],
        lastSyncedAt: "2026-07-16T11:00:00.000Z",
      },
    };
    testState.stored = {
      data: [{ id: "cached", itemId: "item-a", date: "2026-07-15", amount: 24 }],
      fetchedAt: "2026-07-17T11:00:00.000Z",
      transactionSnapshot: {
        kind: "full",
        completeItemIds: ["item-a"],
        lastSyncedAt: "2026-07-17T11:00:00.000Z",
      },
    };
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("does not promote a regressed snapshot to the baseline on repeat refresh", async () => {
    await fetchAllTransactions();

    expect(testState.stored.data.map((transaction) => transaction.id)).toEqual(["visible", "cached"]);
    expect(testState.stored.transactionSnapshot.lastSyncedAt).toBe("2026-07-17T11:00:00.000Z");

    await fetchAllTransactions();

    expect(testState.stored.data.map((transaction) => transaction.id)).toEqual(["visible", "cached"]);
    expect(testState.stored.transactionSnapshot.lastSyncedAt).toBe("2026-07-17T11:00:00.000Z");
  });

  it("keeps refreshing and migrates remaining pending decisions when one migration fails", async () => {
    testState.status = {
      hasData: true,
      transactions: {
        transactions: [
          {
            transaction_id: "posted-fails",
            pending_transaction_id: "pending-fails",
            account_id: "account-a",
            date: "2026-07-17",
            amount: 19,
            pending: false,
            name: "First posted transaction",
          },
          {
            transaction_id: "posted-succeeds",
            pending_transaction_id: "pending-succeeds",
            account_id: "account-a",
            date: "2026-07-16",
            amount: 29,
            pending: false,
            name: "Second posted transaction",
          },
        ],
      },
      transactionSnapshot: {
        kind: "preview",
        completeItemIds: [],
        lastSyncedAt: "2026-07-17T11:30:00.000Z",
      },
    };
    testState.stored = {
      data: [
        { id: "pending-fails", itemId: "item-a", date: "2026-07-16", amount: 19, pending: true },
        { id: "pending-succeeds", itemId: "item-a", date: "2026-07-15", amount: 29, pending: true },
      ],
      fetchedAt: "2026-07-17T11:00:00.000Z",
      transactionSnapshot: {
        kind: "preview",
        completeItemIds: [],
        lastSyncedAt: "2026-07-17T11:00:00.000Z",
      },
    };
    testState.migratePendingTransactionDecision.mockImplementation(async (pendingId) => {
      if (pendingId === "pending-fails") throw new Error("future link store");
      return null;
    });

    const refreshed = await fetchAllTransactions();

    expect(refreshed.data.map((transaction) => transaction.id)).toEqual(["posted-fails", "posted-succeeds"]);
    expect(testState.migratePendingTransactionDecision).toHaveBeenCalledTimes(2);
    expect(testState.migratePendingTransactionDecision).toHaveBeenNthCalledWith(
      2,
      "pending-succeeds",
      expect.objectContaining({ id: "posted-succeeds" })
    );
    expect(testState.logWarn).toHaveBeenCalledWith(
      "plaid",
      expect.stringContaining("Pending transaction decision migration skipped for pending-fails and posted-fails")
    );
  });

  it("does not attest snapshot completeness for a connection whose local mapping failed", async () => {
    testState.connections = [
      ...testState.connections,
      { id: "item-b", institutionName: "Broken Bank", accounts: null },
    ];
    testState.status = {
      ...testState.status,
      transactions: {
        transactions: [
          ...testState.status.transactions.transactions,
          {
            transaction_id: "unmapped",
            account_id: "account-b",
            date: "2026-07-16",
            amount: 30,
            pending: false,
            name: "Unmapped transaction",
          },
        ],
      },
      transactionSnapshot: {
        kind: "full",
        completeItemIds: ["item-a", "item-b"],
        lastSyncedAt: "2026-07-17T11:30:00.000Z",
      },
    };
    testState.stored.data.push({ id: "cached-b", itemId: "item-b", date: "2026-07-15", amount: 30 });

    await fetchAllTransactions();

    expect(testState.stored.transactionSnapshot.completeItemIds).toEqual(["item-a"]);
    expect(testState.stored.data.map((transaction) => transaction.id)).toContain("cached-b");
    expect(testState.logWarn).toHaveBeenCalledWith(
      "plaid",
      expect.stringContaining("Transaction fetch skipped for Broken Bank")
    );
  });

  it("downgrades a locally truncated transaction list to preview scope", async () => {
    testState.status = {
      ...testState.status,
      transactions: {
        transactions: [
          ...testState.status.transactions.transactions,
          {
            transaction_id: "second",
            account_id: "account-a",
            date: "2026-07-15",
            amount: 22,
            pending: false,
            name: "Second transaction",
          },
        ],
      },
      transactionSnapshot: {
        kind: "full",
        completeItemIds: ["item-a"],
        lastSyncedAt: "2026-07-17T11:30:00.000Z",
      },
    };

    await fetchAllTransactions(30, { maxTransactions: 1 });

    expect(testState.stored.transactionSnapshot).toMatchObject({
      kind: "preview",
      completeItemIds: [],
    });
    expect(testState.stored.data.map((transaction) => transaction.id)).toEqual([
      "visible",
      "cached",
    ]);
  });
});
