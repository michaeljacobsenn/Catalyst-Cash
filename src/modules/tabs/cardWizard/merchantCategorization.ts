import { inferMerchantIdentity } from "../../../../shared/merchantIdentity.js";
import { isMerchantIdentityRulesDecisionReady } from "../../../../shared/merchantIdentityRules.js";
import {
  MERCHANT_DATABASE,
  extractCategoryByKeywords,
  isMerchantDatabaseDecisionReady,
} from "../../merchantDatabase.js";
import { isPotentialExclusionRule, type MerchantCategoryRule } from "../transactionFeed/merchantCategoryRules";
import type { MerchantOption } from "./persistence";

const LEDGER_TO_REWARD_CATEGORY: Record<string, string> = {
  "food and drink": "dining",
  dining: "dining",
  groceries: "groceries",
  grocery: "groceries",
  "gas & auto": "gas",
  gas: "gas",
  transportation: "transit",
  transport: "transit",
  transit: "transit",
  travel: "travel",
  subscriptions: "streaming",
  subscription: "streaming",
  streaming: "streaming",
  utilities: "utilities",
  drugstores: "drugstores",
  pharmacy: "drugstores",
  "home improvement": "home_improvement",
  home_improvement: "home_improvement",
  "wholesale clubs": "wholesale_clubs",
  wholesale_clubs: "wholesale_clubs",
  shopping: "catch-all",
  entertainment: "entertainment",
  "office supply": "office_supply",
  office_supply: "office_supply",
  health: "catch-all",
  "health and wellness": "catch-all",
  insurance: "catch-all",
  housing: "catch-all",
};

function normalizeSearchText(value: unknown) {
  return String(value || "").toLowerCase().replace(/[^a-z0-9]+/g, "").trim();
}

function displayRulePattern(value: string) {
  return value.replace(/\b\w/g, character => character.toUpperCase());
}

export function mapLedgerCategoryToRewardCategory(category: string) {
  const normalized = String(category || "").toLowerCase().replace(/[_-]+/g, " ").replace(/\s+/g, " ").trim();
  return LEDGER_TO_REWARD_CATEGORY[normalized] || "catch-all";
}

export function resolveAutomaticGuidanceMerchantIdentity(
  input: Record<string, unknown> = {},
  resolvedCategory: string | null = null,
  runtimeAuthorizationSignal = isMerchantIdentityRulesDecisionReady(),
) {
  const fallbackCategory = String(resolvedCategory || "").trim() || null;
  const runtimeAuthorized = runtimeAuthorizationSignal === true
    && isMerchantIdentityRulesDecisionReady();
  if (!runtimeAuthorized) {
    return {
      merchantId: null,
      merchantName: String(input.merchantName || input.name || input.description || "").trim() || null,
      normalizedName: "",
      merchantKey: null,
      merchantBrand: null,
      merchantType: null,
      merchantMcc: null,
      rewardCategory: fallbackCategory,
      isTravelPortal: false,
      travelPortalBrand: null,
      isDirectTravelMerchant: false,
      confidence: "low",
    };
  }

  const identity = inferMerchantIdentity(input);
  return {
    ...identity,
    rewardCategory: identity.rewardCategory || fallbackCategory,
  };
}

export function buildLearnedMerchantOptions(rules: MerchantCategoryRule[] = []): MerchantOption[] {
  return rules
    .filter(rule => !isPotentialExclusionRule(rule))
    .map(rule => ({
      id: `learned:${rule.id}`,
      name: displayRulePattern(rule.pattern),
      category: mapLedgerCategoryToRewardCategory(rule.category),
      color: null,
    }));
}

export function getMerchantSuggestions(
  query: string,
  learnedMerchants: MerchantOption[] = [],
  merchantDatabase: MerchantOption[] = isMerchantDatabaseDecisionReady()
    ? MERCHANT_DATABASE as MerchantOption[]
    : [],
  limit = 5
) {
  const normalizedQuery = normalizeSearchText(query);
  if (!normalizedQuery) return [];
  const seen = new Set<string>();
  return [...learnedMerchants, ...merchantDatabase]
    .filter(merchant => {
      const key = normalizeSearchText(merchant.name);
      if (!key || seen.has(key)) return false;
      const matches = key.includes(normalizedQuery) || normalizeSearchText(merchant.category).includes(normalizedQuery);
      if (matches) seen.add(key);
      return matches;
    })
    .slice(0, limit);
}

export function resolveMerchantCategorization(
  query: string,
  learnedMerchants: MerchantOption[] = [],
  merchantDatabase: MerchantOption[] = isMerchantDatabaseDecisionReady()
    ? MERCHANT_DATABASE as MerchantOption[]
    : []
): { merchant: MerchantOption; source: "learned" | "instant" | "keyword" } | null {
  const normalizedQuery = normalizeSearchText(query);
  if (!normalizedQuery) return null;

  const learned = learnedMerchants.find(merchant => {
    const key = normalizeSearchText(merchant.name);
    return key === normalizedQuery || normalizedQuery.includes(key) || key.includes(normalizedQuery);
  });
  if (learned) return { merchant: { ...learned, name: query.trim() || learned.name }, source: "learned" };

  const bundled = merchantDatabase.find(merchant => normalizeSearchText(merchant.name) === normalizedQuery);
  if (bundled) return { merchant: bundled, source: "instant" };

  const identityCategory = inferMerchantIdentity({ merchantName: query, description: query }).rewardCategory;
  const category = identityCategory || extractCategoryByKeywords(query);
  if (!category) return null;
  return {
    merchant: { name: query.trim(), category, color: null },
    source: "keyword",
  };
}
