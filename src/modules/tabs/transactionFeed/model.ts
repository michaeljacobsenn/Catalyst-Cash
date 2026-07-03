export const INITIAL_TRANSACTION_VISIBLE_COUNT = 50;

export const TRANSACTION_FEED_TIMEFRAME_MONTHS = {
  all: null,
  "12m": 12,
  "6m": 6,
  "3m": 3,
  "1m": 1,
  custom: null,
} as const;

export type TransactionFeedTimeframeKey = keyof typeof TRANSACTION_FEED_TIMEFRAME_MONTHS;
export type LedgerReviewFilter = "reward-misses";

export interface TransactionFeedFilterState {
  searchQuery: string;
  activeCategory: string | null;
  activeAccount: string | null;
  timeframe: TransactionFeedTimeframeKey;
  customDateFrom: string;
  customDateTo: string;
  visibleCount: number;
}

export type TransactionFeedFilterAction =
  | { type: "setSearchQuery"; value: string }
  | { type: "setActiveCategory"; value: string | null }
  | { type: "setActiveAccount"; value: string | null }
  | { type: "setTimeframe"; value: TransactionFeedTimeframeKey }
  | { type: "setCustomDateFrom"; value: string }
  | { type: "setCustomDateTo"; value: string }
  | { type: "showMore"; increment: number; max?: number }
  | { type: "resetFilters" }
  | { type: "ensureTimeframe"; allowed: readonly TransactionFeedTimeframeKey[] }
  | { type: "clampCustomDates"; min: string; max: string };

export function createTransactionFeedFilterState(
  overrides: Partial<TransactionFeedFilterState> = {}
): TransactionFeedFilterState {
  return {
    searchQuery: "",
    activeCategory: null,
    activeAccount: null,
    timeframe: "all",
    customDateFrom: "",
    customDateTo: "",
    visibleCount: INITIAL_TRANSACTION_VISIBLE_COUNT,
    ...overrides,
  };
}

function clampDateKey(value: string, min: string, max: string) {
  if (!value) return "";
  if (min && value < min) return min;
  if (max && value > max) return max;
  return value;
}

export function transactionFeedFilterReducer(
  state: TransactionFeedFilterState,
  action: TransactionFeedFilterAction
): TransactionFeedFilterState {
  switch (action.type) {
    case "setSearchQuery":
      return state.searchQuery === action.value ? state : { ...state, searchQuery: action.value };
    case "setActiveCategory":
      return state.activeCategory === action.value ? state : { ...state, activeCategory: action.value };
    case "setActiveAccount":
      return state.activeAccount === action.value ? state : { ...state, activeAccount: action.value };
    case "setTimeframe":
      return state.timeframe === action.value ? state : { ...state, timeframe: action.value };
    case "setCustomDateFrom":
      return state.customDateFrom === action.value ? state : { ...state, customDateFrom: action.value };
    case "setCustomDateTo":
      return state.customDateTo === action.value ? state : { ...state, customDateTo: action.value };
    case "showMore": {
      const increment = Math.max(0, Math.floor(action.increment));
      const nextCount = state.visibleCount + increment;
      const visibleCount = Number.isFinite(action.max) ? Math.min(nextCount, Number(action.max)) : nextCount;
      return visibleCount === state.visibleCount ? state : { ...state, visibleCount };
    }
    case "resetFilters":
      return {
        ...state,
        searchQuery: "",
        activeCategory: null,
        activeAccount: null,
        timeframe: "all",
        customDateFrom: "",
        customDateTo: "",
      };
    case "ensureTimeframe":
      return action.allowed.includes(state.timeframe) ? state : { ...state, timeframe: "all" };
    case "clampCustomDates": {
      if (state.timeframe !== "custom" || !action.min || !action.max) return state;
      const customDateFrom = clampDateKey(state.customDateFrom, action.min, action.max);
      const customDateTo = clampDateKey(state.customDateTo, action.min, action.max);
      if (customDateFrom === state.customDateFrom && customDateTo === state.customDateTo) return state;
      return { ...state, customDateFrom, customDateTo };
    }
    default:
      return state;
  }
}

export function getTransactionFeedActiveDateRange(state: TransactionFeedFilterState, now = new Date()) {
  if (state.timeframe === "custom") {
    return {
      dateFrom: state.customDateFrom || null,
      dateTo: state.customDateTo || null,
    };
  }
  const months = TRANSACTION_FEED_TIMEFRAME_MONTHS[state.timeframe];
  if (!months) return { dateFrom: null, dateTo: null };
  const to = new Date(now);
  const from = new Date(to);
  from.setMonth(from.getMonth() - months);
  return {
    dateFrom: from.toISOString().slice(0, 10),
    dateTo: to.toISOString().slice(0, 10),
  };
}

export function hasTransactionFeedDateFilter(state: TransactionFeedFilterState) {
  return state.timeframe === "custom" ? Boolean(state.customDateFrom || state.customDateTo) : state.timeframe !== "all";
}

export function hasTransactionFeedFilters(state: TransactionFeedFilterState) {
  return Boolean(state.searchQuery || state.activeCategory || state.activeAccount || hasTransactionFeedDateFilter(state));
}

export function normalizeLedgerReviewFilter(value: unknown): LedgerReviewFilter | null {
  return value === "reward-misses" || value === "rewards-review" || value === "missed-rewards"
    ? "reward-misses"
    : null;
}

export function buildLedgerReviewModeState({
  filter,
  proEnabled = false,
  isDemoLedger = false,
  reviewCount = 0,
}: {
  filter?: unknown;
  proEnabled?: boolean;
  isDemoLedger?: boolean;
  reviewCount?: number;
}) {
  const normalizedFilter = normalizeLedgerReviewFilter(filter);
  const active = normalizedFilter === "reward-misses";
  const gated = active && !proEnabled && !isDemoLedger;
  const count = Math.max(0, Math.floor(Number(reviewCount) || 0));
  return {
    active,
    filter: normalizedFilter,
    gated,
    title: `Rewards decisions to review · ${count}`,
  };
}
