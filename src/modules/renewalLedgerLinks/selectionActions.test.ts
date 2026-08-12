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
const autoBackup = vi.hoisted(() => ({ request: vi.fn() }));

vi.mock("../utils.js", () => ({ db: { get: storage.get, set: storage.set } }));
vi.mock("../autoBackupSignals.js", () => ({ requestImportantAutoBackup: autoBackup.request }));

import { matchRenewalLedgerTransactions } from "./matcher.js";
import { applyRenewalLedgerSelection } from "./selectionActions.js";
import { resetRenewalLedgerLinkStorageForTests } from "./storage.js";
import { transactionFingerprint } from "./normalize.js";
import type { RenewalLedgerLinkRecord, RenewalLedgerLinkStoreV1, RenewalLedgerTransaction } from "./types.js";

const NOW = "2026-07-20T12:00:00Z";

const renewal = (id: string, extra: Record<string, unknown> = {}) => ({
  id,
  name: "Streamly",
  amount: 19.99,
  interval: 1,
  intervalUnit: "months",
  ...extra,
});

const transaction = (id: string, extra: Partial<RenewalLedgerTransaction> = {}): RenewalLedgerTransaction => ({
  id,
  merchantName: "Streamly",
  merchantKey: "streamly",
  date: "2026-07-15",
  amount: 19.99,
  linkedCardId: "card-1",
  pending: false,
  ...extra,
});

function trackedRecord(renewalId: string, overrides: Partial<RenewalLedgerLinkRecord> = {}): RenewalLedgerLinkRecord {
  return {
    renewalId,
    mode: "confirmed_series",
    futureMatchingApproved: true,
    merchantKeys: ["streamly"],
    merchantEntityIds: [],
    cadence: { interval: 1, intervalUnit: "months", anchorDate: "2026-06-15", dayWindow: 3 },
    amountPolicy: { expectedCycleCents: 1999, behavior: "fixed", toleranceCents: 200 },
    anchors: [],
    exclusions: [],
    priceReviewDismissals: [],
    provenance: "manual",
    createdAt: "2026-01-01T00:00:00Z",
    updatedAt: "2026-01-01T00:00:00Z",
    futureMatching: {
      state: "on",
      periods: [{
        startDate: "2026-01-01",
        basis: {
          paymentSourceId: "card-1",
          merchantKeys: ["streamly"],
          merchantEntityIds: [],
          cadence: { interval: 1, intervalUnit: "months", anchorDate: "2026-06-15", dayWindow: 3 },
          amountPolicy: { expectedCycleCents: 1999, behavior: "fixed", toleranceCents: 200 },
        },
        openedBy: "user_approval",
        updatedAt: "2026-01-01T00:00:00Z",
      }],
    },
    ...overrides,
  };
}

function seedStore(records: RenewalLedgerLinkRecord[]) {
  storage.value = {
    schemaVersion: 1,
    matcherVersion: 1,
    byRenewalId: Object.fromEntries(records.map((record) => [record.renewalId, record])),
    updatedAt: "2026-01-01T00:00:00Z",
  };
}

function savedStore() {
  return storage.value as RenewalLedgerLinkStoreV1;
}

function savedRecord(renewalId: string): RenewalLedgerLinkRecord {
  const record = savedStore().byRenewalId[renewalId];
  if (!record) throw new Error(`Expected a saved record for ${renewalId}`);
  return record;
}

beforeEach(() => {
  storage.value = null;
  storage.setResult = true;
  storage.get.mockClear();
  storage.set.mockClear();
  autoBackup.request.mockClear();
  resetRenewalLedgerLinkStorageForTests();
});

describe("applyRenewalLedgerSelection", () => {
  it("saves links, unlinks, and the tracking rule in exactly one atomic write", async () => {
    const anchored = transaction("keep-me", { date: "2026-05-15" });
    seedStore([trackedRecord("renewal-1", {
      futureMatching: undefined,
      futureMatchingApproved: false,
      mode: "manual_only",
      anchors: [{
        transactionId: "keep-me",
        fingerprint: transactionFingerprint(anchored),
        state: "confirmed",
        origin: "manual",
        updatedAt: "2026-05-15T00:00:00Z",
      }],
    })]);
    const added = transaction("new-charge", { date: "2026-06-15" });
    await applyRenewalLedgerSelection({
      renewal: renewal("renewal-1"),
      transactions: [anchored, added],
      selectedIds: ["keep-me", "new-charge"],
      reviewedLinkedIds: ["keep-me"],
      approveFutureMatching: true,
      now: NOW,
    });

    expect(storage.set).toHaveBeenCalledTimes(1);
    const record = savedRecord("renewal-1");
    expect(record.anchors.map((item) => item.transactionId).sort()).toEqual(["keep-me", "new-charge"]);
    expect(record.mode).toBe("confirmed_series");
    expect(record.futureMatchingApproved).toBe(true);
    expect(record.futureMatching?.state).toBe("on");
    expect(record.futureMatching?.periods.at(-1)).toMatchObject({
      startDate: "2026-07-20",
      basis: expect.objectContaining({ paymentSourceId: "card-1" }),
    });
  });

  it("rejects fabricated or ineligible additions without writing anything", async () => {
    seedStore([]);
    await expect(applyRenewalLedgerSelection({
      renewal: renewal("renewal-1"),
      transactions: [transaction("real-charge")],
      selectedIds: ["fabricated-id"],
      reviewedLinkedIds: [],
      approveFutureMatching: true,
      now: NOW,
    })).rejects.toThrow(/posted Ledger debits/);
    await expect(applyRenewalLedgerSelection({
      renewal: renewal("renewal-1"),
      transactions: [transaction("pending-charge", { pending: true })],
      selectedIds: ["pending-charge"],
      reviewedLinkedIds: [],
      approveFutureMatching: true,
      now: NOW,
    })).rejects.toThrow(/posted Ledger debits/);
    expect(storage.set).not.toHaveBeenCalled();
  });

  it("unlinks auto-linked history through an exclusion even though it was never anchored", async () => {
    seedStore([trackedRecord("renewal-1")]);
    const autoLinked = transaction("auto-linked", { date: "2026-06-15" });
    const before = matchRenewalLedgerTransactions({
      store: savedStore(),
      renewals: [renewal("renewal-1", { chargedToId: "card-1" })],
      transactions: [autoLinked],
    });
    expect(before.byTransactionId.get("auto-linked")?.state).toBe("linked");

    await applyRenewalLedgerSelection({
      renewal: renewal("renewal-1", { chargedToId: "card-1" }),
      transactions: [autoLinked],
      selectedIds: [],
      reviewedLinkedIds: ["auto-linked"],
      approveFutureMatching: true,
      now: NOW,
    });

    const record = savedRecord("renewal-1");
    expect(record.exclusions.map((item) => item.transactionId)).toEqual(["auto-linked"]);
    const after = matchRenewalLedgerTransactions({
      store: savedStore(),
      renewals: [renewal("renewal-1", { chargedToId: "card-1" })],
      transactions: [autoLinked],
    });
    expect(after.byTransactionId.get("auto-linked")?.state).toBe("excluded");
  });

  it("ignores deselections of entries the store never considered linked", async () => {
    seedStore([trackedRecord("renewal-1")]);
    const unrelated = transaction("unrelated", { merchantKey: "other_merchant", merchantName: "Other" });
    await applyRenewalLedgerSelection({
      renewal: renewal("renewal-1", { chargedToId: "card-1" }),
      transactions: [unrelated, transaction("kept-auto", { date: "2026-06-15" })],
      selectedIds: ["kept-auto"],
      reviewedLinkedIds: ["kept-auto", "unrelated"],
      approveFutureMatching: true,
      now: NOW,
    });

    const record = savedRecord("renewal-1");
    expect(record.exclusions).toEqual([]);
  });

  it("turns tracking off non-retroactively when the toggle is cleared", async () => {
    seedStore([trackedRecord("renewal-1")]);
    await applyRenewalLedgerSelection({
      renewal: renewal("renewal-1", { chargedToId: "card-1" }),
      transactions: [transaction("history", { date: "2026-06-15" })],
      selectedIds: ["history"],
      reviewedLinkedIds: ["history"],
      approveFutureMatching: false,
      now: NOW,
    });

    const record = savedRecord("renewal-1");
    expect(record.futureMatchingApproved).toBe(false);
    expect(record.futureMatching).toMatchObject({ state: "off", userDisabledAt: NOW });
    expect(record.futureMatching?.periods[0]).toMatchObject({
      startDate: "2026-01-01",
      endDate: "2026-07-20",
      closedBy: "user_disabled",
    });
    const after = matchRenewalLedgerTransactions({
      store: savedStore(),
      renewals: [renewal("renewal-1", { chargedToId: "card-1" })],
      transactions: [transaction("history", { date: "2026-06-15" }), transaction("future", { date: "2026-08-15" })],
    });
    expect(after.byTransactionId.get("history")?.state).toBe("linked");
    expect(after.byTransactionId.get("future")?.state).toBe("suggested");
  });

  it("requires at least one selected charge before creating a relationship", async () => {
    seedStore([]);
    await expect(applyRenewalLedgerSelection({
      renewal: renewal("renewal-1"),
      transactions: [transaction("candidate")],
      selectedIds: [],
      reviewedLinkedIds: [],
      approveFutureMatching: true,
      now: NOW,
    })).rejects.toThrow(/at least one posted charge/);
    expect(storage.set).not.toHaveBeenCalled();
  });

  it("borrows the single stable selected source when the expense has none", async () => {
    seedStore([]);
    await applyRenewalLedgerSelection({
      renewal: renewal("renewal-1"),
      transactions: [transaction("charge-a", { date: "2026-05-15" }), transaction("charge-b", { date: "2026-06-15" })],
      selectedIds: ["charge-a", "charge-b"],
      reviewedLinkedIds: [],
      approveFutureMatching: true,
      now: NOW,
    });
    const record = savedRecord("renewal-1");
    expect(record.futureMatching?.periods.at(-1)?.basis.paymentSourceId).toBe("card-1");
  });

  it("rejects a future rule when selected charges disagree on source", async () => {
    seedStore([]);
    await expect(applyRenewalLedgerSelection({
      renewal: renewal("renewal-1"),
      transactions: [
        transaction("charge-a", { date: "2026-05-15", linkedCardId: "card-1" }),
        transaction("charge-b", { date: "2026-06-15", linkedCardId: "card-2" }),
      ],
      selectedIds: ["charge-a", "charge-b"],
      reviewedLinkedIds: [],
      approveFutureMatching: true,
      now: NOW,
    })).rejects.toThrow(/one payment source/);
    expect(storage.set).not.toHaveBeenCalled();
  });

  it("moves a charge anchored to another expense when explicitly selected", async () => {
    const contested = transaction("contested", { date: "2026-06-15" });
    seedStore([
      trackedRecord("renewal-1", { futureMatching: undefined, futureMatchingApproved: false, mode: "manual_only" }),
      trackedRecord("renewal-2", {
        futureMatching: undefined,
        futureMatchingApproved: false,
        mode: "manual_only",
        anchors: [{
          transactionId: "contested",
          fingerprint: transactionFingerprint(contested),
          state: "confirmed",
          origin: "manual",
          updatedAt: "2026-06-15T00:00:00Z",
        }],
      }),
    ]);
    await applyRenewalLedgerSelection({
      renewal: renewal("renewal-1"),
      transactions: [contested],
      selectedIds: ["contested"],
      reviewedLinkedIds: [],
      reviewedOwnerRenewalIds: { contested: "renewal-2" },
      approveFutureMatching: false,
      now: NOW,
    });

    const store = savedStore();
    expect(store.byRenewalId["renewal-1"]?.anchors.map((item) => item.transactionId)).toEqual(["contested"]);
    expect(store.byRenewalId["renewal-2"]?.anchors).toEqual([]);
  });

  it("propagates a write failure without corrupting the in-memory state", async () => {
    seedStore([trackedRecord("renewal-1")]);
    const original = storage.value;
    storage.setResult = false;
    await expect(applyRenewalLedgerSelection({
      renewal: renewal("renewal-1", { chargedToId: "card-1" }),
      transactions: [transaction("new-charge", { date: "2026-06-15" })],
      selectedIds: ["new-charge"],
      reviewedLinkedIds: [],
      approveFutureMatching: true,
      now: NOW,
    })).rejects.toThrow(/write failed/);
    expect(storage.value).toBe(original);
  });

  it("fails closed when ownership changes after the user reviewed a row", async () => {
    const contested = transaction("ownership-race", { date: "2026-06-15" });
    seedStore([
      trackedRecord("renewal-1", { futureMatching: undefined, futureMatchingApproved: false, mode: "manual_only" }),
      trackedRecord("renewal-2", {
        futureMatching: undefined,
        futureMatchingApproved: false,
        mode: "manual_only",
        anchors: [{
          transactionId: "ownership-race",
          fingerprint: transactionFingerprint(contested),
          state: "confirmed",
          origin: "manual",
          updatedAt: "2026-06-15T00:00:00Z",
        }],
      }),
    ]);

    await expect(applyRenewalLedgerSelection({
      renewal: renewal("renewal-1"),
      transactions: [contested],
      selectedIds: ["ownership-race"],
      reviewedLinkedIds: [],
      reviewedOwnerRenewalIds: { "ownership-race": null },
      approveFutureMatching: false,
      now: NOW,
    })).rejects.toThrow(/ownership changed after review/i);

    expect(storage.set).not.toHaveBeenCalled();
    expect(savedRecord("renewal-2").anchors).toHaveLength(1);
  });

  it("assesses the complete selected history before replacing a future rule", async () => {
    const oldCharge = transaction("old-charge", { date: "2026-05-15" });
    const newMerchant = transaction("new-merchant", {
      date: "2026-06-15",
      merchantName: "Different Stream",
      merchantKey: "different_stream",
    });
    seedStore([trackedRecord("renewal-1", {
      futureMatching: undefined,
      futureMatchingApproved: false,
      mode: "manual_only",
      anchors: [{
        transactionId: "old-charge",
        fingerprint: transactionFingerprint(oldCharge),
        state: "confirmed",
        origin: "manual",
        updatedAt: "2026-05-15T00:00:00Z",
      }],
    })]);

    await expect(applyRenewalLedgerSelection({
      renewal: renewal("renewal-1"),
      transactions: [oldCharge, newMerchant],
      selectedIds: ["old-charge", "new-merchant"],
      reviewedLinkedIds: ["old-charge"],
      reviewedOwnerRenewalIds: { "new-merchant": null },
      approveFutureMatching: true,
      now: NOW,
    })).rejects.toThrow(/one stable merchant identity/i);

    expect(storage.set).not.toHaveBeenCalled();
  });
});
