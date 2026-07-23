import { beforeEach, describe, expect, it, vi } from "vitest";

const testState = vi.hoisted(() => ({
  storage: new Map<string, unknown>(),
  failWrites: false,
  failReads: false,
  failDeletes: false,
}));

const dbMock = vi.hoisted(() => ({
  get: vi.fn(async (key: string) => {
    if (testState.failReads) throw new Error("read unavailable");
    return testState.storage.get(key);
  }),
  set: vi.fn(async (key: string, value: unknown) => {
    if (testState.failWrites) return false;
    testState.storage.set(key, value);
    return true;
  }),
  del: vi.fn(async (key: string) => {
    if (testState.failDeletes) return;
    testState.storage.delete(key);
  }),
}));

vi.mock("../utils.js", () => ({ db: dbMock }));

import {
  dismissPotentialOpportunity,
  getPotentialOpportunitySnoozeLabel,
  loadDismissedPotentialOpportunityIds,
  loadPotentialOpportunitySnoozes,
  loadPotentialOpportunityDispositions,
  markPotentialOpportunityNotRelevant,
  resetPotentialOpportunityPreferences,
  restoreDismissedPotentialOpportunity,
  restoreDismissedPotentialOpportunities,
  restoreNotRelevantPotentialOpportunity,
} from "./dismissals";

const NOW = "2026-07-21T12:00:00.000Z";

beforeEach(() => {
  testState.storage.clear();
  testState.failWrites = false;
  testState.failReads = false;
  testState.failDeletes = false;
  vi.clearAllMocks();
});

describe("potential opportunity snoozes", () => {
  it("stores a versioned, time-bounded entity preference", async () => {
    const records = await dismissPotentialOpportunity({
      id: "missed-rewards:evidence-1",
      sourceKey: "missed-rewards:habit",
      sourceType: "missed_rewards",
    }, NOW);

    expect(records).toEqual([
      {
        id: "missed-rewards:evidence-1",
        sourceKey: "missed-rewards:habit",
        snoozedAt: NOW,
        resumeAt: "2026-08-20T12:00:00.000Z",
      },
    ]);
    expect(testState.storage.get("potential-opportunity-snoozes-v2")).toEqual(records);
    expect(await loadDismissedPotentialOpportunityIds("2026-07-22T00:00:00.000Z")).toEqual([
      "missed-rewards:evidence-1",
    ]);
  });

  it("uses source-aware durations and resurfaces bonuses before their deadline", async () => {
    expect(getPotentialOpportunitySnoozeLabel({
      id: "reward:evidence",
      sourceType: "missed_rewards",
    }, NOW)).toBe("Remind Me in 30 Days");
    expect(getPotentialOpportunitySnoozeLabel({
      id: "renewal:evidence",
      sourceType: "renewal_savings",
    }, NOW)).toBe("Remind Me in 14 Days");
    expect(getPotentialOpportunitySnoozeLabel({
      id: "bonus:evidence",
      sourceType: "welcome_bonus",
      expiresAt: "2026-08-25",
    }, NOW)).toBe("Remind Me in 7 Days");
    expect(getPotentialOpportunitySnoozeLabel({
      id: "idle-cash:evidence",
      sourceType: "idle_cash",
      expiresAt: "2026-07-29",
    }, NOW)).toBe("Remind Me on Jul 29");

    const renewal = await dismissPotentialOpportunity({
      id: "renewal:evidence",
      sourceKey: "renewal:streaming",
      sourceType: "renewal_savings",
    }, NOW);
    expect(renewal[0]?.resumeAt).toBe("2026-08-04T12:00:00.000Z");

    const welcome = await dismissPotentialOpportunity({
      id: "bonus:evidence",
      sourceKey: "bonus:card-1",
      sourceType: "welcome_bonus",
      expiresAt: "2026-07-25",
    }, NOW);
    const welcomeRecord = welcome.find((record) => record.sourceKey === "bonus:card-1");
    expect(new Date(welcomeRecord?.resumeAt || 0).getTime()).toBeGreaterThan(new Date(NOW).getTime());
    expect(new Date(welcomeRecord?.resumeAt || 0).getTime()).toBeLessThan(
      new Date("2026-07-26T12:00:00.000Z").getTime()
    );

    const idleCash = await dismissPotentialOpportunity({
      id: "idle-cash:evidence",
      sourceKey: "idle-cash:account-1",
      sourceType: "idle_cash",
      expiresAt: "2026-07-29",
    }, NOW);
    const idleCashResume = new Date(
      idleCash.find((record) => record.sourceKey === "idle-cash:account-1")?.resumeAt || 0
    );
    expect([
      idleCashResume.getFullYear(),
      idleCashResume.getMonth(),
      idleCashResume.getDate(),
      idleCashResume.getHours(),
    ]).toEqual([2026, 6, 29, 0]);
    const boundedLabel = getPotentialOpportunitySnoozeLabel({
      id: "bonus:evidence",
      sourceType: "welcome_bonus",
      expiresAt: "2026-07-25",
    }, NOW);
    expect(boundedLabel).toMatch(/^Remind Me on /);
    expect(boundedLabel).not.toBe("Remind Me in 7 Days");
  });

  it("keeps a snooze attached to the entity when its evidence id changes", async () => {
    await dismissPotentialOpportunity({
      id: "renewal:evidence-1",
      sourceKey: "renewal:streaming",
      sourceType: "renewal_savings",
    }, NOW);
    await dismissPotentialOpportunity({
      id: "renewal:evidence-2",
      sourceKey: "renewal:streaming",
      sourceType: "renewal_savings",
    }, "2026-07-22T12:00:00.000Z");

    const records = await loadPotentialOpportunitySnoozes("2026-07-23T12:00:00.000Z");
    expect(records).toHaveLength(1);
    expect(records[0]).toMatchObject({
      id: "renewal:evidence-2",
      sourceKey: "renewal:streaming",
    });
  });

  it("restores one snooze by stable entity without changing another and can restore all", async () => {
    await dismissPotentialOpportunity({
      id: "reward:evidence",
      sourceKey: "reward:habit",
      sourceType: "missed_rewards",
    }, NOW);
    await dismissPotentialOpportunity({
      id: "bonus:evidence",
      sourceKey: "bonus:card",
      sourceType: "welcome_bonus",
      expiresAt: "2026-08-31",
    }, NOW);

    const remaining = await restoreDismissedPotentialOpportunity({
      id: "reward:new-evidence",
      sourceKey: "reward:habit",
    }, NOW);
    expect(remaining.map((record) => record.id)).toEqual(["bonus:evidence"]);
    expect(await loadDismissedPotentialOpportunityIds(NOW)).toEqual(["bonus:evidence"]);

    await expect(restoreDismissedPotentialOpportunities()).resolves.toEqual([]);
    expect(testState.storage.get("potential-opportunity-snoozes-v2")).toEqual([]);
  });

  it("prunes expired records, migrates v2 source keys, and discards undated legacy preferences", async () => {
    testState.storage.set("potential-opportunity-snoozes-v2", [
      {
        id: "expired",
        snoozedAt: "2026-06-01T00:00:00.000Z",
        resumeAt: "2026-07-01T00:00:00.000Z",
      },
      {
        id: "active",
        sourceKey: "active",
        snoozedAt: "2026-07-20T00:00:00.000Z",
        resumeAt: "2026-08-19T00:00:00.000Z",
      },
    ]);

    await expect(loadPotentialOpportunitySnoozes(NOW)).resolves.toEqual([
      {
        id: "active",
        sourceKey: "active",
        snoozedAt: "2026-07-20T00:00:00.000Z",
        resumeAt: "2026-08-19T00:00:00.000Z",
      },
    ]);
    expect(testState.storage.get("potential-opportunity-snoozes-v2")).toEqual([
      {
        id: "active",
        sourceKey: "active",
        snoozedAt: "2026-07-20T00:00:00.000Z",
        resumeAt: "2026-08-19T00:00:00.000Z",
      },
    ]);

    testState.storage.clear();
    testState.storage.set("potential-opportunity-dismissals", ["missed-rewards"]);
    testState.storage.set("potential-opportunity-suppressions", ["welcome-bonus"]);
    await expect(loadPotentialOpportunitySnoozes(NOW)).resolves.toEqual([]);
    expect(testState.storage.has("potential-opportunity-dismissals")).toBe(false);
    expect(testState.storage.has("potential-opportunity-suppressions")).toBe(false);
  });

  it("fails closed without rewriting tampered current snoozes", async () => {
    const stored = [
      {
        id: "far-future",
        sourceKey: "far-future",
        snoozedAt: NOW,
        resumeAt: "9999-12-31T23:59:59.000Z",
      },
      {
        id: "valid",
        sourceKey: "valid",
        snoozedAt: "2026-07-20T00:00:00.000Z",
        resumeAt: "2026-08-19T00:00:00.000Z",
      },
    ];
    testState.storage.set("potential-opportunity-snoozes-v2", stored);

    await expect(loadPotentialOpportunitySnoozes(NOW)).rejects.toThrow("unsupported or corrupt");
    expect(testState.storage.get("potential-opportunity-snoozes-v2")).toEqual(stored);
  });

  it("fails closed for an individually malformed snooze while valid expired records may prune", async () => {
    const malformed = [
      {
        id: "expired",
        sourceKey: "expired",
        snoozedAt: "2026-06-01T00:00:00.000Z",
        resumeAt: "2026-07-01T00:00:00.000Z",
      },
      {
        id: "current",
        sourceKey: "current",
        snoozedAt: "not-a-date",
        resumeAt: "2026-08-19T00:00:00.000Z",
      },
    ];
    testState.storage.set("potential-opportunity-snoozes-v2", malformed);

    await expect(loadPotentialOpportunitySnoozes(NOW)).rejects.toThrow("unsupported or corrupt");
    expect(testState.storage.get("potential-opportunity-snoozes-v2")).toEqual(malformed);
  });

  it("bounds work when restored storage contains an oversized untrusted array", async () => {
    const oversized = Array.from({ length: 401 }, (_, index) => ({
      id: `invalid-${index}`,
      sourceKey: `invalid-${index}`,
      snoozedAt: "not-a-date",
      resumeAt: "not-a-date",
    }));
    oversized.push({
      id: "valid-after-cap",
      sourceKey: "valid-after-cap",
      snoozedAt: "2026-07-20T00:00:00.000Z",
      resumeAt: "2026-08-19T00:00:00.000Z",
    });
    testState.storage.set("potential-opportunity-snoozes-v2", oversized);

    await expect(loadPotentialOpportunitySnoozes(NOW)).rejects.toThrow("unsupported or corrupt");
    expect(testState.storage.get("potential-opportunity-snoozes-v2")).toEqual(oversized);
  });

  it("serializes concurrent updates so one snooze cannot overwrite another", async () => {
    await Promise.all([
      dismissPotentialOpportunity("first", NOW),
      dismissPotentialOpportunity("second", NOW),
    ]);

    expect(new Set(await loadDismissedPotentialOpportunityIds(NOW))).toEqual(
      new Set(["first", "second"])
    );
  });

  it("bounds stored identities and treats a false storage acknowledgement as a failed snooze", async () => {
    const records = await dismissPotentialOpportunity("x".repeat(500), NOW);
    expect(records[0]?.id).toHaveLength(240);
    expect(records[0]?.sourceKey).toHaveLength(240);

    testState.failWrites = true;

    await expect(dismissPotentialOpportunity("unsaved", NOW)).rejects.toThrow(
      "could not be saved"
    );
  });

  it("does not reinterpret storage read failures as an empty preference", async () => {
    testState.failReads = true;

    await expect(loadPotentialOpportunitySnoozes(NOW)).rejects.toThrow(
      "read unavailable"
    );
  });

  it("fails closed for unsupported snooze envelopes without overwriting them", async () => {
    const unsupported = { schemaVersion: 99, records: [] };
    testState.storage.set("potential-opportunity-snoozes-v2", unsupported);

    await expect(loadPotentialOpportunitySnoozes(NOW)).rejects.toThrow(
      "unsupported or corrupt"
    );
    expect(testState.storage.get("potential-opportunity-snoozes-v2")).toEqual(unsupported);
  });
});

describe("potential opportunity not-relevant dispositions", () => {
  it("suppresses only the exact evidence instance and remains explicitly restorable", async () => {
    const records = await markPotentialOpportunityNotRelevant({
      id: "renewal:evidence-1",
      sourceKey: "renewal:streaming",
    }, NOW);
    expect(records).toEqual([
      expect.objectContaining({
        id: "renewal:evidence-1",
        sourceKey: "renewal:streaming",
        status: "not_relevant",
        recordedAt: NOW,
      }),
    ]);
    expect(new Date(records[0]?.expiresAt || 0).getTime()).toBeGreaterThan(new Date(NOW).getTime());

    await expect(restoreNotRelevantPotentialOpportunity({
      id: "renewal:evidence-1",
      sourceKey: "renewal:streaming",
    }, NOW)).resolves.toEqual([]);
    await expect(loadPotentialOpportunityDispositions(NOW)).resolves.toEqual([]);
  });

  it("expires bounded dispositions and fails closed for an unsupported envelope", async () => {
    testState.storage.set("potential-opportunity-not-relevant-v1", [{
      id: "expired",
      sourceKey: "renewal:streaming",
      status: "not_relevant",
      recordedAt: "2025-01-01T00:00:00.000Z",
      expiresAt: "2026-01-02T00:00:00.000Z",
    }]);
    await expect(loadPotentialOpportunityDispositions(NOW)).resolves.toEqual([]);

    testState.storage.set("potential-opportunity-not-relevant-v1", { schemaVersion: 99 });
    await expect(loadPotentialOpportunityDispositions(NOW)).rejects.toThrow("unsupported or corrupt");
  });

  it("fails closed without rewriting one malformed current disposition", async () => {
    const stored = [
      {
        id: "active",
        sourceKey: "renewal:active",
        status: "not_relevant",
        recordedAt: NOW,
        expiresAt: "2027-07-22T12:00:00.000Z",
      },
      {
        id: "malformed",
        sourceKey: "renewal:malformed",
        status: "dismissed",
        recordedAt: NOW,
        expiresAt: "2027-07-22T12:00:00.000Z",
      },
    ];
    testState.storage.set("potential-opportunity-not-relevant-v1", stored);

    await expect(loadPotentialOpportunityDispositions(NOW)).rejects.toThrow("unsupported or corrupt");
    expect(testState.storage.get("potential-opportunity-not-relevant-v1")).toEqual(stored);
  });
});

describe("potential opportunity preference recovery", () => {
  it("explicitly clears only opportunity preference keys, including unsupported records", async () => {
    testState.storage.set("potential-opportunity-snoozes-v2", { schemaVersion: 99 });
    testState.storage.set("potential-opportunity-not-relevant-v1", { schemaVersion: 99 });
    testState.storage.set("potential-opportunity-dismissals", ["legacy-dismissal"]);
    testState.storage.set("potential-opportunity-suppressions", ["legacy-suppression"]);
    testState.storage.set("bank-accounts", [{ id: "keep-me" }]);

    await expect(resetPotentialOpportunityPreferences()).resolves.toBeUndefined();

    expect(testState.storage).toEqual(new Map([
      ["bank-accounts", [{ id: "keep-me" }]],
    ]));
    expect(dbMock.del.mock.calls.map(([key]) => key)).toEqual([
      "potential-opportunity-snoozes-v2",
      "potential-opportunity-not-relevant-v1",
      "potential-opportunity-dismissals",
      "potential-opportunity-suppressions",
    ]);
    await expect(loadPotentialOpportunitySnoozes(NOW)).resolves.toEqual([]);
    await expect(loadPotentialOpportunityDispositions(NOW)).resolves.toEqual([]);
  });

  it("rejects a reset when preference deletion cannot be verified", async () => {
    testState.storage.set("potential-opportunity-snoozes-v2", { schemaVersion: 99 });
    testState.failDeletes = true;

    await expect(resetPotentialOpportunityPreferences()).rejects.toThrow("could not be cleared");
    expect(testState.storage.get("potential-opportunity-snoozes-v2")).toEqual({ schemaVersion: 99 });
  });
});
