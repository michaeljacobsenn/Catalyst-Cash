import { beforeEach, describe, expect, it, vi } from "vitest";

const { dbStore, dbMock } = vi.hoisted(() => {
  const dbStore = new Map<string, unknown>();
  return {
    dbStore,
    dbMock: {
      get: vi.fn(async (key: string) => dbStore.get(key)),
      set: vi.fn(async (key: string, value: unknown) => {
        dbStore.set(key, value);
      }),
    },
  };
});
const telemetryMock = vi.hoisted(() => ({
  trackPotentialOpportunityRealized: vi.fn(),
}));

vi.mock("./utils.js", () => ({ db: dbMock }));
vi.mock("./funnelAnalytics.js", () => ({
  trackPotentialOpportunityRealized: telemetryMock.trackPotentialOpportunityRealized,
}));

import {
  SUBSCRIPTION_SAVINGS_OUTCOMES_STORAGE_KEY,
  endSubscriptionSavingsOutcome,
  endSubscriptionSavingsOutcomeForRenewal,
  getStableRenewalSavingsId,
  loadExplicitSavingsOutcomeProvider,
  loadSubscriptionSavingsOutcomes,
  recordSubscriptionSavingsOutcome,
} from "./subscriptionSavingsOutcomes";
import { reanchorRenewal } from "./renewalSchedule";
import { buildNewRenewal } from "./tabs/renewals/helpers";
import { sumConfirmedAnnualSavingsCents } from "./tabs/renewals/savingsModel";
import { buildValueProof } from "./valueProof/model";

describe("subscription savings outcomes", () => {
  beforeEach(() => {
    dbStore.clear();
    dbMock.get.mockClear();
    dbMock.set.mockClear();
    telemetryMock.trackPotentialOpportunityRealized.mockClear();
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
    expect(telemetryMock.trackPotentialOpportunityRealized).toHaveBeenCalledWith({
      sourceType: "renewal_savings",
      realizedKind: "cancelled",
    });
  });

  it("updates once-ever outcomes by renewal and kind", async () => {
    await recordSubscriptionSavingsOutcome({ kind: "negotiated", renewalId: "music", beforeCents: 12000, afterCents: 9000, ts: 1 });
    await recordSubscriptionSavingsOutcome({ kind: "negotiated", renewalId: "music", beforeCents: 12000, afterCents: 8000, ts: 2 });

    expect(await loadSubscriptionSavingsOutcomes()).toEqual([
      expect.objectContaining({ renewalId: "music", beforeCents: 12000, afterCents: 8000, ts: 2 }),
    ]);
  });

  it("does not persist demo outcomes", async () => {
    const result = await recordSubscriptionSavingsOutcome(
      { kind: "cancelled", renewalId: "demo-renewal", beforeCents: 12000, afterCents: 0, ts: 1 },
      { isDemo: true }
    );

    expect(result).toBeNull();
    expect(dbMock.set).not.toHaveBeenCalled();
    expect(telemetryMock.trackPotentialOpportunityRealized).not.toHaveBeenCalled();
    expect(await loadSubscriptionSavingsOutcomes()).toEqual([]);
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
