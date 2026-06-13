import { Suspense,lazy,memo,useCallback,useEffect,useMemo,useRef,useState } from "react";
import type { BankAccount,CatalystCashConfig,NonCardDebt,PlaidInvestmentAccount,Card as PortfolioCard,Renewal } from "../../types/index.js";
import { T } from "../constants.js";
import { haptic } from "../haptics.js";
import { clearDeletedManualHolding } from "../investmentHoldings.js";
import { log } from "../logger.js";
import {
  buildPortfolioDuplicateReviewGroups,
  findLikelyBankDuplicates,
  findLikelyCardDuplicates,
  reviewPlaidDuplicateCandidates,
  setDuplicateGroupAcknowledged,
} from "../plaidDuplicateResolution.js";
import {
  AlertTriangle,
  CheckCircle,
  CreditCard,
  Link2,
  Plus,
  RefreshCw,
  Vault,
} from "../icons";
import {
  applyBalanceSync,
  autoMatchAccounts,
  connectBank,
  fetchBalancesAndLiabilities,
  fetchInvestmentHoldings,
  getConnections,
  mergeInvestmentHoldingsIntoPlaidInvestments,
  purgeBrokenConnections,
  reassignStoredPlaidLink,
  saveConnectionLinks,
} from "../plaid/portfolioFlow.js";
import BankAccountsSection from "../portfolio/BankAccountsSection.js";
import CreditCardsSection from "../portfolio/CreditCardsSection.js";
import CreditUtilizationWidget from "../portfolio/CreditUtilizationWidget.js";
import EmptyState from "../components/EmptyState.js";
import EmptyStateTopAnchor, { EMPTY_STATE_ACTION_MIN_WIDTH, EMPTY_STATE_FLUSH_TOP_PADDING, EMPTY_STATE_STAGE_MAX_WIDTH, EmptyStateDemoAction, EmptyStateProBannerFrame } from "../components/EmptyStateTopAnchor.js";
import {
  formatPlaidSyncDateTimeLabel,
  getLatestPlaidSyncDate,
  groupPlaidSyncIssues,
  getStalePlaidInstitutions,
  splitPlaidInstitutionsByReconnect,
  summarizeReconnectRequired,
  trackPlaidStaleSnapshotSeen,
} from "../portfolio/plaidStatus.js";
import { formatPlaidSyncDateShort,PLAID_STALE_SYNC_THRESHOLD_MS,usePlaidSync } from "../usePlaidSync.js";
import { fmt } from "../utils.js";
import { appendOtherAssetToConfig, appendSavingsGoalToConfig } from "../portfolio/addTrackedEntity.js";
import { SECTION_TONES, sectionOpenStyle } from "../sectionFrame.js";
import { shouldShowGating } from "../subscription.js";
import ProBanner from "./ProBanner.js";
const InvestmentsSection = lazy(() => import("../portfolio/InvestmentsSection.js"));
const OtherAssetsSection = lazy(() => import("../portfolio/OtherAssetsSection.js"));
const TransactionsSection = lazy(() => import("../portfolio/TransactionsSection.js"));
const AddAccountSheet = lazy(() => import("./AddAccountSheet.js"));
const LazyProPaywall = lazy(() => import("./ProPaywall.js"));

const ENABLE_PLAID = true;
const BREAKDOWN_LABEL_STYLE = { fontSize: 10, fontWeight: 750, color: T.text.dim, letterSpacing: "0.08em", textTransform: "uppercase" as const, marginBottom: 3, fontFamily: T.font.mono };
// One-time cleanup flag — runs once per app session
let _purgeDone = false;

function mergeUniqueById<T extends { id?: string | null }>(existing: T[] = [], incoming: T[] = []) {
  if (!incoming.length) return existing;
  const map = new Map(existing.map(item => [item.id, item]));
  for (const item of incoming) {
    if (item.id && !map.has(item.id)) map.set(item.id, item);
  }
  return Array.from(map.values());
}

function reviewManualCardDuplicate(cards: PortfolioCard[], draft: { institution: string; name: string; nickname?: string }) {
  const matches = findLikelyCardDuplicates(cards, draft);
  if (matches.length !== 1) return null;
  const existing = matches[0]?.card;
  if (!existing?.id) return null;
  const replace = window.confirm(
    `This looks similar to your existing card "${existing.nickname || existing.name}".\n\nPress OK to update that card instead of adding a duplicate.\nPress Cancel to keep both.`
  );
  return replace ? existing.id : null;
}

function reviewManualBankDuplicate(bankAccounts: BankAccount[], draft: { bank: string; accountType: string; name: string }) {
  const matches = findLikelyBankDuplicates(bankAccounts, draft);
  if (matches.length !== 1) return null;
  const existing = matches[0]?.account;
  if (!existing?.id) return null;
  const replace = window.confirm(
    `This looks similar to your existing account "${existing.name}".\n\nPress OK to update that account instead of adding a duplicate.\nPress Cancel to keep both.`
  );
  return replace ? existing.id : null;
}

function remapRenewalPaymentIds(
  renewals: Renewal[] = [],
  kind: "card" | "bank",
  fromId: string,
  toId: string,
): Renewal[] {
  return renewals.map((renewal) => {
    if (kind === "card") {
      const linkedCardId = String(renewal?.linkedCardId || "").trim();
      const chargedToId = String(renewal?.chargedToId || "").trim();
      const chargedToType = String(renewal?.chargedToType || "").trim().toLowerCase();
      if (linkedCardId !== fromId && !(chargedToType === "card" && chargedToId === fromId)) return renewal;
      const nextRenewal: Renewal = { ...renewal };
      if (linkedCardId === fromId) nextRenewal.linkedCardId = toId;
      if (chargedToType === "card" && chargedToId === fromId) nextRenewal.chargedToId = toId;
      return nextRenewal;
    }

    const chargedToId = String(renewal?.chargedToId || "").trim();
    const chargedToType = String(renewal?.chargedToType || "").trim().toLowerCase();
    if (!(chargedToType === "bank" && chargedToId === fromId)) return renewal;
    return {
      ...renewal,
      chargedToId: toId,
    };
  });
}

import { useAudit } from "../contexts/AuditContext.js";
import { useNavigation } from "../contexts/NavigationContext.js";
import { PortfolioContext,usePortfolio } from "../contexts/PortfolioContext.js";
import { useSettings } from "../contexts/SettingsContext.js";
import useDashboardData from "../dashboard/useDashboardData.js";
import { useResponsiveLayout } from "../hooks/useResponsiveLayout.js";
import { usePrivacyMode } from "../privacyDisplay.js";
import type { PortfolioCollapsedSections } from "../portfolio/types.js";

type AddSheetStep = "goal" | "asset" | "debt" | null;
type PlaidConnectResult = "success" | "error" | null;
interface PlaidImportNotice {
  importedCount: number;
  ambiguousDuplicateCount: number;
}

interface CardPortfolioTabProps {
  proEnabled?: boolean;
  embedded?: boolean;
  privacyMode?: boolean;
  themeTick?: number;
  onDemoAudit?: () => void;
}

interface PlaidConnectionLike {
  id?: string;
  _needsReconnect?: boolean;
}

function isPlaidLinkedItem(item?: { _plaidAccountId?: unknown; _plaidConnectionId?: unknown } | null): boolean {
  return Boolean(
    String(item?._plaidAccountId || "").trim() ||
    String(item?._plaidConnectionId || "").trim()
  );
}

function getSyncIssueAccent(message = "") {
  if (/reconnect/i.test(message)) return T.status.red;
  if (/processing/i.test(message)) return T.status.blue;
  return T.status.amber;
}

function getSyncIssueBadge(message = "") {
  if (/reconnect/i.test(message)) return "Reconnect";
  if (/processing/i.test(message)) return "Pending";
  return "Cached";
}

export default memo(function CardPortfolioTab({ proEnabled = false, embedded = false, privacyMode: _privacyModeTick = false, themeTick: _themeTick = 0, onDemoAudit }: CardPortfolioTabProps) {
  const privacyMode = usePrivacyMode();
  void _privacyModeTick;
  void _themeTick;
  void privacyMode;
  const { isNarrowPhone, isTablet } = useResponsiveLayout();
  const { current } = useAudit();
  const { navState, clearNavState } = useNavigation();
  const portfolioContext = usePortfolio();
  const isTest = current?.isTest;

  const cards: PortfolioCard[] = isTest ? current.demoPortfolio?.cards || [] : portfolioContext.cards;
  const setCards = isTest ? () => { } : portfolioContext.setCards;
  const bankAccounts: BankAccount[] = isTest ? current.demoPortfolio?.bankAccounts || [] : portfolioContext.bankAccounts;
  const setBankAccounts = isTest ? () => { } : portfolioContext.setBankAccounts;
  const renewals = isTest ? current.demoPortfolio?.renewals || [] : portfolioContext.renewals;
  const setRenewals = isTest ? () => { } : portfolioContext.setRenewals;
  const isPortfolioReady = isTest ? true : portfolioContext.isPortfolioReady;

  const { cardCatalog } = portfolioContext;
  const { financialConfig = {} as CatalystCashConfig, setFinancialConfig } = useSettings();
  const [plaidReconnectStatus, setPlaidReconnectStatus] = useState<Map<string, boolean>>(new Map());
  const [showPaywall, setShowPaywall] = useState(false);
  const [showSetupGlow, setShowSetupGlow] = useState(false);
  const plaidInvestments = useMemo(
    () => (Array.isArray(financialConfig?.plaidInvestments) ? financialConfig.plaidInvestments : []),
    [financialConfig?.plaidInvestments]
  );
  const plaidLinkedItems = useMemo(
    () => [
      ...cards.filter(isPlaidLinkedItem),
      ...bankAccounts.filter(isPlaidLinkedItem),
      ...plaidInvestments.filter(isPlaidLinkedItem),
    ],
    [bankAccounts, cards, plaidInvestments]
  );
  const hasPlaidLinkedItems = plaidLinkedItems.length > 0;
  const hasManualPortfolioItems = Boolean(
    cards.length > 0 ||
    bankAccounts.length > 0 ||
    renewals.length > 0 ||
    (Array.isArray(financialConfig?.savingsGoals) && financialConfig.savingsGoals.length > 0) ||
    (Array.isArray(financialConfig?.nonCardDebts) && financialConfig.nonCardDebts.length > 0) ||
    (Array.isArray(financialConfig?.otherAssets) && financialConfig.otherAssets.length > 0) ||
    Object.values(financialConfig?.holdings || {}).some((bucket) => Array.isArray(bucket) && bucket.length > 0) ||
    Number(financialConfig?.investmentBrokerage || 0) > 0 ||
    Number(financialConfig?.investmentRoth || 0) > 0 ||
    Number(financialConfig?.k401Balance || 0) > 0 ||
    Number(financialConfig?.hsaBalance || 0) > 0
  );
  const hasAnyPortfolioItems = hasManualPortfolioItems || hasPlaidLinkedItems;

  useEffect(() => {
    const requested = navState as { setupHighlight?: string | null } | null;
    if (requested?.setupHighlight !== "portfolio-vault") return;
    setShowSetupGlow(true);
    clearNavState();
  }, [clearNavState, navState]);

  useEffect(() => {
    if (!showSetupGlow) return undefined;
    const timer = window.setTimeout(() => setShowSetupGlow(false), 2200);
    return () => window.clearTimeout(timer);
  }, [showSetupGlow]);

  // Bring in unified master metrics globally calculated
  const { portfolioMetrics, movePlan } = useDashboardData();
  const lastPlaidSyncAt = useMemo(() => getLatestPlaidSyncDate(plaidLinkedItems), [plaidLinkedItems]);
  const lastPlaidSyncLabel = useMemo(() => formatPlaidSyncDateTimeLabel(lastPlaidSyncAt), [lastPlaidSyncAt]);
  const lastPlaidSyncDateShort = useMemo(
    () => formatPlaidSyncDateShort(lastPlaidSyncAt),
    [lastPlaidSyncAt]
  );
  const stalePlaidInstitutions = useMemo(() => getStalePlaidInstitutions(plaidLinkedItems), [plaidLinkedItems]);
  const stalePlaidBreakdown = useMemo(
    () => splitPlaidInstitutionsByReconnect(stalePlaidInstitutions, plaidReconnectStatus),
    [stalePlaidInstitutions, plaidReconnectStatus]
  );
  // A "connected but cached" institution is one whose Plaid balance-freshness lags
  // the freshest sibling. Right after a manual full refresh, Plaid frequently throttles
  // some institutions, so they would instantly read "cached" even though the user just
  // refreshed. Suppress that pill for a grace window after the most recent sync so we
  // don't nag immediately post-refresh. Reconnect prompts are never suppressed.
  const recentlyRefreshed = useMemo(() => {
    if (!lastPlaidSyncAt) return false;
    return Date.now() - lastPlaidSyncAt.getTime() < PLAID_STALE_SYNC_THRESHOLD_MS;
  }, [lastPlaidSyncAt]);
  const connectedButCachedEntries = useMemo(
    () => (recentlyRefreshed ? [] : stalePlaidBreakdown.connectedButCached),
    [recentlyRefreshed, stalePlaidBreakdown.connectedButCached]
  );
  const staleConnectedNameSummary = useMemo(() => {
    if (!connectedButCachedEntries.length) return null;
    const preview = connectedButCachedEntries.slice(0, 2).map((entry) => entry.name).join(", ");
    return connectedButCachedEntries.length > 2
      ? `${preview}, and ${connectedButCachedEntries.length - 2} more`
      : preview;
  }, [connectedButCachedEntries]);
  const reconnectRequiredSummary = useMemo(() => {
    return summarizeReconnectRequired(stalePlaidBreakdown.reconnectRequired);
  }, [stalePlaidBreakdown]);
  const staleSnapshotExposureEntries = useMemo(
    () => [
      ...connectedButCachedEntries,
      ...stalePlaidBreakdown.reconnectRequired,
    ],
    [connectedButCachedEntries, stalePlaidBreakdown.reconnectRequired]
  );

  useEffect(() => {
    if (!staleSnapshotExposureEntries.length) return;
    void trackPlaidStaleSnapshotSeen({
      surface: "portfolio",
      entries: staleSnapshotExposureEntries,
      connectionCount: staleSnapshotExposureEntries.length,
      reconnectRequired: stalePlaidBreakdown.reconnectRequired.length > 0,
    });
  }, [stalePlaidBreakdown.reconnectRequired.length, staleSnapshotExposureEntries]);

  const duplicateReviewGroups = useMemo(
    () =>
      buildPortfolioDuplicateReviewGroups({
        cards,
        bankAccounts,
        acknowledgedKeys: financialConfig?.acknowledgedDuplicateKeys || [],
      }),
    [cards, bankAccounts, financialConfig?.acknowledgedDuplicateKeys]
  );
  const portfolioFreshnessLabel = useMemo(() => {
    const cachedCount = connectedButCachedEntries.length;
    if (cachedCount > 0 && lastPlaidSyncDateShort) {
      return `Last refresh ${lastPlaidSyncDateShort}. ${cachedCount} linked ${cachedCount === 1 ? "institution is" : "institutions are"} waiting for the next live sync.`;
    }
    if (cachedCount > 0) {
      return `${cachedCount} linked ${cachedCount === 1 ? "institution is" : "institutions are"} waiting for the next live sync.`;
    }
    if (lastPlaidSyncDateShort) {
      return `Last refresh ${lastPlaidSyncDateShort}.`;
    }
    if (hasPlaidLinkedItems) {
      return "Linked balances are current. Add manual accounts anytime for items Plaid cannot track.";
    }
    if (hasManualPortfolioItems) {
      return "Manual balances are saved on this iPhone. Tap + to add more, or choose Link with Plaid from the add sheet.";
    }
    return "Tap + to add accounts manually or link a bank for automatic balances and ledger sync.";
  }, [hasManualPortfolioItems, hasPlaidLinkedItems, lastPlaidSyncDateShort, connectedButCachedEntries.length]);
  const portfolioFreshnessTone = connectedButCachedEntries.length > 0 ? T.status.amber : T.text.secondary;

  useEffect(() => {
    let cancelled = false;
    void getConnections()
      .then((connections = []) => {
        if (cancelled) return;
        const next = new Map();
        for (const connection of connections as Array<PlaidConnectionLike | undefined>) {
          const connectionId = String(connection?.id || "").trim();
          if (!connectionId) continue;
          next.set(connectionId, Boolean(connection?._needsReconnect));
        }
        setPlaidReconnectStatus(next);
      })
      .catch(() => {
        if (!cancelled) setPlaidReconnectStatus(new Map());
      });
    return () => {
      cancelled = true;
    };
  }, [plaidLinkedItems]);

  const demoOverrideContext = useMemo(() => {
    if (!isTest) return portfolioContext;
    return {
      ...portfolioContext,
      cards, setCards,
      bankAccounts, setBankAccounts,
      renewals, setRenewals,
    };
  }, [isTest, portfolioContext, cards, bankAccounts, renewals]);

  useState<AddSheetStep>(null); // kept for legacy compat
  const [showAddSheet, setShowAddSheet] = useState(false);
  const [addSheetStep, setAddSheetStep] = useState<AddSheetStep>(null);
  const [plaidLoading, setPlaidLoading] = useState(false);
  const [plaidResult, setPlaidResult] = useState<PlaidConnectResult>(null);
  const [plaidError, setPlaidError] = useState<string | null>(null);
  const [plaidImportNotice, setPlaidImportNotice] = useState<PlaidImportNotice | null>(null);
  const openSheet = (step: AddSheetStep = null) => {
    setShowAddSheet(true);
    setAddSheetStep(step);
    setPlaidResult(null);
    setPlaidError(null);
    setPlaidImportNotice(null);
  };
  const closeSheet = () => {
    setShowAddSheet(false);
    setAddSheetStep(null);
    setPlaidResult(null);
    setPlaidError(null);
    setPlaidImportNotice(null);
  };

  // Purge broken connections (missing access token due to previous bug) on first mount
  useEffect(() => {
    if (_purgeDone) return;
    _purgeDone = true;
    purgeBrokenConnections()
      .then(count => {
        if (count > 0) {
          window.toast?.info?.(`Removed ${count} broken connection(s). Please reconnect via Plaid.`);
        }
      })
      .catch(() => { });
  }, []);
  const handlePlaidConnect = async () => {
    setPlaidLoading(true);
    setPlaidResult(null);
    setPlaidError(null);
    setPlaidImportNotice(null);
    try {
      await connectBank(
        async connection => {
          const plaidInvestments = financialConfig.plaidInvestments || [];
          const nonCardDebts = financialConfig.nonCardDebts || [];
          const {
            newCards,
            newBankAccounts,
            newPlaidInvestments,
            newNonCardDebts = [],
            duplicateCandidates = [],
          } = autoMatchAccounts(
            connection,
            cards,
            bankAccounts,
            cardCatalog as null | undefined,
            plaidInvestments,
            { nonCardDebts }
          ) as {
            newCards: PortfolioCard[];
            newBankAccounts: BankAccount[];
            newPlaidInvestments: PlaidInvestmentAccount[];
            newNonCardDebts: NonCardDebt[];
            duplicateCandidates: Array<{
              kind: "card" | "bank" | "debt";
              plaidAccountId: string;
              importedId: string;
              importedLabel: string;
              institution: string;
              existingIds: string[];
            }>;
          };
          const duplicateReview = reviewPlaidDuplicateCandidates({
            connection,
            newCards,
            newBankAccounts,
            newNonCardDebts,
            duplicateCandidates,
            cards,
            bankAccounts,
            nonCardDebts,
          });
          await saveConnectionLinks(connection);

          // Build deterministic local snapshot so we do not drop new Plaid records.
          const allCards = mergeUniqueById<PortfolioCard>(cards, duplicateReview.newCards);
          const allBanks = mergeUniqueById<BankAccount>(bankAccounts, duplicateReview.newBankAccounts);
          const allInvests = mergeUniqueById<PlaidInvestmentAccount>(plaidInvestments, newPlaidInvestments);
          const allDebts = mergeUniqueById<NonCardDebt>(nonCardDebts, duplicateReview.newNonCardDebts || newNonCardDebts);
          setCards(allCards);
          setBankAccounts(allBanks);
          if (newPlaidInvestments.length > 0) {
            setFinancialConfig({ type: "SET_FIELD", field: "plaidInvestments", value: allInvests });
          }
          if (newNonCardDebts.length > 0) {
            setFinancialConfig({ type: "SET_FIELD", field: "nonCardDebts", value: allDebts });
          }

          // Fetch live balances and apply them
          try {
            const refreshed = await fetchBalancesAndLiabilities(connection.id, { maxRetries: 0 });
            if (refreshed) {
              const { updatedCards, updatedBankAccounts, updatedPlaidInvestments, updatedNonCardDebts } = applyBalanceSync(
                refreshed,
                allCards,
                allBanks,
                allInvests,
                allDebts
              ) as { updatedCards: PortfolioCard[]; updatedBankAccounts: BankAccount[]; updatedPlaidInvestments?: PlaidInvestmentAccount[]; updatedNonCardDebts?: NonCardDebt[] };
              setCards(updatedCards);
              setBankAccounts(updatedBankAccounts);
              if (updatedPlaidInvestments) {
                let nextPlaidInvestments = updatedPlaidInvestments;
                try {
                  const holdingsResult = await fetchInvestmentHoldings({ connectionId: connection.id });
                  nextPlaidInvestments = mergeInvestmentHoldingsIntoPlaidInvestments(updatedPlaidInvestments, holdingsResult) as PlaidInvestmentAccount[];
                } catch (holdingsErr) {
                  void log.warn("plaid", "Investment holdings fetch after connect failed", {
                    error: holdingsErr instanceof Error ? holdingsErr.message : String(holdingsErr),
                  });
                }
                setFinancialConfig({ type: "SET_FIELD", field: "plaidInvestments", value: nextPlaidInvestments });
              }
              if (updatedNonCardDebts) {
                setFinancialConfig({ type: "SET_FIELD", field: "nonCardDebts", value: updatedNonCardDebts });
              }
              await saveConnectionLinks(refreshed);
            }
          } catch (balErr) {
            const message = balErr instanceof Error ? balErr.message : String(balErr);
            void log.error("plaid", "Balance fetch after connect failed", { error: message });
            window.toast?.info?.("Connected! Tap Sync to fetch balances.");
          }

          setPlaidResult("success");
          setCollapsedSections(p => ({ ...p, creditCards: false, bankAccounts: false }));

          // Count what was imported for the review alert
          const importedCount = duplicateReview.newCards.length + duplicateReview.newBankAccounts.length + newPlaidInvestments.length;
          const ambiguousDuplicateCount = duplicateReview.ambiguousCount;
          setPlaidImportNotice({ importedCount, ambiguousDuplicateCount });
          const importMessage =
            importedCount > 0
              ? `${importedCount} account${importedCount === 1 ? "" : "s"} imported. Review names, APRs, fees, and due dates before your next audit.`
              : "Institution connected. No new accounts were imported.";
          window.toast?.success?.(importMessage, { duration: 5600 });
          if (ambiguousDuplicateCount > 0) {
            window.toast?.info?.(
              `${ambiguousDuplicateCount} possible duplicate${ambiguousDuplicateCount === 1 ? "" : "s"} kept separate for review.`,
              { duration: 6200 }
            );
          }
        },
        err => {
          if (err?.message !== "cancelled") {
            setPlaidResult("error");
            const msg = err?.message || "Connection failed";
            setPlaidError(msg);
            window.toast?.error?.(msg);
          }
        }
      );
    } finally {
      setPlaidLoading(false);
    }
  };

  useEffect(() => {
    if (typeof window === "undefined") return undefined;
    const handleOpenAddAccount = () => openSheet();
    const handleLinkWithPlaid = () => { void handlePlaidConnect(); };
    window.addEventListener("portfolio-open-add-account", handleOpenAddAccount);
    window.addEventListener("portfolio-link-with-plaid", handleLinkWithPlaid);
    return () => {
      window.removeEventListener("portfolio-open-add-account", handleOpenAddAccount);
      window.removeEventListener("portfolio-link-with-plaid", handleLinkWithPlaid);
    };
  }, [handlePlaidConnect]);

  // Plaid balance sync via shared hook
  const { syncing: plaidRefreshing, sync: handleRefreshPlaid, syncState } = usePlaidSync({
    cards,
    bankAccounts,
    financialConfig,
    setCards,
    setBankAccounts,
    setFinancialConfig,
    cardCatalog,
    successMessage: "Synced balances successfully",
    autoFetchTransactions: true,
    autoMaintain: true,
    portfolioReady: isPortfolioReady,
  });
  const syncWarningIssues = useMemo(
    () => Array.isArray(syncState.issues)
      ? (syncState.issues as Array<{ message?: string }>)
      : [],
    [syncState.issues]
  );
  const syncWarningHasCachedSnapshot = useMemo(
    () => syncState.phase === "warning" && syncWarningIssues.some((issue) => {
      const message = String(issue?.message || "");
      return /cached balances|next live sync|next plaid refresh window|reconnect/i.test(message);
    }),
    [syncState.phase, syncWarningIssues]
  );

  useEffect(() => {
    if (!syncWarningHasCachedSnapshot) return;
    void trackPlaidStaleSnapshotSeen({
      surface: "portfolio_sync_warning",
      entries: staleSnapshotExposureEntries,
      lastSyncAt: lastPlaidSyncAt,
      connectionCount: Math.max(syncWarningIssues.length, staleSnapshotExposureEntries.length),
      reconnectRequired: syncWarningIssues.some((issue) => /reconnect/i.test(String(issue?.message || ""))),
    });
  }, [lastPlaidSyncAt, staleSnapshotExposureEntries, syncWarningHasCachedSnapshot, syncWarningIssues]);
  // Master collapsible sections (all collapsed by default for a clean, compact view)
  const [collapsedSections, setCollapsedSections] = useState<PortfolioCollapsedSections>({
    creditCards: true,
    bankAccounts: true,
    savingsAccounts: true,
    investments: true,
    savingsGoals: true,
    otherAssets: true,
    debts: true,
    transactions: true,
  });  // ── Pull-to-refresh ──────────────────────────────────────────
  const allSectionsCollapsed = Object.values(collapsedSections).every(Boolean);
  const toggleAllSections = useCallback(() => {
    setCollapsedSections((previous) => {
      const nextCollapsed = !Object.values(previous).every(Boolean);
      return {
        ...previous,
        creditCards: nextCollapsed,
        bankAccounts: nextCollapsed,
        savingsAccounts: nextCollapsed,
        investments: nextCollapsed,
        savingsGoals: nextCollapsed,
        otherAssets: nextCollapsed,
        debts: nextCollapsed,
        transactions: nextCollapsed,
      };
    });
  }, []);
  useEffect(() => {
    if (typeof window === "undefined") return;
    window.dispatchEvent(new CustomEvent("portfolio-section-collapse-state", { detail: { allCollapsed: allSectionsCollapsed } }));
  }, [allSectionsCollapsed]);
  useEffect(() => {
    if (typeof window === "undefined") return undefined;
    const handleGlobalToggle = () => toggleAllSections();
    window.addEventListener("toggle-portfolio-sections", handleGlobalToggle);
    return () => window.removeEventListener("toggle-portfolio-sections", handleGlobalToggle);
  }, [toggleAllSections]);
  const pullStartYRef = useRef<number | null>(null);
  const [pullProgress, setPullProgress] = useState(0); // 0–1
  const [pullTriggered, setPullTriggered] = useState(false);
  const PULL_ACTIVATION_DISTANCE = 34;
  const PULL_THRESHOLD = 128;
  const PULL_GESTURE_BLOCKERS =
    '[data-swipe-nav-blocker="true"], [data-no-pull-refresh="true"], button, input, textarea, select, a, [role="button"]';
  const hapticFiredRef = useRef(false);

  const isAtScrollTop = useCallback((el: HTMLDivElement) => {
    // Works universally: checks both the element and window scroll position
    return el.scrollTop <= 0 && window.scrollY <= 0;
  }, []);

  const shouldBlockPullToRefresh = useCallback((target: EventTarget | null) => {
    if (showAddSheet) return true;
    return target instanceof Element && Boolean(target.closest(PULL_GESTURE_BLOCKERS));
  }, [PULL_GESTURE_BLOCKERS, showAddSheet]);

  const onTouchStart = useCallback((e: React.TouchEvent) => {
    if (shouldBlockPullToRefresh(e.target)) {
      pullStartYRef.current = null;
      setPullProgress(0);
      return;
    }

    const el = e.currentTarget as HTMLDivElement;
    if (isAtScrollTop(el)) {
      pullStartYRef.current = e.touches[0]?.clientY ?? null;
      hapticFiredRef.current = false;
    }
  }, [isAtScrollTop, shouldBlockPullToRefresh]);

  const onTouchMove = useCallback((e: React.TouchEvent) => {
    if (pullStartYRef.current === null) return;
    const touch = e.touches[0];
    if (!touch) return;
    const delta = touch.clientY - pullStartYRef.current;
    if (delta <= PULL_ACTIVATION_DISTANCE) { setPullProgress(0); return; }
    const progress = Math.min((delta - PULL_ACTIVATION_DISTANCE) / (PULL_THRESHOLD - PULL_ACTIVATION_DISTANCE), 1);
    setPullProgress(progress);
    // Fire haptic exactly once when crossing the threshold
    if (progress >= 1 && !hapticFiredRef.current) {
      hapticFiredRef.current = true;
      haptic.impact?.() ?? haptic.medium?.();
    }
  }, []);

  const onTouchEnd = useCallback(() => {
    if (pullProgress >= 1 && !plaidRefreshing) {
      setPullTriggered(true);
      void handleRefreshPlaid().finally(() => setPullTriggered(false));
    }
    pullStartYRef.current = null;
    setPullProgress(0);
    hapticFiredRef.current = false;
  }, [pullProgress, plaidRefreshing, handleRefreshPlaid]);

  const dismissDuplicateGroup = useCallback((groupKey: string) => {
    setFinancialConfig((prev: CatalystCashConfig) =>
      setDuplicateGroupAcknowledged(prev, groupKey, true) as CatalystCashConfig
    );
  }, [setFinancialConfig]);

  const mergeDuplicateGroup = useCallback(async (group: {
    key: string;
    kind: "card" | "bank";
    preferredKeepId?: string;
    preferredRemoveId?: string;
    left: PortfolioCard | BankAccount;
    right: PortfolioCard | BankAccount;
  }) => {
    const keepId = String(group?.preferredKeepId || "").trim();
    const removeId = String(group?.preferredRemoveId || "").trim();
    if (!keepId || !removeId) return;

    if (group.kind === "card") {
      const keepCard = cards.find((card) => card.id === keepId);
      const removeCard = cards.find((card) => card.id === removeId);
      if (!keepCard || !removeCard || !removeCard._plaidAccountId || !removeCard._plaidConnectionId) return;

      const mergedCard: PortfolioCard = {
        ...removeCard,
        ...keepCard,
        id: keepCard.id,
        institution: keepCard.institution || removeCard.institution,
        // A name the user explicitly set wins over a Plaid-imported one on merge.
        name: (removeCard._nameUserSet && !keepCard._nameUserSet ? removeCard.name : keepCard.name) || removeCard.name,
        ...(keepCard._nameUserSet || removeCard._nameUserSet ? { _nameUserSet: true } : {}),
        nickname: keepCard.nickname || removeCard.nickname || "",
        notes: keepCard.notes || removeCard.notes || "",
        last4: keepCard.last4 || removeCard.last4 || removeCard.mask || null,
        mask: keepCard.mask || removeCard.mask || null,
        limit: keepCard.limit ?? removeCard.limit ?? removeCard._plaidLimit ?? null,
        _plaidAccountId: removeCard._plaidAccountId,
        _plaidConnectionId: removeCard._plaidConnectionId,
        _plaidBalance: removeCard._plaidBalance ?? null,
        _plaidAvailable: removeCard._plaidAvailable ?? null,
        _plaidLimit: removeCard._plaidLimit ?? null,
        ...(typeof removeCard._plaidManualFallback === "boolean"
          ? { _plaidManualFallback: removeCard._plaidManualFallback }
          : {}),
      };

      const reassigned = await reassignStoredPlaidLink({
        connectionId: removeCard._plaidConnectionId,
        plaidAccountId: removeCard._plaidAccountId,
        linkedCardId: keepId,
      }).catch(() => false);
      if (!reassigned) {
        window.toast?.error?.("Could not safely merge that duplicate card right now. Try again after reconnecting Plaid.");
        return;
      }

      setCards(cards.filter((card) => card.id !== removeId).map((card) => (card.id === keepId ? mergedCard : card)));
      setRenewals(remapRenewalPaymentIds(renewals, "card", removeId, keepId));
      setFinancialConfig((prev: CatalystCashConfig) =>
        setDuplicateGroupAcknowledged(prev, group.key, true) as CatalystCashConfig
      );
      window.toast?.success?.(`Merged duplicate card into "${mergedCard.nickname || mergedCard.name}".`);
      return;
    }

    const keepBank = bankAccounts.find((account) => account.id === keepId);
    const removeBank = bankAccounts.find((account) => account.id === removeId);
    if (!keepBank || !removeBank || !removeBank._plaidAccountId || !removeBank._plaidConnectionId) return;

    const mergedBank: BankAccount = {
      ...removeBank,
      ...keepBank,
      id: keepBank.id,
      bank: keepBank.bank || removeBank.bank,
      // A name the user explicitly set wins over a Plaid-imported one on merge.
      name: (removeBank._nameUserSet && !keepBank._nameUserSet ? removeBank.name : keepBank.name) || removeBank.name,
      ...(keepBank._nameUserSet || removeBank._nameUserSet ? { _nameUserSet: true } : {}),
      notes: keepBank.notes || removeBank.notes || "",
      _plaidAccountId: removeBank._plaidAccountId,
      _plaidConnectionId: removeBank._plaidConnectionId,
      _plaidBalance: removeBank._plaidBalance ?? null,
      _plaidAvailable: removeBank._plaidAvailable ?? null,
      ...(typeof removeBank._plaidManualFallback === "boolean"
        ? { _plaidManualFallback: removeBank._plaidManualFallback }
        : {}),
    };

    const reassigned = await reassignStoredPlaidLink({
      connectionId: removeBank._plaidConnectionId,
      plaidAccountId: removeBank._plaidAccountId,
      linkedBankAccountId: keepId,
    }).catch(() => false);
    if (!reassigned) {
      window.toast?.error?.("Could not safely merge that duplicate account right now. Try again after reconnecting Plaid.");
      return;
    }

    setBankAccounts(bankAccounts.filter((account) => account.id !== removeId).map((account) => (account.id === keepId ? mergedBank : account)));
    setRenewals(remapRenewalPaymentIds(renewals, "bank", removeId, keepId));
    setFinancialConfig((prev: CatalystCashConfig) =>
      setDuplicateGroupAcknowledged(prev, group.key, true) as CatalystCashConfig
    );
    window.toast?.success?.(`Merged duplicate account into "${mergedBank.name}".`);
  }, [bankAccounts, cards, renewals, setBankAccounts, setCards, setFinancialConfig, setRenewals]);




  // ─── Early computations for Wealth Dashboard ─────────────────────
  // ── Unified Master Metrics (Vault Header Display) ──
  const netWorth = portfolioMetrics?.netWorth || 0;
  const totalCash = portfolioMetrics?.liquidCash || 0;
  const totalDebtBalance = (portfolioMetrics?.totalDebtBalance || 0) + (portfolioMetrics?.ccDebt || 0);
  const investTotalValue = portfolioMetrics?.totalInvestmentsDisplay ?? portfolioMetrics?.totalInvestments ?? 0;
  const breakdownValueStyle = {
    fontSize: embedded ? 15 : isNarrowPhone ? 14 : 16,
    fontWeight: 800,
    fontFamily: T.font.mono,
    fontVariantNumeric: "tabular-nums",
    letterSpacing: "-0.02em",
    whiteSpace: "nowrap" as const,
    display: "block",
    lineHeight: 1.05,
  };
  const showVaultHeaderRefresh = ENABLE_PLAID && hasPlaidLinkedItems;
  const vaultProBanner = shouldShowGating() && !proEnabled ? (
    <EmptyStateProBannerFrame data-vault-pro-banner={hasAnyPortfolioItems ? "populated" : "empty"}>
      <ProBanner
        compact
        onUpgrade={() => setShowPaywall(true)}
        label="Vault Pro"
        sublabel="Pro unlocks more Plaid links and deeper portfolio guidance"
      />
    </EmptyStateProBannerFrame>
  ) : null;

  // ── CREDIT UTILIZATION WIDGET (Moved to separate module) ──

  const headerSection = (
    <>
      {/* ─── Premium Wealth Dashboard Hero ─── */}
      <div style={{
        display: "flex", flexDirection: "column", gap: embedded ? 10 : 12,
        ...sectionOpenStyle(SECTION_TONES.primary, { gap: embedded ? 10 : 12, padding: embedded ? "12px 0 0" : "16px 0 0" }),
        borderBottom: `1px solid ${T.border.subtle}`,
        paddingBottom: embedded ? 14 : 18,
      }}>
        <div
          style={{
            display: "grid",
            gridTemplateColumns: "minmax(0, 1fr) auto",
            alignItems: "start",
            columnGap: 10,
            rowGap: 8,
          }}
        >
          <div style={{ minWidth: 0 }}>
            <h1 style={{ fontSize: 10, fontWeight: 850, color: T.text.dim, textTransform: "uppercase", letterSpacing: "0.08em", fontFamily: T.font.mono, marginBottom: 6 }}>
              PORTFOLIO SNAPSHOT
            </h1>
            <div style={{ fontSize: embedded ? 30 : 36, fontWeight: 950, color: T.text.primary, letterSpacing: 0, lineHeight: 1, fontFamily: T.font.display, fontVariantNumeric: "tabular-nums", fontFeatureSettings: '"tnum" 1' }}>
              {fmt(netWorth)}
            </div>
          </div>

          <div style={{ display: "flex", gap: 8, alignItems: "center", justifySelf: "end" }}>
            {showVaultHeaderRefresh && (
              <button type="button"
                onClick={handleRefreshPlaid}
                disabled={plaidRefreshing}
                className="hover-btn card-press"
                aria-label={plaidRefreshing ? "Refreshing balances" : "Refresh balances"}
                title={plaidRefreshing ? "Refreshing balances" : "Refresh balances"}
                style={{
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                  width: isTablet ? 38 : 36,
                  height: isTablet ? 38 : 36,
                  borderRadius: 999,
                  background: T.bg.elevated,
                  color: plaidRefreshing ? T.accent.primary : T.text.secondary,
                  border: `1px solid ${T.border.subtle}`,
                  cursor: plaidRefreshing ? "wait" : "pointer",
                  opacity: plaidRefreshing ? 0.76 : 1,
                }}
              >
                <RefreshCw
                  size={16}
                  strokeWidth={2.4}
                  style={plaidRefreshing ? { animation: "spin .8s linear infinite", transformOrigin: "center" } : undefined}
                />
              </button>
            )}
            <button type="button"
              onClick={() => openSheet()}
              className="hover-btn card-press"
              aria-label="Add account"
              style={{
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                width: isTablet ? 38 : 36,
                height: isTablet ? 38 : 36,
                borderRadius: 999,
                background: `linear-gradient(135deg, ${T.accent.primary}, ${T.accent.emerald})`,
                color: T.text.prominent,
                border: `1px solid ${T.accent.emerald}55`,
                boxShadow: `0 12px 30px ${T.accent.emerald}18, 0 0 0 3px ${T.accent.primaryDim}`,
              }}
              title="Add account"
            >
              <Plus size={17} strokeWidth={2.7} color={T.text.prominent} />
            </button>
          </div>
          <div style={{ gridColumn: "1 / -1", fontSize: 11.5, color: portfolioFreshnessTone, lineHeight: 1.45, maxWidth: 520 }}>
            {portfolioFreshnessLabel}
          </div>
        </div>

        {/* Wealth Breakdown */}
        <div style={{ display: "flex", flexWrap: "wrap", gap: embedded ? "6px 16px" : "8px 20px", paddingTop: 2 }}>
          {[
            { label: "LIQUID CASH", value: fmt(totalCash), color: T.accent.emerald },
            { label: "INVESTMENTS", value: fmt(investTotalValue), color: T.status.blue },
            { label: "LIABILITIES", value: fmt(Math.abs(totalDebtBalance)), color: T.status.red },
          ].map((item) => (
            <div key={item.label} style={{ display: "flex", alignItems: "baseline", gap: 7, minWidth: isNarrowPhone ? "calc(50% - 12px)" : undefined }}>
              <span style={{ ...BREAKDOWN_LABEL_STYLE, marginBottom: 0 }}>{item.label}</span>
              <span style={{ ...breakdownValueStyle, color: item.color }}>{item.value}</span>
            </div>
          ))}
        </div>
      </div>

      {/* ─── Top Level Credit Health ─── */}
      <CreditUtilizationWidget />
      {!vaultProBanner && syncState.phase !== "syncing" && syncState.phase !== "warning" && (
        <div style={{ height: embedded ? 12 : 14, flexShrink: 0 }} aria-hidden="true" />
      )}

      {(syncState.phase === "syncing" || syncState.phase === "warning") && (
        (() => {
          const groupedIssues = Array.isArray(syncState.issues)
            ? groupPlaidSyncIssues(syncState.issues as Array<{ institutionName?: string; message?: string }>)
            : [];
          const visibleIssues = groupedIssues.slice(0, 4);
          const hiddenIssueCount = Math.max(groupedIssues.length - visibleIssues.length, 0);
          return (
        <div
          style={{
            marginTop: 6,
            marginBottom: 10,
            padding: "12px 14px",
            borderRadius: T.radius.md,
            border: `1px solid ${syncState.phase === "warning" ? `${T.status.amber}35` : `${T.status.blue}28`}`,
            background:
              syncState.phase === "warning"
                ? T.bg.card
                : T.bg.card,
          }}
        >
          <div style={{ display: "flex", alignItems: isNarrowPhone ? "flex-start" : "center", gap: 8, flexWrap: "wrap", marginBottom: syncState.phase === "warning" ? 10 : 8 }}>
            {syncState.phase === "warning" ? (
              <AlertTriangle size={14} color={T.status.amber} />
            ) : (
              <RefreshCw size={14} color={T.status.blue} style={{ animation: "spin .9s linear infinite", transformOrigin: "center" }} />
            )}
              <div style={{ fontSize: 12, fontWeight: 800, color: T.text.primary }}>
              {syncState.phase === "warning" ? "Sync" : syncState.message}
              </div>
            {syncState.phase === "warning" ? (
              <div
                style={{
                  marginLeft: isNarrowPhone ? 0 : "auto",
                  padding: "3px 7px",
                  borderRadius: 999,
                  background: `${T.status.amber}14`,
                  color: T.status.amber,
                  fontSize: 9.5,
                  fontWeight: 800,
                  letterSpacing: "0.03em",
                }}
              >
                {groupedIssues.length || 0} {groupedIssues.length === 1 ? "item" : "items"}
              </div>
            ) : (
              <div style={{ marginLeft: isNarrowPhone ? 0 : "auto", fontSize: 10, fontWeight: 700, color: T.text.secondary, fontFamily: T.font.mono }}>
                {syncState.completedCount}/{Math.max(syncState.requestedCount, 1)}
              </div>
            )}
          </div>
          {syncState.phase === "syncing" ? (
            <>
              <div
                style={{
                  height: 6,
                  borderRadius: 999,
                  background: T.bg.elevated,
                  overflow: "hidden",
                  border: `1px solid ${T.border.subtle}`,
                  marginBottom: 8,
                }}
              >
                <div
                  style={{
                    width: `${Math.round((syncState.completedCount / Math.max(syncState.requestedCount, 1)) * 100)}%`,
                    height: "100%",
                    background: `linear-gradient(90deg, ${T.status.blue}, ${T.accent.primary})`,
                    transition: "width .25s ease",
                  }}
                />
              </div>
              <div style={{ fontSize: 11, color: T.text.secondary }}>
                {syncState.activeInstitution ? `Refreshing ${syncState.activeInstitution}...` : "Refreshing linked accounts..."}
              </div>
            </>
          ) : (
            <div style={{ display: "grid", gap: 8 }}>
              <div style={{ fontSize: 11, color: T.text.secondary, lineHeight: 1.45 }}>
                {syncState.warning}
              </div>
              {visibleIssues.length > 0 && (
                <div
                  style={{
                    display: "grid",
                    gap: 0,
                    borderRadius: T.radius.sm,
                    border: `1px solid ${T.border.subtle}`,
                    background: `${T.bg.elevated}CC`,
                    overflow: "hidden",
                  }}
                >
                  {visibleIssues.map((issue, index) => {
                    const issueMessage = issue?.message || "";
                    const issueAccent = getSyncIssueAccent(issueMessage);
                    const issueBadge = getSyncIssueBadge(issueMessage);
                    const affectedNames = Array.isArray(issue.institutionNames) ? issue.institutionNames : [];
                    const affectedPreview = affectedNames.slice(0, 4).join(", ");
                    const affectedOverflow = Math.max(affectedNames.length - 4, 0);
                    const issueTitle =
                      issueBadge === "Reconnect"
                        ? "Reconnect needed"
                        : issueBadge === "Pending"
                          ? "Refresh processing"
                          : "Saved balance snapshot";

                    return (
                      <div
                        key={`${issue?.institutionName || "issue"}-${index}`}
                        style={{
                          padding: "9px 10px",
                          display: "grid",
                          gap: 4,
                          borderTop: index === 0 ? "none" : `1px solid ${T.border.subtle}`,
                        }}
                      >
                        <div style={{ display: "flex", alignItems: "center", gap: 8, justifyContent: "space-between", flexWrap: "wrap" }}>
                          <div style={{ fontSize: 11, fontWeight: 700, color: T.text.primary }}>
                            {issueTitle}
                          </div>
                          <div
                            style={{
                              padding: "2px 6px",
                              borderRadius: 999,
                              background: `${issueAccent}18`,
                              color: issueAccent,
                              fontSize: 9,
                              fontWeight: 800,
                              letterSpacing: "0.03em",
                            }}
                          >
                            {issueBadge}
                          </div>
                        </div>
                        <div style={{ fontSize: 10.5, color: T.text.secondary, lineHeight: 1.4 }}>
                          {issueMessage || "Needs attention."}
                        </div>
                        {affectedNames.length > 0 && (
                          <div style={{ fontSize: 9.5, color: T.text.dim, lineHeight: 1.35, overflowWrap: "anywhere" }}>
                            Affected: {affectedPreview}{affectedOverflow > 0 ? `, +${affectedOverflow} more` : ""}
                          </div>
                        )}
                      </div>
                    );
                  })}
                  {hiddenIssueCount > 0 && (
                    <div
                      style={{
                        padding: "8px 10px",
                        borderTop: `1px solid ${T.border.subtle}`,
                        fontSize: 10,
                        fontWeight: 700,
                        color: T.text.dim,
                      }}
                    >
                      +{hiddenIssueCount} more {hiddenIssueCount === 1 ? "bank" : "banks"}
                    </div>
                  )}
                </div>
              )}
            </div>
          )}
        </div>
          );
        })()
      )}

      {hasPlaidLinkedItems && lastPlaidSyncLabel && syncState.phase === "idle" && (staleConnectedNameSummary || reconnectRequiredSummary) && (
        <div
          style={{
            marginTop: 4,
            marginBottom: 10,
            padding: "10px 12px",
            borderRadius: T.radius.md,
            border: `1px solid ${T.border.subtle}`,
            background: T.bg.card,
            fontSize: 11,
            color: T.text.secondary,
            lineHeight: 1.55,
          }}
        >
          {staleConnectedNameSummary ? (
            <div style={{ color: T.status.amber }}>
              Some linked institutions are still showing their most recent cached balances while Plaid waits for the next live sync.
              {" "}
              <span style={{ color: T.text.primary, fontWeight: 700 }}>
                Affected now: {staleConnectedNameSummary}.
              </span>
            </div>
          ) : null}
          {reconnectRequiredSummary ? (
            <div style={{ marginTop: 6, color: T.status.red }}>
              Reconnect: <span style={{ color: T.text.primary, fontWeight: 700 }}>{reconnectRequiredSummary}</span>.
            </div>
          ) : null}
        </div>
      )}

      {duplicateReviewGroups.length > 0 && (
        <div
          style={{
            marginTop: 4,
            padding: "12px 14px",
            borderRadius: T.radius.lg,
            border: `1px solid ${T.status.amber}24`,
            background: T.bg.card,
            display: "flex",
            flexDirection: "column",
            gap: 10,
          }}
        >
          <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
            <div
              style={{
                width: 24,
                height: 24,
                borderRadius: 8,
                background: `${T.status.amber}18`,
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
              }}
            >
              <Link2 size={13} color={T.status.amber} strokeWidth={2.5} />
            </div>
            <div style={{ fontSize: 12, fontWeight: 800, color: T.text.primary }}>
              Review possible duplicate accounts
            </div>
            <div style={{ fontSize: 10, fontWeight: 700, color: T.text.dim }}>
              {duplicateReviewGroups.length} to review
            </div>
          </div>
          <div style={{ fontSize: 11, color: T.text.secondary, lineHeight: 1.5 }}>
            Catalyst kept these overlaps separate so nothing was merged automatically. If one is your original manual record and the other is the later Plaid-linked version, you can merge them safely here.
          </div>
          <div style={{ display: "grid", gap: 8 }}>
            {duplicateReviewGroups.slice(0, 4).map((group) => {
              const leftLabel = group.kind === "card"
                ? ((group.left as PortfolioCard).nickname || (group.left as PortfolioCard).name)
                : (group.left as BankAccount).name;
              const rightLabel = group.kind === "card"
                ? ((group.right as PortfolioCard).nickname || (group.right as PortfolioCard).name)
                : (group.right as BankAccount).name;
              const leftMeta = group.kind === "card"
                ? `${(group.left as PortfolioCard).institution}${(group.left as PortfolioCard)._plaidAccountId ? " · linked" : " · manual"}`
                : `${(group.left as BankAccount).bank}${(group.left as BankAccount)._plaidAccountId ? " · linked" : " · manual"}`;
              const rightMeta = group.kind === "card"
                ? `${(group.right as PortfolioCard).institution}${(group.right as PortfolioCard)._plaidAccountId ? " · linked" : " · manual"}`
                : `${(group.right as BankAccount).bank}${(group.right as BankAccount)._plaidAccountId ? " · linked" : " · manual"}`;

              return (
                <div
                  key={group.key}
                  style={{
                    padding: "10px 12px",
                    borderRadius: T.radius.md,
                    border: `1px solid ${T.border.subtle}`,
                    background: T.bg.elevated,
                    display: "grid",
                    gap: 8,
                  }}
                >
                  <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10 }}>
                    <div style={{ fontSize: 11, fontWeight: 700, color: T.text.primary }}>
                      {group.kind === "card" ? "Card overlap" : "Account overlap"}
                    </div>
                    <div style={{ fontSize: 10, color: T.status.amber, fontWeight: 700 }}>
                      {group.reason}
                    </div>
                  </div>
                  <div style={{ display: "grid", gridTemplateColumns: "1fr auto 1fr", gap: 8, alignItems: "center" }}>
                    <div style={{ minWidth: 0 }}>
                      <div style={{ fontSize: 11, fontWeight: 700, color: T.text.primary }}>{leftLabel}</div>
                      <div style={{ fontSize: 10, color: T.text.dim }}>{leftMeta}</div>
                    </div>
                    <div style={{ fontSize: 10, color: T.text.dim, fontFamily: T.font.mono }}>vs</div>
                    <div style={{ minWidth: 0, textAlign: "right" }}>
                      <div style={{ fontSize: 11, fontWeight: 700, color: T.text.primary }}>{rightLabel}</div>
                      <div style={{ fontSize: 10, color: T.text.dim }}>{rightMeta}</div>
                    </div>
                  </div>
                  <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                    {group.actionable && (
                      <button type="button"
                        onClick={() => { void mergeDuplicateGroup(group); }}
                        style={{
                          padding: "7px 10px",
                          borderRadius: 999,
                          border: `1px solid ${T.accent.emerald}30`,
                          background: `${T.accent.emerald}12`,
                          color: T.accent.emerald,
                          fontSize: 10,
                          fontWeight: 800,
                        }}
                      >
                        Link + keep existing
                      </button>
                    )}
                    <button type="button"
                      onClick={() => dismissDuplicateGroup(group.key)}
                      style={{
                        padding: "7px 10px",
                        borderRadius: 999,
                        border: `1px solid ${T.border.default}`,
                        background: T.bg.card,
                        color: T.text.secondary,
                        fontSize: 10,
                        fontWeight: 700,
                      }}
                    >
                      Keep both
                    </button>
                  </div>
                </div>
              );
            })}
            {duplicateReviewGroups.length > 4 && (
              <div style={{ fontSize: 10, color: T.text.dim }}>
                {duplicateReviewGroups.length - 4} more possible overlap{duplicateReviewGroups.length - 4 === 1 ? "" : "s"} remain after these.
              </div>
            )}
          </div>
        </div>
      )}

      {movePlan.activeCount > 0 && (
        <div
          style={{
            marginTop: 4,
            padding: "12px 14px",
            borderRadius: T.radius.lg,
            border: `1px solid ${T.accent.emerald}24`,
            background: T.bg.card,
            display: "flex",
            flexDirection: "column",
            gap: 8,
          }}
        >
          <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
            <div
              style={{
                width: 24,
                height: 24,
                borderRadius: 8,
                background: `${T.accent.emerald}18`,
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
              }}
            >
              <CheckCircle size={13} color={T.accent.emerald} strokeWidth={2.5} />
            </div>
            <div style={{ fontSize: 12, fontWeight: 800, color: T.text.primary }}>
              Completed audit moves are previewed until balances catch up
            </div>
            {movePlan.reconciledCount > 0 && (
              <div style={{ fontSize: 10, fontWeight: 700, color: T.text.dim }}>
                {movePlan.reconciledCount} already reflected
              </div>
            )}
          </div>
          <div style={{ fontSize: 11, color: T.text.secondary, lineHeight: 1.5 }}>
            Actual balances stay authoritative. Planned changes show the remaining effect of checked moves so Portfolio still helps between sync windows.
          </div>
          {movePlan.highlights.length > 0 && (
            <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
              {movePlan.highlights.map((highlight) => (
                <div
                  key={`${highlight.label}-${highlight.delta}`}
                  style={{
                    padding: "6px 10px",
                    borderRadius: 999,
                    background: `${highlight.delta < 0 ? T.status.red : T.accent.emerald}10`,
                    border: `1px solid ${highlight.delta < 0 ? T.status.red : T.accent.emerald}18`,
                    color: highlight.delta < 0 ? T.status.red : T.accent.emerald,
                    fontSize: 10,
                    fontWeight: 800,
                    fontFamily: T.font.mono,
                  }}
                >
                  {highlight.label} {highlight.delta < 0 ? "" : "+"}{fmt(highlight.delta)}
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </>
  );

  const creditCardsSection = (
    <CreditCardsSection
      collapsedSections={collapsedSections}
      setCollapsedSections={setCollapsedSections}
      plannedCardBalances={movePlan.cardTargets}
    />
  );

  // Split bank accounts by type for separate sections

  // ─── Bank Accounts Section (Render) ──────────────────────────────────
  const bankAccountsSectionContent = (
    <BankAccountsSection
      collapsedSections={collapsedSections}
      setCollapsedSections={setCollapsedSections}
      plannedBankBalances={movePlan.bankTargets}
    />
  );

  // ─── Investment Accounts Section (JSX) ─────────────────────────────────

  const investmentsSection = (
    <Suspense fallback={null}>
      <InvestmentsSection
        collapsedSections={collapsedSections}
        setCollapsedSections={setCollapsedSections}
      />
    </Suspense>
  );

  // ─── Transactions Section (JSX) ─────────────────────────────────────────

  const transactionsSection = (
    <Suspense fallback={null}>
      <TransactionsSection
        collapsedSections={collapsedSections}
        setCollapsedSections={setCollapsedSections}
        proEnabled={proEnabled}
      />
    </Suspense>
  );

  const combinedOtherAssetsSection = (
    <Suspense fallback={null}>
      <OtherAssetsSection
        collapsedSections={collapsedSections}
        setCollapsedSections={setCollapsedSections}
        openSheet={openSheet}
      />
    </Suspense>
  );

  return (
    <PortfolioContext.Provider value={demoOverrideContext}>
      <div
        className="page-body"
        style={{
          display: "flex",
          flexDirection: "column",
          alignItems: "center",
          width: "100%",
          gap: 0,
          overflowY: "auto",
          WebkitOverflowScrolling: "touch",
          flex: 1,
          minHeight: 0,
          height: "100%",
          animation: showSetupGlow ? "setupSurfaceGlow 2.1s ease-out 1" : undefined,
        }}
        onTouchStart={onTouchStart}
        onTouchMove={onTouchMove}
        onTouchEnd={onTouchEnd}
      >
        {/* Pull-to-refresh indicator */}
        {(pullProgress > 0.05 || pullTriggered) && (() => {
          const r = 13;
          const circ = 2 * Math.PI * r;
          const ready = pullProgress >= 1;
          const color = ready ? T.accent.emerald : T.accent.primary;
          return (
            <div style={{
              display: "flex",
              justifyContent: "center",
              alignItems: "center",
              height: pullTriggered ? 44 : Math.max(Math.round(pullProgress * 44), 0),
              overflow: "hidden",
              transition: pullTriggered ? "height 0.2s" : "none",
              pointerEvents: "none",
              flexShrink: 0,
            }}>
              {pullTriggered ? (
                <RefreshCw size={18} color={T.accent.emerald} style={{ animation: "spin 0.8s linear infinite" }} />
              ) : (
                <svg width={32} height={32} viewBox="0 0 32 32" style={{ opacity: Math.max(pullProgress, 0.2) }}>
                  {/* Track */}
                  <circle cx={16} cy={16} r={r} fill="none" stroke={color} strokeOpacity={0.15} strokeWidth={2.5} />
                  {/* Progress arc */}
                  <circle
                    cx={16} cy={16} r={r} fill="none"
                    stroke={color} strokeWidth={2.5}
                    strokeDasharray={`${pullProgress * circ} ${circ}`}
                    strokeLinecap="round"
                    transform="rotate(-90 16 16)"
                    style={{ transition: "stroke 0.15s" }}
                  />
                  {ready && <circle cx={16} cy={16} r={5} fill={color} />}
                </svg>
              )}
            </div>
          );
        })()}
        <div style={{ width: "100%", maxWidth: hasAnyPortfolioItems ? 768 : EMPTY_STATE_STAGE_MAX_WIDTH, display: "flex", flexDirection: "column" }}>
        <style>{`
            @keyframes spin { 100% { transform: rotate(360deg); } }
            .spin { animation: spin 1s linear infinite; }

            @keyframes sheetSlideUp {
                from { transform: translateY(100%); opacity: 0; }
                to   { transform: translateY(0);    opacity: 1; }
            }
            @keyframes sheetFadeIn { from { opacity: 0; } to { opacity: 1; } }
            @keyframes shimmerSlide {
                0%   { background-position: -200% center; }
                100% { background-position: 200% center; }
            }
            .hover-lift { transition: transform 0.2s cubic-bezier(0.34, 1.56, 0.64, 1) !important; cursor: pointer; }
            .hover-lift:hover { transform: translateY(-2px) scale(1.01); box-shadow: none !important; z-index: 5; }
            @keyframes setupSurfaceGlow {
              0%, 100% { box-shadow: none; }
              18%, 72% {
                box-shadow:
                  inset 0 1px 0 ${T.accent.emerald}32,
                  inset 0 -1px 0 ${T.accent.emerald}22,
                  inset 0 0 34px ${T.accent.emerald}0F;
              }
            }
        `}</style>

      {showPaywall ? (
        <Suspense fallback={null}>
          <LazyProPaywall onClose={() => setShowPaywall(false)} source="portfolio" />
        </Suspense>
      ) : null}

      {hasAnyPortfolioItems ? headerSection : null}
      {vaultProBanner}
      {!hasAnyPortfolioItems ? (
        <EmptyStateTopAnchor>
            <EmptyState
              icon={Vault}
              variant="firstUse"
              glowTone="green"
              iconFrame={false}
              topPadding={EMPTY_STATE_FLUSH_TOP_PADDING}
              title="Build Your Vault"
              description="Add checking, savings, cards, investments, or debts so Portfolio can track balances and power better recommendations."
              action={(
                <div style={{ display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", gap: 9 }}>
                  {ENABLE_PLAID ? (
                    <div style={{ display: "inline-flex", alignItems: "center", justifyContent: "center", gap: 10, flexWrap: "wrap" }}>
                      <button
                        type="button"
                        onClick={() => openSheet()}
                        className="hover-lift"
                        style={{
                          minHeight: 44,
                          height: 44,
                          minWidth: EMPTY_STATE_ACTION_MIN_WIDTH,
                          padding: "0 18px",
                          borderRadius: 20,
                          border: `1px solid ${T.accent.emerald}30`,
                          background: `linear-gradient(135deg, ${T.accent.primary}, ${T.accent.emerald})`,
                          color: "#fff",
                          display: "inline-flex",
                          alignItems: "center",
                          justifyContent: "center",
                          fontSize: 13,
                          fontWeight: 900,
                          lineHeight: 1,
                          cursor: "pointer",
                          boxShadow: "none",
                          whiteSpace: "nowrap",
                        }}
                      >
                        Add an account
                      </button>
                      <button
                        type="button"
                        onClick={() => { void handlePlaidConnect(); }}
                        className="hover-lift"
                        style={{
                          minHeight: 44,
                          height: 44,
                          minWidth: EMPTY_STATE_ACTION_MIN_WIDTH,
                          padding: "0 18px",
                          borderRadius: 20,
                          border: `1px solid ${T.border.default}`,
                          background: T.bg.surface,
                          color: T.text.primary,
                          display: "inline-flex",
                          alignItems: "center",
                          justifyContent: "center",
                          fontSize: 13,
                          fontWeight: 900,
                          lineHeight: 1,
                          cursor: "pointer",
                          boxShadow: "none",
                          whiteSpace: "nowrap",
                        }}
                      >
                        Link with Plaid
                      </button>
                    </div>
                  ) : null}
                  <EmptyStateDemoAction onDemoAudit={onDemoAudit} demoActive={Boolean(isTest)} />
                </div>
              )}
              teachingHint={
                <span style={{ display: "inline-flex", alignItems: "center", justifyContent: "center", gap: 6, flexWrap: "wrap" }}>
                  <CreditCard size={13} strokeWidth={2.2} /> Cards unlock Best Card and Rewards guidance.
                </span>
              }
            />
        </EmptyStateTopAnchor>
      ) : null}
      {bankAccountsSectionContent}
      {creditCardsSection}
      {investmentsSection}
      {combinedOtherAssetsSection}
      {transactionsSection}

      {/* ═══ UNIFIED ADD BOTTOM SHEET ═══ */}
      {showAddSheet && (
        <Suspense fallback={null}>
          <AddAccountSheet
            show={showAddSheet}
            step={addSheetStep}
            onClose={closeSheet}
            onSetStep={setAddSheetStep}
            onAddCard={data => {
              haptic.success();
              const nextCard = {
                id: typeof crypto !== "undefined" && crypto.randomUUID ? crypto.randomUUID() : `card_${Date.now()}`,
                annualFeeDue: "",
                annualFeeWaived: false,
                notes: "",
                apr: null,
                hasPromoApr: false,
                promoAprAmount: null,
                promoAprExp: "",
                statementCloseDay: null,
                paymentDueDay: null,
                minPayment: null,
                ...data,
              };
              const duplicateId = reviewManualCardDuplicate(cards, nextCard);
              if (duplicateId) {
                setCards(cards.map((card) => (card.id === duplicateId ? { ...card, ...nextCard, id: card.id } : card)));
              } else {
                setCards([...cards, nextCard]);
              }
              setCollapsedSections(p => ({ ...p, creditCards: false }));
            }}
            onAddBank={data => {
              haptic.success();
              const nextBank = {
                id: typeof crypto !== "undefined" && crypto.randomUUID ? crypto.randomUUID() : `bank_${Date.now()}`,
                ...data,
              };
              const duplicateId = reviewManualBankDuplicate(bankAccounts, nextBank);
              if (duplicateId) {
                setBankAccounts(bankAccounts.map((account) => (account.id === duplicateId ? { ...account, ...nextBank, id: account.id } : account)));
              } else {
                setBankAccounts([...bankAccounts, nextBank]);
              }
              setCollapsedSections(p => ({ ...p, bankAccounts: false }));
            }}
            onAddInvestment={(key, symbol, shares, manualValue = null) => {
              const holding = {
                id: typeof crypto !== "undefined" && crypto.randomUUID ? crypto.randomUUID() : `holding_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
                symbol,
                shares,
                manualValue,
              };
              setFinancialConfig((prev: CatalystCashConfig) => {
                const cur = prev?.holdings || {};
                return clearDeletedManualHolding({
                  ...prev,
                  holdings: { ...cur, [key]: [...(cur[key] || []), holding] },
                }, key, holding) as CatalystCashConfig;
              });
              setCollapsedSections(p => ({ ...p, investments: false }));
            }}
            onAddGoal={goal => {
              setFinancialConfig((prev: CatalystCashConfig) => appendSavingsGoalToConfig(prev, goal));
              setCollapsedSections(p => ({ ...p, savingsGoals: false }));
            }}
            onAddDebt={debt => {
              setFinancialConfig((prev: CatalystCashConfig) => ({
                ...prev,
                nonCardDebts: [...(prev?.nonCardDebts || []), { id: "debt_" + Date.now(), ...debt }],
              }));
              setCollapsedSections(p => ({ ...p, debts: false }));
            }}
            onAddAsset={asset => {
              setFinancialConfig((prev: CatalystCashConfig) => appendOtherAssetToConfig(prev, asset));
              setCollapsedSections(p => ({ ...p, otherAssets: false }));
            }}
            onPlaidConnect={() => {
              haptic.medium();
              void handlePlaidConnect();
            }}
            plaidLoading={plaidLoading}
            plaidResult={plaidResult}
            plaidError={plaidError}
            plaidImportNotice={plaidImportNotice}
            cardCatalog={cardCatalog}
          />
        </Suspense>
      )}
      </div>
      </div>
    </PortfolioContext.Provider>
  );
});
