import { db } from "../../utils.js";
import { getCategoryLabel, getNormalizedCategoryKey } from "./helpers";
import type { TransactionRecord } from "./types";

export const MERCHANT_CATEGORY_RULES_KEY = "merchant-category-rules";

export type MerchantCategoryRuleMatchMode = "contains" | "exact";

export interface MerchantCategoryRule {
  id: string;
  pattern: string;
  matchMode: MerchantCategoryRuleMatchMode;
  category: string;
  label: string;
  createdAt: string;
  updatedAt: string;
  _categoryUserSet: true;
}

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

function normalizeRule(rule: unknown): MerchantCategoryRule | null {
  if (!rule || typeof rule !== "object") return null;
  const candidate = rule as Partial<MerchantCategoryRule>;
  const pattern = normalizeRuleText(candidate.pattern);
  if (!pattern) return null;
  const category = getNormalizedCategoryKey(candidate.category, "");
  if (!category) return null;
  const matchMode = candidate.matchMode === "exact" ? "exact" : "contains";
  const now = new Date().toISOString();
  return {
    id: String(candidate.id || `rule-${Date.now()}-${Math.random().toString(36).slice(2)}`),
    pattern,
    matchMode,
    category,
    label: String(candidate.label || getCategoryLabel(category)).trim() || getCategoryLabel(category),
    createdAt: String(candidate.createdAt || now),
    updatedAt: String(candidate.updatedAt || candidate.createdAt || now),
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

export function findMatchingMerchantCategoryRule(
  transaction: TransactionRecord,
  rules: MerchantCategoryRule[] = []
): MerchantCategoryRule | null {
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

export function applyMerchantCategoryRules(
  transactions: TransactionRecord[] = [],
  rules: MerchantCategoryRule[] = []
): TransactionRecord[] {
  if (!transactions.length || !rules.length) return transactions;
  return transactions.map((transaction) => {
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

export async function loadMerchantCategoryRules(store: RuleStore = db) {
  try {
    return normalizeMerchantCategoryRules(await store.get(MERCHANT_CATEGORY_RULES_KEY));
  } catch {
    return [];
  }
}

export async function saveMerchantCategoryRule(rule: MerchantCategoryRule, store: RuleStore = db) {
  const rules = await loadMerchantCategoryRules(store);
  const existingIndex = rules.findIndex((item) => item.id === rule.id);
  const next = [...rules];
  if (existingIndex >= 0) next[existingIndex] = rule;
  else next.unshift(rule);
  await store.set(MERCHANT_CATEGORY_RULES_KEY, next);
  return next;
}

export async function deleteMerchantCategoryRule(ruleId: string, store: RuleStore = db) {
  const rules = await loadMerchantCategoryRules(store);
  const next = rules.filter((rule) => rule.id !== ruleId);
  await store.set(MERCHANT_CATEGORY_RULES_KEY, next);
  return next;
}
