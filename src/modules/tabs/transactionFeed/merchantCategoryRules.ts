import { db } from "../../utils.js";
import { getCategoryLabel, getNormalizedCategoryKey } from "./helpers";
import type { TransactionRecord } from "./types";

export const MERCHANT_CATEGORY_RULES_KEY = "merchant-category-rules";
export const MERCHANT_CATEGORY_RULES_UPDATED_EVENT = "merchant-category-rules:updated";

export type MerchantCategoryRuleMatchMode = "contains" | "exact";
export type MerchantCategoryRulePurpose = "category" | "potential_exclusion";

interface MerchantRuleBase {
  id: string;
  pattern: string;
  matchMode: MerchantCategoryRuleMatchMode;
  label: string;
  createdAt: string;
  updatedAt: string;
}

export interface CategoryMerchantRule extends MerchantRuleBase {
  purpose?: "category";
  category: string;
  _categoryUserSet: true;
}

export interface PotentialExclusionMerchantRule extends MerchantRuleBase {
  purpose: "potential_exclusion";
  category?: never;
  _potentialUserExcluded: true;
}

export type MerchantCategoryRule = CategoryMerchantRule | PotentialExclusionMerchantRule;

interface RuleStore {
  get: (key: string) => Promise<unknown>;
  set: (key: string, value: unknown) => unknown;
}

function normalizeRuleText(value: unknown) {
  return String(value || "")
    .toLowerCase()
    .replace(/[_-]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function getTransactionDescriptorParts(transaction: TransactionRecord) {
  return [
    transaction.merchantName,
    transaction.merchantBrand,
    transaction.description,
    transaction.name,
  ]
    .map(normalizeRuleText)
    .filter(Boolean);
}

function getDefaultRulePattern(transaction: TransactionRecord) {
  return (
    normalizeRuleText(transaction.merchantName) ||
    normalizeRuleText(transaction.merchantBrand) ||
    normalizeRuleText(transaction.description) ||
    normalizeRuleText(transaction.name)
  );
}

function getRulePurpose(candidate: Partial<MerchantCategoryRule>) {
  return candidate.purpose === "potential_exclusion" || ("_potentialUserExcluded" in candidate && candidate._potentialUserExcluded)
    ? "potential_exclusion"
    : "category";
}

function normalizeRule(rule: unknown): MerchantCategoryRule | null {
  if (!rule || typeof rule !== "object") return null;
  const candidate = rule as Partial<MerchantCategoryRule>;
  const pattern = normalizeRuleText(candidate.pattern);
  if (!pattern) return null;
  const purpose = getRulePurpose(candidate);
  const matchMode: MerchantCategoryRuleMatchMode = candidate.matchMode === "exact" ? "exact" : "contains";
  const now = new Date().toISOString();
  const base = {
    id: String(candidate.id || `rule-${Date.now()}-${Math.random().toString(36).slice(2)}`),
    pattern,
    matchMode,
    label: String(candidate.label || pattern).trim() || pattern,
    createdAt: String(candidate.createdAt || now),
    updatedAt: String(candidate.updatedAt || candidate.createdAt || now),
  };
  if (purpose === "potential_exclusion") {
    return {
      ...base,
      purpose: "potential_exclusion",
      label: base.label,
      _potentialUserExcluded: true,
    };
  }

  const category = getNormalizedCategoryKey(candidate.category, "");
  if (!category) return null;
  return {
    ...base,
    category,
    label: String(candidate.label || getCategoryLabel(category)).trim() || getCategoryLabel(category),
    purpose: "category",
    _categoryUserSet: true,
  };
}

export function normalizeMerchantCategoryRules(value: unknown): MerchantCategoryRule[] {
  if (!Array.isArray(value)) return [];
  const byId = new Map<string, MerchantCategoryRule>();
  for (const item of value) {
    const rule = normalizeRule(item);
    if (rule) byId.set(rule.id, rule);
  }
  return [...byId.values()];
}

export function isPotentialExclusionRule(rule: MerchantCategoryRule | null | undefined): rule is PotentialExclusionMerchantRule {
  return Boolean(rule?.purpose === "potential_exclusion" || (rule && "_potentialUserExcluded" in rule && rule._potentialUserExcluded));
}

function findMatchingMerchantRule<T extends MerchantCategoryRule>(
  transaction: TransactionRecord,
  rules: T[] = []
): T | null {
  if (!rules.length) return null;
  const parts = getTransactionDescriptorParts(transaction);
  if (!parts.length) return null;
  const joined = parts.join(" ");

  return rules
    .filter((rule) => {
      const pattern = normalizeRuleText(rule.pattern);
      if (!pattern) return false;
      if (rule.matchMode === "exact") return parts.some((part) => part === pattern);
      return joined.includes(pattern);
    })
    .sort((left, right) => {
      if (left.matchMode !== right.matchMode) return left.matchMode === "exact" ? -1 : 1;
      if (right.pattern.length !== left.pattern.length) return right.pattern.length - left.pattern.length;
      return String(right.updatedAt).localeCompare(String(left.updatedAt));
    })[0] || null;
}

export function findMatchingMerchantCategoryRule(
  transaction: TransactionRecord,
  rules: MerchantCategoryRule[] = []
): CategoryMerchantRule | null {
  return findMatchingMerchantRule(transaction, rules.filter((rule): rule is CategoryMerchantRule => !isPotentialExclusionRule(rule)));
}

export function findMatchingMerchantPotentialExclusionRule(
  transaction: TransactionRecord,
  rules: MerchantCategoryRule[] = []
): PotentialExclusionMerchantRule | null {
  return findMatchingMerchantRule(transaction, rules.filter(isPotentialExclusionRule));
}

export function isPotentialExcludedByMerchantRule(
  transaction: TransactionRecord,
  rules: MerchantCategoryRule[] = []
) {
  return Boolean(findMatchingMerchantPotentialExclusionRule(transaction, rules));
}

export function applyMerchantCategoryRules(
  transactions: TransactionRecord[] = [],
  rules: MerchantCategoryRule[] = []
): TransactionRecord[] {
  if (!transactions.length || !rules.length) return transactions;
  return transactions.map((transaction) => {
    if (transaction._categoryUserSet && !transaction.categoryRuleId) return transaction;
    const rule = findMatchingMerchantCategoryRule(transaction, rules);
    if (!rule) return transaction;
    if (transaction.category === rule.category && transaction._categoryUserSet && transaction.categoryRuleId === rule.id) {
      return transaction;
    }
    return {
      ...transaction,
      originalCategory: transaction.originalCategory || transaction.category || null,
      category: rule.category,
      categoryRuleId: rule.id,
      _categoryUserSet: true,
    };
  });
}

export function buildMerchantCategoryRuleFromTransaction(
  transaction: TransactionRecord,
  category: string,
  matchMode: MerchantCategoryRuleMatchMode = "contains",
  now = new Date().toISOString()
): MerchantCategoryRule | null {
  const pattern = getDefaultRulePattern(transaction);
  const normalizedCategory = getNormalizedCategoryKey(category, "");
  if (!pattern || !normalizedCategory) return null;
  return {
    id: `mcr-${now.replace(/[^0-9a-z]/gi, "")}-${pattern.replace(/[^0-9a-z]+/gi, "-").slice(0, 40)}`,
    pattern,
    matchMode,
    category: normalizedCategory,
    label: getCategoryLabel(normalizedCategory),
    createdAt: now,
    updatedAt: now,
    _categoryUserSet: true,
  };
}

export function buildMerchantPotentialExclusionRule({
  merchantName,
  pattern,
  label,
  matchMode = "contains",
  now = new Date().toISOString(),
}: {
  merchantName?: string | null | undefined;
  pattern?: string | null | undefined;
  label?: string | null | undefined;
  matchMode?: MerchantCategoryRuleMatchMode | undefined;
  now?: string | undefined;
}): MerchantCategoryRule | null {
  const normalizedPattern = normalizeRuleText(pattern || merchantName || label);
  if (!normalizedPattern) return null;
  const displayLabel = String(label || merchantName || pattern || normalizedPattern).trim() || normalizedPattern;
  return {
    id: `mcrx-${now.replace(/[^0-9a-z]/gi, "")}-${normalizedPattern.replace(/[^0-9a-z]+/gi, "-").slice(0, 40)}`,
    pattern: normalizedPattern,
    matchMode,
    label: displayLabel,
    createdAt: now,
    updatedAt: now,
    purpose: "potential_exclusion",
    _potentialUserExcluded: true,
  };
}

export async function loadMerchantCategoryRules(store: RuleStore = db) {
  try {
    return normalizeMerchantCategoryRules(await store.get(MERCHANT_CATEGORY_RULES_KEY));
  } catch {
    return [];
  }
}

function emitMerchantCategoryRulesUpdated() {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new CustomEvent(MERCHANT_CATEGORY_RULES_UPDATED_EVENT));
}

export async function saveMerchantCategoryRule(rule: MerchantCategoryRule, store: RuleStore = db) {
  const rules = await loadMerchantCategoryRules(store);
  const existingIndex = rules.findIndex((item) => item.id === rule.id);
  const next = [...rules];
  if (existingIndex >= 0) next[existingIndex] = rule;
  else next.unshift(rule);
  await store.set(MERCHANT_CATEGORY_RULES_KEY, next);
  emitMerchantCategoryRulesUpdated();
  return next;
}

export async function deleteMerchantCategoryRule(ruleId: string, store: RuleStore = db) {
  const rules = await loadMerchantCategoryRules(store);
  const next = rules.filter((rule) => rule.id !== ruleId);
  await store.set(MERCHANT_CATEGORY_RULES_KEY, next);
  emitMerchantCategoryRulesUpdated();
  return next;
}
