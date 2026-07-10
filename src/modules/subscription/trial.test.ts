import { beforeEach, describe, expect, it, vi } from "vitest";

const { fetchJsonMock, refreshCustomerInfoMock, trackFunnelMock, trackRepeatableMock, store } = vi.hoisted(() => ({
  fetchJsonMock: vi.fn(),
  refreshCustomerInfoMock: vi.fn(),
  trackFunnelMock: vi.fn(async () => true),
  trackRepeatableMock: vi.fn(async () => true),
  store: new Map<string, unknown>(),
}));

vi.mock("../api.js", () => ({ fetchJson: fetchJsonMock }));
vi.mock("./revenueCatCustomerInfo.js", () => ({ refreshRevenueCatCustomerInfo: refreshCustomerInfoMock }));
vi.mock("../funnelAnalytics.js", () => ({
  trackFunnel: trackFunnelMock,
  trackRepeatableFunnel: trackRepeatableMock,
}));
vi.mock("../utils.js", () => ({
  db: {
    get: vi.fn(async (key: string) => store.get(key)),
    set: vi.fn(async (key: string, value: unknown) => store.set(key, value)),
  },
}));

import {
  TRIAL_LIFECYCLE_KEY,
  getTrialPeriodProof,
  getTrialStateFromCustomerInfo,
  startTrial,
  trackTrialOfferSeen,
} from "./trial.js";

const NOW = new Date("2026-07-09T12:00:00.000Z");

function customerInfo(entitlement: Record<string, unknown> | null, active = true) {
  return {
    entitlements: {
      active: active && entitlement ? { "Catalyst Cash Pro": entitlement } : {},
      all: entitlement ? { "Catalyst Cash Pro": entitlement } : {},
    },
  };
}

function proof(totalFoundCents: number, missedRewardsCents: number, renewalSavingsCents: number) {
  return {
    period: "ytd" as const,
    totalFoundCents,
    totalMissedCents: missedRewardsCents,
    excludedDemo: false,
    components: [
      { component: "realized_rewards" as const, foundCents: totalFoundCents - renewalSavingsCents, missedCents: 0, lines: [] },
      { component: "renewal_savings" as const, foundCents: renewalSavingsCents, missedCents: 0, lines: [] },
      { component: "missed_rewards" as const, foundCents: 0, missedCents: missedRewardsCents, lines: [] },
    ],
    foundLines: [],
    missedLines: [],
  };
}

beforeEach(() => {
  store.clear();
  fetchJsonMock.mockReset();
  refreshCustomerInfoMock.mockReset();
  trackFunnelMock.mockClear();
  trackRepeatableMock.mockClear();
});

describe("RevenueCat promotional trial state", () => {
  it("computes active trial days from promotional customer info", () => {
    expect(getTrialStateFromCustomerInfo(customerInfo({
      productIdentifier: "rc_promo_Catalyst_Cash_Pro_custom",
      expirationDate: "2026-07-12T11:00:00.000Z",
    }), NOW)).toEqual({
      status: "active",
      daysRemaining: 3,
      expiresAt: "2026-07-12T11:00:00.000Z",
    });
  });

  it("distinguishes expired, never-trialed, and paid-Pro customers", () => {
    expect(getTrialStateFromCustomerInfo(customerInfo({
      store: "PROMOTIONAL",
      expirationDate: "2026-07-08T12:00:00.000Z",
    }, false), NOW).status).toBe("expired");
    expect(getTrialStateFromCustomerInfo(customerInfo(null), NOW).status).toBe("never");
    expect(getTrialStateFromCustomerInfo(customerInfo({
      productIdentifier: "com.catalystcash.pro.yearly",
      expirationDate: "2027-07-09T12:00:00.000Z",
    }), NOW).status).toBe("paid_pro");
  });

  it("starts through the worker, refreshes RevenueCat, and records proof without a purchase API", async () => {
    store.set("audit-history", [{ id: 1 }, { id: 2 }]);
    fetchJsonMock.mockResolvedValue({ started: true, trialEndsAt: "2026-07-16T12:00:00.000Z" });
    refreshCustomerInfoMock.mockResolvedValue(customerInfo({
      productIdentifier: "rc_promo_Catalyst_Cash_Pro_custom",
      expirationDate: "2026-07-16T12:00:00.000Z",
    }));

    const result = await startTrial({ source: "settings", valueProof: proof(1200, 400, 300) });

    expect(result.started).toBe(true);
    expect(fetchJsonMock).toHaveBeenCalledWith("/api/trial/start", expect.objectContaining({
      method: "POST",
      body: JSON.stringify({ action: "start" }),
    }));
    expect(store.get(TRIAL_LIFECYCLE_KEY)).toMatchObject({
      expiresAt: "2026-07-16T12:00:00.000Z",
      startProof: { totalFoundCents: 1200, missedRewardsCents: 400, renewalSavingsCents: 300, auditCount: 2 },
    });
    expect(trackFunnelMock).toHaveBeenCalledWith("trial_started", { source: "settings" });
  });

  it("builds expiry proof from trial-period deltas only", async () => {
    store.set("audit-history", [{}, {}, {}, {}, {}]);
    store.set(TRIAL_LIFECYCLE_KEY, {
      startedAt: "2026-07-09T12:00:00.000Z",
      expiresAt: "2026-07-16T12:00:00.000Z",
      expiredAt: "2026-07-16T12:01:00.000Z",
      startProof: { totalFoundCents: 1000, missedRewardsCents: 200, renewalSavingsCents: 100, auditCount: 2 },
    });

    await expect(getTrialPeriodProof(proof(2600, 900, 750))).resolves.toEqual({
      foundCents: 1600,
      missedRewardsCents: 700,
      renewalSavingsCents: 650,
      auditCount: 3,
    });
  });

  it("treats offer impressions as repeatable while grant milestones stay one-shot", async () => {
    await trackTrialOfferSeen("onboarding");
    expect(trackRepeatableMock).toHaveBeenCalledWith("trial_offer_seen", { source: "onboarding" });
    expect(trackFunnelMock).not.toHaveBeenCalled();
  });
});
