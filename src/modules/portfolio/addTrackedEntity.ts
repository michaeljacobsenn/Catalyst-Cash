import type { CatalystCashConfig, OtherAsset, SavingsGoal } from "../../types/index.js";

export function createTrackedEntityId(prefix: "goal" | "asset") {
  return `${prefix}_${Date.now()}`;
}

export function withStableGoalId(goal: SavingsGoal): SavingsGoal {
  return goal.id ? goal : { id: createTrackedEntityId("goal"), ...goal };
}

export function withStableAssetId(asset: OtherAsset): OtherAsset {
  return asset.id ? asset : { id: createTrackedEntityId("asset"), ...asset };
}

export function appendSavingsGoalToConfig(prev: CatalystCashConfig, goal: SavingsGoal): CatalystCashConfig {
  return {
    ...prev,
    savingsGoals: [...(prev?.savingsGoals || []), withStableGoalId(goal)],
  };
}

export function appendOtherAssetToConfig(prev: CatalystCashConfig, asset: OtherAsset): CatalystCashConfig {
  return {
    ...prev,
    otherAssets: [...(prev?.otherAssets || []), withStableAssetId(asset)],
  };
}
