import { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState, type TouchEvent } from "react";

import { EmptyState } from "../components.js";
import { buildCardSelectionGroups, getShortCardLabel } from "../cards.js";
import BrandMark from "../components/BrandMark.js";
import EmptyStateTopAnchor, { EMPTY_STATE_ACTION_MIN_WIDTH, EMPTY_STATE_FLUSH_TOP_PADDING, EMPTY_STATE_STAGE_MAX_WIDTH, EmptyStateDemoAction, EmptyStateProBannerFrame } from "../components/EmptyStateTopAnchor.js";
import { T } from "../constants.js";
import { formatIsoDateMmDdYyyy } from "../dateDisplay.js";
import { usePortfolio } from "../contexts/PortfolioContext.js";
import { useSettings } from "../contexts/SettingsContext.js";
import { buildDemoTransactions } from "../demoScenario.js";
import { haptic } from "../haptics.js";
import {
  AlertCircle,
  ArrowDownLeft,
  ArrowLeft,
  ArrowUpRight,
  Baby,
  BadgePercent,
  Banknote,
  Briefcase,
  Building2,
  Car,
  Calendar,
  Check,
  ChevronDown,
  CreditCard,
  Download,
  Dumbbell,
  FileSpreadsheet,
  FileText,
  Filter,
  Gamepad2,
  Gift,
  GraduationCap,
  Heart,
  HelpCircle,
  Home,
  Landmark,
  Lock,
  PiggyBank,
  Plane,
  RefreshCw,
  Search,
  ShoppingCart,
  Stethoscope,
  TrendingDown,
  TrendingUp,
  Trash2,
  Utensils,
  Wifi,
  Wrench,
  X,
  Zap,
} from "../icons";
import { log } from "../logger.js";
import { fetchAllTransactions, getConnections } from "../plaid.js";
import { trackPlaidTelemetry } from "../funnelAnalytics.js";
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
import { Card } from "../ui.js";
import { db } from "../utils.js";
import "./TransactionFeed.css";
import ProBanner from "./ProBanner.js";
import { SECTION_TONES, sectionOpenStyle } from "../sectionFrame.js";
import {
  analyzeTransactionRewards,
  buildCategoryBreakdown,
  buildTransactionAccounts,
  buildTransactionCategories,
  buildTransactionStats,
  filterTransactions,
  groupTransactionsByDate,
  hydrateTransactionAccounts,
} from "./transactionFeed/derived";
import {
  buildCSV,
  formatDateHeader,
  formatRewardRate,
  getCategoryLabel,
  getCategoryMeta,
} from "./transactionFeed/helpers";
import { TransactionRow } from "./transactionFeed/TransactionRow";
import RewardCardVisual from "../RewardCardVisual.js";
import type {
  IconComponent,
  LegacyTransactionResult,
  PlaidConnection,
  TransactionLinkOverrideMap,
  TransactionRecord,
} from "./transactionFeed/types";
import { useTransactionFeedGestures } from "./transactionFeed/useTransactionFeedGestures";

const LazyProPaywall = lazy(() => import("./ProPaywall.js"));
const ACTIVE_OFFERS_KEY = "cw-active-offers";
export const LEDGER_PREVIEW_TELEMETRY_KEY = "plaid-ledger-preview-telemetry";
const TIMEFRAME_OPTIONS = [
  { key: "all", label: "All Available", months: null },
  { key: "12m", label: "Last 12 Months", months: 12 },
  { key: "6m", label: "Last 6 Months", months: 6 },
  { key: "3m", label: "Last 3 Months", months: 3 },
  { key: "1m", label: "Last Month", months: 1 },
  { key: "custom", label: "Custom Range", months: null },
] as const;

type TimeframeKey = (typeof TIMEFRAME_OPTIONS)[number]["key"];
type FilterPickerKind = "category" | "account";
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

export function bucketLedgerTransactionCount(count: number | null | undefined) {
  const safeCount = Math.max(0, Number(count) || 0);
  if (safeCount === 0) return "0";
  if (safeCount <= 5) return "1-5";
  if (safeCount <= 25) return "6-25";
  if (safeCount <= 100) return "26-100";
  return "101+";
}

export function bucketLedgerCachedAge(value: string | null | undefined, now = Date.now()) {
  const raw = String(value || "").trim();
  if (!raw) return undefined;
  const parsed = new Date(raw).getTime();
  if (!Number.isFinite(parsed)) return undefined;
  const ageMs = Math.max(0, now - parsed);
  const hourMs = 60 * 60 * 1000;
  const dayMs = 24 * hourMs;
  if (ageMs < hourMs) return "<1h";
  if (ageMs < dayMs) return "1h-24h";
  if (ageMs < 7 * dayMs) return "1-7d";
  return "7d+";
}

export async function trackLedgerPreviewOpened(context: {
  hasPlaid?: boolean;
  transactionCount?: number;
  fetchedAt?: string | null;
  surface?: string;
} = {}) {
  try {
    await trackPlaidTelemetry("ledger_preview_opened", {
      tier: "free",
      surface: context.surface || "ledger",
      recordType: "preview",
      hasPlaid: Boolean(context.hasPlaid),
      transactionCountBucket: bucketLedgerTransactionCount(context.transactionCount),
      cachedAgeBucket: bucketLedgerCachedAge(context.fetchedAt || undefined),
    });
    await db.set(LEDGER_PREVIEW_TELEMETRY_KEY, {
      seenAt: Date.now(),
      hasPlaid: Boolean(context.hasPlaid),
    });
    return true;
  } catch {
    return false;
  }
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
  onDemoAudit?: () => void;
}

const CATEGORY_ICON_MAP: Record<string, IconComponent> = {
  AlertCircle,
  ArrowDownLeft,
  ArrowUpRight,
  Baby,
  Banknote,
  Briefcase,
  Building2,
  Car,
  CreditCard,
  Dumbbell,
  Gamepad2,
  Gift,
  GraduationCap,
  Heart,
  HelpCircle,
  Home,
  Landmark,
  PiggyBank,
  Plane,
  ShoppingCart,
  Stethoscope,
  Utensils,
  Wifi,
  Wrench,
  Zap,
};
export default function TransactionFeed({ onClose, proEnabled = false, onConnectPlaid, embedded = false, onDemoAudit }: TransactionFeedProps) {
  const [showPaywall, setShowPaywall] = useState(false);
  const { cards, bankAccounts } = usePortfolio();
  const { financialConfig } = useSettings();
  const appWindow = window as Window & { toast?: ToastApi };
  const categoryIconMap = CATEGORY_ICON_MAP;
  
  const [transactions, setTransactions] = useState<TransactionRecord[]>([]);
  const [fetchedAt, setFetchedAt] = useState<string | null>(null);
  const [plaidConnections, setPlaidConnections] = useState<PlaidConnection[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [activeCategory, setActiveCategory] = useState<string | null>(null);
  const [activeAccount, setActiveAccount] = useState<string | null>(null);
  const [timeframe, setTimeframe] = useState<TimeframeKey>("all");
  const [customDateFrom, setCustomDateFrom] = useState("");
  const [customDateTo, setCustomDateTo] = useState("");
  const [showFilters, setShowFilters] = useState(false);
  const [filterPicker, setFilterPicker] = useState<FilterPickerKind | null>(null);
  const [filterPickerSearch, setFilterPickerSearch] = useState("");
  const [showExportMenu, setShowExportMenu] = useState(false);
  const [visibleCount, setVisibleCount] = useState(50);
  const [showBreakdown, setShowBreakdown] = useState(false);
  const [reviewingTransactionId, setReviewingTransactionId] = useState<string | null>(null);
  const [paymentCardSearch, setPaymentCardSearch] = useState("");
  const [transactionLinkOverrides, setTransactionLinkOverrides] = useState<TransactionLinkOverrideMap>({});
  const [activeOffers, setActiveOffers] = useState<RewardOffer[]>([]);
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
  const activeCreditCards = useMemo(() => cards.filter(card => !card.isCancelled && (card.type === "credit" || !card.type)), [cards]);

  // ── Load stored transactions on mount ──
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const connections = (await getConnections().catch(() => [])) as PlaidConnection[];
        await pruneStoredTransactionsForPortfolio({ cards, bankAccounts, connections });
        const stored = await getHydratedStoredTransactions();
        if (cancelled) return;
        if (stored?.data?.length) {
          setTransactions(stored.data as TransactionRecord[]);
          setFetchedAt(stored.fetchedAt);
        } else {
          setTransactions([]);
          setFetchedAt(stored?.fetchedAt || null);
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

  // ── Refresh from Plaid ──
  const handleRefresh = useCallback(async () => {
    setRefreshing(true);
    haptic.light();
    try {
      const result = normalizeStoredTransactions(
        (await fetchAllTransactions(
          proEnabled ? 395 : 14,
          proEnabled ? undefined : { maxTransactions: 5, categorizeWithAi: false }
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
  const categories = useMemo(() => buildTransactionCategories(hydratedTransactions), [hydratedTransactions]);
  const accounts = useMemo(() => buildTransactionAccounts(hydratedTransactions), [hydratedTransactions]);
  const availableDateRange = useMemo(() => {
    let min = "";
    let max = "";
    for (const transaction of hydratedTransactions) {
      const dateKey = normalizeTransactionDateKey(transaction.date);
      if (!dateKey) continue;
      if (!min || dateKey < min) min = dateKey;
      if (!max || dateKey > max) max = dateKey;
    }
    return { min, max };
  }, [hydratedTransactions]);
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
  const activeDateRange = useMemo(() => {
    if (timeframe === "custom") {
      return {
        dateFrom: customDateFrom || null,
        dateTo: customDateTo || null,
      };
    }
    const selected = TIMEFRAME_OPTIONS.find(option => option.key === timeframe);
    if (!selected?.months) return { dateFrom: null, dateTo: null };
    const to = new Date();
    const from = new Date(to);
    from.setMonth(from.getMonth() - selected.months);
    return {
      dateFrom: from.toISOString().slice(0, 10),
      dateTo: to.toISOString().slice(0, 10),
    };
  }, [customDateFrom, customDateTo, timeframe]);
  useEffect(() => {
    if (!availableTimeframeOptions.some(option => option.key === timeframe)) {
      setTimeframe("all");
    }
  }, [availableTimeframeOptions, timeframe]);
  useEffect(() => {
    if (timeframe !== "custom" || !availableDateRange.min || !availableDateRange.max) return;
    setCustomDateFrom(value => {
      if (!value) return value;
      if (value < availableDateRange.min) return availableDateRange.min;
      if (value > availableDateRange.max) return availableDateRange.max;
      return value;
    });
    setCustomDateTo(value => {
      if (!value) return value;
      if (value < availableDateRange.min) return availableDateRange.min;
      if (value > availableDateRange.max) return availableDateRange.max;
      return value;
    });
  }, [availableDateRange.max, availableDateRange.min, timeframe]);
  const filtered = useMemo(
    () =>
      filterTransactions(hydratedTransactions, {
        searchQuery,
        activeCategory,
        activeAccount,
        dateFrom: activeDateRange.dateFrom,
        dateTo: activeDateRange.dateTo,
      }),
    [hydratedTransactions, searchQuery, activeCategory, activeAccount, activeDateRange.dateFrom, activeDateRange.dateTo]
  );
  const trackedActiveOffers = useMemo(
    () => hydrateRewardOffersWithTransactions(activeOffers, hydratedTransactions as never[]),
    [activeOffers, hydratedTransactions]
  );
  const rewardAnalysis = useMemo(
    () => analyzeTransactionRewards(filtered, cards, financialConfig?.customValuations, trackedActiveOffers),
    [filtered, cards, financialConfig?.customValuations, trackedActiveOffers]
  );
  const displayTransactions = rewardAnalysis.transactions;
  const grouped = useMemo(
    () => groupTransactionsByDate(displayTransactions, { proEnabled: proEnabled || isDemoLedger, visibleCount }),
    [displayTransactions, isDemoLedger, proEnabled, visibleCount]
  );
  const stats = useMemo(() => buildTransactionStats(displayTransactions), [displayTransactions]);
  const categoryBreakdown = useMemo(
    () => buildCategoryBreakdown(displayTransactions, categoryIconMap),
    [categoryIconMap, displayTransactions]
  );
  const missedOpportunities = rewardAnalysis.summary;
  const reviewingTransaction = useMemo(
    () => displayTransactions.find(transaction => transaction.id === reviewingTransactionId) || null,
    [displayTransactions, reviewingTransactionId]
  );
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
    setReviewingTransactionId(null);
    setPaymentCardSearch("");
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
    if (!proEnabled) return;
    const el = scrollRef.current;
    if (!el) return;
    if (el.scrollTop + el.clientHeight >= el.scrollHeight - 200) {
      setVisibleCount(prev => Math.min(prev + 30, filtered.length));
    }
  }, [filtered.length, proEnabled]);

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
    setSearchQuery("");
    setActiveCategory(null);
    setActiveAccount(null);
    setTimeframe("all");
    setCustomDateFrom("");
    setCustomDateTo("");
    setShowFilters(false);
    setFilterPicker(null);
    setFilterPickerSearch("");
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

  const hasDateFilter = timeframe === "custom" ? Boolean(customDateFrom || customDateTo) : timeframe !== "all";
  const hasFilters = searchQuery || activeCategory || activeAccount || hasDateFilter;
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
  const drawerOpen = Boolean(filterPicker || (reviewingTransaction && reviewingTransaction.rewardComparison));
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
    setFilterPickerSearch("");
  }, [resetDrawerGesture]);
  const closeFilterPicker = useCallback(() => {
    animateDrawerClosed(() => {
      setFilterPicker(null);
      setFilterPickerSearch("");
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

  // ═══════════════════════════════════════════════════════════
  // RENDER
  // ═══════════════════════════════════════════════════════════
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
              {proEnabled ? "Full ledger" : "Ledger preview"}
            </div>
            <div style={{ marginTop: 2, fontSize: 11.5, color: T.text.secondary, fontWeight: 700, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
              {isDemoLedger ? "Sample transactions from the demo household." : proEnabled ? "Search, review, and export synced transactions." : "Free includes 5 synced transactions from one linked institution."}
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
            onUpgrade={() => setShowPaywall(true)}
            label="Full Ledger"
            sublabel="Pro unlocks all synced transactions, exports, and deeper filters"
          />
        </EmptyStateProBannerFrame>
      ) : null}

      {/* ─── EXPORT DROPDOWN ─── */}
      {proEnabled && showExportMenu && (
        <div
          style={{
            position: "absolute",
            top: embedded ? 54 : "calc(env(safe-area-inset-top, 0px) + 56px)",
            right: 16,
            zIndex: 60,
            minWidth: 180,
            background: T.bg.card,
            borderRadius: T.radius.lg,
            border: `1px solid ${T.border.default}`,
            boxShadow: T.shadow.elevated,
            overflow: "hidden",
            animation: "txnSlideDown 0.2s ease-out",
          }}
        >
          <button type="button"
            onClick={handleExportCSV}
            className="txn-export-btn"
            style={{
              display: "flex",
              alignItems: "center",
              gap: 10,
              width: "100%",
              padding: "13px 16px",
              background: "transparent",
              border: "none",
              color: T.text.primary,
              fontSize: 13,
              fontWeight: 600,
              cursor: "pointer",
              borderBottom: `1px solid ${T.border.subtle}`,
              textAlign: "left",
            }}
          >
            <FileSpreadsheet size={16} color={T.status.green} />
            Export as CSV
          </button>
          <button type="button"
            onClick={handleExportJSON}
            className="txn-export-btn"
            style={{
              display: "flex",
              alignItems: "center",
              gap: 10,
              width: "100%",
              padding: "13px 16px",
              background: "transparent",
              border: "none",
              color: T.text.primary,
              fontSize: 13,
              fontWeight: 600,
              cursor: "pointer",
              textAlign: "left",
            }}
          >
            <FileText size={16} color={T.status.blue} />
            Export as JSON
          </button>
        </div>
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
        {!loading && visibleTransactions.length > 0 && (proEnabled || isDemoLedger) && (
          <div
            style={{
              display: "grid",
              gridTemplateColumns: "1fr 1fr",
              gap: 8,
              padding: "10px 16px 8px",
              borderBottom: `1px solid ${T.border.subtle}`,
              background: T.bg.base,
            }}
          >
            <div style={{ minWidth: 0, display: "flex", alignItems: "center", gap: 6, padding: "10px 12px", borderRadius: T.radius.md, background: T.bg.card, border: `1px solid ${T.border.subtle}`, borderTop: sectionOpenStyle(SECTION_TONES.debt).borderTop }}>
              <TrendingDown size={13} color={T.status.red} />
              <span style={{ fontSize: 11, color: T.text.dim, fontWeight: 600 }}>Spent</span>
              <span style={{ fontSize: 13, fontWeight: 800, color: T.text.primary, fontVariantNumeric: "tabular-nums" }}>
                {stats.totalSpent.toLocaleString("en-US", { style: "currency", currency: "USD" })}
              </span>
            </div>
            <div style={{ minWidth: 0, display: "flex", alignItems: "center", gap: 6, padding: "10px 12px", borderRadius: T.radius.md, background: T.bg.card, border: `1px solid ${T.border.subtle}`, borderTop: sectionOpenStyle(SECTION_TONES.cash).borderTop }}>
              <TrendingUp size={13} color={T.status.green} />
              <span style={{ fontSize: 11, color: T.text.dim, fontWeight: 600 }}>Received</span>
              <span style={{ fontSize: 13, fontWeight: 800, color: T.status.green, fontVariantNumeric: "tabular-nums" }}>
                {stats.totalReceived.toLocaleString("en-US", { style: "currency", currency: "USD" })}
              </span>
            </div>
          </div>
        )}

        {/* ─── MISSED OPPORTUNITY RADAR ─── */}
        {!loading && proEnabled && missedOpportunities.totalMissedValue > 0 && (
          <div 
            className="txn-missed-opp-banner"
            style={{
              margin: "10px 16px",
              background: T.bg.card,
              border: `1px solid ${T.status.red}18`,
              borderRadius: T.radius.lg,
              padding: 14,
              display: "flex",
              alignItems: "flex-start",
              gap: 12,
              animation: "txnSlideDown 0.4s cubic-bezier(0.16, 1, 0.3, 1)",
            }}
          >
            <div 
              style={{
                width: 30,
                height: 30,
                borderRadius: 15,
                background: `${T.status.red}18`,
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                flexShrink: 0,
              }}
            >
              <Zap size={15} color={T.status.red} strokeWidth={2.5} />
            </div>
            <div style={{ flex: 1, minWidth: 0 }}>
              <h4 style={{ 
                fontSize: 13, 
                fontWeight: 800, 
                color: T.text.primary, 
                margin: "0 0 4px 0",
                letterSpacing: "0.02em",
                textTransform: "uppercase",
              }}>
                Missed Opportunity
              </h4>
              <p style={{ 
                fontSize: 12, 
                color: T.text.secondary, 
                lineHeight: 1.45,
                margin: 0 
              }}>
                About <strong style={{ color: T.text.primary, fontVariantNumeric: "tabular-nums" }}>{missedOpportunities.totalMissedValue.toLocaleString("en-US", { style: "currency", currency: "USD" })}</strong> in value was left on the table this month across {missedOpportunities.badTxns} transactions. The ledger rows below call out the better card when Catalyst can identify one.
              </p>
            </div>
          </div>
        )}

        {/* ─── SPENDING BREAKDOWN ─── */}
        {!loading && (proEnabled || isDemoLedger) && visibleTransactions.length > 0 && categoryBreakdown.length > 0 && (
          <div
            style={{
              borderTop: sectionOpenStyle(SECTION_TONES.neutral).borderTop,
              borderBottom: `1px solid ${T.border.subtle}`,
              background: T.bg.base,
            }}
          >
            <button type="button"
              onClick={() => {
                haptic.light();
                setShowBreakdown(!showBreakdown);
              }}
              style={{
                width: "100%",
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
                minHeight: 44,
                padding: "10px 16px",
                background: "none",
                border: "none",
                cursor: "pointer",
                color: T.text.dim,
                fontSize: 11,
                fontWeight: 700,
                letterSpacing: "0.04em",
                fontFamily: T.font.mono,
              }}
            >
              <span>SPENDING BREAKDOWN</span>
              <ChevronDown
                size={14}
                style={{
                  transform: showBreakdown ? "rotate(180deg)" : "rotate(0deg)",
                  transition: "transform 0.2s ease",
                }}
              />
            </button>
            {showBreakdown && (
              <div
                style={{
                  padding: "0 16px 12px",
                  display: "flex",
                  flexDirection: "column",
                  gap: 8,
                  animation: "txnSlideDown 0.2s ease-out",
                }}
              >
                {categoryBreakdown.map(({ category, amount, pct, meta }) => {
                  return (
                    <div key={category} style={{ display: "flex", alignItems: "center", gap: 10 }}>
                      <div
                        style={{
                          width: 28,
                          height: 28,
                          borderRadius: 8,
                          background: meta.bg,
                          display: "flex",
                          alignItems: "center",
                          justifyContent: "center",
                          flexShrink: 0,
                        }}
                      >
                        {meta.icon && <meta.icon size={14} color={meta.color} strokeWidth={2} />}
                      </div>
                      <div style={{ flex: 1, minWidth: 0 }}>
                        <div
                          style={{
                            display: "flex",
                            justifyContent: "space-between",
                            alignItems: "baseline",
                            marginBottom: 3,
                          }}
                        >
                      <span
                            style={{
                              fontSize: 11,
                              fontWeight: 700,
                              color: T.text.primary,
                              whiteSpace: "nowrap",
                              overflow: "hidden",
                              textOverflow: "ellipsis",
                            }}
                          >
                            {getCategoryLabel(category)}
                          </span>
                          <span
                            style={{
                              fontSize: 11,
                              fontWeight: 700,
                              color: T.text.dim,
                              fontVariantNumeric: "tabular-nums",
                              flexShrink: 0,
                              marginLeft: 8,
                            }}
                          >
                            {amount.toLocaleString("en-US", { style: "currency", currency: "USD" })}
                            <span style={{ opacity: 0.5, marginLeft: 4 }}>{pct.toFixed(0)}%</span>
                          </span>
                        </div>
                        <div
                          style={{
                            height: 4,
                            borderRadius: 2,
                            background: T.bg.surface,
                            overflow: "hidden",
                          }}
                        >
                          <div
                            style={{
                              width: `${pct}%`,
                              height: "100%",
                              borderRadius: 2,
                              background: meta.color,
                              transition: "width 0.5s ease-out",
                            }}
                          />
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {/* ─── SEARCH BAR ─── */}
        {!loading && visibleTransactions.length > 0 && (proEnabled || isDemoLedger) && (
          <div
            style={{
              padding: "10px 16px",
              borderBottom: `1px solid ${T.border.subtle}`,
              background: T.bg.base,
            }}
          >
            <div
              className="txn-filter-shell"
              style={{
                display: "flex",
                flexDirection: "column",
                gap: 10,
                borderRadius: 0,
                border: "none",
                background: "transparent",
                boxShadow: "none",
                padding: 0,
              }}
            >
              <div style={{ display: "grid", gridTemplateColumns: "minmax(0, 1fr) 36px", gap: 6, alignItems: "center" }}>
                <div
                  style={{
                    display: "flex",
                    alignItems: "center",
                    gap: 8,
                    background: "transparent",
                    borderRadius: 0,
                    padding: "10px 0",
                    border: "none",
                    borderBottom: `1px solid ${showFilters || hasFilters || searchQuery ? T.accent.primary + "42" : T.border.subtle}`,
                    minWidth: 0,
                  }}
                >
                  <Search size={16} color={T.text.dim} style={{ flexShrink: 0 }} />
                  <input
                    ref={searchRef}
                    className="txn-search-input"
                    type="text"
                    placeholder="Search merchant, category, account"
                    value={searchQuery}
                    onChange={e => setSearchQuery(e.target.value)}
                    style={{ color: T.text.primary }}
                  />
                  {searchQuery && (
                    <button type="button"
                      onClick={() => setSearchQuery("")}
                      aria-label="Clear transaction search"
                      style={{
                        background: "transparent",
                        border: "none",
                        borderRadius: 999,
                        cursor: "pointer",
                        padding: 4,
                        display: "flex",
                        color: T.accent.primary,
                        flexShrink: 0,
                      }}
                    >
                      <X size={13} />
                    </button>
                  )}
                </div>
                <button type="button"
                  onClick={() => {
                    haptic.light();
                    setShowFilters(!showFilters);
                  }}
                  aria-label={showFilters ? "Hide transaction filters" : "Show transaction filters"}
                  style={{
                    width: 36,
                    height: 36,
                    minWidth: 36,
                    minHeight: 36,
                    borderRadius: 999,
                    border: "none",
                    background: "transparent",
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "center",
                    cursor: "pointer",
                    color: T.accent.primary,
                    opacity: showFilters || hasFilters ? 1 : 0.72,
                    boxShadow: "none",
                    transition: "transform 0.2s, opacity 0.2s, color 0.2s",
                  }}
                >
                  <Filter size={18} strokeWidth={2.2} />
                </button>
              </div>
              {hasFilters && (
                <div style={{ display: "flex", alignItems: "center", gap: 7, flexWrap: "wrap" }}>
                  <span style={{ fontSize: 10, color: T.text.dim, fontWeight: 800, letterSpacing: "0.06em", textTransform: "uppercase" }}>
                    Active Filters
                  </span>
                  {activeCategory && <span className="txn-active-chip">{getCategoryLabel(activeCategory)}</span>}
                  {activeAccount && <span className="txn-active-chip">{formatAccountLabel(activeAccount)}</span>}
                  {hasDateFilter && (
                    <span className="txn-active-chip">
                      {timeframe === "custom" ? "Custom Range" : selectedTimeframeLabel}
                    </span>
                  )}
                  <button type="button" onClick={clearFilters} className="txn-clear-filters">
                    Clear
                  </button>
                </div>
              )}
            </div>
          </div>
        )}

        {/* ─── FILTER PILLS ─── */}
        {(proEnabled || isDemoLedger) && showFilters && (
          <div
            style={{
              padding: "0 16px 14px",
              borderTop: `1px solid ${T.accent.primary}24`,
              borderBottom: `1px solid ${T.accent.primary}26`,
              background: `linear-gradient(180deg, ${T.bg.surface}42, ${T.bg.base})`,
              boxShadow: `inset 0 1px 0 ${T.accent.primary}10, 0 18px 28px -30px rgba(0, 0, 0, 0.9)`,
              marginBottom: 10,
              animation: "txnSlideDown 0.2s ease-out",
            }}
          >
            <div className="txn-filter-panel">
              <div className="txn-filter-panel-heading">
                <div>
                  <span className="txn-filter-kicker">Ledger Filters</span>
                  <div className="txn-filter-title">Refine Transaction History</div>
                </div>
                {hasFilters && (
                  <button type="button" onClick={clearFilters} className="txn-clear-filters">
                    Clear All
                  </button>
                )}
              </div>

              <div className="txn-filter-section">
                <div className="txn-filter-label-row">
                  <Calendar size={13} />
                  <span>Timeframe</span>
                </div>
                <div className="txn-filter-history-note">{availableHistoryLabel}</div>
                <div className="txn-filter-chip-grid">
                  {availableTimeframeOptions.map(option => {
                    const active = timeframe === option.key;
                    return (
                      <button
                        type="button"
                        key={option.key}
                        onClick={() => {
                          haptic.light();
                          setTimeframe(option.key);
                        }}
                        className="txn-filter-pill"
                        data-active={String(active)}
                      >
                        {option.label}
                      </button>
                    );
                  })}
                </div>
                {timeframe === "custom" && (
                  <div className="txn-date-range-grid">
                    <label className="txn-date-field">
                      <span>Start Date</span>
                      <input
                        type="date"
                        value={customDateFrom}
                        min={availableDateRange.min || undefined}
                        max={availableDateRange.max || undefined}
                        onChange={e => setCustomDateFrom(clampCustomDate(e.target.value))}
                      />
                    </label>
                    <label className="txn-date-field">
                      <span>End Date</span>
                      <input
                        type="date"
                        value={customDateTo}
                        min={availableDateRange.min || undefined}
                        max={availableDateRange.max || undefined}
                        onChange={e => setCustomDateTo(clampCustomDate(e.target.value))}
                      />
                    </label>
                  </div>
                )}
              </div>

              <div className="txn-filter-section">
                <div className="txn-filter-label-row">
                  <Filter size={13} />
                  <span>Categories</span>
                  {activeCategory && (
                    <button type="button" className="txn-filter-inline-clear" onClick={() => setActiveCategory(null)}>
                      Clear
                    </button>
                  )}
                </div>
                <button
                  type="button"
                  className="txn-filter-select-button"
                  data-active={String(Boolean(activeCategory))}
                  onClick={() => openFilterPicker("category")}
                >
                  <span>
                    <strong>{selectedCategoryLabel}</strong>
                    <small>{categories.length} categor{categories.length === 1 ? "y" : "ies"} available</small>
                  </span>
                  <ChevronDown size={16} />
                </button>
              </div>

              <div className="txn-filter-section">
                <div className="txn-filter-label-row">
                  <CreditCard size={13} />
                  <span>Accounts</span>
                  {activeAccount && (
                    <button type="button" className="txn-filter-inline-clear" onClick={() => setActiveAccount(null)}>
                      Clear
                    </button>
                  )}
                </div>
                <button
                  type="button"
                  className="txn-filter-select-button"
                  data-active={String(Boolean(activeAccount))}
                  onClick={() => openFilterPicker("account")}
                >
                  <span>
                    <strong>{selectedAccountLabel}</strong>
                    <small>{accounts.length} account{accounts.length === 1 ? "" : "s"} available</small>
                  </span>
                  <ChevronDown size={16} />
                </button>
              </div>
            </div>
          </div>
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
                    <div style={{ display: "flex", flexWrap: "wrap", justifyContent: "center", gap: 10 }}>
                      {hasPlaidConnections && !needsReconnectOnly && (
                        <button type="button"
                          onClick={handleRefresh}
                          disabled={refreshing}
                          className="hover-lift btn-secondary"
                          style={{
                            padding: "12px 20px",
                            minWidth: EMPTY_STATE_ACTION_MIN_WIDTH,
                            minHeight: 44,
                            borderRadius: T.radius.md,
                            fontSize: 13,
                            fontWeight: 800,
                            opacity: refreshing ? 0.7 : 1,
                          }}
                        >
                          {refreshing ? "Syncing..." : "Sync Transactions"}
                        </button>
                      )}
                      {onConnectPlaid && (
                        <button type="button"
                          onClick={async () => {
                            haptic.light();
                            await onConnectPlaid();
                            const connections = (await getConnections()) as PlaidConnection[];
                            setPlaidConnections(connections || []);
                            if ((connections || []).length > 0) {
                              void handleRefresh();
                            }
                          }}
                          className="hover-lift btn-secondary"
                          style={{
                            padding: "12px 20px",
                            minWidth: EMPTY_STATE_ACTION_MIN_WIDTH,
                            minHeight: 44,
                            borderRadius: T.radius.md,
                            fontSize: 13,
                            fontWeight: 800,
                            border: "none",
                            background: T.accent.gradient,
                            color: "#fff",
                            boxShadow: T.shadow.card,
                          }}
                        >
                          {hasPlaidConnections ? "Connect Another Plaid Account" : "Connect with Plaid"}
                        </button>
                      )}
                    </div>
                    <EmptyStateDemoAction onDemoAudit={onDemoAudit} demoActive={Boolean((financialConfig as { isDemoConfig?: boolean } | null | undefined)?.isDemoConfig)} />
                  </div>
                }
              />
          </EmptyStateTopAnchor>
        ) : filtered.length === 0 ? (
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
          <>
            {grouped.map((group, gi) => (
              <div key={group.date}>
                {/* Sticky Date Header */}
                <div
                  className="txn-date-header"
                  style={{
                    display: "flex",
                    justifyContent: "space-between",
                    alignItems: "center",
                    padding: "8px 16px",
                    background: T.bg.navGlass,
                    borderBottom: `1px solid ${T.border.subtle}`,
                    animationDelay: `${gi * 0.03}s`,
                  }}
                >
                  <span
                    style={{
                      fontSize: 12,
                      fontWeight: 800,
                      color: T.text.primary,
                      letterSpacing: "0.01em",
                    }}
                  >
                    {formatDateHeader(group.date)}
                  </span>
                  <div style={{ display: "flex", gap: 10, alignItems: "center" }}>
                    {group.creditTotal > 0 && (
                      <span
                        style={{
                          fontSize: 11,
                          fontWeight: 700,
                          color: T.status.green,
                          fontVariantNumeric: "tabular-nums",
                        }}
                      >
                        +{group.creditTotal.toLocaleString("en-US", { style: "currency", currency: "USD" })}
                      </span>
                    )}
                    <span
                      style={{
                        fontSize: 11,
                        fontWeight: 700,
                        color: T.text.dim,
                        fontVariantNumeric: "tabular-nums",
                      }}
                    >
                      −{group.total.toLocaleString("en-US", { style: "currency", currency: "USD" })}
                    </span>
                  </div>
                </div>

                {/* Transaction Rows */}
                {group.txns.map((txn, ti) => {
                  return (
                    <TransactionRow
                      key={txn.id || `${group.date}-${ti}`}
                      txn={txn}
                      animationDelay={`${(gi * 5 + ti) * 0.02}s`}
                      categoryIconMap={categoryIconMap}
                      isReviewing={reviewingTransactionId === txn.id}
                      onRemove={isDemoLedger ? undefined : handleRemoveTransaction}
                      onToggleReview={() => {
                        setPaymentCardSearch("");
                        setReviewingTransactionId(reviewingTransactionId === txn.id ? null : txn.id || null);
                      }}
                    />
                  );
                })}
              </div>
            ))}

            {/* Pro Teaser Banner */}
            {!embedded && !proEnabled && !isDemoLedger && visibleTransactions.length > 0 && (
              <div style={{ padding: "8px 16px 24px" }}>
                <Card
                  style={{
                    background: `linear-gradient(135deg, ${T.bg.card}, ${T.accent.primary}0F)`,
                    border: `1px solid ${T.border.subtle}`,
                    display: "flex",
                    flexDirection: "column",
                    alignItems: "stretch",
                    textAlign: "left",
                    padding: 18,
                    gap: 14,
                  }}
                >
                  <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
                    <div
                      style={{
                        width: 42,
                        height: 42,
                        borderRadius: 14,
                        background: `${T.accent.primary}18`,
                        border: `1px solid ${T.accent.primary}20`,
                        display: "flex",
                        alignItems: "center",
                        justifyContent: "center",
                        flexShrink: 0,
                      }}
                    >
                      <Lock size={20} color={T.accent.primary} />
                    </div>
                    <div>
                      <div style={{ fontSize: 10, fontWeight: 900, color: T.accent.primary, fontFamily: T.font.mono, letterSpacing: "0.08em", marginBottom: 3 }}>
                        PRO LEDGER
                      </div>
                      <h4 style={{ fontSize: 16, fontWeight: 800, color: T.text.primary, margin: 0 }}>
                      Unlock Full Ledger
                      </h4>
                    </div>
                  </div>
                  <div>
                    <p style={{ fontSize: 13, color: T.text.secondary, margin: 0, lineHeight: 1.55 }}>
                      Free includes a live 5-transaction preview for one linked institution. Upgrade to Pro for full
                      multi-account search, deeper filtering, export, and the complete ledger.
                    </p>
                  </div>
                  <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10, flexWrap: "wrap" }}>
                    <div style={{ fontSize: 11, color: T.text.dim, lineHeight: 1.45 }}>
                      Better for cleanup, audits, and recurring-spend analysis.
                    </div>
                    <button type="button"
                      onClick={() => { haptic.medium(); setShowPaywall(true); }}
                      style={{
                        padding: "10px 14px",
                        borderRadius: 12,
                        border: `1px solid ${T.accent.primary}2a`,
                        background: `${T.accent.primary}14`,
                        color: T.accent.primary,
                        fontSize: 12,
                        fontWeight: 800,
                        cursor: "pointer",
                      }}
                    >
                      See Pro
                    </button>
                  </div>
                </Card>
              </div>
            )}

            {showPaywall && (
              <Suspense fallback={null}>
                <LazyProPaywall onClose={() => setShowPaywall(false)} source="ledger" />
              </Suspense>
            )}

            {/* Load More */}
            {proEnabled && visibleCount < filtered.length && (
              <div style={{ padding: "16px", display: "flex", justifyContent: "center" }}>
                <button type="button"
                  onClick={() => setVisibleCount(v => v + 50)}
                  style={{
                    display: "flex",
                    alignItems: "center",
                    gap: 6,
                    padding: "10px 24px",
                    borderRadius: T.radius.lg,
                    border: `1px solid ${T.border.default}`,
                    background: T.bg.surface,
                    color: T.text.secondary,
                    fontSize: 12,
                    fontWeight: 700,
                    cursor: "pointer",
                    fontFamily: T.font.mono,
                  }}
                >
                  <ChevronDown size={14} />
                  Show More ({filtered.length - visibleCount} remaining)
                </button>
              </div>
            )}

            {/* Footer */}
            <div
              style={{
                padding: "16px",
                textAlign: "center",
                fontSize: 10,
                color: T.text.muted,
                fontFamily: T.font.mono,
              }}
            >
              {stats.count} transaction{stats.count !== 1 ? "s" : ""}
              {fetchedAt &&
                ` · Updated ${new Date(fetchedAt).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}`}
            </div>
          </>
        )}
      </div>
      {filterPicker && (
        <div
          className="txn-payment-drawer-backdrop"
          onMouseDown={event => event.stopPropagation()}
          onTouchStart={event => event.stopPropagation()}
          onTouchMove={event => event.stopPropagation()}
          onTouchEnd={event => event.stopPropagation()}
        >
          <section
            ref={drawerElementRef}
            className="txn-payment-drawer txn-filter-picker-drawer"
            aria-label={filterPicker === "category" ? "Select transaction category" : "Select transaction account"}
            onMouseDown={event => event.stopPropagation()}
            onTouchStart={stopDrawerTouchPropagation}
            onTouchMove={stopDrawerTouchPropagation}
            onTouchEnd={stopDrawerTouchPropagation}
          >
            <div
              className="txn-payment-drawer-swipe-surface"
              aria-label="Swipe down from the drawer header to close"
              onTouchStart={handleDrawerTouchStart}
              onTouchMove={handleDrawerTouchMove}
              onTouchEnd={event => handleDrawerDragEnd(event, closeFilterPicker)}
            >
              <div className="txn-payment-drawer-drag-zone">
                <div className="txn-payment-drawer-grabber" />
              </div>
              <div className="txn-payment-drawer-header">
                <div>
                  <span className="txn-filter-kicker">
                    {filterPicker === "category" ? "Transaction Category" : "Transaction Account"}
                  </span>
                  <h3>{filterPicker === "category" ? "Choose Category" : "Choose Account"}</h3>
                  <p>
                    {filterPicker === "category"
                      ? "Filter ledger activity by a clean transaction category."
                      : "Filter ledger activity by the exact linked or manual account label."}
                  </p>
                </div>
                <button
                  type="button"
                  className="txn-payment-drawer-close"
                  aria-label="Close filter selector"
                  onClick={closeFilterPicker}
                >
                  <X size={18} />
                </button>
              </div>
            </div>

            <div className="txn-payment-search">
              <Search size={17} />
              <input
                type="text"
                value={filterPickerSearch}
                onChange={event => setFilterPickerSearch(event.target.value)}
                placeholder={filterPicker === "category" ? "Search categories" : "Search accounts"}
                autoComplete="off"
              />
              {filterPickerSearch && (
                <button type="button" aria-label="Clear filter search" onClick={() => setFilterPickerSearch("")}>
                  <X size={14} />
                </button>
              )}
            </div>

            <div className="txn-filter-picker-list">
              <button
                type="button"
                className="txn-filter-picker-choice"
                data-active={String(filterPicker === "category" ? !activeCategory : !activeAccount)}
                onClick={() => {
                  if (filterPicker === "category") setActiveCategory(null);
                  else setActiveAccount(null);
                  closeFilterPicker();
                }}
              >
                {filterPicker === "category" ? <Filter size={18} /> : <CreditCard size={18} />}
                <span>
                  <strong>{filterPicker === "category" ? "All Categories" : "All Accounts"}</strong>
                  <small>Show every retained transaction</small>
                </span>
                {(filterPicker === "category" ? !activeCategory : !activeAccount) && <Check size={17} />}
              </button>

              {filterPicker === "category" ? (
                categoryPickerOptions.length ? (
                  categoryPickerOptions.map(category => {
                    const active = activeCategory === category;
                    const meta = getCategoryMeta(category, categoryIconMap);
                    return (
                      <button
                        type="button"
                        key={category}
                        className="txn-filter-picker-choice"
                        data-active={String(active)}
                        onClick={() => {
                          setActiveCategory(category);
                          closeFilterPicker();
                        }}
                      >
                        {meta.icon ? <meta.icon size={18} color={meta.color} /> : <Filter size={18} />}
                        <span>
                          <strong>{getCategoryLabel(category)}</strong>
                          <small>Category filter</small>
                        </span>
                        {active && <Check size={17} />}
                      </button>
                    );
                  })
                ) : (
                  <div className="txn-payment-empty">No categories match that search.</div>
                )
              ) : accountPickerGroups.length ? (
                accountPickerGroups.map(group => (
                  <div className="txn-filter-picker-group" key={group.label}>
                    <div className="txn-filter-picker-group-label">{group.label}</div>
                    {group.items.map(account => {
                      const active = activeAccount === account.raw;
                      return (
                        <button
                          type="button"
                          key={account.raw}
                          className="txn-filter-picker-choice"
                          data-active={String(active)}
                          onClick={() => {
                            setActiveAccount(account.raw);
                            closeFilterPicker();
                          }}
                        >
                          <BrandMark identifier={group.label || account.raw} kind="institution" size="sm" fallback={account.name} />
                          <span>
                            <strong>{account.name}</strong>
                            <small>Account filter</small>
                          </span>
                          {active && <Check size={17} />}
                        </button>
                      );
                    })}
                  </div>
                ))
              ) : (
                <div className="txn-payment-empty">No accounts match that search.</div>
              )}
            </div>
          </section>
        </div>
      )}
      {reviewingTransaction && reviewingTransaction.rewardComparison && (
        <div
          className="txn-payment-drawer-backdrop"
          onMouseDown={event => event.stopPropagation()}
          onTouchStart={event => event.stopPropagation()}
          onTouchMove={event => event.stopPropagation()}
          onTouchEnd={event => event.stopPropagation()}
        >
          <section
            ref={drawerElementRef}
            className="txn-payment-drawer"
            aria-label="Select payment card"
            onMouseDown={(event) => event.stopPropagation()}
            onTouchStart={stopDrawerTouchPropagation}
            onTouchMove={stopDrawerTouchPropagation}
            onTouchEnd={stopDrawerTouchPropagation}
          >
            <div
              className="txn-payment-drawer-swipe-surface"
              aria-label="Swipe down from the drawer header to close"
              onTouchStart={handleDrawerTouchStart}
              onTouchMove={handleDrawerTouchMove}
              onTouchEnd={event => handleDrawerDragEnd(event, closePaymentDrawer)}
            >
              <div className="txn-payment-drawer-drag-zone">
                <div className="txn-payment-drawer-grabber" />
              </div>
              <div className="txn-payment-drawer-header">
                <div>
                  <span className="txn-filter-kicker">Payment Method</span>
                  <h3>Select Payment Card</h3>
                  <p>
                    Set what paid for {reviewingTransaction.description || reviewingTransaction.name || "this transaction"} so rewards and
                    account labels stay accurate.
                  </p>
                </div>
                <button
                  type="button"
                  className="txn-payment-drawer-close"
                  aria-label="Close payment card selector"
                  onClick={closePaymentDrawer}
                >
                  <X size={18} />
                </button>
              </div>
            </div>

            <div className="txn-payment-drawer-summary">
              <span>{reviewingTransaction.accountName || reviewingTransaction.institution || "Current source"}</span>
              <strong>
                Best available: {reviewingTransaction.optimalCard?.name || "No card match"} ·{" "}
                {formatRewardRate(reviewingTransaction.rewardComparison.optimalYield)}
              </strong>
            </div>

            <div className="txn-payment-search">
              <Search size={17} />
              <input
                type="text"
                value={paymentCardSearch}
                onChange={(event) => setPaymentCardSearch(event.target.value)}
                placeholder="Search cards"
                autoComplete="off"
              />
              {paymentCardSearch && (
                <button type="button" aria-label="Clear card search" onClick={() => setPaymentCardSearch("")}>
                  <X size={14} />
                </button>
              )}
            </div>

            <div className="txn-payment-primary-actions">
              <button
                type="button"
                className="txn-payment-option"
                data-active={String(Boolean(reviewingTransaction.linkedBankAccountId && !reviewingTransaction.linkedCardId))}
                onClick={() =>
                  void handleOverrideTransactionLink(reviewingTransaction, {
                    linkedCardId: null,
                    linkedBankAccountId: reviewingTransaction.linkedBankAccountId || "manual-bank",
                  })
                }
              >
                <BrandMark identifier={reviewingTransaction.institution || reviewingTransaction.accountName || "Bank Account"} kind="institution" size="sm" fallback={reviewingTransaction.accountName || "Bank Account"} />
                <span>
                  <strong>Use Bank Account</strong>
                  <small>{reviewingTransaction.accountName || "Debit or cash transaction"}</small>
                </span>
                {reviewingTransaction.linkedBankAccountId && !reviewingTransaction.linkedCardId && <Check size={17} />}
              </button>
              <button
                type="button"
                className="txn-payment-option"
                data-active={String(!reviewingTransaction.linkedCardId && !reviewingTransaction.linkedBankAccountId)}
                onClick={() =>
                  void handleOverrideTransactionLink(reviewingTransaction, {
                    linkedCardId: null,
                    linkedBankAccountId: null,
                  })
                }
              >
                <BadgePercent size={18} />
                <span>
                  <strong>Auto Match</strong>
                  <small>Let Catalyst use the linked account</small>
                </span>
                {!reviewingTransaction.linkedCardId && !reviewingTransaction.linkedBankAccountId && <Check size={17} />}
              </button>
            </div>

            <div className="txn-payment-card-list">
              {cardGroups.length ? (
                cardGroups.map((group) => (
                  <div className="txn-payment-card-group" key={group.label}>
                    <div className="txn-payment-card-group-label">{group.label}</div>
                    {group.cards.map((cardOption) => {
                      const cardId = String(cardOption.id);
                      const isActive = reviewingTransaction.linkedCardId === cardId;
                      return (
                        <button
                          type="button"
                          className="txn-payment-card-choice"
                          data-active={String(isActive)}
                          key={cardId}
                          onClick={() =>
                            void handleOverrideTransactionLink(reviewingTransaction, {
                              linkedCardId: cardId,
                              linkedBankAccountId: null,
                            })
                          }
                        >
                          <RewardCardVisual card={cardOption} size="mini" subtitle={cardOption.last4 || cardOption.mask ? `•••• ${cardOption.last4 || cardOption.mask}` : "Tracked"} style={{ width: 48, height: 30, borderRadius: 7, boxShadow: "none", flexShrink: 0 }} />
                          <span>
                            <strong>{getShortCardLabel(activeCreditCards, cardOption) || cardOption.nickname || cardOption.name}</strong>
                            <small>{cardOption.last4 || cardOption.mask ? `•••• ${cardOption.last4 || cardOption.mask}` : "Tracked card"}</small>
                          </span>
                          {isActive && <Check size={17} />}
                        </button>
                      );
                    })}
                  </div>
                ))
              ) : (
                <div className="txn-payment-empty">No cards match that search.</div>
              )}
            </div>
          </section>
        </div>
      )}
    </div>
  );
}
