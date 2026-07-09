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
  getStableRenewalSavingsId,
  loadExplicitSavingsOutcomeProvider,
  loadSubscriptionSavingsOutcomes,
  recordSubscriptionSavingsOutcome,
} from "./subscriptionSavingsOutcomes";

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
      ts: "2026-06-11T12:00:00Z",
      label: "Streaming Plus",
    });

    expect(dbMock.set).toHaveBeenCalledWith(SUBSCRIPTION_SAVINGS_OUTCOMES_STORAGE_KEY, [
      expect.objectContaining({
        kind: "cancelled",
        renewalId: "streaming-plus",
        beforeCents: 18000,
        afterCents: 0,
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

  it("ends outcomes by stable renewal id without removing the historical record", async () => {
    const renewalId = getStableRenewalSavingsId({
      name: "Streaming Plus",
      amount: 15,
      interval: 1,
      intervalUnit: "months",
      nextDue: "2026-06-15",
    });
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
});
