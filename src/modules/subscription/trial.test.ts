import { beforeEach, describe, expect, it, vi } from "vitest";

const { fetchJsonMock, getSecretStorageStatusMock, refreshCustomerInfoMock, trackFunnelMock, trackRepeatableMock, store } = vi.hoisted(() => ({
  fetchJsonMock: vi.fn(),
  getSecretStorageStatusMock: vi.fn(),
  refreshCustomerInfoMock: vi.fn(),
  trackFunnelMock: vi.fn(async () => true),
  trackRepeatableMock: vi.fn(async () => true),
  store: new Map<string, unknown>(),
}));

vi.mock("../api.js", () => ({ fetchJson: fetchJsonMock }));
vi.mock("../secureStore.js", () => ({ getSecretStorageStatus: getSecretStorageStatusMock }));
vi.mock("../winbackNotifications.js", () => ({ scheduleTrialExpiryWinback: vi.fn(async () => true) }));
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
  TRIAL_DEFERRED_KEY,
  TRIAL_DEFERRED_DISMISSED_KEY,
  TRIAL_CLAIM_CELEBRATION_EVENT,
  TRIAL_CLAIM_CELEBRATION_KEY,
  TRIAL_LIFECYCLE_KEY,
  deferTrialOffer,
  getDeferredTrialOfferState,
  getOptimisticTrialOfferEligibility,
  getTrialEligibility,
  getTrialPeriodProof,
  getTrialStateFromCustomerInfo,
  isDefinitiveTrialIneligibility,
  markTrialClaimCelebrationPending,
  markTrialExpiryPromptShown,
  startTrial,
  syncTrialLifecycle,
  trackTrialOfferSeen,
} from "./trial.js";

const NOW = new Date("2026-07-09T12:00:00.000Z");
const EXPOSURE_ID = "exp_trialflow123";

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
  getSecretStorageStatusMock.mockReset();
  getSecretStorageStatusMock.mockResolvedValue({ canPersistSecrets: true, mode: "native-secure" });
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

  it("shows the offer from client state when the status service is unavailable", async () => {
    refreshCustomerInfoMock.mockRejectedValue(new Error("offline"));

    await expect(getOptimisticTrialOfferEligibility()).resolves.toMatchObject({
      eligible: true,
      state: { status: "never" },
      lifecycle: null,
    });

    store.set(TRIAL_LIFECYCLE_KEY, {
      startedAt: "2026-07-01T00:00:00.000Z",
      expiresAt: "2026-07-08T00:00:00.000Z",
      startProof: { totalFoundCents: 0, missedRewardsCents: 0, renewalSavingsCents: 0, auditCount: 0 },
    });
    await expect(getOptimisticTrialOfferEligibility()).resolves.toMatchObject({ eligible: false });
  });

  it("only treats authoritative history denials as definitive", () => {
    expect(isDefinitiveTrialIneligibility({ eligible: false, reason: "already_claimed" })).toBe(true);
    expect(isDefinitiveTrialIneligibility({ eligible: false, reason: "existing_pro_history" })).toBe(true);
    expect(isDefinitiveTrialIneligibility({ eligible: false, reason: "service_unavailable" })).toBe(false);
  });

  it("does not call the protected trial endpoint when secure identity is unavailable", async () => {
    getSecretStorageStatusMock.mockResolvedValue({ canPersistSecrets: false, mode: "web-limited" });
    refreshCustomerInfoMock.mockResolvedValue(customerInfo(null));

    await expect(getOptimisticTrialOfferEligibility()).resolves.toMatchObject({
      eligible: false,
      reason: "protected_identity_unavailable",
    });
    await expect(getTrialEligibility()).resolves.toMatchObject({
      eligible: false,
      reason: "protected_identity_unavailable",
    });
    await expect(startTrial({ source: "onboarding" })).resolves.toEqual({
      started: false,
      reason: "protected_identity_unavailable",
    });

    expect(fetchJsonMock).not.toHaveBeenCalled();
  });

  it("persists and tracks a deferred onboarding offer", async () => {
    await deferTrialOffer("onboarding", EXPOSURE_ID);
    expect(store.get(TRIAL_DEFERRED_KEY)).toMatchObject({ source: "onboarding", exposureId: EXPOSURE_ID, deferredAt: expect.any(String) });
    expect(trackRepeatableMock).toHaveBeenCalledWith("trial_offer_deferred", { source: "onboarding", exposureId: EXPOSURE_ID });
  });

  it("keeps the deferred offer visible until a trial lifecycle exists", async () => {
    refreshCustomerInfoMock.mockResolvedValue(customerInfo(null));
    store.set(TRIAL_DEFERRED_KEY, { deferredAt: NOW.toISOString(), source: "onboarding" });
    store.set(TRIAL_DEFERRED_DISMISSED_KEY, { dismissedAt: NOW.toISOString() });

    await expect(getDeferredTrialOfferState()).resolves.toMatchObject({
      visible: true,
      dismissed: true,
      lifecycle: null,
      state: { status: "never" },
    });

    store.set(TRIAL_LIFECYCLE_KEY, {
      startedAt: "2026-07-01T00:00:00.000Z",
      expiresAt: "2026-07-08T00:00:00.000Z",
      expiredAt: "2026-07-08T00:01:00.000Z",
      startProof: { totalFoundCents: 0, missedRewardsCents: 0, renewalSavingsCents: 0, auditCount: 0 },
    });
    await expect(getDeferredTrialOfferState()).resolves.toMatchObject({
      visible: false,
      state: { status: "never" },
    });
  });

  it("marks the expiry prompt once and never claims it again", async () => {
    store.set(TRIAL_LIFECYCLE_KEY, {
      startedAt: "2026-07-01T00:00:00.000Z",
      expiresAt: "2026-07-08T00:00:00.000Z",
      expiredAt: "2026-07-08T00:01:00.000Z",
      startProof: { totalFoundCents: 0, missedRewardsCents: 0, renewalSavingsCents: 0, auditCount: 0 },
    });

    await expect(markTrialExpiryPromptShown()).resolves.toBe(true);
    expect(store.get(TRIAL_LIFECYCLE_KEY)).toMatchObject({ expiryPromptShownAt: expect.any(String) });
    await expect(markTrialExpiryPromptShown()).resolves.toBe(false);
  });

  it("notifies an already-mounted dashboard after the celebration marker is stored", async () => {
    const browserEvents = new EventTarget();
    const eventListener = vi.fn();
    browserEvents.addEventListener(TRIAL_CLAIM_CELEBRATION_EVENT, eventListener);
    vi.stubGlobal("window", browserEvents);

    try {
      const record = await markTrialClaimCelebrationPending();

      expect(store.get(TRIAL_CLAIM_CELEBRATION_KEY)).toEqual(record);
      expect(eventListener).toHaveBeenCalledTimes(1);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("starts through the worker, refreshes RevenueCat, and records proof without a purchase API", async () => {
    store.set("audit-history", [{ id: 1 }, { id: 2 }]);
    fetchJsonMock.mockResolvedValue({ started: true, trialEndsAt: "2026-07-16T12:00:00.000Z" });
    refreshCustomerInfoMock.mockResolvedValue(customerInfo({
      productIdentifier: "rc_promo_Catalyst_Cash_Pro_custom",
      expirationDate: "2026-07-16T12:00:00.000Z",
    }));

    const result = await startTrial({ source: "settings", valueProof: proof(1200, 400, 300), exposureId: EXPOSURE_ID });

    expect(result.started).toBe(true);
    expect(fetchJsonMock).toHaveBeenCalledWith("/api/trial/start", expect.objectContaining({
      method: "POST",
      body: JSON.stringify({ action: "start" }),
    }));
    expect(store.get(TRIAL_LIFECYCLE_KEY)).toMatchObject({
      expiresAt: "2026-07-16T12:00:00.000Z",
      startProof: { totalFoundCents: 1200, missedRewardsCents: 400, renewalSavingsCents: 300, auditCount: 2 },
      exposureId: EXPOSURE_ID,
    });
    expect(trackFunnelMock).toHaveBeenCalledWith("trial_started", { source: "settings", purchasePath: "trial", exposureId: EXPOSURE_ID });
  });

  it("serializes overlapping expiry syncs so milestones fire once", async () => {
    store.set(TRIAL_LIFECYCLE_KEY, {
      startedAt: "2026-07-01T00:00:00.000Z",
      expiresAt: "2026-07-08T00:00:00.000Z",
      startProof: { totalFoundCents: 0, missedRewardsCents: 0, renewalSavingsCents: 0, auditCount: 0 },
      exposureId: EXPOSURE_ID,
    });
    const expired = customerInfo({
      store: "PROMOTIONAL",
      expirationDate: "2026-07-08T00:00:00.000Z",
    }, false);

    await Promise.all([
      syncTrialLifecycle(expired),
      syncTrialLifecycle(expired),
    ]);

    expect(trackFunnelMock).toHaveBeenCalledTimes(1);
    expect(trackFunnelMock).toHaveBeenCalledWith("trial_expired", { source: "revenuecat_refresh", purchasePath: "trial", exposureId: EXPOSURE_ID });
    expect(store.get(TRIAL_LIFECYCLE_KEY)).toMatchObject({
      expiredAt: expect.any(String),
      winbackScheduledAt: expect.any(String),
    });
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
    await trackTrialOfferSeen("onboarding", EXPOSURE_ID);
    expect(trackRepeatableMock).toHaveBeenCalledWith("trial_offer_seen", { source: "onboarding", exposureId: EXPOSURE_ID });
    expect(trackFunnelMock).not.toHaveBeenCalled();
  });
});
