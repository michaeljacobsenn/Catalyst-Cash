import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const testState = vi.hoisted(() => ({
  connections: [],
  status: null,
  stored: null,
}));

vi.mock("../logger.js", () => ({
  log: {
    info: vi.fn(),
    warn: vi.fn(),
  },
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
});
