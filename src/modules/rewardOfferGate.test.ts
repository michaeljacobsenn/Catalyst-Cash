import { describe, expect, it } from "vitest";

import {
  countsTowardFreeOfferSlot,
  getFreeRewardOfferCollectionGateDecision,
  getFreeRewardOfferGateDecision,
  resolveFreeRewardOfferStage2Cohort,
} from "./rewardOfferGate.js";
import type { RewardOffer } from "./rewardOffers.js";

const referenceDate = new Date("2026-06-29T12:00:00.000Z");
const baseOffer = (id: string, overrides: Partial<RewardOffer> = {}): RewardOffer => ({
  id,
  merchantName: `Merchant ${id}`,
  fixedValue: 10,
  ...overrides,
});

describe("rewardOfferGate", () => {
  it("counts current and future offers but not expired or utilized offers", () => {
    expect(countsTowardFreeOfferSlot(baseOffer("current"), referenceDate)).toBe(true);
    expect(countsTowardFreeOfferSlot(baseOffer("future", { startsAt: "2026-07-15" }), referenceDate)).toBe(true);
    expect(countsTowardFreeOfferSlot(baseOffer("expired", { expiresAt: "2026-06-01" }), referenceDate)).toBe(false);
    expect(countsTowardFreeOfferSlot(baseOffer("used", { usedValue: 10, usedAt: "2026-06-29" }), referenceDate)).toBe(false);
  });

  it("allows the first Free offer and blocks an additional slot occupant", () => {
    expect(getFreeRewardOfferGateDecision({
      afterOffer: baseOffer("first"),
      allOffers: [],
      stageEnabled: true,
      referenceDate,
    }).allowed).toBe(true);

    expect(getFreeRewardOfferGateDecision({
      afterOffer: baseOffer("second"),
      allOffers: [baseOffer("first")],
      stageEnabled: true,
      referenceDate,
    })).toMatchObject({ allowed: false, blocked: true, grandfathered: false });
  });

  it("keeps grandfathered active offers editable while blocking creation and reactivation", () => {
    const existing = baseOffer("existing");
    const other = baseOffer("other");
    expect(getFreeRewardOfferGateDecision({
      beforeOffer: existing,
      afterOffer: { ...existing, fixedValue: 15 },
      allOffers: [existing, other],
      stageEnabled: true,
      referenceDate,
    })).toMatchObject({ allowed: true, grandfathered: true });

    expect(getFreeRewardOfferGateDecision({
      afterOffer: baseOffer("third"),
      allOffers: [existing, other],
      stageEnabled: true,
      referenceDate,
    })).toMatchObject({ allowed: false, grandfathered: true });

    const retired = baseOffer("retired", { usedValue: 10, usedAt: "2026-06-29" });
    expect(getFreeRewardOfferGateDecision({
      beforeOffer: retired,
      afterOffer: { ...retired, usedValue: null, usedAt: null },
      allOffers: [existing, retired],
      stageEnabled: true,
      referenceDate,
    }).blocked).toBe(true);
  });

  it("allows Pro, flag-off, retirement, and a one-for-one replacement", () => {
    const existing = baseOffer("existing");
    const second = baseOffer("second");
    expect(getFreeRewardOfferGateDecision({ afterOffer: second, allOffers: [existing], proEnabled: true, stageEnabled: true, referenceDate }).allowed).toBe(true);
    expect(getFreeRewardOfferGateDecision({ afterOffer: second, allOffers: [existing], stageEnabled: false, referenceDate }).allowed).toBe(true);
    expect(getFreeRewardOfferGateDecision({ beforeOffer: existing, afterOffer: { ...existing, expiresAt: "2026-06-01" }, allOffers: [existing], stageEnabled: true, referenceDate }).allowed).toBe(true);
    expect(getFreeRewardOfferCollectionGateDecision({
      beforeOffers: [existing],
      afterOffers: [second],
      stageEnabled: true,
      referenceDate,
    }).allowed).toBe(true);
  });

  it("blocks a multi-add collection write without deleting the existing collection", () => {
    const beforeOffers: RewardOffer[] = [];
    const afterOffers = [baseOffer("one"), baseOffer("two")];
    expect(getFreeRewardOfferCollectionGateDecision({ beforeOffers, afterOffers, stageEnabled: true, referenceDate })).toMatchObject({
      allowed: false,
      blocked: true,
    });
    expect(beforeOffers).toEqual([]);
    expect(afterOffers).toHaveLength(2);
  });

  it("keeps cohort buckets stable while rollout increases", () => {
    const baseInput = {
      deviceId: "device-stage2",
      firstAppOpenedAt: "2026-07-02T00:00:00.000Z",
      flag: { enabled: true, killSwitch: false },
      experiment: {
        enabled: true,
        rolloutPct: 25,
        salt: "stage2-salt",
        eligibleAfter: "2026-07-01T00:00:00.000Z",
      },
      now: referenceDate,
    };
    const first = resolveFreeRewardOfferStage2Cohort(baseInput);
    const ramped = resolveFreeRewardOfferStage2Cohort({
      ...baseInput,
      experiment: { ...baseInput.experiment, rolloutPct: 100 },
      persistedEnrollment: first.enrollment,
    });
    expect(ramped.enrollment?.bucket).toBe(first.enrollment?.bucket);
    expect(ramped).toMatchObject({ arm: "treatment", cohort: "stage2_treatment", stageEnabled: true });
  });

  it("keeps legacy users, disabled flags, kill switches, and malformed config ungated", () => {
    const valid = {
      deviceId: "device-stage2",
      firstAppOpenedAt: "2026-06-01T00:00:00.000Z",
      flag: { enabled: true, killSwitch: false },
      experiment: {
        enabled: true,
        rolloutPct: 100,
        salt: "stage2-salt",
        eligibleAfter: "2026-07-01T00:00:00.000Z",
      },
      now: referenceDate,
    };
    expect(resolveFreeRewardOfferStage2Cohort(valid)).toMatchObject({ arm: "control", cohort: "stage2_legacy", stageEnabled: false });
    expect(resolveFreeRewardOfferStage2Cohort({ ...valid, flag: { enabled: false } }).stageEnabled).toBe(false);
    expect(resolveFreeRewardOfferStage2Cohort({ ...valid, flag: { enabled: true, killSwitch: true } }).stageEnabled).toBe(false);
    expect(resolveFreeRewardOfferStage2Cohort({ ...valid, experiment: { ...valid.experiment, eligibleAfter: "bad-date" } }).stageEnabled).toBe(false);
    expect(resolveFreeRewardOfferStage2Cohort({ ...valid, experiment: { ...valid.experiment, rolloutPct: 101 } }).stageEnabled).toBe(false);
  });
});
