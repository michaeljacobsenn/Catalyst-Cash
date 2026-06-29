import { getAppConfig } from "./appConfig.js";
import { getFunnelEvents } from "./funnelAnalytics.js";
import {
  FREE_REWARD_OFFER_STAGE2_EXPERIMENT,
  resolveFreeRewardOfferStage2Cohort,
} from "./rewardOfferGate.js";
import type { FreeRewardOfferStage2Resolution } from "./rewardOfferGate.js";
import { getOrCreateDeviceId } from "./subscription.js";
import { db } from "./utils.js";

export const FREE_REWARD_OFFER_STAGE2_ENROLLMENT_KEY = "free-reward-offer-stage2-enrollment-v1";

type EnrollmentStorage = {
  get: (key: string) => Promise<unknown>;
  set: (key: string, value: unknown) => Promise<unknown>;
};

export const FREE_REWARD_OFFER_STAGE2_OFF: FreeRewardOfferStage2Resolution = Object.freeze({
  arm: "off",
  cohort: "stage2_off",
  stageEnabled: false,
  enrollment: null,
});

export async function loadFreeRewardOfferStage2Enrollment({
  config = getAppConfig(),
  storage = db as EnrollmentStorage,
  getDeviceId = getOrCreateDeviceId,
  getEvents = getFunnelEvents,
  now = new Date(),
}: {
  config?: ReturnType<typeof getAppConfig>;
  storage?: EnrollmentStorage;
  getDeviceId?: () => Promise<string>;
  getEvents?: () => Promise<Record<string, number>>;
  now?: Date;
} = {}): Promise<FreeRewardOfferStage2Resolution> {
  const [persistedEnrollment, events, deviceId] = await Promise.all([
    storage.get(FREE_REWARD_OFFER_STAGE2_ENROLLMENT_KEY).catch(() => null),
    getEvents().catch((): Record<string, number> => ({})),
    getDeviceId().catch(() => ""),
  ]);
  const resolution = resolveFreeRewardOfferStage2Cohort({
    deviceId,
    firstAppOpenedAt: (events as Record<string, number>).app_opened ?? null,
    flag: config?.flags?.[FREE_REWARD_OFFER_STAGE2_EXPERIMENT],
    experiment: config?.experiments?.[FREE_REWARD_OFFER_STAGE2_EXPERIMENT],
    persistedEnrollment,
    now,
  });

  if (
    resolution.enrollment &&
    JSON.stringify(resolution.enrollment) !== JSON.stringify(persistedEnrollment)
  ) {
    await storage.set(FREE_REWARD_OFFER_STAGE2_ENROLLMENT_KEY, resolution.enrollment).catch(() => undefined);
  }
  return resolution;
}
