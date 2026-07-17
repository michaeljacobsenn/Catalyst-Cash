import { beforeEach, describe, expect, it, vi } from "vitest";

const storage = vi.hoisted(() => ({
  value: null as unknown,
  setResult: true,
  get: vi.fn(async () => storage.value),
  set: vi.fn(async (_key: string, value: unknown) => {
    if (storage.setResult) storage.value = value;
    return storage.setResult;
  }),
}));

vi.mock("../utils.js", () => ({ db: { get: storage.get, set: storage.set } }));
vi.mock("../autoBackupSignals.js", () => ({ requestImportantAutoBackup: vi.fn() }));

import {
  excludeTransactionFromRenewal,
  linkTransactionToRenewal,
  migratePendingTransactionDecision,
} from "./actions.js";
import { resetRenewalLedgerLinkStorageForTests } from "./storage.js";

const renewal = (id: string) => ({ id, name: id, amount: 19.99, interval: 1, intervalUnit: "months" });
const transaction = (id: string, extra = {}) => ({
  id,
  merchantName: "Streamly",
  merchantKey: "streamly",
  date: "2026-07-15",
  amount: 19.99,
  linkedCardId: "card-1",
  pending: false,
  ...extra,
});
describe("renewal Ledger relationship actions", () => {
  beforeEach(() => {
    storage.value = null;
    storage.setResult = true;
    storage.get.mockClear();
    storage.set.mockClear();
    resetRenewalLedgerLinkStorageForTests();
  });

  it("atomically reassigns one transaction to a single expense", async () => {
    await linkTransactionToRenewal({ renewal: renewal("renewal-1"), transaction: transaction("transaction-1") });
    await linkTransactionToRenewal({ renewal: renewal("renewal-2"), transaction: transaction("transaction-1") });

    const store = storage.value as { byRenewalId: Record<string, { anchors: Array<{ transactionId?: string }> }> };
    expect(store.byRenewalId["renewal-1"]?.anchors).toEqual([]);
    expect(store.byRenewalId["renewal-2"]?.anchors.map((item) => item.transactionId)).toEqual(["transaction-1"]);
  });

  it("moves an explicit decision from a pending ID to its posted replacement", async () => {
    await linkTransactionToRenewal({ renewal: renewal("renewal-1"), transaction: transaction("pending-1", { pending: true }) });
    await migratePendingTransactionDecision("pending-1", transaction("posted-1", { pendingTransactionId: "pending-1" }));

    const store = storage.value as { byRenewalId: Record<string, { anchors: Array<{ transactionId?: string }> }> };
    expect(store.byRenewalId["renewal-1"]?.anchors.map((item) => item.transactionId)).toEqual(["posted-1"]);
  });

  it("replaces ownership with an explicit exclusion", async () => {
    const row = transaction("transaction-1");
    await linkTransactionToRenewal({ renewal: renewal("renewal-1"), transaction: row });
    await excludeTransactionFromRenewal({ renewalId: "renewal-1", transaction: row });

    const store = storage.value as { byRenewalId: Record<string, { anchors: unknown[]; exclusions: Array<{ transactionId?: string }> }> };
    expect(store.byRenewalId["renewal-1"]?.anchors).toEqual([]);
    expect(store.byRenewalId["renewal-1"]?.exclusions.map((item) => item.transactionId)).toEqual(["transaction-1"]);
  });

  it("rejects a native relationship write that resolves false", async () => {
    storage.setResult = false;
    await expect(
      linkTransactionToRenewal({ renewal: renewal("renewal-1"), transaction: transaction("transaction-1") })
    ).rejects.toMatchObject({ code: "RENEWAL_LEDGER_LINK_WRITE_FAILED" });
  });
});
