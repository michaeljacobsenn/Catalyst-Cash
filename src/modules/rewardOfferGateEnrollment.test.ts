import { describe, expect, it, vi } from "vitest";

import {
  FREE_REWARD_OFFER_STAGE2_ENROLLMENT_KEY,
  loadFreeRewardOfferStage2Enrollment,
} from "./rewardOfferGateEnrollment.js";

function config({ enabled = true, killSwitch = false, rolloutPct = 100 } = {}) {
  return {
    flags: { freeRewardOfferLimit: { enabled, killSwitch } },
    experiments: {
      freeRewardOfferLimit: {
        enabled: true,
        rolloutPct,
        salt: "stage2-test",
        eligibleAfter: "2026-07-01T00:00:00.000Z",
      },
    },
  } as never;
}

describe("rewardOfferGateEnrollment", () => {
  it("persists eligibility and a stable bucket without persisting an active offer bit", async () => {
    const store = new Map<string, unknown>();
    const storage = {
      get: vi.fn(async (key: string) => store.get(key) ?? null),
      set: vi.fn(async (key: string, value: unknown) => store.set(key, value)),
    };
    const first = await loadFreeRewardOfferStage2Enrollment({
      config: config(),
      storage,
      getDeviceId: async () => "device-one",
      getEvents: async () => ({ app_opened: Date.parse("2026-07-02T00:00:00.000Z") }),
      now: new Date("2026-07-02T12:00:00.000Z"),
    });
    const second = await loadFreeRewardOfferStage2Enrollment({
      config: config(),
      storage,
      getDeviceId: async () => "different-device-id-is-ignored-after-enrollment",
      getEvents: async () => ({ app_opened: Date.parse("2026-07-02T00:00:00.000Z") }),
      now: new Date("2026-07-03T12:00:00.000Z"),
    });

    expect(first.stageEnabled).toBe(true);
    expect(second.enrollment?.bucket).toBe(first.enrollment?.bucket);
    expect(storage.set).toHaveBeenCalledTimes(1);
    expect(store.get(FREE_REWARD_OFFER_STAGE2_ENROLLMENT_KEY)).not.toHaveProperty("active");
  });

  it("keeps disabled, killed, and pre-cutoff cohorts ungated", async () => {
    const storage = { get: vi.fn(async () => null), set: vi.fn(async () => undefined) };
    const base = {
      storage,
      getDeviceId: async () => "device-one",
      getEvents: async () => ({ app_opened: Date.parse("2026-06-01T00:00:00.000Z") }),
      now: new Date("2026-07-02T12:00:00.000Z"),
    };
    await expect(loadFreeRewardOfferStage2Enrollment({ ...base, config: config() })).resolves.toMatchObject({
      arm: "control",
      cohort: "stage2_legacy",
      stageEnabled: false,
    });
    await expect(loadFreeRewardOfferStage2Enrollment({ ...base, config: config({ enabled: false }) })).resolves.toMatchObject({ stageEnabled: false });
    await expect(loadFreeRewardOfferStage2Enrollment({ ...base, config: config({ killSwitch: true }) })).resolves.toMatchObject({ stageEnabled: false });
  });
});
