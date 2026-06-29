import { getExperimentBucket } from "./experiments.js";
import { FREE_REWARD_OFFER_LIMIT } from "./planCatalog.js";
import { isRewardOfferExpired, isRewardOfferUtilized } from "./rewardOffers.js";
import type { RewardOffer } from "./rewardOffers.js";

export { FREE_REWARD_OFFER_LIMIT };
export const FREE_REWARD_OFFER_STAGE2_EXPERIMENT = "freeRewardOfferLimit";

export type FreeRewardOfferStage2Arm = "off" | "control" | "treatment";
export type FreeRewardOfferStage2Cohort = "stage2_off" | "stage2_legacy" | "stage2_control" | "stage2_treatment";

export interface FreeRewardOfferStage2Enrollment {
  version: 1;
  experiment: typeof FREE_REWARD_OFFER_STAGE2_EXPERIMENT;
  salt: string;
  bucket: number;
  eligible: boolean;
  firstAppOpenedAt: number;
  enrolledAt: number;
}

interface FreeRewardOfferStage2Flag {
  enabled?: boolean;
  killSwitch?: boolean;
}

interface FreeRewardOfferStage2Experiment {
  enabled?: boolean;
  rolloutPct?: number;
  salt?: string;
  eligibleAfter?: string;
}

export interface FreeRewardOfferStage2Resolution {
  arm: FreeRewardOfferStage2Arm;
  cohort: FreeRewardOfferStage2Cohort;
  stageEnabled: boolean;
  enrollment: FreeRewardOfferStage2Enrollment | null;
}

export interface FreeRewardOfferGateDecision {
  allowed: boolean;
  blocked: boolean;
  grandfathered: boolean;
  occupiedSlotCount: number;
}

function offerId(offer: RewardOffer | null | undefined) {
  return String(offer?.id || "").trim();
}

export function countsTowardFreeOfferSlot(offer: RewardOffer | null | undefined, referenceDate = new Date()) {
  if (!offer) return false;
  return !isRewardOfferExpired(offer, referenceDate) && !isRewardOfferUtilized(offer, referenceDate);
}

export function getFreeRewardOfferGateDecision({
  beforeOffer = null,
  afterOffer = null,
  allOffers = [],
  proEnabled = false,
  stageEnabled = false,
  referenceDate = new Date(),
}: {
  beforeOffer?: RewardOffer | null;
  afterOffer?: RewardOffer | null;
  allOffers?: RewardOffer[];
  proEnabled?: boolean;
  stageEnabled?: boolean;
  referenceDate?: Date;
}): FreeRewardOfferGateDecision {
  const occupiedSlotCount = allOffers.filter((offer) => countsTowardFreeOfferSlot(offer, referenceDate)).length;
  const grandfathered = occupiedSlotCount > FREE_REWARD_OFFER_LIMIT;
  if (!stageEnabled || proEnabled || !afterOffer) {
    return { allowed: true, blocked: false, grandfathered, occupiedSlotCount };
  }

  const beforeOccupies = countsTowardFreeOfferSlot(beforeOffer, referenceDate);
  const afterOccupies = countsTowardFreeOfferSlot(afterOffer, referenceDate);
  if (!afterOccupies || beforeOccupies) {
    return { allowed: true, blocked: false, grandfathered, occupiedSlotCount };
  }

  const beforeId = offerId(beforeOffer);
  const otherOccupiedSlotCount = allOffers.filter((offer) => {
    if (beforeId && offerId(offer) === beforeId) return false;
    return countsTowardFreeOfferSlot(offer, referenceDate);
  }).length;
  const blocked = otherOccupiedSlotCount >= FREE_REWARD_OFFER_LIMIT;
  return { allowed: !blocked, blocked, grandfathered, occupiedSlotCount };
}

export function getFreeRewardOfferCollectionGateDecision({
  beforeOffers = [],
  afterOffers = [],
  proEnabled = false,
  stageEnabled = false,
  referenceDate = new Date(),
}: {
  beforeOffers?: RewardOffer[];
  afterOffers?: RewardOffer[];
  proEnabled?: boolean;
  stageEnabled?: boolean;
  referenceDate?: Date;
}): FreeRewardOfferGateDecision {
  if (!stageEnabled || proEnabled) {
    const occupiedSlotCount = beforeOffers.filter((offer) => countsTowardFreeOfferSlot(offer, referenceDate)).length;
    return { allowed: true, blocked: false, grandfathered: occupiedSlotCount > FREE_REWARD_OFFER_LIMIT, occupiedSlotCount };
  }

  const beforeById = new Map(beforeOffers.map((offer) => [offerId(offer), offer]));
  const afterIds = new Set(afterOffers.map(offerId));
  const working = beforeOffers.filter((offer) => afterIds.has(offerId(offer)));

  for (const afterOffer of afterOffers) {
    const id = offerId(afterOffer);
    const beforeOffer = beforeById.get(id) || null;
    const decision = getFreeRewardOfferGateDecision({
      beforeOffer,
      afterOffer,
      allOffers: working,
      proEnabled,
      stageEnabled,
      referenceDate,
    });
    if (decision.blocked) return decision;

    const currentIndex = working.findIndex((offer) => offerId(offer) === id);
    if (currentIndex >= 0) working[currentIndex] = afterOffer;
    else working.push(afterOffer);
  }

  const occupiedSlotCount = working.filter((offer) => countsTowardFreeOfferSlot(offer, referenceDate)).length;
  return {
    allowed: true,
    blocked: false,
    grandfathered: occupiedSlotCount > FREE_REWARD_OFFER_LIMIT,
    occupiedSlotCount,
  };
}

function validTimestamp(value: unknown) {
  if (typeof value === "number" && Number.isFinite(value) && value > 0) return value;
  const parsed = Date.parse(String(value || ""));
  return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
}

function normalizeEnrollment(value: unknown): FreeRewardOfferStage2Enrollment | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const input = value as Partial<FreeRewardOfferStage2Enrollment>;
  const bucket = Number(input.bucket);
  const firstAppOpenedAt = validTimestamp(input.firstAppOpenedAt);
  const enrolledAt = validTimestamp(input.enrolledAt);
  if (
    input.version !== 1 ||
    input.experiment !== FREE_REWARD_OFFER_STAGE2_EXPERIMENT ||
    typeof input.salt !== "string" ||
    !input.salt.trim() ||
    !Number.isInteger(bucket) ||
    bucket < 0 ||
    bucket > 99 ||
    typeof input.eligible !== "boolean" ||
    !firstAppOpenedAt ||
    !enrolledAt
  ) {
    return null;
  }
  return {
    version: 1,
    experiment: FREE_REWARD_OFFER_STAGE2_EXPERIMENT,
    salt: input.salt.trim(),
    bucket,
    eligible: input.eligible,
    firstAppOpenedAt,
    enrolledAt,
  };
}

export function resolveFreeRewardOfferStage2Cohort({
  deviceId,
  firstAppOpenedAt,
  flag,
  experiment,
  persistedEnrollment = null,
  now = new Date(),
}: {
  deviceId?: string | null;
  firstAppOpenedAt?: number | string | null;
  flag?: FreeRewardOfferStage2Flag | null;
  experiment?: FreeRewardOfferStage2Experiment | null;
  persistedEnrollment?: unknown;
  now?: Date;
}): FreeRewardOfferStage2Resolution {
  const off = (enrollment: FreeRewardOfferStage2Enrollment | null = normalizeEnrollment(persistedEnrollment)) => ({
    arm: "off" as const,
    cohort: "stage2_off" as const,
    stageEnabled: false,
    enrollment,
  });
  if (!flag?.enabled || flag.killSwitch === true || !experiment?.enabled) return off();

  const rolloutPct = Number(experiment.rolloutPct);
  const salt = String(experiment.salt || "").trim();
  const eligibleAfter = validTimestamp(experiment.eligibleAfter);
  const normalizedFirstOpen = validTimestamp(firstAppOpenedAt);
  const normalizedNow = validTimestamp(now.getTime());
  if (
    !Number.isInteger(rolloutPct) ||
    rolloutPct < 0 ||
    rolloutPct > 100 ||
    !salt ||
    !eligibleAfter ||
    !normalizedNow
  ) {
    return off();
  }

  const stored = normalizeEnrollment(persistedEnrollment);
  if (stored && stored.salt !== salt) return off(stored);

  let enrollment = stored;
  if (!enrollment) {
    const normalizedDeviceId = String(deviceId || "").trim();
    if (!normalizedDeviceId || !normalizedFirstOpen) return off();
    enrollment = {
      version: 1,
      experiment: FREE_REWARD_OFFER_STAGE2_EXPERIMENT,
      salt,
      bucket: getExperimentBucket(FREE_REWARD_OFFER_STAGE2_EXPERIMENT, normalizedDeviceId, salt),
      eligible: normalizedFirstOpen >= eligibleAfter,
      firstAppOpenedAt: normalizedFirstOpen,
      enrolledAt: normalizedNow,
    };
  }

  if (!enrollment.eligible) {
    return { arm: "control", cohort: "stage2_legacy", stageEnabled: false, enrollment };
  }
  const stageEnabled = enrollment.bucket < rolloutPct;
  return {
    arm: stageEnabled ? "treatment" : "control",
    cohort: stageEnabled ? "stage2_treatment" : "stage2_control",
    stageEnabled,
    enrollment,
  };
}
