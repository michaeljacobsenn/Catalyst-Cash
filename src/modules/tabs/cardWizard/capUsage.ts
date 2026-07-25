import { calculateCappedRewardYield } from "../../rewardCapUsage.js";

export type CappedRewardInfo = {
  cap: number | null;
  multiplier: number;
  base: number;
  cpp: number;
};

export type TrackedRewardCapResult = {
  effectiveYield: number;
  currentMultiplier: number;
  isCappedOut: boolean;
  availableCap: number | null;
  spendAtHighRate: number;
  spendAtBaseRate: number;
};

export function applyTrackedRewardCap(
  rewardInfo: CappedRewardInfo,
  used: number,
  spend: number
): TrackedRewardCapResult {
  return calculateCappedRewardYield({
    cap: rewardInfo.cap,
    used,
    spend,
    multiplier: rewardInfo.multiplier,
    baseMultiplier: rewardInfo.base,
    cpp: rewardInfo.cpp,
  });
}
