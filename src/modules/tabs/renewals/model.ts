import type { Renewal } from "../../../types/index.js";

import { normalizeMerchantName } from "../../../../shared/merchantIdentity.js";
import { localIsoDate } from "../../dateHelpers.js";
import { getRenewalEffectiveAmount, normalizeRenewalIntervalAmount, normalizeRenewalIntervalUnit, toGroupedRenewalItem } from "./helpers";

export interface RenewalDraftState {
  name: string;
  amount: string;
  interval: number;
  intervalUnit: string;
  source: string;
  chargedTo: string;
  chargedToId: string;
  chargedToType: string;
  nextDue: string;
  category: string;
  startedAt: string;
  introPrice: string;
  introEndsAt: string;
  introCycles: string;
  freeTrial: boolean;
}

export interface GroupedRenewalItem extends Renewal {
  originalIndex?: number;
  isExpired?: boolean;
}

export interface RenewalStackGroup {
  id: string;
  parentMerchant: string;
  parentName: string;
  parentType?: "billing" | "custom";
  parentColor?: string | undefined;
  parentIcon?: string | undefined;
  createdAt?: string | undefined;
  /** Monthly-normalized run rate for active children. */
  total: number;
  childCount: number;
  children: GroupedRenewalItem[];
  flags: string[];
}

export interface GroupedCategory {
  id: string;
  label: string;
  color: string;
  items: GroupedRenewalItem[];
}

export interface RenewalCategoryMeta {
  label: string;
  color: string;
}

export type RenewalCategoryMetaMap = Record<string, RenewalCategoryMeta>;
export type SortMode = "type" | "date" | "amount" | "name";

export const RENEWAL_CATEGORY_OPTIONS = [
  { id: "housing", label: "Housing & Utilities" },
  { id: "subs", label: "Subscriptions" },
  { id: "insurance", label: "Insurance" },
  { id: "transport", label: "Transportation" },
  { id: "essentials", label: "Groceries & Essentials" },
  { id: "medical", label: "Medical & Health" },
  { id: "sinking", label: "Sinking Funds" },
  { id: "onetime", label: "One-Time Expenses" },
] as const;

export const RENEWAL_SORT_LABELS: Record<SortMode, string> = {
  type: "Sort: Type",
  date: "Next Due",
  amount: "Sort: Amt",
  name: "Sort: A-Z",
};

const LEGACY_CATEGORY_MAP: Record<string, string> = {
  ss: "subs",
  fixed: "housing",
  monthly: "housing",
  utilities: "housing",
  utility: "housing",
  health: "medical",
  healthcare: "medical",
  cadence: "subs",
  periodic: "subs",
};

const RENEWAL_CATEGORY_ORDER = [
  "housing",
  "fixed",
  "monthly",
  "medical",
  "essentials",
  "insurance",
  "transport",
  "subs",
  "ss",
  "cadence",
  "periodic",
  "sinking",
  "onetime",
  "af",
  "inactive",
] as const;

function todayIsoDate() {
  return localIsoDate();
}

function intervalToMonths(interval?: number, unit?: string) {
  const safeInterval = normalizeRenewalIntervalAmount(interval, unit);
  const normalizedUnit = normalizeRenewalIntervalUnit(unit);
  if (normalizedUnit === "days") return safeInterval / 30.436875; // 365.2425 / 12
  if (normalizedUnit === "weeks") return safeInterval / (52.1775 / 12); // calendar-exact, matches fire.js
  if (normalizedUnit === "years") return safeInterval * 12;
  if (normalizedUnit === "one-time") return 999;
  return safeInterval;
}

function compareGroupedRenewalItems(left: GroupedRenewalItem, right: GroupedRenewalItem) {
  const leftFrequency = intervalToMonths(left.interval, left.intervalUnit);
  const rightFrequency = intervalToMonths(right.interval, right.intervalUnit);
  if (leftFrequency !== rightFrequency) return leftFrequency - rightFrequency;

  const leftDue = left.nextDue || "9999";
  const rightDue = right.nextDue || "9999";
  if (leftDue !== rightDue) return leftDue.localeCompare(rightDue);

  return (right.amount || 0) - (left.amount || 0);
}

export function createEmptyRenewalFormState(): RenewalDraftState {
  return {
    name: "",
    amount: "",
    interval: 1,
    intervalUnit: "months",
    source: "",
    chargedTo: "",
    chargedToId: "",
    chargedToType: "",
    category: "",
    nextDue: "",
    startedAt: "",
    introPrice: "",
    introEndsAt: "",
    introCycles: "",
    freeTrial: false,
  };
}

export function isInactiveRenewal(item: Pick<Renewal, "isCancelled" | "isExpired" | "archivedAt" | "interval" | "status">) {
  const interval = Number(item.interval);
  return Boolean(item.isCancelled || item.isExpired || item.archivedAt || item.status === "paused" || (Number.isFinite(interval) && interval <= 0));
}

export function isSkippedRenewal(item: Pick<Renewal, "status">) {
  return item.status === "skipped";
}

function stackParentForRenewal(item: Renewal) {
  if (item.customStackId) return item.customStackId;
  const manualParent = normalizeMergeText(item.stackParentMerchant || item.stackParentName);
  if (manualParent) return normalizeMerchantName(manualParent);
  return "";
}

function stackGroupInfoForRenewal(item: Renewal, parentMerchant: string) {
  if (item.customStackId) {
    return {
      id: item.customStackId,
      parentMerchant: item.customStackId,
      parentName: item.customStackName || displayStackParentName(parentMerchant),
      parentType: "custom" as const,
      parentColor: item.customStackColor,
      parentIcon: item.customStackIcon,
      createdAt: item.customStackCreatedAt,
    };
  }
  return {
    id: `stack-${parentMerchant.replace(/[^a-z0-9]+/g, "-")}`,
    parentMerchant,
    parentName: displayStackParentName(parentMerchant),
    parentType: "billing" as const,
  };
}

function displayStackParentName(parentMerchant: string) {
  if (parentMerchant === "apple") return "Apple";
  if (parentMerchant === "amazon") return "Amazon";
  if (parentMerchant === "google") return "Google";
  if (parentMerchant === "microsoft") return "Microsoft";
  return parentMerchant.replace(/\b\w/g, (char) => char.toUpperCase());
}

function normalizeMergeText(value?: string) {
  return String(value || "").trim().toLowerCase().replace(/\s+/g, " ");
}

function renewalFingerprint(item: Pick<Renewal, "name" | "amount" | "nextDue" | "interval" | "intervalUnit" | "chargedToId" | "chargedTo" | "isCardAF">) {
  return [
    normalizeMergeText(item.name),
    Number(item.amount || 0).toFixed(2),
    item.nextDue || "",
    String(normalizeRenewalIntervalAmount(item.interval, item.intervalUnit)),
    normalizeRenewalIntervalUnit(item.intervalUnit),
    normalizeMergeText(item.chargedToId || item.chargedTo),
    item.isCardAF ? "card-af" : "manual",
  ].join("|");
}

function isSameAnnualFeeSource(item: GroupedRenewalItem, annualFee: Renewal) {
  if (item.linkedCardId && annualFee.linkedCardId) return item.linkedCardId === annualFee.linkedCardId;
  if (item.linkedCardAF && annualFee.cardName) return normalizeMergeText(item.linkedCardAF) === normalizeMergeText(annualFee.cardName);
  if (!item.isCardAF && !item.isAnnualFee) return false;
  return renewalFingerprint(item) === renewalFingerprint({ ...annualFee, isCardAF: true });
}

export function buildGroupedRenewalItems(
  renewals: Renewal[] = [],
  cardAnnualFees: Renewal[] = [],
  now = todayIsoDate()
): GroupedRenewalItem[] {
  const items = renewals.map((renewal, index) => toGroupedRenewalItem(renewal, index, now));

  for (const annualFee of cardAnnualFees) {
    const exists = items.some((item) => isSameAnnualFeeSource(item, annualFee));

    if (!exists) {
      items.push(toGroupedRenewalItem(annualFee, undefined, now));
    }
  }

  return items;
}

export function buildRenewalGroups(
  items: GroupedRenewalItem[] = [],
  {
    sortBy = "type",
    showInactive = false,
    categoryMeta,
  }: {
    sortBy?: SortMode;
    showInactive?: boolean;
    categoryMeta: RenewalCategoryMetaMap;
  }
): GroupedCategory[] {
  const visibleItems = showInactive ? items : items.filter((item) => !isInactiveRenewal(item));
  if (!visibleItems.length) return [];
  const fallbackMeta = categoryMeta.subs || { label: "Subscriptions", color: "" };
  const buildGroup = (id: string, meta?: RenewalCategoryMeta): GroupedCategory => ({
    id,
    label: meta?.label || fallbackMeta.label,
    color: meta?.color || fallbackMeta.color,
    items: [],
  });

  if (sortBy !== "type") {
    const sortItems = (itemsToSort: GroupedRenewalItem[]) => {
      const flat = [...itemsToSort];
      if (sortBy === "name") flat.sort((left, right) => (left.name || "").localeCompare(right.name || ""));
      else if (sortBy === "date") flat.sort((left, right) => (left.nextDue || "9999").localeCompare(right.nextDue || "9999"));
      else if (sortBy === "amount") flat.sort((left, right) => (right.amount || 0) - (left.amount || 0));
      return flat;
    };

    const activeItems = sortItems(visibleItems.filter((item) => !isInactiveRenewal(item)));
    const inactiveItems = showInactive ? sortItems(visibleItems.filter((item) => isInactiveRenewal(item))) : [];
    const groups: GroupedCategory[] = [];
    if (activeItems.length) {
      groups.push({
        id: "sorted",
        label: "Active Renewals",
        color: categoryMeta.subs?.color || "",
        items: activeItems,
      });
    }
    if (inactiveItems.length) {
      groups.push({
        id: "inactive",
        label: categoryMeta.inactive?.label || "Inactive & History",
        color: categoryMeta.inactive?.color || fallbackMeta.color,
        items: inactiveItems,
      });
    }
    return groups;
  }

  const categories: Record<string, GroupedCategory> = {};

  for (const item of visibleItems) {
    if (isInactiveRenewal(item)) {
      if (!categories.inactive) {
        categories.inactive = buildGroup("inactive", categoryMeta.inactive);
      }
      categories.inactive.items.push(item);
      continue;
    }

    const rawCategory = item.isCardAF ? "af" : item.category || "subs";
    const categoryId = LEGACY_CATEGORY_MAP[rawCategory] || rawCategory;

    if (!categories[categoryId]) {
      categories[categoryId] = buildGroup(categoryId, categoryMeta[categoryId]);
    }

    categories[categoryId].items.push(item);
  }

  for (const category of Object.values(categories)) {
    category.items.sort(compareGroupedRenewalItems);
  }

  return RENEWAL_CATEGORY_ORDER.flatMap((categoryId) => {
    const category = categories[categoryId];
    return category ? [category] : [];
  });
}

export function calculateMonthlyRenewalTotal(items: GroupedRenewalItem[] = []) {
  let total = 0;
  const today = todayIsoDate();

  for (const item of items) {
    if (isInactiveRenewal(item) || isSkippedRenewal(item)) continue;

    const interval = normalizeRenewalIntervalAmount(item.interval, item.intervalUnit);
    const unit = normalizeRenewalIntervalUnit(item.intervalUnit);
    const amount = getRenewalEffectiveAmount(item, item.nextDue || today);

    if (unit === "days") total += (amount / interval) * 30.436875;
    else if (unit === "weeks") total += (amount / interval) * (52.1775 / 12);
    else if (unit === "months") total += amount / interval;
    else if (unit === "years") total += amount / (interval * 12);
  }

  return total;
}

export function countInactiveRenewalItems(items: GroupedRenewalItem[] = []) {
  return items.filter((item) => isInactiveRenewal(item)).length;
}

export function countActiveRenewalItems(items: GroupedRenewalItem[] = []) {
  return items.filter((item) => !isInactiveRenewal(item) && !isSkippedRenewal(item)).length;
}

function compareStackChildren(left: GroupedRenewalItem, right: GroupedRenewalItem, sortBy: SortMode) {
  if (sortBy === "name") return (left.name || "").localeCompare(right.name || "");
  if (sortBy === "date") return (left.nextDue || "9999").localeCompare(right.nextDue || "9999");
  if (sortBy === "amount") return (right.amount || 0) - (left.amount || 0);
  return compareGroupedRenewalItems(left, right);
}

export function buildRenewalStackGroups(items: GroupedRenewalItem[] = [], sortBy: SortMode = "type"): RenewalStackGroup[] {
  const groups = new Map<string, RenewalStackGroup>();
  for (const item of items) {
    if (isInactiveRenewal(item)) continue;
    const parentMerchant = stackParentForRenewal(item);
    if (!parentMerchant) continue;
    const groupInfo = stackGroupInfoForRenewal(item, parentMerchant);
    const group: RenewalStackGroup = groups.get(parentMerchant) || {
      ...groupInfo,
      total: 0,
      childCount: 0,
      children: [],
      flags: [],
    };
    group.children.push(item);
    group.childCount += 1;
    if (item.stackReviewRequired || item.stackChildStatus === "unidentified") group.flags.push("review");
    if (item.status === "skipped") group.flags.push("skipped");
    groups.set(parentMerchant, group);
  }
  return [...groups.values()]
    .filter((group) => group.childCount > 0)
    .map((group) => ({
      ...group,
      total: Math.round(calculateMonthlyRenewalTotal(group.children) * 100) / 100,
      children: [...group.children].sort((left, right) => compareStackChildren(left, right, sortBy)),
      flags: [...new Set(group.flags)],
    }))
    .sort((left, right) => right.total - left.total);
}

export function assignRenewalToStack(renewal: Renewal, parentMerchant: string): Renewal {
  const normalized = normalizeMerchantName(parentMerchant);
  return {
    ...renewal,
    stackParentId: `stack-${normalized.replace(/[^a-z0-9]+/g, "-")}`,
    stackParentMerchant: normalized,
    stackParentName: displayStackParentName(normalized),
    stackChildStatus: renewal.stackChildStatus || "identified",
  };
}

export function assignRenewalToCustomStack(
  renewal: Renewal,
  stack: { id: string; name: string; createdAt?: string | undefined; icon?: string | undefined; color?: string | undefined }
): Renewal {
  const next: Renewal = {
    ...renewal,
    stackParentId: stack.id,
    stackParentMerchant: stack.id,
    stackParentName: stack.name,
    customStackId: stack.id,
    customStackName: stack.name,
    customStackCreatedAt: stack.createdAt || new Date().toISOString(),
    customStackIcon: stack.icon || "stack",
    stackChildStatus: renewal.stackChildStatus || "identified",
  };
  if (stack.color) next.customStackColor = stack.color;
  return next;
}

export function ungroupRenewalFromStack(renewal: Renewal): Renewal {
  const next = { ...renewal };
  delete next.stackParentId;
  delete next.stackParentMerchant;
  delete next.stackParentName;
  delete next.customStackId;
  delete next.customStackName;
  delete next.customStackCreatedAt;
  delete next.customStackIcon;
  delete next.customStackColor;
  delete next.stackChildStatus;
  delete next.stackReviewRequired;
  return next;
}
