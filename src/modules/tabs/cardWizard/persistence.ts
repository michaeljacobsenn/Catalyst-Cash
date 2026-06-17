import { db } from "../../utils.js";

export const HISTORY_KEY = "cw-search-history";
export const USED_CAPS_KEY = "cw-used-caps";

export interface MerchantOption {
  id?: string | number;
  name: string;
  category: string;
  color?: string | null;
}

export type UsedCaps = Record<string, number | "">;

interface CardWizardStore {
  get: (key: string) => Promise<unknown>;
  set: (key: string, value: unknown) => unknown;
}

export let searchHistory: MerchantOption[] = [];

export async function loadSearchHistory(store: CardWizardStore = db) {
  try {
    const val = await store.get(HISTORY_KEY);
    searchHistory = Array.isArray(val) ? val as MerchantOption[] : [];
  } catch {
    searchHistory = [];
  }
  return searchHistory;
}

export function addToHistory(merchant: MerchantOption, store: CardWizardStore = db) {
  if (!merchant || !merchant.name) return;
  searchHistory = [merchant, ...searchHistory.filter((item) => item.name !== merchant.name)].slice(0, 5);
  store.set(HISTORY_KEY, searchHistory);
}

export function removeFromHistory(merchant: MerchantOption, store: CardWizardStore = db) {
  searchHistory = searchHistory.filter((item) => item.name !== merchant.name || item.category !== merchant.category);
  store.set(HISTORY_KEY, searchHistory);
}

export function clearSearchHistory(store: CardWizardStore = db) {
  searchHistory = [];
  store.set(HISTORY_KEY, searchHistory);
}

export async function loadUsedCaps(store: CardWizardStore = db): Promise<UsedCaps> {
  try {
    const val = await store.get(USED_CAPS_KEY);
    return val && typeof val === "object" ? val as UsedCaps : {};
  } catch {
    return {};
  }
}

export function saveUsedCaps(caps: UsedCaps, store: CardWizardStore = db) {
  return store.set(USED_CAPS_KEY, caps);
}

void loadSearchHistory();
