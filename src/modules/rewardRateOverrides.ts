export type RewardRateOverrides = Record<string, number>;

export const REWARD_RATE_OVERRIDE_CATEGORIES = [
  "dining",
  "groceries",
  "gas",
  "travel",
  "transit",
  "online_shopping",
  "streaming",
  "wholesale_clubs",
  "drugstores",
  "home_improvement",
  "utilities",
  "shipping",
  "catch-all",
] as const;

const CATEGORY_ALIASES: Record<string, string> = {
  online: "online_shopping",
  shopping: "online_shopping",
  online_shopping_purchases: "online_shopping",
  drug_stores: "drugstores",
  pharmacy: "drugstores",
  pharmacies: "drugstores",
  home: "home_improvement",
  home_improvement_furnishings: "home_improvement",
  wholesale: "wholesale_clubs",
  clubs: "wholesale_clubs",
  catch_all: "catch-all",
  catchall: "catch-all",
  everywhere: "catch-all",
  other: "catch-all",
};

const CATEGORY_SET = new Set<string>(REWARD_RATE_OVERRIDE_CATEGORIES);
const MAX_OVERRIDE_RATE = 20;

export function normalizeRewardOverrideCategory(value: unknown) {
  const normalized = String(value || "")
    .trim()
    .toLowerCase()
    .replace(/[\s-]+/g, "_");
  const aliased = CATEGORY_ALIASES[normalized] || normalized;
  if (CATEGORY_SET.has(aliased)) return aliased;
  if (aliased === "catch_all") return "catch-all";
  return "";
}

export function sanitizeRewardRateOverrides(value: unknown): RewardRateOverrides {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  const next: RewardRateOverrides = {};
  for (const [rawCategory, rawRate] of Object.entries(value as Record<string, unknown>)) {
    const category = normalizeRewardOverrideCategory(rawCategory);
    if (!category) continue;
    const number = typeof rawRate === "string" ? Number(rawRate.replace(/[^0-9.-]/g, "")) : Number(rawRate);
    if (!Number.isFinite(number)) continue;
    next[category] = Math.round(Math.max(0, Math.min(MAX_OVERRIDE_RATE, number)) * 100) / 100;
  }
  return next;
}

export function getRewardRateOverride(card: unknown, category: unknown) {
  if (!card || typeof card !== "object") return null;
  const overrides = sanitizeRewardRateOverrides((card as { rewardRateOverrides?: unknown }).rewardRateOverrides);
  const normalizedCategory = normalizeRewardOverrideCategory(category) || "catch-all";
  const direct = overrides[normalizedCategory];
  if (direct != null) return direct;
  return overrides["catch-all"] ?? null;
}

export function hasRewardRateOverrides(value: unknown) {
  return Object.keys(sanitizeRewardRateOverrides(value)).length > 0;
}
