import { beforeEach, describe, expect, it, vi } from "vitest";

const storage = vi.hoisted(() => ({
  get: vi.fn(),
  set: vi.fn(),
}));

vi.mock("./utils.js", () => ({
  db: storage,
}));

import {
  loadStoredTransactionsState,
  persistStoredTransactionSnapshot,
  resetStoredTransactionMemoryForTests,
} from "./storedTransactions.js";

describe("stored transaction persistence", () => {
  beforeEach(() => {
    storage.get.mockReset();
    storage.set.mockReset();
    resetStoredTransactionMemoryForTests();
  });

  it("rejects a native write that resolves false", async () => {
    storage.set.mockResolvedValue(false);

    await expect(
      persistStoredTransactionSnapshot({ data: [{ id: "transaction-1" }], fetchedAt: "2026-07-17T00:00:00Z" })
    ).rejects.toMatchObject({ code: "TRANSACTION_STORAGE_WRITE_FAILED" });
  });

  it("retains last-known data when a later read fails", async () => {
    storage.get
      .mockResolvedValueOnce({ data: [{ id: "transaction-1" }], fetchedAt: "2026-07-17T00:00:00Z" })
      .mockRejectedValueOnce(new Error("native read failed"));

    await expect(loadStoredTransactionsState()).resolves.toMatchObject({
      ready: true,
      stale: false,
      data: [{ id: "transaction-1" }],
    });
    await expect(loadStoredTransactionsState()).resolves.toMatchObject({
      ready: true,
      stale: true,
      data: [{ id: "transaction-1" }],
      error: expect.any(Error),
    });
  });

  it("does not present an initial read failure as an empty ready list", async () => {
    storage.get.mockRejectedValue(new Error("native read failed"));

    await expect(loadStoredTransactionsState()).resolves.toMatchObject({
      ready: false,
      stale: true,
      data: null,
      error: expect.any(Error),
    });
  });
});
