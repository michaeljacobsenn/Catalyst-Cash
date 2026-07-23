/* @vitest-environment jsdom */

import { beforeEach, describe, expect, it, vi } from "vitest";

const { dbStore, dbMock, dbState } = vi.hoisted(() => {
  const dbStore = new Map<string, unknown>();
  const dbState = { failReads: false, failWrites: false };
  return {
    dbStore,
    dbState,
    dbMock: {
      get: vi.fn(async (key: string) => {
        if (dbState.failReads) throw new Error("read unavailable");
        return dbStore.get(key);
      }),
      set: vi.fn(async (key: string, value: unknown) => {
        if (dbState.failWrites) return false;
        dbStore.set(key, value);
        return true;
      }),
    },
  };
});

vi.mock("./utils.js", () => ({ db: dbMock }));

import {
  SUBSCRIPTION_SAVINGS_OUTCOMES_STORAGE_KEY,
  SUBSCRIPTION_SAVINGS_OUTCOMES_UPDATED_EVENT,
  endSubscriptionSavingsOutcome,
  endSubscriptionSavingsOutcomeForRenewal,
  getStableRenewalSavingsId,
  loadExplicitSavingsOutcomeProvider,
  loadSubscriptionSavingsOutcomes,
  recordSubscriptionSavingsOutcome,
  reverseSubscriptionSavingsOutcome,
  verifySubscriptionSavingsOutcome,
} from "./subscriptionSavingsOutcomes";
import { reanchorRenewal } from "./renewalSchedule";
import { buildNewRenewal } from "./tabs/renewals/helpers";
import { sumConfirmedAnnualSavingsCents } from "./tabs/renewals/savingsModel";
import { buildValueProof } from "./valueProof/model";

describe("subscription savings outcomes", () => {
  beforeEach(() => {
    dbStore.clear();
    dbState.failReads = false;
    dbState.failWrites = false;
    dbMock.get.mockClear();
    dbMock.set.mockClear();
  });

  it("round-trips confirmed outcomes through the persisted provider", async () => {
    await recordSubscriptionSavingsOutcome({
      kind: "cancelled",
      renewalId: "streaming-plus",
      beforeCents: 18000,
      afterCents: 0,
      cycleSavingsCents: 1500,
      nextDue: "2026-06-15",
      interval: 1,
      intervalUnit: "months",
      ts: "2026-06-11T12:00:00Z",
      label: "Streaming Plus",
    });

    expect(dbMock.set).toHaveBeenCalledWith(SUBSCRIPTION_SAVINGS_OUTCOMES_STORAGE_KEY, [
      expect.objectContaining({
        kind: "cancelled",
        renewalId: "streaming-plus",
        beforeCents: 18000,
        afterCents: 0,
        cycleSavingsCents: 1500,
        nextDue: "2026-06-15",
        interval: 1,
        intervalUnit: "months",
        label: "Streaming Plus",
      }),
    ]);
    expect(await loadSubscriptionSavingsOutcomes()).toEqual([
      expect.objectContaining({ renewalId: "streaming-plus", beforeCents: 18000, afterCents: 0 }),
    ]);
    expect(await loadExplicitSavingsOutcomeProvider()).toEqual([
      expect.objectContaining({ renewalId: "streaming-plus", kind: "cancelled" }),
    ]);
  });

  it("fails closed when any hydrated history record has a missing or invalid timestamp", async () => {
    dbStore.set(SUBSCRIPTION_SAVINGS_OUTCOMES_STORAGE_KEY, [
      {
        kind: "cancelled",
        renewalId: "missing-time",
        beforeCents: 12000,
        afterCents: 0,
      },
      {
        kind: "cancelled",
        renewalId: "invalid-time",
        beforeCents: 12000,
        afterCents: 0,
        ts: "not-a-date",
      },
      {
        kind: "cancelled",
        renewalId: "valid-time",
        beforeCents: 12000,
        afterCents: 0,
        ts: "2026-07-21T12:00:00Z",
      },
    ]);

    await expect(loadSubscriptionSavingsOutcomes()).rejects.toThrow("partially corrupt");
  });

  it("refuses unsupported envelopes so a future or corrupt schema cannot be overwritten", async () => {
    dbStore.set(SUBSCRIPTION_SAVINGS_OUTCOMES_STORAGE_KEY, {
      schemaVersion: 2,
      outcomes: [],
    });

    await expect(loadSubscriptionSavingsOutcomes()).rejects.toThrow("unsupported or corrupt");
    await expect(recordSubscriptionSavingsOutcome({
      kind: "cancelled",
      renewalId: "do-not-overwrite",
      beforeCents: 12000,
      afterCents: 0,
      ts: 1,
    })).rejects.toThrow("unsupported or corrupt");
    expect(dbMock.set).not.toHaveBeenCalled();
  });

  it("keeps recorded actions unverified until evidence is supplied and supports reversal", async () => {
    await recordSubscriptionSavingsOutcome({
      kind: "negotiated",
      renewalId: "internet",
      beforeCents: 18000,
      afterCents: 14400,
      ts: "2026-07-01T12:00:00Z",
    });

    expect(await loadSubscriptionSavingsOutcomes()).toEqual([
      expect.objectContaining({ verificationStatus: "action_recorded" }),
    ]);

    const verified = await verifySubscriptionSavingsOutcome({
      kind: "negotiated",
      renewalId: "internet",
      status: "ledger_verified",
      verifiedCents: 300,
      verifiedAt: "2026-07-21T12:00:00Z",
      source: "ledger_transaction",
      evidenceId: "txn_opaque_123",
      calculationPolicyVersion: "renewal-savings-v1",
    });
    expect(verified).toMatchObject({
      verificationStatus: "ledger_verified",
      verifiedCents: 300,
      verificationEvidenceId: "txn_opaque_123",
    });

    const reversed = await reverseSubscriptionSavingsOutcome(
      { kind: "negotiated", renewalId: "internet" },
      "2026-07-21T18:00:00Z"
    );
    expect(reversed).toMatchObject({
      verificationStatus: "reversed",
      verificationSource: "manual_reversal",
      reversedAt: Date.parse("2026-07-21T18:00:00Z"),
    });
    expect(reversed).not.toHaveProperty("verifiedCents");
  });

  it("rejects verification without a bounded opaque evidence reference", async () => {
    await recordSubscriptionSavingsOutcome({
      kind: "cancelled",
      renewalId: "video",
      beforeCents: 12000,
      afterCents: 0,
      ts: 1,
    });

    await expect(verifySubscriptionSavingsOutcome({
      kind: "cancelled",
      renewalId: "video",
      status: "ledger_verified",
      verifiedCents: 1000,
      source: "ledger_transaction",
      evidenceId: "raw merchant description is not opaque",
      calculationPolicyVersion: "renewal-savings-v1",
    })).resolves.toBeNull();
    expect(await loadSubscriptionSavingsOutcomes()).toEqual([
      expect.objectContaining({ verificationStatus: "action_recorded" }),
    ]);
  });

  it("enforces verification status and evidence-source compatibility", async () => {
    await recordSubscriptionSavingsOutcome({
      kind: "cancelled",
      renewalId: "source-pairing",
      beforeCents: 12000,
      afterCents: 0,
      ts: 1,
    });

    await expect(verifySubscriptionSavingsOutcome({
      kind: "cancelled",
      renewalId: "source-pairing",
      status: "ledger_verified",
      verifiedCents: 1000,
      source: "user_attestation",
      evidenceId: "attestation_opaque",
      calculationPolicyVersion: "renewal-savings-v1",
    })).resolves.toBeNull();
    await expect(verifySubscriptionSavingsOutcome({
      kind: "cancelled",
      renewalId: "source-pairing",
      status: "user_attested",
      verifiedCents: 1000,
      source: "ledger_transaction",
      evidenceId: "ledger_opaque",
      calculationPolicyVersion: "renewal-savings-v1",
    })).resolves.toBeNull();
  });

  it("defaults a newly recorded outcome timestamp at write time only", async () => {
    const before = Date.now();
    const saved = await recordSubscriptionSavingsOutcome({
      kind: "cancelled",
      renewalId: "write-default",
      beforeCents: 12000,
      afterCents: 0,
    });
    const after = Date.now();

    expect(saved?.ts).toBeGreaterThanOrEqual(before);
    expect(saved?.ts).toBeLessThanOrEqual(after);
  });

  it("serializes concurrent outcome mutations without losing either record", async () => {
    await Promise.all([
      recordSubscriptionSavingsOutcome({
        kind: "cancelled",
        renewalId: "video",
        beforeCents: 12000,
        afterCents: 0,
        ts: 1,
      }),
      recordSubscriptionSavingsOutcome({
        kind: "negotiated",
        renewalId: "music",
        beforeCents: 12000,
        afterCents: 9000,
        ts: 2,
      }),
    ]);

    expect(await loadSubscriptionSavingsOutcomes()).toEqual([
      expect.objectContaining({ renewalId: "video" }),
      expect.objectContaining({ renewalId: "music" }),
    ]);
  });

  it("propagates read failures so a mutation cannot overwrite unknown history", async () => {
    dbState.failReads = true;

    await expect(loadSubscriptionSavingsOutcomes()).rejects.toThrow("read unavailable");
    await expect(recordSubscriptionSavingsOutcome({
      kind: "cancelled",
      renewalId: "unsafe-replacement",
      beforeCents: 12000,
      afterCents: 0,
      ts: 1,
    })).rejects.toThrow("read unavailable");
    expect(dbMock.set).not.toHaveBeenCalled();
  });

  it("preserves immutable outcome history and supersedes the prior active record", async () => {
    await recordSubscriptionSavingsOutcome({ kind: "negotiated", renewalId: "music", beforeCents: 12000, afterCents: 9000, ts: 1 });
    await recordSubscriptionSavingsOutcome({ kind: "negotiated", renewalId: "music", beforeCents: 12000, afterCents: 8000, ts: 2 });

    expect(await loadSubscriptionSavingsOutcomes()).toEqual([
      expect.objectContaining({ renewalId: "music", afterCents: 9000, ts: 1, endedAt: 2 }),
      expect.objectContaining({ renewalId: "music", afterCents: 8000, ts: 2 }),
    ]);
  });

  it("does not persist demo outcomes", async () => {
    const result = await recordSubscriptionSavingsOutcome(
      { kind: "cancelled", renewalId: "demo-renewal", beforeCents: 12000, afterCents: 0, ts: 1 },
      { isDemo: true }
    );

    expect(result).toBeNull();
    expect(dbMock.set).not.toHaveBeenCalled();
    expect(await loadSubscriptionSavingsOutcomes()).toEqual([]);
  });

  it("emits an update only after persistence succeeds and rejects false acknowledgements", async () => {
    const onUpdated = vi.fn();
    window.addEventListener(SUBSCRIPTION_SAVINGS_OUTCOMES_UPDATED_EVENT, onUpdated);
    try {
      await recordSubscriptionSavingsOutcome({
        kind: "cancelled",
        renewalId: "saved",
        beforeCents: 12000,
        afterCents: 0,
        ts: 1,
      });
      expect(onUpdated).toHaveBeenCalledTimes(1);

      dbState.failWrites = true;
      await expect(recordSubscriptionSavingsOutcome({
        kind: "cancelled",
        renewalId: "unsaved",
        beforeCents: 12000,
        afterCents: 0,
        ts: 2,
      })).rejects.toThrow("could not be saved");
      expect(onUpdated).toHaveBeenCalledTimes(1);
    } finally {
      window.removeEventListener(SUBSCRIPTION_SAVINGS_OUTCOMES_UPDATED_EVENT, onUpdated);
    }
  });

  it("ends a real-created cancellation on restore and removes it from both savings surfaces", async () => {
    const created = buildNewRenewal({
      name: "Google AI",
      amount: "21.76",
      interval: 1,
      intervalUnit: "months",
      source: "",
      chargedToId: "",
      chargedToType: "",
      category: "subs",
      nextDue: "2026-03-12",
      startedAt: "",
      introPrice: "",
      introEndsAt: "",
      introCycles: "",
      freeTrial: false,
    }, "Checking");
    expect(created.id).toMatch(/^renewal-/);

    await recordSubscriptionSavingsOutcome({
      kind: "cancelled",
      renewalId: getStableRenewalSavingsId(created),
      beforeCents: 26112,
      afterCents: 0,
      ts: "2026-07-09T12:00:00Z",
      label: created.name,
    });
    const restored = reanchorRenewal(
      { ...created, status: "cancelled", isCancelled: true, cancelledAt: "2026-07-09" },
      "2026-07-09"
    );
    const outcomes = await endSubscriptionSavingsOutcomeForRenewal(restored, "2026-07-09T12:05:00Z");
    const valueProof = buildValueProof({
      period: "all_time",
      referenceDate: "2026-07-09T18:00:00Z",
      trackedRenewals: [restored],
      explicitSavingsOutcomes: outcomes,
    });

    expect(outcomes[0]).toMatchObject({ endedAt: Date.parse("2026-07-09T12:05:00Z") });
    expect(valueProof.foundLines).toEqual([]);
    expect(sumConfirmedAnnualSavingsCents(outcomes)).toBe(0);
  });

  it("restoring a cancellation preserves an active negotiated outcome", async () => {
    await recordSubscriptionSavingsOutcome({
      kind: "negotiated",
      renewalId: "streaming",
      beforeCents: 18000,
      afterCents: 14400,
      ts: "2026-07-08T12:00:00Z",
    });
    await recordSubscriptionSavingsOutcome({
      kind: "cancelled",
      renewalId: "streaming",
      beforeCents: 14400,
      afterCents: 0,
      ts: "2026-07-09T12:00:00Z",
    });

    const outcomes = await endSubscriptionSavingsOutcomeForRenewal(
      { id: "streaming", name: "Streaming", amount: 12 },
      "2026-07-10T12:00:00Z"
    );

    expect(outcomes[0]).toMatchObject({ kind: "negotiated" });
    expect(outcomes[0]).not.toHaveProperty("endedAt");
    expect(outcomes[1]).toMatchObject({
      kind: "cancelled",
      endedAt: Date.parse("2026-07-10T12:00:00Z"),
    });
  });

  it("ends outcomes by stable renewal id without removing the historical record", async () => {
    const renewalId = getStableRenewalSavingsId({
      name: "Streaming Plus",
      amount: 15,
      interval: 1,
      intervalUnit: "months",
      nextDue: "2026-06-15",
    });
    expect(renewalId).toBe("renewal-streaming-plus-1500-1-months");
    await recordSubscriptionSavingsOutcome({
      kind: "cancelled",
      renewalId,
      beforeCents: 18000,
      afterCents: 0,
      ts: "2026-06-11T12:00:00Z",
      label: "Streaming Plus",
    });

    await endSubscriptionSavingsOutcome(renewalId, "2026-07-12T12:00:00Z");

    expect(await loadSubscriptionSavingsOutcomes()).toEqual([
      expect.objectContaining({
        renewalId,
        label: "Streaming Plus",
        endedAt: Date.parse("2026-07-12T12:00:00Z"),
      }),
    ]);
  });

  it("ends one uniquely matching legacy cancellation after its hidden renewal is recovered", async () => {
    await recordSubscriptionSavingsOutcome({
      kind: "cancelled",
      renewalId: "0",
      beforeCents: 26112,
      afterCents: 0,
      ts: "2026-07-09T15:33:37Z",
    });

    const outcomes = await endSubscriptionSavingsOutcomeForRenewal({
      id: "cancelled-tombstone-chatgpt-2176",
      name: "ChatGPT",
      amount: 21.76,
      interval: 1,
      intervalUnit: "months",
    }, "2026-07-13T19:00:00Z");

    expect(outcomes).toEqual([
      expect.objectContaining({
        renewalId: "0",
        endedAt: Date.parse("2026-07-13T19:00:00Z"),
      }),
    ]);
  });
});
