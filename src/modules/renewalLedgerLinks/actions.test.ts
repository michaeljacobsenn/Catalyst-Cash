import { beforeEach, describe, expect, it, vi } from "vitest";

const storage = vi.hoisted(() => ({
  value: null as unknown,
  renewals: [] as unknown[],
  setResult: true,
  get: vi.fn(async (key: string) => key === "renewals" ? storage.renewals : storage.value),
  set: vi.fn(async (key: string, value: unknown) => {
    if (storage.setResult) {
      if (key === "renewals") storage.renewals = value as unknown[];
      else storage.value = value;
    }
    return storage.setResult;
  }),
}));
const autoBackup = vi.hoisted(() => ({ request: vi.fn() }));

vi.mock("../utils.js", () => ({ db: { get: storage.get, set: storage.set } }));
vi.mock("../autoBackupSignals.js", () => ({ requestImportantAutoBackup: autoBackup.request }));

import {
  acceptDetectedEvidenceForRenewal,
  createRelationship,
  excludeTransactionFromRenewal,
  keepRenewalTrackedPrice,
  linkTransactionToRenewal,
  migratePendingTransactionDecision,
} from "./actions.js";
import { matchRenewalLedgerTransactions } from "./matcher.js";
import { transactionFingerprint } from "./normalize.js";
import { loadRenewalLedgerLinkStore, reconcileOrphanRenewalLedgerLinks, resetRenewalLedgerLinkStorageForTests } from "./storage.js";
import type { RenewalLedgerLinkRecord } from "./types.js";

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
const relationship = (renewalId: string): RenewalLedgerLinkRecord => ({
  renewalId,
  mode: "confirmed_series",
  futureMatchingApproved: true,
  merchantKeys: ["streamly"],
  merchantEntityIds: [],
  cadence: { interval: 1, intervalUnit: "months", anchorDate: "2026-07-15", dayWindow: 3 },
  amountPolicy: { expectedCycleCents: 1999, behavior: "fixed", toleranceCents: 200 },
  anchors: [{
    transactionId: "transaction-1",
    fingerprint: transactionFingerprint(transaction("transaction-1")),
    state: "confirmed",
    origin: "detected_acceptance",
    updatedAt: "2026-07-17T00:00:00Z",
  }],
  exclusions: [],
  priceReviewDismissals: [],
  provenance: "detected",
  createdAt: "2026-07-17T00:00:00Z",
  updatedAt: "2026-07-17T00:00:00Z",
});

const detectedSuggestion = (evidence: Array<ReturnType<typeof transaction>>) => ({
  id: "streamly-suggestion",
  dismissalKey: "streamly-evidence",
  name: "Streamly",
  merchantKey: "streamly",
  transactionIds: evidence.map((row) => String(row.id)),
  occurrenceCount: 3,
  evidenceLevel: "confirmed_recurring" as const,
  amountStability: "stable" as const,
  cycleAmountCents: 1999,
  monthlyAmountCents: 1999,
  annualAmountCents: 23988,
  interval: 1,
  intervalUnit: "months",
  cadence: "monthly",
  nextDue: "2026-08-15",
  lastSeenAt: "2026-07-15",
  paymentSource: { id: "card-1", type: "card", label: "Everyday Card" },
  seriesId: "streamly-series",
  laneId: "streamly-lane",
  matchTier: "strong" as const,
  category: "subs",
  source: "Detected from 3 transactions",
  amount: 19.99,
  chargedTo: "Everyday Card",
  chargedToId: "card-1",
  chargedToType: "card",
  txDate: "2026-07-15",
  frequency: "monthly",
});

const automaticAcceptanceInput = (evidence: Array<ReturnType<typeof transaction>>) => ({
  renewal: { ...renewal("renewal-1"), name: "Streamly", chargedToId: "card-1" },
  suggestion: detectedSuggestion(evidence),
  transactions: evidence,
  renewals: [{ ...renewal("renewal-1"), name: "Streamly", chargedToId: "card-1" }],
  approveFuture: true,
  acceptanceOrigin: "automatic_strong_match" as const,
  now: "2026-07-16T00:00:00Z",
});

describe("renewal Ledger relationship actions", () => {
  beforeEach(() => {
    storage.value = null;
    storage.renewals = [renewal("renewal-1")];
    storage.setResult = true;
    storage.get.mockReset();
    storage.get.mockImplementation(async (key: string) => key === "renewals" ? storage.renewals : storage.value);
    storage.set.mockClear();
    autoBackup.request.mockClear();
    resetRenewalLedgerLinkStorageForTests();
  });

  it("atomically reassigns one transaction to a single expense", async () => {
    await linkTransactionToRenewal({ renewal: renewal("renewal-1"), transaction: transaction("transaction-1") });
    await linkTransactionToRenewal({ renewal: renewal("renewal-2"), transaction: transaction("transaction-1") });

    const store = storage.value as { byRenewalId: Record<string, { anchors: Array<{ transactionId?: string }> }> };
    expect(store.byRenewalId["renewal-1"]?.anchors).toEqual([]);
    expect(store.byRenewalId["renewal-2"]?.anchors.map((item) => item.transactionId)).toEqual(["transaction-1"]);
  });

  it("records automatic strong-match provenance without pretending the user approved it", async () => {
    const evidence = [
      transaction("streamly-may", { date: "2026-05-15" }),
      transaction("streamly-jun", { date: "2026-06-15" }),
      transaction("streamly-jul", { date: "2026-07-15" }),
    ];
    await acceptDetectedEvidenceForRenewal(automaticAcceptanceInput(evidence));

    const store = storage.value as {
      byRenewalId: Record<string, {
        anchors: Array<{ origin: string }>;
        futureMatching?: { periods: Array<{ openedBy: string }> };
      }>;
    };
    expect(store.byRenewalId["renewal-1"]?.anchors.every((anchor) => anchor.origin === "detected_auto_match")).toBe(true);
    expect(store.byRenewalId["renewal-1"]?.futureMatching?.periods.at(-1)?.openedBy).toBe("detected_auto_match");
  });

  it("fails closed when the target relationship changes before automatic persistence", async () => {
    const evidence = [
      transaction("streamly-may", { date: "2026-05-15" }),
      transaction("streamly-jun", { date: "2026-06-15" }),
      transaction("streamly-jul", { date: "2026-07-15" }),
    ];
    storage.value = {
      schemaVersion: 1,
      matcherVersion: 1,
      updatedAt: "2026-07-15T00:00:00Z",
      byRenewalId: { "renewal-1": relationship("renewal-1") },
    };

    await expect(acceptDetectedEvidenceForRenewal(automaticAcceptanceInput(evidence))).rejects.toThrow(
      "Ledger decisions changed"
    );
    expect(storage.set).not.toHaveBeenCalled();
  });

  it("fails closed when evidence becomes owned before automatic persistence", async () => {
    const evidence = [
      transaction("streamly-may", { date: "2026-05-15" }),
      transaction("streamly-jun", { date: "2026-06-15" }),
      transaction("streamly-jul", { date: "2026-07-15" }),
    ];
    const [firstEvidence] = evidence;
    if (!firstEvidence) throw new Error("Expected automatic evidence");
    const otherRelationship = relationship("renewal-other");
    otherRelationship.anchors = [{
      transactionId: "streamly-may",
      fingerprint: transactionFingerprint(firstEvidence),
      state: "confirmed",
      origin: "manual",
      updatedAt: "2026-07-15T00:00:00Z",
    }];
    storage.value = {
      schemaVersion: 1,
      matcherVersion: 1,
      updatedAt: "2026-07-15T00:00:00Z",
      byRenewalId: { "renewal-other": otherRelationship },
    };

    await expect(acceptDetectedEvidenceForRenewal(automaticAcceptanceInput(evidence))).rejects.toThrow(
      "Ledger decisions changed"
    );
    expect(storage.set).not.toHaveBeenCalled();
  });

  it("rejects an inactive target at the durable mutation boundary", async () => {
    const evidence = [
      transaction("streamly-may", { date: "2026-05-15" }),
      transaction("streamly-jun", { date: "2026-06-15" }),
      transaction("streamly-jul", { date: "2026-07-15" }),
    ];
    const input = automaticAcceptanceInput(evidence);
    input.renewal = { ...input.renewal, status: "paused" as const };
    input.renewals = [input.renewal];

    await expect(acceptDetectedEvidenceForRenewal(input)).rejects.toThrow("no longer active");
    expect(storage.set).not.toHaveBeenCalled();
  });

  it("rejects a lifecycle change that lands after review but before the Ledger write", async () => {
    const evidence = [
      transaction("streamly-may", { date: "2026-05-15" }),
      transaction("streamly-jun", { date: "2026-06-15" }),
      transaction("streamly-jul", { date: "2026-07-15" }),
    ];
    const input = automaticAcceptanceInput(evidence);
    let renewalReads = 0;
    storage.get.mockImplementation(async (key: string) => {
      if (key !== "renewals") return storage.value;
      renewalReads += 1;
      return renewalReads === 1
        ? [input.renewal]
        : [{ ...input.renewal, status: "paused" as const }];
    });

    await expect(acceptDetectedEvidenceForRenewal(input)).rejects.toThrow("no longer active");
    expect(renewalReads).toBe(2);
    expect(storage.set).not.toHaveBeenCalled();
  });

  it("fails closed when a complete persisted renewal read reveals concurrent automatic ownership", async () => {
    const evidence = [
      transaction("streamly-may", { date: "2026-05-15" }),
      transaction("streamly-jun", { date: "2026-06-15" }),
      transaction("streamly-jul", { date: "2026-07-15" }),
    ];
    const input = automaticAcceptanceInput(evidence);
    const competingRelationship = relationship("renewal-other");
    competingRelationship.amountPolicy = { expectedCycleCents: 2999, behavior: "fixed", toleranceCents: 200 };
    competingRelationship.futureMatching = {
      state: "on",
      periods: [{
        startDate: "2026-01-01",
        basis: {
          paymentSourceId: "card-1",
          merchantKeys: ["streamly"],
          merchantEntityIds: [],
          cadence: { interval: 1, intervalUnit: "months", anchorDate: "2026-07-15", dayWindow: 3 },
          amountPolicy: { expectedCycleCents: 2999, behavior: "fixed", toleranceCents: 200 },
        },
        openedBy: "user_approval",
        updatedAt: "2026-07-15T00:00:00Z",
      }],
    };
    storage.value = {
      schemaVersion: 1,
      matcherVersion: 1,
      updatedAt: "2026-07-15T00:00:00Z",
      byRenewalId: { "renewal-other": competingRelationship },
    };
    const competingRenewal = {
      ...renewal("renewal-other"),
      name: "Streamly",
      amount: 29.99,
      chargedToId: "card-1",
      nextDue: "2026-07-15",
      priceHistory: [{ amount: 19.99, effectiveAt: "2026-07-15", source: "manual" }],
    };
    let renewalReads = 0;
    storage.get.mockImplementation(async (key: string) => {
      if (key !== "renewals") return storage.value;
      renewalReads += 1;
      return renewalReads < 3 ? [input.renewal] : [input.renewal, competingRenewal];
    });

    await expect(acceptDetectedEvidenceForRenewal(input)).rejects.toThrow("Ledger decisions changed");
    expect(renewalReads).toBe(3);
    expect(storage.set).not.toHaveBeenCalled();
  });

  it("does not remove an exact-ID decision when a twin shares its fingerprint", async () => {
    await linkTransactionToRenewal({ renewal: renewal("renewal-1"), transaction: transaction("twin-a") });
    await linkTransactionToRenewal({ renewal: renewal("renewal-2"), transaction: transaction("twin-b") });

    const store = storage.value as { byRenewalId: Record<string, { anchors: Array<{ transactionId?: string }> }> };
    expect(store.byRenewalId["renewal-1"]?.anchors.map((item) => item.transactionId)).toEqual(["twin-a"]);
    expect(store.byRenewalId["renewal-2"]?.anchors.map((item) => item.transactionId)).toEqual(["twin-b"]);
  });

  it("removes fingerprint-only fallback ownership when matching evidence is reassigned", async () => {
    const row = transaction("replacement-id");
    storage.value = {
      schemaVersion: 1,
      matcherVersion: 1,
      updatedAt: "2026-07-17T00:00:00Z",
      byRenewalId: {
        "renewal-1": {
          ...relationship("renewal-1"),
          anchors: [{
            fingerprint: transactionFingerprint(row),
            state: "confirmed",
            origin: "manual",
            updatedAt: "2026-07-17T00:00:00Z",
          }],
        },
      },
    };

    await linkTransactionToRenewal({ renewal: renewal("renewal-2"), transaction: row });

    const store = storage.value as { byRenewalId: Record<string, { anchors: Array<{ transactionId?: string }> }> };
    expect(store.byRenewalId["renewal-1"]?.anchors).toEqual([]);
    expect(store.byRenewalId["renewal-2"]?.anchors.map((item) => item.transactionId)).toEqual(["replacement-id"]);
  });

  it("moves a previously persisted pending decision to its posted replacement", async () => {
    const pending = transaction("pending-1", { pending: true });
    const pendingRecord = relationship("renewal-1");
    pendingRecord.anchors = [{
      transactionId: "pending-1",
      fingerprint: transactionFingerprint(pending),
      state: "confirmed",
      origin: "manual",
      updatedAt: "2026-07-17T00:00:00Z",
    }];
    storage.value = {
      schemaVersion: 1,
      matcherVersion: 1,
      updatedAt: "2026-07-17T00:00:00Z",
      byRenewalId: { "renewal-1": pendingRecord },
    };

    await migratePendingTransactionDecision("pending-1", transaction("posted-1", { pendingTransactionId: "pending-1" }));

    const store = storage.value as { byRenewalId: Record<string, { anchors: Array<{ transactionId?: string }> }> };
    expect(store.byRenewalId["renewal-1"]?.anchors.map((item) => item.transactionId)).toEqual(["posted-1"]);
  });

  it("rejects new links to pending charges at the mutation boundary", async () => {
    await expect(linkTransactionToRenewal({
      renewal: renewal("renewal-1"),
      transaction: transaction("pending-1", { pending: true }),
    })).rejects.toThrow(/Only posted Ledger debits/);
    expect(storage.set).not.toHaveBeenCalled();
  });

  it("keeps the pending decision persisted when a future-versioned store blocks migration", async () => {
    const pendingRecord = relationship("renewal-1");
    pendingRecord.anchors = [{
      transactionId: "pending-1",
      fingerprint: transactionFingerprint(transaction("pending-1", { pending: true })),
      state: "confirmed",
      origin: "manual",
      updatedAt: "2026-07-17T00:00:00Z",
    }];
    const futureStore = {
      schemaVersion: 2,
      matcherVersion: 1,
      updatedAt: "2026-07-17T00:00:00Z",
      byRenewalId: { "renewal-1": pendingRecord },
    };
    storage.value = futureStore;

    await expect(
      migratePendingTransactionDecision("pending-1", transaction("posted-1", { pendingTransactionId: "pending-1" }))
    ).rejects.toThrow("newer app version");

    expect(storage.set).not.toHaveBeenCalled();
    expect(storage.value).toBe(futureStore);
    expect(futureStore.byRenewalId["renewal-1"].anchors.map((item) => item.transactionId)).toEqual(["pending-1"]);
  });

  it("replaces ownership with an explicit exclusion", async () => {
    const row = transaction("transaction-1");
    await linkTransactionToRenewal({ renewal: renewal("renewal-1"), transaction: row });
    await excludeTransactionFromRenewal({ renewalId: "renewal-1", transaction: row });

    const store = storage.value as { byRenewalId: Record<string, { anchors: unknown[]; exclusions: Array<{ transactionId?: string }> }> };
    expect(store.byRenewalId["renewal-1"]?.anchors).toEqual([]);
    expect(store.byRenewalId["renewal-1"]?.exclusions.map((item) => item.transactionId)).toEqual(["transaction-1"]);
  });

  it("persists an exact tracked-price dismissal with its expected baseline", async () => {
    const row = transaction("price-review", { amount: 22.99 });
    await linkTransactionToRenewal({ renewal: renewal("renewal-1"), transaction: row });
    await keepRenewalTrackedPrice({
      renewalId: "renewal-1",
      transaction: row,
      expectedCycleCents: 1999,
      now: "2026-07-17T12:00:00Z",
    });

    const store = storage.value as {
      byRenewalId: Record<string, { priceReviewDismissals: Array<Record<string, unknown>> }>;
    };
    expect(store.byRenewalId["renewal-1"]?.priceReviewDismissals).toEqual([{
      transactionId: "price-review",
      fingerprint: transactionFingerprint(row),
      expectedCycleCents: 1999,
      updatedAt: "2026-07-17T12:00:00Z",
    }]);
  });

  it("keeps a tracked-price dismissal after write, reload normalization, and rematch", async () => {
    const anchor = transaction("anchor", { date: "2026-06-15" });
    const priceReview = transaction("price-review", { date: "2026-07-15", amount: 22.99 });
    await linkTransactionToRenewal({
      renewal: renewal("renewal-1"),
      transaction: anchor,
      futureMatchingApproved: true,
      now: "2026-06-15T12:00:00Z",
    });
    await keepRenewalTrackedPrice({
      renewalId: "renewal-1",
      transaction: priceReview,
      expectedCycleCents: 1999,
      now: "2026-07-17T12:00:00Z",
    });

    resetRenewalLedgerLinkStorageForTests();
    const hydrated = await loadRenewalLedgerLinkStore();
    const matched = matchRenewalLedgerTransactions({
      store: hydrated.store,
      renewals: [{ ...renewal("renewal-1"), chargedToId: "card-1" }],
      transactions: [priceReview],
    });

    expect(matched.byTransactionId.get("price-review")).toMatchObject({
      state: "linked",
      renewalId: "renewal-1",
      priceReview: false,
    });
  });

  it("treats an already-created relationship with the same evidence as retry success", async () => {
    const record = relationship("renewal-1");
    await createRelationship(record);
    const retried = await createRelationship(record);

    expect(storage.set).toHaveBeenCalledTimes(1);
    expect(autoBackup.request).toHaveBeenCalledTimes(1);
    expect(retried.byRenewalId["renewal-1"]?.anchors).toHaveLength(1);
  });

  it("updates an orphan relationship when a same-evidence retry contains user edits", async () => {
    const record = relationship("renewal-1");
    await createRelationship(record, { requestBackup: false });

    const retried = await createRelationship({
      ...record,
      cadence: { ...record.cadence, interval: 2, dayWindow: 5 },
      amountPolicy: { ...record.amountPolicy, expectedCycleCents: 2499 },
      updatedAt: "2026-07-17T01:00:00Z",
    }, { requestBackup: false });

    expect(retried.byRenewalId["renewal-1"]).toMatchObject({
      cadence: { interval: 2, dayWindow: 5 },
      amountPolicy: { expectedCycleCents: 2499 },
      createdAt: record.createdAt,
      updatedAt: "2026-07-17T01:00:00Z",
    });
    expect(storage.set).toHaveBeenCalledTimes(2);
  });

  it("still rejects different evidence on create retry", async () => {
    const record = relationship("renewal-1");
    const originalAnchor = record.anchors[0];
    if (!originalAnchor) throw new Error("Expected relationship evidence");
    await createRelationship(record, { requestBackup: false });
    const differentTransaction = transaction("transaction-1", { date: "2026-07-16" });

    await expect(createRelationship({
      ...record,
      anchors: [{
        ...originalAnchor,
        fingerprint: transactionFingerprint(differentTransaction),
      }],
    }, { requestBackup: false })).rejects.toThrow("already exists");
    expect(storage.set).toHaveBeenCalledTimes(1);
  });

  it("preserves a concurrently linked relationship when hydration reconciliation follows it", async () => {
    storage.value = {
      schemaVersion: 1,
      matcherVersion: 1,
      updatedAt: "2026-07-17T00:00:00Z",
      byRenewalId: { orphan: relationship("orphan") },
    };
    const linked = linkTransactionToRenewal({
      renewal: renewal("renewal-new"),
      transaction: transaction("transaction-new"),
      now: "2026-07-17T12:00:00Z",
    });
    const reconciled = reconcileOrphanRenewalLedgerLinks([], {
      hydrationStartedAt: "2026-07-17T11:00:00Z",
    });

    await Promise.all([linked, reconciled]);

    const persisted = storage.value as { byRenewalId: Record<string, unknown> };
    expect(Object.keys(persisted.byRenewalId)).toEqual(["renewal-new"]);
  });

  it("blocks mutation when normalization would discard a relationship", async () => {
    storage.value = {
      schemaVersion: 1,
      matcherVersion: 1,
      updatedAt: "2026-07-17T00:00:00Z",
      byRenewalId: {
        broken: {
          renewalId: "broken",
          mode: "confirmed_series",
          futureMatchingApproved: true,
          cadence: { interval: 1, intervalUnit: "" },
          amountPolicy: { expectedCycleCents: 1999, behavior: "fixed", toleranceCents: 200 },
        },
      },
    };

    await expect(linkTransactionToRenewal({
      renewal: renewal("renewal-1"),
      transaction: transaction("transaction-1"),
    })).rejects.toThrow(/without data loss/);
    expect(storage.set).not.toHaveBeenCalled();
  });

  it("never reconciles from last-known state after a relationship read failure", async () => {
    storage.value = {
      schemaVersion: 1,
      matcherVersion: 1,
      updatedAt: "2026-07-17T00:00:00Z",
      byRenewalId: { existing: relationship("existing") },
    };
    await loadRenewalLedgerLinkStore();
    storage.get.mockRejectedValueOnce(new Error("native relationship read failed"));

    await expect(reconcileOrphanRenewalLedgerLinks([])).rejects.toThrow("native relationship read failed");

    expect(storage.set).not.toHaveBeenCalled();
    expect(Object.keys((storage.value as { byRenewalId: Record<string, unknown> }).byRenewalId)).toEqual(["existing"]);
  });

  it("rejects a native relationship write that resolves false", async () => {
    storage.setResult = false;
    await expect(
      linkTransactionToRenewal({ renewal: renewal("renewal-1"), transaction: transaction("transaction-1") })
    ).rejects.toMatchObject({ code: "RENEWAL_LEDGER_LINK_WRITE_FAILED" });
  });
});
