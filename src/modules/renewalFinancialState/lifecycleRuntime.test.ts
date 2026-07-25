import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => {
  const values = new Map<string, unknown>();
  const setAttempts = new Map<string, number>();
  const failSetAttempts = new Map<string, Set<number>>();
  const deletedKeys = new Set<string>();
  const deletedIntents = new Map<string, string>();
  return {
    values,
    setAttempts,
    failSetAttempts,
    deletedKeys,
    deletedIntents,
    verifiedTelemetry: vi.fn(),
    db: {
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
    },
  };
});

vi.mock("../utils.js", () => ({ db: mocks.db }));
vi.mock("../funnelAnalytics.js", () => ({
  trackPotentialOpportunityValueVerified: mocks.verifiedTelemetry,
}));
vi.mock("../renewalTombstones.js", () => ({
  getRenewalTombstoneKeys: (renewal: { id?: string }) => [`id:${renewal.id}`],
  getDeletedRenewalKeys: async () => new Set(mocks.deletedKeys),
  getDeletedRenewalIntents: async () => new Map(mocks.deletedIntents),
  recordCancelledRenewal: vi.fn(async (renewal: { id?: string }) => {
    const key = `id:${renewal.id}`;
    mocks.deletedKeys.add(key);
    mocks.deletedIntents.set(key, "cancelled");
  }),
  clearDeletedRenewal: vi.fn(async (renewal: { id?: string }) => {
    const key = `id:${renewal.id}`;
    mocks.deletedKeys.delete(key);
    mocks.deletedIntents.delete(key);
  }),
}));

import { RENEWAL_LEDGER_LINKS_STORAGE_KEY } from "../renewalLedgerLinks/types";
import { resetRenewalLedgerLinkStorageForTests } from "../renewalLedgerLinks/storage";
import { resetStoredTransactionMemoryForTests, TRANSACTIONS_STORAGE_KEY } from "../storedTransactions.js";
import { SUBSCRIPTION_SAVINGS_OUTCOMES_STORAGE_KEY } from "../subscriptionSavingsOutcomes.js";
import {
  commitRenewalFinancialRestore,
  verifyRenewalFinancialOutcomesFromLedger,
} from "./lifecycleRuntime";
import {
  commitRenewalFinancialAction,
  repairRenewalFinancialCompatibilityShadow,
} from "./runtime";
import {
  loadRenewalFinancialState,
  resetRenewalFinancialStorageQueueForTests,
} from "./storage";
import {
  RENEWAL_FINANCIAL_JOURNAL_STORAGE_KEY,
  RENEWAL_FINANCIAL_STATE_STORAGE_KEY,
} from "./types";

const ACTION_AT = "2026-07-01T12:00:00.000Z";
const OBSERVED_AT = "2026-07-21T12:00:00.000Z";
const renewal = {
  id: "renewal-1",
  name: "Streaming",
  amount: 20,
  interval: 1,
  intervalUnit: "months",
  nextDue: "2026-07-10",
  chargedToId: "account-1",
};

function installLedgerEvidence() {
  mocks.values.set(RENEWAL_LEDGER_LINKS_STORAGE_KEY, {
    schemaVersion: 1,
    matcherVersion: 1,
    updatedAt: OBSERVED_AT,
    byRenewalId: {
      "renewal-1": {
        renewalId: "renewal-1",
        mode: "confirmed_series",
        futureMatchingApproved: true,
        merchantKeys: ["streaming"],
        merchantEntityIds: [],
        cadence: { interval: 1, intervalUnit: "months", anchorDate: "2026-06-15", dayWindow: 7 },
        amountPolicy: { expectedCycleCents: 2000, behavior: "fixed", toleranceCents: 100 },
        anchors: [],
        exclusions: [],
        priceReviewDismissals: [],
        provenance: "manual",
        createdAt: "2026-06-01T12:00:00.000Z",
        updatedAt: ACTION_AT,
      },
    },
  });
  mocks.values.set(TRANSACTIONS_STORAGE_KEY, {
    data: [{ id: "transaction-1", date: "2026-07-15", amount: 15, merchantName: "Streaming", itemId: "item-1", accountId: "account-1" }],
    fetchedAt: OBSERVED_AT,
    historyRetainedDays: 395,
    transactionSnapshot: { kind: "preview", completeItemIds: ["item-1"], lastSyncedAt: OBSERVED_AT },
  });
}

beforeEach(() => {
  resetRenewalFinancialStorageQueueForTests();
  resetRenewalLedgerLinkStorageForTests();
  resetStoredTransactionMemoryForTests();
  mocks.values.clear();
  mocks.setAttempts.clear();
  mocks.failSetAttempts.clear();
  mocks.deletedKeys.clear();
  mocks.deletedIntents.clear();
  mocks.verifiedTelemetry.mockReset().mockResolvedValue(true);
  mocks.db.get.mockClear();
  mocks.db.set.mockClear();
  mocks.db.del.mockClear();
});

describe("canonical renewal lifecycle runtime", () => {
  it("journals ledger-derived verification, shadows it, and emits attributed telemetry once", async () => {
    await commitRenewalFinancialAction({
      kind: "negotiated",
      renewalId: renewal.id,
      currentRenewals: [renewal],
      legacyOutcomes: [],
      nextCycleAmountCents: 1500,
      occurredAt: ACTION_AT,
      attribution: {
        opportunityId: "opportunity-1",
        evidenceFingerprint: "opportunity-evidence",
        observedAt: "2026-07-01",
      },
    });
    installLedgerEvidence();

    const verified = await verifyRenewalFinancialOutcomesFromLedger({ now: Date.parse(OBSERVED_AT) });
    expect(verified).toMatchObject({
      verifiedCount: 1,
      shadowSynced: true,
      state: { revision: 2, compatibilityShadowRevision: 2 },
      outcomes: [{ verificationStatus: "ledger_verified", verifiedCents: 500 }],
    });
    expect(mocks.values.has(RENEWAL_FINANCIAL_JOURNAL_STORAGE_KEY)).toBe(false);
    expect(mocks.values.get(SUBSCRIPTION_SAVINGS_OUTCOMES_STORAGE_KEY)).toEqual(verified?.outcomes);
    expect(mocks.verifiedTelemetry).toHaveBeenCalledTimes(1);

    const repeated = await verifyRenewalFinancialOutcomesFromLedger({ now: Date.parse(OBSERVED_AT) });
    expect(repeated?.verifiedCount).toBe(0);
    expect(mocks.verifiedTelemetry).toHaveBeenCalledTimes(1);
  });

  it("does not label a manually recorded action as potential-opportunity value", async () => {
    await commitRenewalFinancialAction({
      kind: "negotiated",
      renewalId: renewal.id,
      currentRenewals: [renewal],
      legacyOutcomes: [],
      nextCycleAmountCents: 1500,
      occurredAt: ACTION_AT,
    });
    installLedgerEvidence();

    expect((await verifyRenewalFinancialOutcomesFromLedger({ now: Date.parse(OBSERVED_AT) }))?.verifiedCount).toBe(1);
    expect(mocks.verifiedTelemetry).not.toHaveBeenCalled();
  });

  it("reconciles a regular amount edit before automatic verification and cannot overwrite it with stale canonical data", async () => {
    const negotiated = await commitRenewalFinancialAction({
      kind: "negotiated",
      renewalId: renewal.id,
      currentRenewals: [renewal],
      legacyOutcomes: [],
      nextCycleAmountCents: 1500,
      occurredAt: ACTION_AT,
    });
    const editedRenewals = negotiated.renewals.map((entry) => ({ ...entry, amount: 12 }));
    mocks.values.set("renewals", structuredClone(editedRenewals));
    installLedgerEvidence();

    const verified = await verifyRenewalFinancialOutcomesFromLedger({
      now: Date.parse(OBSERVED_AT),
      currentRenewals: editedRenewals,
      legacyOutcomes: negotiated.outcomes,
    });

    expect(verified).toMatchObject({
      verifiedCount: 0,
      renewals: [{ amount: 12 }],
      outcomes: [{ verificationStatus: "action_recorded", endedAt: Date.parse(OBSERVED_AT) }],
      state: { revision: 2, compatibilityShadowRevision: 2 },
    });
    expect(mocks.values.get("renewals")).toEqual(editedRenewals);
    expect(mocks.values.get(RENEWAL_FINANCIAL_STATE_STORAGE_KEY)).toMatchObject({
      renewals: [{ amount: 12 }],
      outcomes: [{ verificationStatus: "action_recorded", endedAt: OBSERVED_AT }],
    });
  });

  it("atomically restores canonical renewal and outcome before repairing a failed legacy shadow", async () => {
    const cancelled = await commitRenewalFinancialAction({
      kind: "cancelled",
      renewalId: renewal.id,
      currentRenewals: [renewal],
      legacyOutcomes: [],
      effectiveDate: "2026-07-01",
      occurredAt: ACTION_AT,
    });
    const nextRenewalsShadowAttempt = (mocks.setAttempts.get("renewals") || 0) + 1;
    mocks.failSetAttempts.set("renewals", new Set([nextRenewalsShadowAttempt]));

    const restored = await commitRenewalFinancialRestore({
      currentRenewals: cancelled.renewals,
      legacyOutcomes: cancelled.outcomes,
      renewalId: renewal.id,
      restartDate: "2026-07-30",
      occurredAt: "2026-07-02T12:00:00.000Z",
    });
    expect(restored).toMatchObject({
      shadowSynced: false,
      state: { revision: 2, compatibilityShadowRevision: 1 },
      renewals: [{ status: "active", isCancelled: false, nextDue: "2026-07-30" }],
      outcomes: [{ kind: "cancelled", endedAt: Date.parse("2026-07-02T12:00:00.000Z") }],
    });
    expect(mocks.deletedKeys.has("id:renewal-1")).toBe(true);
    await expect(loadRenewalFinancialState()).resolves.toMatchObject({
      status: "compatible",
      state: {
        renewals: [{ status: "active", isCancelled: false }],
        outcomes: [{ endedByCommandId: expect.stringMatching(/^renewal-command:/) }],
      },
    });

    mocks.failSetAttempts.clear();
    await expect(repairRenewalFinancialCompatibilityShadow()).resolves.toMatchObject({
      revision: 2,
      compatibilityShadowRevision: 2,
    });
    expect(mocks.deletedKeys.has("id:renewal-1")).toBe(false);
    expect(mocks.values.get("renewals")).toEqual(restored.renewals);
    expect(mocks.values.get(RENEWAL_FINANCIAL_STATE_STORAGE_KEY)).toMatchObject({
      revision: 2,
      compatibilityShadowRevision: 2,
    });
  });
});
