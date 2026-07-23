import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => {
  const values = new Map<string, unknown>();
  const setAttempts = new Map<string, number>();
  const failSetAttempts = new Map<string, Set<number>>();
  const deletedKeys = new Set<string>();
  const deletedIntents = new Map<string, string>();
  const db = {
    get: vi.fn(async (key: string) => values.get(key) ?? null),
    set: vi.fn(async (key: string, value: unknown) => {
      const attempt = (setAttempts.get(key) || 0) + 1;
      setAttempts.set(key, attempt);
      if (failSetAttempts.get(key)?.has(attempt)) return false;
      values.set(key, structuredClone(value));
      return true;
    }),
    del: vi.fn(async (key: string) => {
      values.delete(key);
      return true;
    }),
  };
  return { db, deletedIntents, deletedKeys, failSetAttempts, setAttempts, values };
});

vi.mock("../utils.js", () => ({ db: mocks.db }));
vi.mock("../renewalTombstones.js", () => ({
  getRenewalTombstoneKeys: (renewal: { id?: string }) => [`id:${renewal.id}`],
  getDeletedRenewalKeys: async () => new Set(mocks.deletedKeys),
  getDeletedRenewalIntents: async () => new Map(mocks.deletedIntents),
  clearDeletedRenewal: vi.fn(async (renewal: { id?: string }) => {
    const key = `id:${renewal.id}`;
    mocks.deletedKeys.delete(key);
    mocks.deletedIntents.delete(key);
  }),
  recordCancelledRenewal: vi.fn(async (renewal: { id?: string }) => {
    const key = `id:${renewal.id}`;
    mocks.deletedKeys.add(key);
    mocks.deletedIntents.set(key, "cancelled");
    return new Set(mocks.deletedKeys);
  }),
}));

import { SUBSCRIPTION_SAVINGS_OUTCOMES_STORAGE_KEY } from "../subscriptionSavingsOutcomes.js";
import {
  loadRenewalFinancialState,
  resetRenewalFinancialStorageQueueForTests,
} from "./storage.js";
import {
  commitRenewalFinancialAction,
  commitRenewalFinancialRenewalMutation,
  repairRenewalFinancialCompatibilityShadow,
  resolveRenewalsForPortfolioHydration,
} from "./runtime.js";
import { RENEWAL_FINANCIAL_STATE_STORAGE_KEY } from "./types.js";

const NOW = "2026-07-21T12:00:00.000Z";
const renewal = {
  id: "renewal-1",
  name: "Streaming Plus",
  amount: 20,
  interval: 1,
  intervalUnit: "months",
  nextDue: "2026-08-01",
};

function cancellationInput() {
  return {
    kind: "cancelled" as const,
    renewalIndex: 0,
    currentRenewals: [renewal],
    legacyOutcomes: [],
    effectiveDate: "2026-07-21",
    occurredAt: NOW,
    attribution: {
      opportunityId: "renewal-1",
      evidenceFingerprint: "evidence-1",
      observedAt: "2026-07-20",
    },
  };
}

beforeEach(() => {
  resetRenewalFinancialStorageQueueForTests();
  mocks.values.clear();
  mocks.setAttempts.clear();
  mocks.failSetAttempts.clear();
  mocks.deletedKeys.clear();
  mocks.deletedIntents.clear();
  mocks.db.get.mockClear();
  mocks.db.set.mockClear();
  mocks.db.del.mockClear();
});

describe("renewal financial action runtime", () => {
  it("commits cancellation, outcome, compatibility shadow, and tombstone as one recoverable action", async () => {
    const result = await commitRenewalFinancialAction(cancellationInput());

    expect(result).toMatchObject({
      shadowSynced: true,
      alreadyApplied: false,
      state: { revision: 1, compatibilityShadowRevision: 1 },
      renewals: [{ status: "cancelled", isCancelled: true }],
      outcomes: [{ kind: "cancelled", verificationStatus: "action_recorded" }],
    });
    expect(mocks.values.get("renewals")).toEqual(result.renewals);
    expect(mocks.values.get(SUBSCRIPTION_SAVINGS_OUTCOMES_STORAGE_KEY)).toEqual(result.outcomes);
    expect(mocks.deletedIntents.get("id:renewal-1")).toBe("cancelled");
  });

  it("keeps canonical state authoritative when the legacy shadow fails and repairs it later", async () => {
    mocks.failSetAttempts.set("renewals", new Set([1]));
    const result = await commitRenewalFinancialAction(cancellationInput());

    expect(result.shadowSynced).toBe(false);
    await expect(loadRenewalFinancialState()).resolves.toMatchObject({
      status: "compatible",
      state: { revision: 1, compatibilityShadowRevision: 0 },
    });

    const hydrated = await resolveRenewalsForPortfolioHydration([renewal]);
    expect(hydrated[0]).toMatchObject({ status: "cancelled", isCancelled: true });
    await expect(repairRenewalFinancialCompatibilityShadow()).resolves.toMatchObject({
      revision: 1,
      compatibilityShadowRevision: 1,
    });
  });

  it("recovers a canonical state write interruption before returning success", async () => {
    mocks.failSetAttempts.set(RENEWAL_FINANCIAL_STATE_STORAGE_KEY, new Set([2]));

    const result = await commitRenewalFinancialAction(cancellationInput());

    expect(result).toMatchObject({
      shadowSynced: true,
      state: { revision: 1 },
      renewals: [{ status: "cancelled" }],
    });
  });

  it("treats an exact retry as idempotent even when the caller still has stale renewals", async () => {
    const first = await commitRenewalFinancialAction(cancellationInput());
    const second = await commitRenewalFinancialAction(cancellationInput());

    expect(first.alreadyApplied).toBe(false);
    expect(second.alreadyApplied).toBe(true);
    expect(second.state.revision).toBe(1);
    expect(second.state.outcomes).toHaveLength(1);
  });

  it("records a negotiation from the canonical pre-action amount", async () => {
    const result = await commitRenewalFinancialAction({
      kind: "negotiated",
      renewalId: "renewal-1",
      currentRenewals: [renewal],
      legacyOutcomes: [],
      nextCycleAmountCents: 1500,
      occurredAt: NOW,
    });

    expect(result.renewals[0]).toMatchObject({ amount: 15, savingsOutcomeKind: "negotiated" });
    expect(result.outcomes[0]).toMatchObject({
      kind: "negotiated",
      beforeCents: 24000,
      afterCents: 18000,
      cycleSavingsCents: 500,
    });
  });

  it("ends an active negotiated outcome before a regular amount edit replaces the canonical renewal", async () => {
    const negotiated = await commitRenewalFinancialAction({
      kind: "negotiated",
      renewalId: "renewal-1",
      currentRenewals: [renewal],
      legacyOutcomes: [],
      nextCycleAmountCents: 1500,
      occurredAt: NOW,
    });
    const editedRenewals = negotiated.renewals.map((entry) => ({ ...entry, amount: 12 }));

    const edited = await commitRenewalFinancialRenewalMutation({
      currentRenewals: negotiated.renewals,
      nextRenewals: editedRenewals,
      legacyOutcomes: negotiated.outcomes,
      occurredAt: "2026-07-21T13:00:00.000Z",
    });

    expect(edited).toMatchObject({
      shadowSynced: true,
      renewals: [{ amount: 12 }],
      outcomes: [{ endedAt: Date.parse("2026-07-21T13:00:00.000Z") }],
      state: { revision: 2, compatibilityShadowRevision: 2 },
    });
    expect(mocks.values.get("renewals")).toEqual(edited.renewals);
    expect(mocks.values.get(SUBSCRIPTION_SAVINGS_OUTCOMES_STORAGE_KEY)).toEqual(edited.outcomes);
  });

  it("ends an active outcome and removes its renewal from canonical state before a regular delete returns", async () => {
    const negotiated = await commitRenewalFinancialAction({
      kind: "negotiated",
      renewalId: "renewal-1",
      currentRenewals: [renewal],
      legacyOutcomes: [],
      nextCycleAmountCents: 1500,
      occurredAt: NOW,
    });

    const deleted = await commitRenewalFinancialRenewalMutation({
      currentRenewals: negotiated.renewals,
      nextRenewals: [],
      legacyOutcomes: negotiated.outcomes,
      occurredAt: "2026-07-21T13:00:00.000Z",
    });

    expect(deleted).toMatchObject({
      shadowSynced: true,
      renewals: [],
      outcomes: [{ endedAt: Date.parse("2026-07-21T13:00:00.000Z") }],
      state: { revision: 2, compatibilityShadowRevision: 2 },
    });
    expect(mocks.values.get("renewals")).toEqual([]);
  });

  it("refuses a legacy-shadow verification that did not pass through the canonical journal", async () => {
    const negotiated = await commitRenewalFinancialAction({
      kind: "negotiated",
      renewalId: "renewal-1",
      currentRenewals: [renewal],
      legacyOutcomes: [],
      nextCycleAmountCents: 1500,
      occurredAt: NOW,
    });
    const verifiedHistory = negotiated.outcomes.map((outcome) => ({
      ...outcome,
      verificationStatus: "ledger_verified" as const,
      verifiedCents: 500,
      verifiedAt: Date.parse("2026-07-21T14:00:00.000Z"),
      verificationSource: "ledger_transaction" as const,
      verificationEvidenceId: "transaction-1",
    }));

    await expect(commitRenewalFinancialAction({
      kind: "cancelled",
      renewalId: "renewal-1",
      currentRenewals: negotiated.renewals,
      legacyOutcomes: verifiedHistory,
      occurredAt: "2026-07-21T18:00:00.000Z",
    })).rejects.toThrow("cannot mutate canonical financial evidence");
    await expect(loadRenewalFinancialState()).resolves.toMatchObject({
      status: "compatible",
      state: {
        revision: 1,
        outcomes: [{ verificationStatus: "action_recorded" }],
      },
    });
  });
});
