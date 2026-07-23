import { beforeEach, describe, expect, it } from "vitest";

import { createEmptyRenewalFinancialState, fingerprintRenewal } from "./normalize";
import {
  commitRenewalFinancialCommand,
  loadPendingRenewalFinancialCommand,
  loadRenewalFinancialState,
  recoverPendingRenewalFinancialCommand,
  RenewalFinancialStorageError,
  resetRenewalFinancialStorageQueueForTests,
} from "./storage";
import {
  RENEWAL_FINANCIAL_JOURNAL_STORAGE_KEY,
  RENEWAL_FINANCIAL_STATE_STORAGE_KEY,
  type RenewalFinancialCommand,
  type RenewalFinancialStateV2,
  type RenewalFinancialStorageAdapter,
} from "./types";

const NOW = "2026-07-21T12:00:00.000Z";
const EVIDENCE = "evidence-abc";
const renewal = { id: "renewal-1", name: "Streaming", amount: 20, interval: 1, intervalUnit: "months" };

class MemoryStorage implements RenewalFinancialStorageAdapter {
  readonly values = new Map<string, unknown>();
  readonly operations: string[] = [];
  failSet = new Map<string, number>();
  throwGet = new Map<string, number>();
  preserveOnDelete = new Set<string>();
  throwGetAfterSet = new Set<string>();
  throwOnDelete = new Set<string>();

  async get(key: string) {
    this.operations.push(`get:${key}`);
    const remaining = this.throwGet.get(key) || 0;
    if (remaining > 0) {
      this.throwGet.set(key, remaining - 1);
      throw new Error(`read failed: ${key}`);
    }
    return this.values.get(key) ?? null;
  }

  async set(key: string, value: unknown) {
    this.operations.push(`set:${key}`);
    const remaining = this.failSet.get(key) || 0;
    if (remaining > 0) {
      this.failSet.set(key, remaining - 1);
      return false;
    }
    this.values.set(key, structuredClone(value));
    if (this.throwGetAfterSet.has(key)) {
      this.throwGetAfterSet.delete(key);
      this.throwGet.set(key, (this.throwGet.get(key) || 0) + 1);
    }
    return true;
  }

  async del(key: string) {
    this.operations.push(`del:${key}`);
    if (this.throwOnDelete.has(key)) throw new Error(`delete failed: ${key}`);
    if (!this.preserveOnDelete.has(key)) this.values.delete(key);
  }
}

function initialState(renewals = [renewal]): RenewalFinancialStateV2 {
  return { ...createEmptyRenewalFinancialState(NOW), renewals };
}

function cancellation(
  commandId = "command-1",
  renewalValue = renewal,
  expectedRevision = 0,
  evidenceFingerprint = EVIDENCE
): RenewalFinancialCommand {
  return {
    commandId,
    kind: "record_cancellation",
    expectedRevision,
    renewalId: String(renewalValue.id),
    expectedRenewalFingerprint: fingerprintRenewal(renewalValue),
    sourceAttribution: {
      sourceType: "renewal_savings",
      opportunityId: `opportunity-${commandId}`,
      evidenceFingerprint,
      observedAt: "2026-07-21",
    },
    occurredAt: NOW,
    calculationPolicyVersion: "renewal-v1",
    effectiveDate: "2026-07-21",
  };
}

describe("renewal financial state journal storage", () => {
  beforeEach(() => resetRenewalFinancialStorageQueueForTests());

  it("distinguishes empty, future, corrupt, and unavailable state", async () => {
    const storage = new MemoryStorage();
    await expect(loadRenewalFinancialState({ storage, emptyStateTimestamp: NOW })).resolves.toMatchObject({
      status: "compatible",
      source: "empty",
      state: { revision: 0 },
    });
    storage.values.set(RENEWAL_FINANCIAL_STATE_STORAGE_KEY, { schemaVersion: 99 });
    await expect(loadRenewalFinancialState({ storage })).resolves.toMatchObject({ status: "future_version" });
    storage.values.set(RENEWAL_FINANCIAL_STATE_STORAGE_KEY, { schemaVersion: 2 });
    await expect(loadRenewalFinancialState({ storage })).resolves.toMatchObject({ status: "corrupt" });
    storage.throwGet.set(RENEWAL_FINANCIAL_STATE_STORAGE_KEY, 1);
    await expect(loadRenewalFinancialState({ storage })).resolves.toMatchObject({ status: "unavailable" });
  });

  it("durably writes a verified journal before the canonical state and then clears it", async () => {
    const storage = new MemoryStorage();
    storage.values.set(RENEWAL_FINANCIAL_STATE_STORAGE_KEY, initialState());
    const result = await commitRenewalFinancialCommand(cancellation(), {
      storage,
      resolveEvidenceFingerprint: () => EVIDENCE,
      preparedAt: NOW,
    });
    expect(result.status).toBe("applied");
    expect(storage.operations.indexOf(`set:${RENEWAL_FINANCIAL_JOURNAL_STORAGE_KEY}`)).toBeLessThan(
      storage.operations.indexOf(`set:${RENEWAL_FINANCIAL_STATE_STORAGE_KEY}`)
    );
    expect(storage.values.has(RENEWAL_FINANCIAL_JOURNAL_STORAGE_KEY)).toBe(false);
    await expect(loadRenewalFinancialState({ storage })).resolves.toMatchObject({
      status: "compatible",
      state: { revision: 1, outcomes: [expect.objectContaining({ commandId: "command-1" })] },
    });
  });

  it("leaves the journal durable when the state write fails and recovers it later", async () => {
    const storage = new MemoryStorage();
    storage.values.set(RENEWAL_FINANCIAL_STATE_STORAGE_KEY, initialState());
    storage.failSet.set(RENEWAL_FINANCIAL_STATE_STORAGE_KEY, 1);
    await expect(commitRenewalFinancialCommand(cancellation(), {
      storage,
      resolveEvidenceFingerprint: () => EVIDENCE,
      preparedAt: NOW,
    })).rejects.toMatchObject({ code: "STATE_WRITE_FAILED" });
    await expect(loadPendingRenewalFinancialCommand({ storage })).resolves.toMatchObject({ status: "compatible" });

    const recovered = await recoverPendingRenewalFinancialCommand({
      storage,
      resolveEvidenceFingerprint: () => EVIDENCE,
    });
    expect(recovered.status).toBe("recovered");
    expect(storage.values.has(RENEWAL_FINANCIAL_JOURNAL_STORAGE_KEY)).toBe(false);
    await expect(loadRenewalFinancialState({ storage })).resolves.toMatchObject({
      status: "compatible",
      state: { revision: 1 },
    });
  });

  it("does not mutate canonical state when the journal write fails", async () => {
    const storage = new MemoryStorage();
    storage.values.set(RENEWAL_FINANCIAL_STATE_STORAGE_KEY, initialState());
    storage.failSet.set(RENEWAL_FINANCIAL_JOURNAL_STORAGE_KEY, 1);
    await expect(commitRenewalFinancialCommand(cancellation(), {
      storage,
      resolveEvidenceFingerprint: () => EVIDENCE,
      preparedAt: NOW,
    })).rejects.toMatchObject({ code: "JOURNAL_WRITE_FAILED" });
    expect(storage.values.has(RENEWAL_FINANCIAL_JOURNAL_STORAGE_KEY)).toBe(false);
    await expect(loadRenewalFinancialState({ storage })).resolves.toMatchObject({
      status: "compatible",
      state: { revision: 0, outcomes: [] },
    });
  });

  it("recovers when journal verification or state verification is interrupted", async () => {
    for (const interruptedKey of [RENEWAL_FINANCIAL_JOURNAL_STORAGE_KEY, RENEWAL_FINANCIAL_STATE_STORAGE_KEY]) {
      resetRenewalFinancialStorageQueueForTests();
      const storage = new MemoryStorage();
      storage.values.set(RENEWAL_FINANCIAL_STATE_STORAGE_KEY, initialState());
      storage.throwGetAfterSet.add(interruptedKey);
      await expect(commitRenewalFinancialCommand(cancellation(), {
        storage,
        resolveEvidenceFingerprint: () => EVIDENCE,
        preparedAt: NOW,
      })).rejects.toBeInstanceOf(Error);
      await expect(loadPendingRenewalFinancialCommand({ storage })).resolves.toMatchObject({ status: "compatible" });
      await expect(recoverPendingRenewalFinancialCommand({
        storage,
        resolveEvidenceFingerprint: () => EVIDENCE,
      })).resolves.toMatchObject({ status: expect.stringMatching(/recovered|already_applied/) });
      await expect(loadRenewalFinancialState({ storage })).resolves.toMatchObject({
        status: "compatible",
        state: { revision: 1 },
      });
    }
  });

  it("recovers idempotently when state committed but journal cleanup did not", async () => {
    const storage = new MemoryStorage();
    storage.values.set(RENEWAL_FINANCIAL_STATE_STORAGE_KEY, initialState());
    storage.preserveOnDelete.add(RENEWAL_FINANCIAL_JOURNAL_STORAGE_KEY);
    await expect(commitRenewalFinancialCommand(cancellation(), {
      storage,
      resolveEvidenceFingerprint: () => EVIDENCE,
      preparedAt: NOW,
    })).rejects.toMatchObject({ code: "JOURNAL_CLEAR_FAILED" });
    storage.preserveOnDelete.clear();

    const recovered = await recoverPendingRenewalFinancialCommand({
      storage,
      resolveEvidenceFingerprint: () => EVIDENCE,
    });
    expect(recovered.status).toBe("already_applied");
    await expect(loadRenewalFinancialState({ storage })).resolves.toMatchObject({
      status: "compatible",
      state: { revision: 1, outcomes: [expect.any(Object)] },
    });
  });

  it("serializes concurrent commands without losing either mutation", async () => {
    const storage = new MemoryStorage();
    const secondRenewal = { id: "renewal-2", name: "Music", amount: 10, interval: 1, intervalUnit: "months" };
    storage.values.set(RENEWAL_FINANCIAL_STATE_STORAGE_KEY, initialState([renewal, secondRenewal]));
    const [first, second] = await Promise.all([
      commitRenewalFinancialCommand(cancellation("command-1", renewal, 0, "evidence-1"), {
        storage,
        resolveEvidenceFingerprint: () => "evidence-1",
        preparedAt: NOW,
      }),
      commitRenewalFinancialCommand(cancellation("command-2", secondRenewal, 1, "evidence-2"), {
        storage,
        resolveEvidenceFingerprint: () => "evidence-2",
        preparedAt: "2026-07-21T12:00:01.000Z",
      }),
    ]);
    expect(first.status).toBe("applied");
    expect(second.status).toBe("applied");
    await expect(loadRenewalFinancialState({ storage })).resolves.toMatchObject({
      status: "compatible",
      state: { revision: 2, outcomes: [expect.any(Object), expect.any(Object)] },
    });
  });

  it("rechecks evidence after journal preparation and refuses a changed signal", async () => {
    const storage = new MemoryStorage();
    storage.values.set(RENEWAL_FINANCIAL_STATE_STORAGE_KEY, initialState());
    let resolution = 0;
    const result = await commitRenewalFinancialCommand(cancellation(), {
      storage,
      resolveEvidenceFingerprint: () => ++resolution === 1 ? EVIDENCE : "changed-evidence",
      preparedAt: NOW,
    });
    expect(result).toMatchObject({ status: "rejected", reason: "evidence_changed" });
    expect(storage.values.has(RENEWAL_FINANCIAL_JOURNAL_STORAGE_KEY)).toBe(false);
    await expect(loadRenewalFinancialState({ storage })).resolves.toMatchObject({
      status: "compatible",
      state: { revision: 0, outcomes: [] },
    });
  });

  it("never overwrites a different pending command", async () => {
    const storage = new MemoryStorage();
    storage.values.set(RENEWAL_FINANCIAL_STATE_STORAGE_KEY, initialState());
    storage.failSet.set(RENEWAL_FINANCIAL_STATE_STORAGE_KEY, 1);
    await expect(commitRenewalFinancialCommand(cancellation("command-1"), {
      storage,
      resolveEvidenceFingerprint: () => EVIDENCE,
      preparedAt: NOW,
    })).rejects.toMatchObject({ code: "STATE_WRITE_FAILED" });
    const pendingBefore = structuredClone(storage.values.get(RENEWAL_FINANCIAL_JOURNAL_STORAGE_KEY));
    await expect(commitRenewalFinancialCommand(cancellation("command-2"), {
      storage,
      resolveEvidenceFingerprint: () => EVIDENCE,
      preparedAt: NOW,
    })).rejects.toMatchObject({ code: "JOURNAL_PENDING" });
    expect(storage.values.get(RENEWAL_FINANCIAL_JOURNAL_STORAGE_KEY)).toEqual(pendingBefore);
  });

  it("does not overwrite an incompatible journal or canonical state", async () => {
    const storage = new MemoryStorage();
    storage.values.set(RENEWAL_FINANCIAL_STATE_STORAGE_KEY, initialState());
    storage.values.set(RENEWAL_FINANCIAL_JOURNAL_STORAGE_KEY, { schemaVersion: 99 });
    await expect(commitRenewalFinancialCommand(cancellation(), {
      storage,
      resolveEvidenceFingerprint: () => EVIDENCE,
    })).rejects.toBeInstanceOf(RenewalFinancialStorageError);
    expect(storage.values.get(RENEWAL_FINANCIAL_JOURNAL_STORAGE_KEY)).toEqual({ schemaVersion: 99 });

    storage.values.delete(RENEWAL_FINANCIAL_JOURNAL_STORAGE_KEY);
    storage.values.set(RENEWAL_FINANCIAL_STATE_STORAGE_KEY, { schemaVersion: 99 });
    await expect(commitRenewalFinancialCommand(cancellation(), {
      storage,
      resolveEvidenceFingerprint: () => EVIDENCE,
    })).rejects.toMatchObject({ code: "STATE_INCOMPATIBLE" });
    expect(storage.values.get(RENEWAL_FINANCIAL_STATE_STORAGE_KEY)).toEqual({ schemaVersion: 99 });
  });

  it("leaves recovery pending when evidence is unavailable and rejects changed evidence without mutating state", async () => {
    const storage = new MemoryStorage();
    storage.values.set(RENEWAL_FINANCIAL_STATE_STORAGE_KEY, initialState());
    storage.failSet.set(RENEWAL_FINANCIAL_STATE_STORAGE_KEY, 1);
    await expect(commitRenewalFinancialCommand(cancellation(), {
      storage,
      resolveEvidenceFingerprint: () => EVIDENCE,
      preparedAt: NOW,
    })).rejects.toMatchObject({ code: "STATE_WRITE_FAILED" });

    await expect(recoverPendingRenewalFinancialCommand({
      storage,
      resolveEvidenceFingerprint: () => null,
    })).resolves.toEqual({ status: "blocked", reason: "evidence_unavailable" });
    expect(storage.values.has(RENEWAL_FINANCIAL_JOURNAL_STORAGE_KEY)).toBe(true);

    const rejected = await recoverPendingRenewalFinancialCommand({
      storage,
      resolveEvidenceFingerprint: () => "changed-evidence",
    });
    expect(rejected).toMatchObject({ status: "rejected", result: { reason: "evidence_changed" } });
    expect(storage.values.has(RENEWAL_FINANCIAL_JOURNAL_STORAGE_KEY)).toBe(false);
    await expect(loadRenewalFinancialState({ storage })).resolves.toMatchObject({
      status: "compatible",
      state: { revision: 0, outcomes: [] },
    });
  });

  it("reports a durable cleanup failure after commit instead of claiming journal removal", async () => {
    const storage = new MemoryStorage();
    storage.values.set(RENEWAL_FINANCIAL_STATE_STORAGE_KEY, initialState());
    storage.throwOnDelete.add(RENEWAL_FINANCIAL_JOURNAL_STORAGE_KEY);
    await expect(commitRenewalFinancialCommand(cancellation(), {
      storage,
      resolveEvidenceFingerprint: () => EVIDENCE,
      preparedAt: NOW,
    })).rejects.toMatchObject({ code: "JOURNAL_CLEAR_FAILED" });
    await expect(loadRenewalFinancialState({ storage })).resolves.toMatchObject({
      status: "compatible",
      state: { revision: 1 },
    });
    expect(storage.values.has(RENEWAL_FINANCIAL_JOURNAL_STORAGE_KEY)).toBe(true);
  });
});
