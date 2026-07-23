import { useCallback, useEffect, useMemo, useReducer, useRef, useState, type TouchEvent } from "react";

import { EmptyState, EmptyStateActionButton, EmptyStateActionRail } from "../components.js";
import { buildCardSelectionGroups, getShortCardLabel } from "../cards.js";
import EmptyStateTopAnchor, { EMPTY_STATE_FLUSH_TOP_PADDING, EMPTY_STATE_STAGE_MAX_WIDTH, EmptyStateDemoAction, EmptyStateProBannerFrame } from "../components/EmptyStateTopAnchor.js";
import { T } from "../constants.js";
import { formatIsoDateMmDdYyyy } from "../dateDisplay.js";
import { usePortfolio } from "../contexts/PortfolioContext.js";
import { useNavigation } from "../contexts/NavigationContext.js";
import { useSettings } from "../contexts/SettingsContext.js";
import { buildDemoTransactions } from "../demoScenario.js";
import { haptic } from "../haptics.js";
import { isRewardReviewCardActive } from "../rewardReviewEligibility.js";
import {
  AlertCircle,
  ArrowLeft,
  Download,
  FileText,
  RefreshCw,
  Trash2,
} from "../icons";
import { log } from "../logger.js";
import { getConnections } from "../plaid/connectionState.js";
import { fetchAllTransactions } from "../plaid/transactions.js";
import { hydrateRewardOffersWithTransactions, normalizeRewardOffers } from "../rewardOffers.js";
import type { RewardOffer } from "../rewardOffers.js";
import {
  applyStoredTransactionOverrides,
  clearStoredTransactions,
  getHydratedStoredTransactions,
  normalizeStoredTransactions,
  pruneStoredTransactionsForPortfolio,
  removeStoredTransaction,
} from "../storedTransactions.js";
import { saveTransactionLinkOverride } from "../transactionLinkOverrides.js";
import { ACTIVE_OFFERS_KEY } from "../rewardsDecisionContext.js";
import { db } from "../utils.js";
import { useTrackedCardIncentives } from "../useTrackedCardIncentives.js";
import "./TransactionFeed.css";
import ProBanner from "./ProBanner.js";
import {
  analyzeTransactionRewards,
  buildCategoryPeriodInsights,
  buildTransactionAccounts,
  buildTransactionCategories,
  buildTransactionStats,
  filterTransactions,
  groupTransactionsByDate,
  hydrateTransactionAccounts,
} from "./transactionFeed/derived";
import {
  buildCSV,
  getCategoryLabel,
  getKnownTransactionCategoryKeys,
} from "./transactionFeed/helpers";
import {
  createTransactionFeedFilterState,
  getTransactionFeedActiveDateRange,
  hasTransactionFeedDateFilter,
  hasTransactionFeedFilters,
  transactionFeedFilterReducer,
  type TransactionFeedTimeframeKey,
} from "./transactionFeed/model";
import { applyMerchantCategoryRules, isPotentialExclusionRule } from "./transactionFeed/merchantCategoryRules";
import { useDebouncedTransactionSearch } from "./transactionFeed/search";
import { CATEGORY_ICON_MAP } from "./transactionFeed/categoryIcons";
import { CategoryBreakdownSheet } from "./transactionFeed/CategoryBreakdownSheet";
import { ExportMenu } from "./transactionFeed/ExportMenu";
import { FilterControls, type FilterPickerKind } from "./transactionFeed/FilterControls";
import { FilterPickerDrawer } from "./transactionFeed/FilterPickerDrawer";
import { MerchantCategoryRulesDrawer } from "./transactionFeed/MerchantCategoryRulesDrawer";
import { DismissibleMissedOpportunityBanner } from "./transactionFeed/DismissibleMissedOpportunityBanner";
import { TransactionStatsHeader } from "./transactionFeed/StatsHeader";
import { TransactionResultsList } from "./transactionFeed/TransactionResultsList";
import { TransactionReviewDrawer } from "./transactionFeed/TransactionReviewDrawer";
import { useTransactionExpenseLinks } from "./transactionFeed/useTransactionExpenseLinks";
import { ExpenseLedgerEmptyState, LedgerReviewEmptyState, LedgerReviewGate, LedgerReviewSummaryBar } from "./transactionFeed/LedgerReviewModePanels";
import { useLedgerRewardReviewMode } from "./transactionFeed/useLedgerRewardReviewMode";
import type {
  LegacyTransactionResult,
  PlaidConnection,
  TransactionLinkOverrideMap,
  TransactionRecord,
} from "./transactionFeed/types";
import { bucketLedgerCachedAge, bucketLedgerTransactionCount, trackLedgerPreviewOpened } from "./transactionFeed/ledgerPreviewTelemetry";
import { useMerchantCategoryRules } from "./transactionFeed/useMerchantCategoryRules";
import { useCategorizationMetrics } from "./transactionFeed/useCategorizationMetrics";
import { useTransactionFeedGestures } from "./transactionFeed/useTransactionFeedGestures";
import { useStoredTransactionCacheRefresh, type HydratedStoredTransactionSnapshot } from "./transactionFeed/useStoredTransactionCacheRefresh";

const TIMEFRAME_OPTIONS = [
  { key: "all", label: "All Available", months: null },
  { key: "12m", label: "Last 12 Months", months: 12 },
  { key: "6m", label: "Last 6 Months", months: 6 },
  { key: "3m", label: "Last 3 Months", months: 3 },
  { key: "1m", label: "Last Month", months: 1 },
  { key: "custom", label: "Custom Range", months: null },
] as const;

type PickerGroup<T> = { label: string; items: T[] };

export function isDemoFinancialConfig(financialConfig: unknown) {
  return Boolean((financialConfig as { isDemoConfig?: boolean } | null | undefined)?.isDemoConfig);
}

function readStoredDemoFinancialConfig(): unknown | null {
  if (typeof window === "undefined") return null;
  const keys = ["CapacitorStorage.financial-config", "financial-config"];
  for (const key of keys) {
    try {
      const parsed = JSON.parse(window.localStorage.getItem(key) || "null");
      if (isDemoFinancialConfig(parsed)) return parsed;
    } catch {
      // Ignore malformed local demo snapshots.
    }
  }
  return null;
}

export function buildDemoLedgerTransactions(referenceDate = new Date(), financialConfig?: unknown): TransactionRecord[] {
  const demoStage = String((financialConfig as { _demoStage?: string } | null)?._demoStage || "everyday_momentum");
  return buildDemoTransactions(referenceDate, demoStage) as TransactionRecord[];
}

export function shouldUseDemoLedger({
  financialConfig,
  hasPlaidConnections,
  transactionCount,
}: {
  financialConfig: unknown;
  hasPlaidConnections: boolean;
  transactionCount: number;
}) {
  void hasPlaidConnections;
  void transactionCount;
  return isDemoFinancialConfig(financialConfig);
}

function normalizeTransactionDateKey(value: string | null | undefined) {
  const raw = String(value || "").trim();
  if (!raw) return "";
  if (/^\d{4}-\d{2}-\d{2}/.test(raw)) return raw.slice(0, 10);
  const parsed = new Date(raw);
  if (Number.isNaN(parsed.getTime())) return "";
  return parsed.toISOString().slice(0, 10);
}

function subtractMonthsDateKey(months: number) {
  const date = new Date();
  date.setMonth(date.getMonth() - months);
  return date.toISOString().slice(0, 10);
}

function formatHistoryDateLabel(value: string) {
  if (!value) return "";
  const [year, month, day] = value.split("-").map(Number);
  if (!year || !month || !day) return value;
  return formatIsoDateMmDdYyyy(new Date(year, month - 1, day), value);
}

function splitInstitutionLabel(label: string) {
  const raw = String(label || "").trim();
  const parts = raw
    .split(/\s+[·-]\s+/)
    .map(part => part.trim())
    .filter(Boolean);
  if (parts.length >= 2) {
    return {
      institution: parts[0] || "Other",
      name: parts.slice(1).join(" · ") || parts[0] || "Account",
    };
  }
  return { institution: "Other", name: raw || "Account" };
}

function sortPickerGroups<T>(groups: PickerGroup<T>[]) {
  return [...groups].sort((left, right) =>
    left.label.localeCompare(right.label, undefined, { sensitivity: "base" })
  );
}

function prefersReducedMotion() {
  if (typeof window === "undefined") return false;
  return window.matchMedia?.("(prefers-reduced-motion: reduce)").matches || false;
}

interface ToastApi {
  success?: (message: string) => void;
  error?: (message: string) => void;
  info?: (message: string) => void;
}

interface TransactionFeedProps {
  onClose: () => void;
  proEnabled?: boolean;
  onConnectPlaid?: () => void;
  embedded?: boolean;
  onDemoAudit?: (() => void) | undefined;
  ledgerFilter?: unknown;
  active?: boolean;
}

export default function TransactionFeed({ onClose, proEnabled = false, onConnectPlaid, embedded = false, onDemoAudit, ledgerFilter = null, active = true }: TransactionFeedProps) {
  const [showPaywall, setShowPaywall] = useState(false);
  const { cards, bankAccounts, renewals } = usePortfolio();
  const { tab, navState, clearNavState, navTo } = useNavigation();
  const ledgerViewActive = active && (!embedded || tab === "portfolio");
  const { financialConfig } = useSettings();
  const appWindow = window as Window & { toast?: ToastApi };
  const navigationLedgerFilter = (navState as { portfolioView?: unknown; ledgerFilter?: unknown } | null | undefined)?.portfolioView === "ledger" ? (navState as { ledgerFilter?: unknown } | null | undefined)?.ledgerFilter ?? null : null;
  const categoryIconMap = CATEGORY_ICON_MAP;
  
  const [transactions, setTransactions] = useState<TransactionRecord[]>([]);
  const [fetchedAt, setFetchedAt] = useState<string | null>(null);
  const [plaidConnections, setPlaidConnections] = useState<PlaidConnection[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [filterState, dispatchFilterState] = useReducer(
    transactionFeedFilterReducer,
    undefined,
    createTransactionFeedFilterState
  );
  const {
    searchQuery,
    activeCategory,
    activeAccount,
    timeframe,
    visibleCount,
  } = filterState;
  const debouncedSearchQuery = useDebouncedTransactionSearch(searchQuery);
  const [showFilters, setShowFilters] = useState(false);
  const [filterPicker, setFilterPicker] = useState<FilterPickerKind | null>(null);
  const [filterPickerSearch, setFilterPickerSearch] = useState("");
  const [showCategoryRules, setShowCategoryRules] = useState(false);
  const [showExportMenu, setShowExportMenu] = useState(false);
  const [showBreakdown, setShowBreakdown] = useState(false);
  const [reviewingTransactionId, setReviewingTransactionId] = useState<string | null>(null);
  const [paymentCardSearch, setPaymentCardSearch] = useState("");
  const [transactionLinkOverrides, setTransactionLinkOverrides] = useState<TransactionLinkOverrideMap>({});
  const [activeOffers, setActiveOffers] = useState<RewardOffer[]>([]);
  const cardIncentives = useTrackedCardIncentives();
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const ledgerPreviewTelemetryKeyRef = useRef<string | null>(null);
  const searchRef = useRef<HTMLInputElement | null>(null);
  const drawerElementRef = useRef<HTMLElement | null>(null);
  const drawerDragStartY = useRef<number | null>(null);
  const drawerDragStartTime = useRef(0);
  const drawerDragOffsetRef = useRef(0);
  const drawerPendingOffsetRef = useRef(0);
  const drawerAnimationFrame = useRef<number | null>(null);
  const drawerCloseTimer = useRef<number | null>(null);
  const drawerClosingRef = useRef(false);
  const applyStoredTransactionSnapshot = useCallback((stored: HydratedStoredTransactionSnapshot) => {
    if (Array.isArray(stored.data)) {
      setTransactions(stored.data as TransactionRecord[]);
      setFetchedAt(stored.fetchedAt || null);
    }
    setTransactionLinkOverrides((stored.overrides || {}) as TransactionLinkOverrideMap);
  }, []);
  useStoredTransactionCacheRefresh({
    active: ledgerViewActive,
    onSnapshot: applyStoredTransactionSnapshot,
  });
  const activeCreditCards = useMemo(() => cards.filter(isRewardReviewCardActive), [cards]);

  // ── Load stored transactions on mount ──
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const connections = (await getConnections().catch(() => [])) as PlaidConnection[];
        await pruneStoredTransactionsForPortfolio({ cards, bankAccounts, connections });
        const stored = await getHydratedStoredTransactions();
        if (cancelled) return;
        if (Array.isArray(stored?.data)) {
          setTransactions(stored.data as TransactionRecord[]);
          setFetchedAt(stored.fetchedAt || null);
        }
        setTransactionLinkOverrides((stored?.overrides || {}) as TransactionLinkOverrideMap);
        setPlaidConnections((connections || []) as PlaidConnection[]);
      } catch (e) {
        log.warn("transactions", "Failed to load transaction feed cache", {
          error: e instanceof Error ? e.message : "unknown",
        });
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [bankAccounts, cards]);

  useEffect(() => {
    db.get(ACTIVE_OFFERS_KEY).then(value => setActiveOffers(normalizeRewardOffers(value))).catch(() => setActiveOffers([]));
  }, []);
  useEffect(() => {
    if (ledgerViewActive && (navState as { portfolioView?: unknown } | null | undefined)?.portfolioView === "ledger") clearNavState();
  }, [clearNavState, ledgerViewActive, navState]);
  const {
    merchantCategoryRules,
    handleSaveMerchantCategoryRule,
    handleDeleteMerchantCategoryRule,
  } = useMerchantCategoryRules({
    onRuleSaved: () => setReviewingTransactionId(null),
    toast: appWindow.toast,
  });

  // ── Refresh from Plaid ──
  const handleRefresh = useCallback(async () => {
    setRefreshing(true);
    haptic.light();
    try {
      const result = normalizeStoredTransactions(
        (await fetchAllTransactions(
          proEnabled ? 395 : 14,
          proEnabled ? undefined : { maxTransactions: 5 }
        )) as LegacyTransactionResult
      );
      const connections = (await getConnections()) as PlaidConnection[];
      setTransactions(applyStoredTransactionOverrides(result.data as TransactionRecord[], transactionLinkOverrides));
      setFetchedAt(result.fetchedAt);
      setPlaidConnections(connections || []);
      appWindow.toast?.success?.(
        proEnabled
          ? `Synced ${result.data.length} transactions`
          : `Updated your free ledger preview (${result.data.length} transactions)`
      );
    } catch (e) {
      log.warn("transactions", "Transaction feed refresh failed", {
        error: e instanceof Error ? e.message : "unknown",
      });
      appWindow.toast?.error?.("Failed to refresh transactions");
    } finally {
      setRefreshing(false);
    }
  }, [appWindow, proEnabled, transactionLinkOverrides]);

  const {
    slideOffset,
    pullDistance,
    isPulling,
    handleOverlayTouchStart,
    handleOverlayTouchMove,
    handleOverlayTouchEnd,
  } = useTransactionFeedGestures({
    refreshing,
    onClose,
    onRefresh: handleRefresh,
  });

  const hasPlaidConnections = plaidConnections.length > 0;
  const needsReconnectOnly = hasPlaidConnections && plaidConnections.every(connection => connection._needsReconnect);
  const isFreeLedgerPreview = !proEnabled;
  const storedDemoFinancialConfig = useMemo(readStoredDemoFinancialConfig, []);
  const ledgerFinancialConfig = isDemoFinancialConfig(financialConfig) ? financialConfig : storedDemoFinancialConfig || financialConfig;
  const demoLedgerTransactions = useMemo(() => buildDemoLedgerTransactions(new Date(), ledgerFinancialConfig), [ledgerFinancialConfig]);
  const demoFetchedAt = useMemo(() => new Date().toISOString(), []);
  const isDemoLedger = shouldUseDemoLedger({ financialConfig: ledgerFinancialConfig, hasPlaidConnections, transactionCount: transactions.length });
  const visibleTransactions = isDemoLedger ? demoLedgerTransactions : transactions;
  const visibleFetchedAt = isDemoLedger ? demoFetchedAt : fetchedAt;
  useEffect(() => {
    if (loading || !isFreeLedgerPreview) return;
    if (isDemoLedger) return;
    if (!hasPlaidConnections && visibleTransactions.length === 0) return;
    const dedupeKey = [
      embedded ? "embedded" : "modal",
      hasPlaidConnections ? "plaid" : "cached",
      bucketLedgerTransactionCount(visibleTransactions.length),
      bucketLedgerCachedAge(visibleFetchedAt || undefined) || "unknown",
    ].join(":");
    if (ledgerPreviewTelemetryKeyRef.current === dedupeKey) return;
    ledgerPreviewTelemetryKeyRef.current = dedupeKey;
    void trackLedgerPreviewOpened({
      surface: embedded ? "portfolio_ledger" : "transaction_feed",
      hasPlaid: hasPlaidConnections,
      transactionCount: visibleTransactions.length,
      fetchedAt: visibleFetchedAt,
    });
  }, [embedded, hasPlaidConnections, isDemoLedger, isFreeLedgerPreview, loading, visibleFetchedAt, visibleTransactions.length]);
  const emptyStateTitle = needsReconnectOnly
    ? "Reconnect Required"
    : hasPlaidConnections
      ? (isFreeLedgerPreview ? "No Ledger Preview Yet" : "No Synced Transactions Yet")
      : (isFreeLedgerPreview ? "Unlock Your Ledger Preview" : "No Transactions Yet");
  const emptyStateMessage = needsReconnectOnly
    ? "Your linked bank connections need to be reconnected in Settings before Catalyst can sync transactions again."
    : hasPlaidConnections
      ? (
        isFreeLedgerPreview
          ? "Your account is already linked. Sync now to load your live 5-transaction ledger preview from Plaid."
          : "Your accounts are already linked. Sync the ledger to pull recent Plaid transactions, or connect another bank."
      )
      : (
        isFreeLedgerPreview
          ? "Connect one Plaid account to see your live ledger preview here. Free includes a 5-transaction preview for one linked institution."
          : "Connect a bank account via Plaid in Settings to see your transaction history here."
      );

  const hydratedTransactions = useMemo(
    () => hydrateTransactionAccounts(visibleTransactions, cards, bankAccounts),
    [bankAccounts, cards, visibleTransactions]
  );
  const categorizedTransactions = useMemo(
    () => applyMerchantCategoryRules(hydratedTransactions, merchantCategoryRules),
    [hydratedTransactions, merchantCategoryRules]
  );
  useCategorizationMetrics(hydratedTransactions, categorizedTransactions);
  const categories = useMemo(() => buildTransactionCategories(categorizedTransactions), [categorizedTransactions]);
  const ruleCategoryOptions = useMemo(
    () => Array.from(new Set([...getKnownTransactionCategoryKeys(), ...categories, ...merchantCategoryRules.flatMap(rule => isPotentialExclusionRule(rule) ? [] : [rule.category])])).sort(),
    [categories, merchantCategoryRules]
  );
  const accounts = useMemo(() => buildTransactionAccounts(categorizedTransactions), [categorizedTransactions]);
  const availableDateRange = useMemo(() => {
    let min = "";
    let max = "";
    for (const transaction of categorizedTransactions) {
      const dateKey = normalizeTransactionDateKey(transaction.date);
      if (!dateKey) continue;
      if (!min || dateKey < min) min = dateKey;
      if (!max || dateKey > max) max = dateKey;
    }
    return { min, max };
  }, [categorizedTransactions]);
  const availableTimeframeOptions = useMemo(
    () =>
      TIMEFRAME_OPTIONS.filter(option => {
        if (option.key === "all" || option.key === "custom") return true;
        if (!availableDateRange.min || !option.months) return false;
        return availableDateRange.min <= subtractMonthsDateKey(option.months);
      }),
    [availableDateRange.min]
  );
  const availableHistoryLabel = useMemo(() => {
    if (!availableDateRange.min || !availableDateRange.max) return "No retained transaction history yet";
    if (availableDateRange.min === availableDateRange.max) {
      return `Available history: ${formatHistoryDateLabel(availableDateRange.max)}`;
    }
    return `Available history: ${formatHistoryDateLabel(availableDateRange.min)} - ${formatHistoryDateLabel(availableDateRange.max)}`;
  }, [availableDateRange.max, availableDateRange.min]);
  const activeDateRange = useMemo(
    () => getTransactionFeedActiveDateRange(filterState),
    [filterState]
  );
  useEffect(() => {
    dispatchFilterState({
      type: "ensureTimeframe",
      allowed: availableTimeframeOptions.map(option => option.key as TransactionFeedTimeframeKey),
    });
  }, [availableTimeframeOptions]);
  useEffect(() => {
    if (timeframe !== "custom" || !availableDateRange.min || !availableDateRange.max) return;
    dispatchFilterState({
      type: "clampCustomDates",
      min: availableDateRange.min,
      max: availableDateRange.max,
    });
  }, [availableDateRange.max, availableDateRange.min, timeframe]);
  const filteredLedgerScope = useMemo(
    () =>
      filterTransactions(categorizedTransactions, {
        searchQuery: debouncedSearchQuery,
        activeCategory,
        activeAccount,
      }),
    [categorizedTransactions, debouncedSearchQuery, activeCategory, activeAccount]
  );
  const filtered = useMemo(
    () =>
      filterTransactions(filteredLedgerScope, {
        dateFrom: activeDateRange.dateFrom,
        dateTo: activeDateRange.dateTo,
      }),
    [filteredLedgerScope, activeDateRange.dateFrom, activeDateRange.dateTo]
  );
  const trackedActiveOffers = useMemo(
    () => hydrateRewardOffersWithTransactions(activeOffers, categorizedTransactions as never[]),
    [activeOffers, categorizedTransactions]
  );
  const rewardAnalysis = useMemo(
    () => analyzeTransactionRewards(filtered, activeCreditCards, financialConfig?.customValuations, trackedActiveOffers, { merchantCategoryRules, cardIncentives }),
    [filtered, activeCreditCards, financialConfig?.customValuations, trackedActiveOffers, merchantCategoryRules, cardIncentives]
  );
  const { reviewTransactions, ledgerReviewMode, reviewModeActive, reviewModeGated, exitReviewMode } = useLedgerRewardReviewMode({
    ledgerFilter: ledgerFilter ?? navigationLedgerFilter,
    categorizedTransactions,
    cards: activeCreditCards,
    customValuations: financialConfig?.customValuations,
    activeOffers: trackedActiveOffers,
    merchantCategoryRules,
    cardIncentives,
    proEnabled,
    isDemoLedger,
    scopeActive: ledgerViewActive,
    onExit: () => setReviewingTransactionId(null),
  });
  const expenseLinks = useTransactionExpenseLinks({
    navigationLedgerFilter,
    scopeActive: ledgerViewActive,
    transactions: rewardAnalysis.transactions,
    renewals,
    cards,
    bankAccounts,
    navTo,
    toast: appWindow.toast,
  });
  const displayTransactions = expenseLinks.active
    ? expenseLinks.transactions
    : reviewModeActive && !reviewModeGated
      ? reviewTransactions
      : expenseLinks.transactions;
  const ledgerScopedModeActive = reviewModeActive || expenseLinks.active;
  const grouped = useMemo(
    () => groupTransactionsByDate(displayTransactions, { proEnabled: proEnabled || isDemoLedger || ledgerScopedModeActive, visibleCount }),
    [displayTransactions, isDemoLedger, proEnabled, ledgerScopedModeActive, visibleCount]
  );
  const stats = useMemo(() => buildTransactionStats(displayTransactions), [displayTransactions]);
  const categoryBreakdown = useMemo(
    () =>
      buildCategoryPeriodInsights(filteredLedgerScope, categoryIconMap, {
        dateFrom: activeDateRange.dateFrom,
        dateTo: activeDateRange.dateTo,
      }),
    [activeDateRange.dateFrom, activeDateRange.dateTo, categoryIconMap, filteredLedgerScope]
  );
  const missedOpportunities = rewardAnalysis.summary;
  const reviewingTransaction = useMemo(
    () => displayTransactions.find(transaction => transaction.id === reviewingTransactionId) || null,
    [displayTransactions, reviewingTransactionId]
  );
  const reviewingExpenseMatch = expenseLinks.matchFor(reviewingTransaction?.id);
  const cardGroups = useMemo(() => {
    const query = paymentCardSearch.trim().toLowerCase();
    const sourceCards = query
      ? activeCreditCards.filter(card =>
          [
            card.nickname,
            card.name,
            card.institution,
            card.last4,
            card.mask,
          ]
            .filter(Boolean)
            .join(" ")
            .toLowerCase()
            .includes(query)
        )
      : activeCreditCards;
    return buildCardSelectionGroups(sourceCards, getShortCardLabel) as Array<{ label: string; cards: typeof activeCreditCards }>;
  }, [activeCreditCards, paymentCardSearch]);

  const handleOverrideTransactionLink = useCallback(async (txn: TransactionRecord, override: { linkedCardId?: string | null; linkedBankAccountId?: string | null }) => {
    if (!txn.id) return;
    const nextOverrides = await saveTransactionLinkOverride(txn.id, override);
    setTransactionLinkOverrides(nextOverrides as TransactionLinkOverrideMap);
    setTransactions(prev => applyStoredTransactionOverrides(prev, nextOverrides as TransactionLinkOverrideMap));
    appWindow.toast?.success?.("Transaction payment method updated");
  }, [appWindow]);


  const handleRemoveTransaction = useCallback(async (txn: TransactionRecord) => {
    if (!txn.id || isDemoLedger) return;
    const label = txn.description || txn.name || "this transaction";
    if (!window.confirm(`Remove "${label}" from your local ledger?`)) return;
    haptic.light();
    try {
      const result = await removeStoredTransaction(txn.id);
      setTransactions(result.data as TransactionRecord[]);
      setReviewingTransactionId(current => (current === txn.id ? null : current));
      appWindow.toast?.success?.("Transaction removed from ledger");
    } catch (error) {
      log.warn("transactions", "Failed to remove stored transaction", {
        error: error instanceof Error ? error.message : "unknown",
      });
      appWindow.toast?.error?.("Could not remove that transaction");
    }
  }, [appWindow, isDemoLedger]);

  // ── Infinite scroll ──
  const handleScroll = useCallback(() => {
    if (!proEnabled || reviewModeActive) return;
    const el = scrollRef.current;
    if (!el) return;
    if (el.scrollTop + el.clientHeight >= el.scrollHeight - 200) {
      dispatchFilterState({ type: "showMore", increment: 30, max: filtered.length });
    }
  }, [filtered.length, proEnabled, reviewModeActive]);

  // ── Export handlers ──
  const handleExportCSV = useCallback(async () => {
    haptic.medium();
    setShowExportMenu(false);
    try {
      const csv = buildCSV(filtered);
      const dateStr = new Date().toISOString().split("T")[0];
      const { nativeExport } = await import("../nativeExport.js");
      await nativeExport(`CatalystCash_Transactions_${dateStr}.csv`, csv, "text/csv");
    } catch {
      appWindow.toast?.error?.("Export failed");
    }
  }, [filtered, appWindow]);

  const handleExportJSON = useCallback(async () => {
    haptic.medium();
    setShowExportMenu(false);
    try {
      const payload = { app: "Catalyst Cash", exportedAt: new Date().toISOString(), transactions: filtered };
      const dateStr = new Date().toISOString().split("T")[0];
      const { nativeExport } = await import("../nativeExport.js");
      await nativeExport(
        `CatalystCash_Transactions_${dateStr}.json`,
        JSON.stringify(payload, null, 2),
        "application/json"
      );
    } catch {
      appWindow.toast?.error?.("Export failed");
    }
  }, [filtered, appWindow]);

  const clearFilters = useCallback(() => {
    dispatchFilterState({ type: "resetFilters" });
    setShowFilters(false);
    setFilterPicker(null);
    setFilterPickerSearch("");
    setShowCategoryRules(false);
  }, []);

  const handleClearLedger = useCallback(async () => {
    if (isDemoLedger || transactions.length === 0) return;
    if (!window.confirm("Clear every locally stored ledger transaction? Your linked accounts stay connected and can sync fresh transactions later.")) return;
    haptic.medium();
    try {
      const result = await clearStoredTransactions();
      setTransactions(result.data as TransactionRecord[]);
      setFetchedAt(result.fetchedAt || null);
      setReviewingTransactionId(null);
      clearFilters();
      appWindow.toast?.success?.(`Cleared ${result.removed} ledger transaction${result.removed === 1 ? "" : "s"}`);
    } catch (error) {
      log.warn("transactions", "Failed to clear stored transactions", {
        error: error instanceof Error ? error.message : "unknown",
      });
      appWindow.toast?.error?.("Could not clear the ledger");
    }
  }, [appWindow, clearFilters, isDemoLedger, transactions.length]);

  const hasDateFilter = hasTransactionFeedDateFilter(filterState);
  const hasFilters = hasTransactionFeedFilters(filterState);
  const formatAccountLabel = useCallback((account: string) => {
    const [institution = "", ...nameParts] = account.split(" - ");
    const name = nameParts.join(" - ");
    return [institution, name]
      .map(part => part.trim())
      .filter(Boolean)
      .join(" · ")
      .replace(/\bdepository\b/gi, "Depository")
      .replace(/\bchecking\b/gi, "Checking")
      .replace(/\bsavings\b/gi, "Savings")
      .replace(/\baccount\b/gi, "Account");
  }, []);
  const selectedTimeframeLabel =
    timeframe === "custom"
      ? "Custom Range"
      : availableTimeframeOptions.find(option => option.key === timeframe)?.label || "All Available";
  const selectedCategoryLabel = activeCategory ? getCategoryLabel(activeCategory) : "All Categories";
  const selectedAccountLabel = activeAccount ? formatAccountLabel(activeAccount) : "All Accounts";
  const clearDrawerAnimationFrame = useCallback(() => {
    if (drawerAnimationFrame.current != null) {
      window.cancelAnimationFrame(drawerAnimationFrame.current);
      drawerAnimationFrame.current = null;
    }
  }, []);
  const resetDrawerGesture = useCallback((resetElement = true) => {
    clearDrawerAnimationFrame();
    if (drawerCloseTimer.current != null) {
      window.clearTimeout(drawerCloseTimer.current);
      drawerCloseTimer.current = null;
    }
    drawerDragStartY.current = null;
    drawerDragStartTime.current = 0;
    drawerDragOffsetRef.current = 0;
    drawerPendingOffsetRef.current = 0;
    drawerClosingRef.current = false;
    if (resetElement && drawerElementRef.current) {
      drawerElementRef.current.style.transition = "";
      drawerElementRef.current.style.transform = "";
      drawerElementRef.current.style.opacity = "";
      drawerElementRef.current.style.willChange = "";
      drawerElementRef.current.style.animation = "";
      delete drawerElementRef.current.dataset.dragging;
    }
  }, [clearDrawerAnimationFrame]);
  const drawerOpen = Boolean(filterPicker || showCategoryRules || reviewingTransaction);
  useEffect(() => () => resetDrawerGesture(), [resetDrawerGesture]);
  useEffect(() => {
    if (!drawerOpen) return;
    const previousBodyOverflow = document.body.style.overflow;
    const previousHtmlOverflow = document.documentElement.style.overflow;
    document.body.style.overflow = "hidden";
    document.documentElement.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = previousBodyOverflow;
      document.documentElement.style.overflow = previousHtmlOverflow;
    };
  }, [drawerOpen]);
  const moveDrawerTo = useCallback((offset: number) => {
    drawerDragOffsetRef.current = offset;
    drawerPendingOffsetRef.current = offset;
    if (drawerAnimationFrame.current != null) return;
    drawerAnimationFrame.current = window.requestAnimationFrame(() => {
      drawerAnimationFrame.current = null;
      const drawer = drawerElementRef.current;
      if (!drawer || drawerClosingRef.current) return;
      const y = Math.max(0, drawerPendingOffsetRef.current);
      drawer.dataset.dragging = y > 0 ? "true" : "false";
      drawer.style.transition = y > 0 ? "none" : "";
      drawer.style.willChange = y > 0 ? "transform" : "";
      drawer.style.transform = y > 0 ? `translate3d(0, ${y.toFixed(1)}px, 0)` : "";
    });
  }, []);
  const animateDrawerClosed = useCallback((commit: () => void) => {
    if (drawerClosingRef.current) return;
    const drawer = drawerElementRef.current;
    drawerClosingRef.current = true;
    clearDrawerAnimationFrame();
    drawerDragStartY.current = null;
    drawerDragStartTime.current = 0;
    drawerDragOffsetRef.current = 0;
    drawerPendingOffsetRef.current = 0;

    let settled = false;
    let cleanupTransitionEnd = () => {};
    const finish = () => {
      if (settled) return;
      settled = true;
      cleanupTransitionEnd();
      if (drawerCloseTimer.current != null) {
        window.clearTimeout(drawerCloseTimer.current);
        drawerCloseTimer.current = null;
      }
      commit();
      drawerClosingRef.current = false;
    };

    if (!drawer) {
      finish();
      return;
    }

    const closeDistance = Math.ceil(drawer.getBoundingClientRect().height + 48);
    if (prefersReducedMotion()) {
      finish();
      return;
    }

    const handleTransitionEnd = (event: TransitionEvent) => {
      if (event.target === drawer && event.propertyName === "transform") finish();
    };
    drawer.addEventListener("transitionend", handleTransitionEnd);
    cleanupTransitionEnd = () => drawer.removeEventListener("transitionend", handleTransitionEnd);

    drawer.dataset.dragging = "false";
    drawer.style.animation = "none";
    drawer.style.willChange = "transform, opacity";
    drawer.style.transition = "none";
    drawer.style.opacity = "1";
    drawer.getBoundingClientRect();
    drawerAnimationFrame.current = window.requestAnimationFrame(() => {
      drawerAnimationFrame.current = null;
      if (!drawerClosingRef.current || drawerElementRef.current !== drawer) return;
      drawer.style.transition = "transform 220ms cubic-bezier(0.22, 1, 0.36, 1), opacity 170ms ease-out";
      drawer.style.transform = `translate3d(0, ${closeDistance}px, 0)`;
      drawer.style.opacity = "0.94";
    });
    drawerCloseTimer.current = window.setTimeout(finish, 280);
  }, [clearDrawerAnimationFrame]);
  const openFilterPicker = useCallback((kind: FilterPickerKind) => {
    haptic.light();
    resetDrawerGesture();
    setFilterPicker(kind);
    setShowCategoryRules(false);
    setFilterPickerSearch("");
  }, [resetDrawerGesture]);
  const openCategoryRulesDrawer = useCallback(() => {
    haptic.light();
    resetDrawerGesture();
    setFilterPicker(null);
    setFilterPickerSearch("");
    setShowCategoryRules(true);
  }, [resetDrawerGesture]);
  const closeFilterPicker = useCallback(() => {
    animateDrawerClosed(() => {
      setFilterPicker(null);
      setFilterPickerSearch("");
      resetDrawerGesture(false);
    });
  }, [animateDrawerClosed, resetDrawerGesture]);
  const closeCategoryRulesDrawer = useCallback(() => {
    animateDrawerClosed(() => {
      setShowCategoryRules(false);
      resetDrawerGesture(false);
    });
  }, [animateDrawerClosed, resetDrawerGesture]);
  const closePaymentDrawer = useCallback(() => {
    animateDrawerClosed(() => {
      setReviewingTransactionId(null);
      setPaymentCardSearch("");
      resetDrawerGesture(false);
    });
  }, [animateDrawerClosed, resetDrawerGesture]);
  const stopDrawerTouchPropagation = useCallback((event: TouchEvent) => {
    event.stopPropagation();
  }, []);
  const handleDrawerTouchStart = useCallback((event: TouchEvent) => {
    const target = event.target as HTMLElement | null;
    if (target?.closest("button,input,textarea,select")) return;
    event.stopPropagation();
    drawerDragStartY.current = event.touches[0]?.clientY ?? null;
    drawerDragStartTime.current = event.timeStamp || performance.now();
    drawerDragOffsetRef.current = 0;
    drawerPendingOffsetRef.current = 0;
    moveDrawerTo(0);
    if (drawerElementRef.current) {
      drawerElementRef.current.style.animation = "none";
      drawerElementRef.current.style.transition = "none";
    }
  }, [moveDrawerTo]);
  const handleDrawerTouchMove = useCallback((event: TouchEvent) => {
    event.stopPropagation();
    if (drawerDragStartY.current == null || drawerClosingRef.current) return;
    const currentY = event.touches[0]?.clientY ?? drawerDragStartY.current;
    const rawOffset = Math.max(0, currentY - drawerDragStartY.current);
    if (rawOffset > 4 && event.cancelable) event.preventDefault();
    const nextOffset = rawOffset > 150 ? 150 + (rawOffset - 150) * 0.28 : rawOffset;
    moveDrawerTo(Math.min(nextOffset, 240));
  }, [moveDrawerTo]);
  const settleDrawerOpen = useCallback(() => {
    const drawer = drawerElementRef.current;
    clearDrawerAnimationFrame();
    drawerDragOffsetRef.current = 0;
    drawerPendingOffsetRef.current = 0;
    if (!drawer) return;
    drawer.dataset.dragging = "false";
    drawer.style.willChange = "transform";
    drawer.style.transition = "transform 190ms cubic-bezier(0.22, 1, 0.36, 1)";
    drawer.style.transform = "translate3d(0, 0, 0)";
    window.setTimeout(() => {
      if (drawerElementRef.current === drawer && !drawerClosingRef.current) {
        drawer.style.transition = "";
        drawer.style.transform = "";
        drawer.style.willChange = "";
      }
    }, 195);
  }, [clearDrawerAnimationFrame]);
  const handleDrawerTouchEnd = useCallback((close: () => void, eventTime = performance.now()) => {
    const elapsed = Math.max(1, eventTime - drawerDragStartTime.current);
    const velocity = drawerDragOffsetRef.current / elapsed;
    if (drawerDragOffsetRef.current > 92 || (drawerDragOffsetRef.current > 46 && velocity > 0.45)) close();
    else settleDrawerOpen();
    drawerDragStartY.current = null;
    drawerDragStartTime.current = 0;
  }, [settleDrawerOpen]);
  const handleDrawerDragEnd = useCallback((event: TouchEvent, close: () => void) => {
    event.stopPropagation();
    handleDrawerTouchEnd(close, event.timeStamp || performance.now());
  }, [handleDrawerTouchEnd]);
  const drawerGestureHandlers = useMemo(() => ({
    stopTouchPropagation: stopDrawerTouchPropagation,
    onTouchStart: handleDrawerTouchStart,
    onTouchMove: handleDrawerTouchMove,
    onDragEnd: handleDrawerDragEnd,
  }), [handleDrawerDragEnd, handleDrawerTouchMove, handleDrawerTouchStart, stopDrawerTouchPropagation]);
  const clampCustomDate = useCallback((value: string) => {
    if (!value) return "";
    if (availableDateRange.min && value < availableDateRange.min) return availableDateRange.min;
    if (availableDateRange.max && value > availableDateRange.max) return availableDateRange.max;
    return value;
  }, [availableDateRange.max, availableDateRange.min]);
  const categoryPickerOptions = useMemo(() => {
    const query = filterPickerSearch.trim().toLowerCase();
    return categories.filter(category => {
      if (!query) return true;
      return getCategoryLabel(category).toLowerCase().includes(query) || category.toLowerCase().includes(query);
    });
  }, [categories, filterPickerSearch]);
  const accountPickerOptions = useMemo(() => {
    const query = filterPickerSearch.trim().toLowerCase();
    return accounts.filter(account => {
      if (!query) return true;
      return formatAccountLabel(account).toLowerCase().includes(query) || account.toLowerCase().includes(query);
    });
  }, [accounts, filterPickerSearch, formatAccountLabel]);
  const accountPickerGroups = useMemo(() => {
    const groups = new Map<string, Array<{ raw: string; label: string; name: string }>>();
    for (const account of accountPickerOptions) {
      const label = formatAccountLabel(account);
      const split = splitInstitutionLabel(label);
      const items = groups.get(split.institution) || [];
      items.push({ raw: account, label, name: split.name });
      groups.set(split.institution, items);
    }
    return sortPickerGroups(
      Array.from(groups.entries()).map(([label, items]) => ({
        label,
        items: items.sort((left, right) =>
          left.name.localeCompare(right.name, undefined, { sensitivity: "base" })
        ),
      }))
    );
  }, [accountPickerOptions, formatAccountLabel]);

  // RENDER
  return (
    <div
      onTouchStart={embedded ? undefined : handleOverlayTouchStart}
      onTouchMove={embedded ? undefined : e => handleOverlayTouchMove(e, scrollRef)}
      onTouchEnd={embedded ? undefined : handleOverlayTouchEnd}
      style={{
        position: embedded ? "relative" : "fixed",
        inset: embedded ? undefined : 0,
        zIndex: embedded ? undefined : 50,
        width: "100%",
        maxWidth: embedded && visibleTransactions.length === 0 ? EMPTY_STATE_STAGE_MAX_WIDTH : undefined,
        margin: embedded && visibleTransactions.length === 0 ? "0 auto" : undefined,
        height: "100%",
        minHeight: 0,
        background: embedded ? "transparent" : T.bg.base,
        display: "flex",
        flexDirection: "column",
        fontFamily: T.font.sans,
        overflowX: "hidden",
        transform: !embedded && slideOffset > 0 ? `translateX(${slideOffset}px)` : undefined,
        transition: !embedded && slideOffset === 0 ? "transform 0.25s ease-out" : "none",
        willChange: !embedded && slideOffset > 0 ? "transform" : undefined,
      }}
    >
      {/* ─── PULL-TO-REFRESH INDICATOR ─── */}
      {(isPulling || refreshing) && (
        <div
          style={{
            position: "absolute",
            top: embedded ? 8 : `calc(env(safe-area-inset-top, 0px) + 56px)`,
            left: "50%",
            transform: `translate(-50%, ${Math.min(pullDistance, 60)}px)`,
            zIndex: 25,
            transition: isPulling ? "none" : "transform 0.3s ease-out, opacity 0.3s",
            opacity: pullDistance > 20 || refreshing ? 1 : pullDistance / 20,
          }}
        >
          <div
            style={{
              width: 32,
              height: 32,
              borderRadius: 999,
              background: "transparent",
              border: "none",
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              boxShadow: "none",
            }}
          >
            <RefreshCw
              size={16}
              color={T.accent.primary}
              style={{
                animation: refreshing ? "spin 0.9s linear infinite" : "none",
                transform: refreshing ? undefined : `rotate(${pullDistance * 4}deg)`,
                transition: refreshing ? "none" : "transform 0.1s ease-out",
              }}
            />
          </div>
        </div>
      )}

      {/* ─── HEADER ─── */}
      {!embedded && (
      <header
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          padding: `calc(env(safe-area-inset-top, 0px) + 8px) 16px 10px 16px`,
          background: T.bg.base,
          borderBottom: `1px solid ${T.border.subtle}`,
          flexShrink: 0,
          zIndex: 20,
        }}
      >
        <button type="button"
          onClick={() => {
            haptic.light();
            onClose();
          }}
          className="hover-btn"
          style={{
            width: 44,
            height: 44,
            borderRadius: 999,
            border: "none",
            background: "transparent",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            cursor: "pointer",
            color: T.accent.primary,
            transition: "color 0.18s ease, opacity 0.18s ease, background-color 0.18s ease, transform 0.18s ease",
          }}
        >
          <ArrowLeft size={18} strokeWidth={2} />
        </button>

        <span
          style={{
            position: "absolute",
            left: "50%",
            transform: "translateX(-50%)",
            fontSize: 13,
            fontWeight: 700,
            color: T.text.secondary,
            fontFamily: T.font.mono,
            letterSpacing: "0.04em",
          }}
        >
          TRANSACTIONS
        </span>

        <div style={{ display: "flex", gap: 6 }}>
          {proEnabled && (
            <button type="button"
              onClick={() => {
                haptic.light();
                setShowExportMenu(!showExportMenu);
              }}
              style={{
                width: 40,
                height: 40,
                minHeight: 40,
                minWidth: 40,
                borderRadius: 999,
                border: "none",
                background: "transparent",
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                cursor: "pointer",
                color: T.accent.primary,
              }}
            >
              <Download size={17} strokeWidth={2} />
            </button>
          )}
          {!isDemoLedger && transactions.length > 0 && (
            <button type="button"
              onClick={handleClearLedger}
              aria-label="Clear ledger"
              title="Clear ledger"
              style={{
                width: 40,
                height: 40,
                minHeight: 40,
                minWidth: 40,
                borderRadius: 999,
                border: "none",
                background: "transparent",
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                cursor: "pointer",
                color: T.status.red,
                opacity: 0.78,
              }}
            >
              <Trash2 size={17} strokeWidth={2} />
            </button>
          )}
          <button type="button"
            onClick={handleRefresh}
            disabled={refreshing}
            aria-label={refreshing ? "Refreshing transactions" : "Refresh transactions"}
            title={refreshing ? "Refreshing transactions" : "Refresh transactions"}
            style={{
              width: 40,
              height: 40,
              minHeight: 40,
              minWidth: 40,
              borderRadius: 999,
              border: "none",
              background: "transparent",
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              cursor: "pointer",
              color: T.accent.primary,
              opacity: refreshing ? 0.72 : 1,
              transition: "color 0.2s, opacity 0.2s, transform 0.2s",
            }}
          >
            <RefreshCw
              size={17}
              strokeWidth={2}
              style={{
                animation: refreshing ? "spin 0.9s linear infinite" : "none",
              }}
            />
          </button>
        </div>
      </header>
      )}

      {embedded && visibleTransactions.length > 0 && (
        <div
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            gap: 10,
            padding: "2px 16px 8px",
            borderBottom: `1px solid ${T.border.subtle}`,
            flexShrink: 0,
          }}
        >
          <div style={{ minWidth: 0 }}>
            <div style={{ fontSize: 10, fontWeight: 900, color: T.text.dim, fontFamily: T.font.mono, letterSpacing: "0.08em", textTransform: "uppercase" }}>
              {reviewModeActive ? "Review mode" : proEnabled ? "Full ledger" : "Ledger preview"}
            </div>
            <div style={{ marginTop: 2, fontSize: 11.5, color: T.text.secondary, fontWeight: 700, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
              {reviewModeActive ? ledgerReviewMode.title : isDemoLedger ? "Sample transactions from the demo household." : proEnabled ? "Search, review, and export synced transactions." : "Free includes 5 synced transactions from one linked institution."}
            </div>
          </div>
          <div style={{ display: "flex", gap: 6, flexShrink: 0 }}>
            {proEnabled && (
              <button type="button"
                onClick={() => {
                  haptic.light();
                  setShowExportMenu(!showExportMenu);
                }}
                aria-label="Export ledger"
                title="Export ledger"
                style={{
                  width: 34,
                  height: 34,
                  minHeight: 34,
                  minWidth: 34,
                  borderRadius: 999,
                  border: "none",
                  background: "transparent",
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                  cursor: "pointer",
                  color: T.accent.primary,
                }}
              >
                <Download size={15} strokeWidth={2} />
              </button>
            )}
            {!isDemoLedger && transactions.length > 0 && (
              <button type="button"
                onClick={handleClearLedger}
                aria-label="Clear ledger"
                title="Clear ledger"
                style={{
                  width: 34,
                  height: 34,
                  minHeight: 34,
                  minWidth: 34,
                  borderRadius: 999,
                  border: "none",
                  background: "transparent",
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                  cursor: "pointer",
                  color: T.status.red,
                  opacity: 0.78,
                }}
              >
                <Trash2 size={15} strokeWidth={2} />
              </button>
            )}
            <button type="button"
              onClick={handleRefresh}
              disabled={refreshing}
              aria-label={refreshing ? "Refreshing transactions" : "Refresh transactions"}
              title={refreshing ? "Refreshing transactions" : "Refresh transactions"}
              style={{
                width: 34,
                height: 34,
                minHeight: 34,
                minWidth: 34,
                borderRadius: 999,
                border: "none",
                background: "transparent",
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                cursor: "pointer",
                color: T.accent.primary,
                opacity: refreshing ? 0.72 : 1,
                transition: "color 0.2s, opacity 0.2s, transform 0.2s",
              }}
            >
              <RefreshCw
                size={15}
                strokeWidth={2}
                style={{
                  animation: refreshing ? "spin 0.9s linear infinite" : "none",
                }}
              />
            </button>
          </div>
        </div>
      )}

      {embedded && isFreeLedgerPreview && !isDemoLedger ? (
        <EmptyStateProBannerFrame
          style={{
            width: "calc(100% - 28px)",
            maxWidth: EMPTY_STATE_STAGE_MAX_WIDTH - 28,
            marginTop: T.spacing.md,
          }}
        >
          <ProBanner
            compact
            paywallSource="ledger"
            onUpgrade={() => setShowPaywall(true)}
            label="Full Ledger"
            sublabel="Pro unlocks all synced transactions, exports, and deeper filters"
          />
        </EmptyStateProBannerFrame>
      ) : null}

      {/* ─── EXPORT DROPDOWN ─── */}
      {proEnabled && showExportMenu && (
        <ExportMenu embedded={embedded} onExportCSV={handleExportCSV} onExportJSON={handleExportJSON} />
      )}

      {/* ─── TRANSACTION LIST ─── */}
      <div
        ref={scrollRef}
        onScroll={handleScroll}
        style={{
          flex: 1,
          overflowY: "auto",
          overflowX: "hidden",
          overscrollBehavior: "contain",
          WebkitOverflowScrolling: "touch",
          paddingBottom: "calc(env(safe-area-inset-bottom, 0px) + 20px)",
          display: !loading && visibleTransactions.length === 0 ? "flex" : undefined,
          flexDirection: !loading && visibleTransactions.length === 0 ? "column" : undefined,
        }}
      >
        {/* ─── SUMMARY BAR ─── */}
        {!loading && ledgerScopedModeActive && visibleTransactions.length > 0 && (
          <LedgerReviewSummaryBar
            title={expenseLinks.active ? expenseLinks.title : ledgerReviewMode.title}
            onExit={expenseLinks.active ? expenseLinks.exit : exitReviewMode}
            {...(expenseLinks.active ? {
              description: "Confirmed and reviewable charges for this expense. Only linked charges count toward tracked spending.",
              exitLabel: "All transactions",
            } : {})}
          />
        )}

        {!loading && !ledgerScopedModeActive && visibleTransactions.length > 0 && (proEnabled || isDemoLedger) && (
          <TransactionStatsHeader stats={stats} />
        )}

        {/* ─── MISSED OPPORTUNITY RADAR ─── */}
        {!loading && !ledgerScopedModeActive && proEnabled && missedOpportunities.totalMissedValue > 0 && (
          <DismissibleMissedOpportunityBanner summary={missedOpportunities} />
        )}

        {/* ─── SPENDING BREAKDOWN ─── */}
        {!loading && !ledgerScopedModeActive && (proEnabled || isDemoLedger) && visibleTransactions.length > 0 && categoryBreakdown.length > 0 && (
          <CategoryBreakdownSheet
            breakdown={categoryBreakdown}
            expanded={showBreakdown}
            onToggle={() => {
              haptic.light();
              setShowBreakdown(!showBreakdown);
            }}
          />
        )}

        {/* ─── SEARCH BAR ─── */}
        {!loading && !ledgerScopedModeActive && visibleTransactions.length > 0 && (proEnabled || isDemoLedger) && (
          <FilterControls
            filterState={filterState}
            dispatchFilterState={dispatchFilterState}
            searchRef={searchRef}
            showFilters={showFilters}
            hasFilters={hasFilters}
            hasDateFilter={hasDateFilter}
            labels={{
              category: selectedCategoryLabel,
              account: selectedAccountLabel,
              timeframe: selectedTimeframeLabel,
            }}
            counts={{
              categories: categories.length,
              accounts: accounts.length,
              rules: merchantCategoryRules.length,
            }}
            availableHistoryLabel={availableHistoryLabel}
            availableTimeframeOptions={availableTimeframeOptions}
            availableDateRange={availableDateRange}
            formatAccountLabel={formatAccountLabel}
            clampCustomDate={clampCustomDate}
            onToggleFilters={() => {
              haptic.light();
              setShowFilters(!showFilters);
            }}
            onClearFilters={clearFilters}
            onOpenPicker={openFilterPicker}
            onOpenRules={openCategoryRulesDrawer}
          />
        )}

        {loading ? (
          /* Skeleton Loader */
          <div style={{ padding: 16, display: "flex", flexDirection: "column", gap: 10 }}>
            {[...Array(8)].map((_, i) => (
              <div
                key={i}
                className="txn-empty-shimmer"
                style={{
                  height: 56,
                  borderRadius: T.radius.md,
                  background: T.bg.surface,
                  animation: `txnShimmer 1.5s ease-in-out ${i * 0.1}s infinite`,
                }}
              />
            ))}
          </div>
        ) : visibleTransactions.length === 0 ? (
          /* Empty State */
          <EmptyStateTopAnchor>
              <EmptyState
                icon={FileText}
                variant="firstUse"
                title={emptyStateTitle}
                message={emptyStateMessage}
                glowTone="purple"
                iconFrame={false}
                topPadding={EMPTY_STATE_FLUSH_TOP_PADDING}
                action={
                  <div style={{ display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", gap: 9 }}>
                    <EmptyStateActionRail>
                      {onConnectPlaid && (
                        <EmptyStateActionButton
                          onClick={async () => {
                            haptic.light();
                            await onConnectPlaid();
                            const connections = (await getConnections()) as PlaidConnection[];
                            setPlaidConnections(connections || []);
                            if ((connections || []).length > 0) {
                              void handleRefresh();
                            }
                          }}
                        >
                          {hasPlaidConnections ? "Connect Another Plaid Account" : "Connect with Plaid"}
                        </EmptyStateActionButton>
                      )}
                      {hasPlaidConnections && !needsReconnectOnly && (
                        <EmptyStateActionButton
                          variant="secondary"
                          withDivider={Boolean(onConnectPlaid)}
                          onClick={handleRefresh}
                          disabled={refreshing}
                        >
                          {refreshing ? "Syncing..." : "Sync Transactions"}
                        </EmptyStateActionButton>
                      )}
                    </EmptyStateActionRail>
                    <EmptyStateDemoAction onDemoAudit={onDemoAudit} demoActive={Boolean((financialConfig as { isDemoConfig?: boolean } | null | undefined)?.isDemoConfig)} />
                  </div>
                }
              />
          </EmptyStateTopAnchor>
        ) : reviewModeGated ? (
          <LedgerReviewGate
            showPaywall={showPaywall}
            onShowPaywall={() => setShowPaywall(true)}
            onClosePaywall={() => setShowPaywall(false)}
            onExit={exitReviewMode}
          />
        ) : expenseLinks.active && expenseLinks.count === 0 ? (
          <ExpenseLedgerEmptyState onExit={expenseLinks.exit} />
        ) : reviewModeActive && reviewTransactions.length === 0 ? (
          <LedgerReviewEmptyState onExit={exitReviewMode} />
        ) : !ledgerScopedModeActive && filtered.length === 0 ? (
          /* No Results */
          <div
            style={{
              display: "flex",
              flexDirection: "column",
              alignItems: "center",
              justifyContent: "center",
              padding: "60px 32px",
              textAlign: "center",
              gap: 12,
            }}
          >
            <AlertCircle size={36} color={T.text.dim} strokeWidth={1.5} />
            <p style={{ fontSize: 14, fontWeight: 600, color: T.text.secondary }}>No matching transactions</p>
            <button type="button"
              onClick={clearFilters}
              style={{
                padding: "10px 20px",
                borderRadius: T.radius.md,
                border: `1px solid ${T.border.default}`,
                background: T.bg.surface,
                color: T.text.secondary,
                fontSize: 12,
                fontWeight: 700,
                cursor: "pointer",
              }}
            >
              Clear Filters
            </button>
          </div>
        ) : (
          /* Transaction Groups */
          <TransactionResultsList
            grouped={grouped}
            stats={stats}
            fetchedAt={fetchedAt}
            filteredCount={expenseLinks.active ? expenseLinks.count : reviewModeActive ? reviewTransactions.length : filtered.length}
            visibleCount={visibleCount}
            visibleTransactionCount={visibleTransactions.length}
            embedded={embedded}
            proEnabled={proEnabled}
            isDemoLedger={isDemoLedger}
            showPaywall={showPaywall}
            categoryIconMap={categoryIconMap}
            reviewingTransactionId={reviewingTransactionId}
            onRemoveTransaction={isDemoLedger ? undefined : handleRemoveTransaction}
            onToggleReview={(txn) => {
              setPaymentCardSearch("");
              setReviewingTransactionId(reviewingTransactionId === txn.id ? null : txn.id || null);
            }}
            onShowMore={() => dispatchFilterState({ type: "showMore", increment: 50 })}
            onShowPaywall={() => setShowPaywall(true)}
            onClosePaywall={() => setShowPaywall(false)}
          />
        )}
      </div>
      {filterPicker && (
        <FilterPickerDrawer
          drawerRef={drawerElementRef}
          picker={filterPicker}
          search={filterPickerSearch}
          activeCategory={activeCategory}
          activeAccount={activeAccount}
          categoryPickerOptions={categoryPickerOptions}
          accountPickerGroups={accountPickerGroups}
          categoryIconMap={categoryIconMap}
          dispatchFilterState={dispatchFilterState}
          setSearch={setFilterPickerSearch}
          onClose={closeFilterPicker}
          gestureHandlers={drawerGestureHandlers}
        />
      )}
      {showCategoryRules && (
        <MerchantCategoryRulesDrawer
          drawerRef={drawerElementRef}
          rules={merchantCategoryRules}
          onDeleteRule={handleDeleteMerchantCategoryRule}
          onClose={closeCategoryRulesDrawer}
          gestureHandlers={drawerGestureHandlers}
        />
      )}
      {reviewingTransaction && (
        <TransactionReviewDrawer
          drawerRef={drawerElementRef}
          transaction={reviewingTransaction}
          categoryOptions={ruleCategoryOptions}
          cardGroups={cardGroups}
          activeCreditCards={activeCreditCards}
          renewals={renewals}
          expenseMatch={reviewingExpenseMatch}
          expenseLinksLoading={expenseLinks.links.ledgerState.loading || !expenseLinks.links.links.ready}
          paymentCardSearch={paymentCardSearch}
          setPaymentCardSearch={setPaymentCardSearch}
          onClose={closePaymentDrawer}
          onSaveCategoryRule={handleSaveMerchantCategoryRule}
          onOverrideTransactionLink={handleOverrideTransactionLink}
          onSaveExpenseLink={expenseLinks.saveLink}
          onCreateExpense={expenseLinks.createExpense}
          gestureHandlers={drawerGestureHandlers}
        />
      )}
    </div>
  );
}
