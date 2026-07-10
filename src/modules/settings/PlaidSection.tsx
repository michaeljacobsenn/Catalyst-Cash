import type { Dispatch,SetStateAction } from "react";
import { useEffect,useMemo,useState } from "react";
import { BrandMark } from "../components/BrandMark.js";
import type { BankAccount,CatalystCashConfig,NonCardDebt,PlaidInvestmentAccount,Card as PortfolioCard } from "../../types/index.js";
import { T } from "../constants.js";
import type { SetFinancialConfig } from "../contexts/SettingsContext.js";
import { Plus,RefreshCw,Unplug } from "../icons";
import { log } from "../logger.js";
import { mapPlaidLinkFailure } from "../plaid/linkRepair.js";
import { reviewPlaidDuplicateCandidates } from "../plaidDuplicateResolution.js";
import TrustSummarySheet from "../trust/TrustSummarySheet.js";
import {
  disconnectConnectionPortfolioRecords,
  connectBank,
  applyBalanceSync,
  dedupePlaidPortfolioRecords,
  ensureConnectionAccountsPresent,
  fetchBalancesAndLiabilities,
  fetchInvestmentHoldings,
  forceBackendSync,
  getConnections,
  getPreferredFreeConnectionId,
  mergeInvestmentHoldingsIntoPlaidInvestments,
  purgeStoredTransactionsForConnection,
  reconcilePlaidConnectionAccess,
  reconnectBank,
  removeConnection,
  saveConnectionLinks,
  setPreferredFreeConnectionId,
} from "../plaid/portfolioFlow.js";
import { Label,ListRow,NoticeBanner } from "../ui.js";

interface PlaidConnectionAccount {
  id?: string;
  plaidAccountId?: string;
}

interface PlaidConnection {
  id: string;
  institutionName?: string | undefined;
  institutionId?: string | null;
  institutionLogo?: string | undefined;
  _needsReconnect?: boolean;
  _freeTierPaused?: boolean;
  _pendingSync?: boolean;
  _syncPendingSince?: string;
  _error?: string;
  _serverOnly?: boolean;
  _serverItemError?: string | null;
  _syncStatus?: string;
  _repairConnection?: PlaidConnection | undefined;
  accounts?: PlaidConnectionAccount[];
}

interface PlaidSectionProps {
  cards: PortfolioCard[];
  setCards: Dispatch<SetStateAction<PortfolioCard[]>>;
  bankAccounts: BankAccount[];
  setBankAccounts: Dispatch<SetStateAction<BankAccount[]>>;
  financialConfig?: CatalystCashConfig | null;
  setFinancialConfig: SetFinancialConfig;
  cardCatalog: unknown;
}

interface BalanceSyncResult {
  updatedCards: PortfolioCard[];
  updatedBankAccounts: BankAccount[];
  updatedPlaidInvestments?: PlaidInvestmentAccount[];
  updatedNonCardDebts?: NonCardDebt[];
  balanceSummary: unknown;
}

interface DisconnectPromptState {
  id: string;
  keepManualDefault?: boolean;
}

function addDerivedConnection(
  map: Map<string, PlaidConnection>,
  connectionId: string | undefined,
  institutionName: string | undefined,
  accountId: string | undefined
) {
  const id = String(connectionId || "").trim();
  if (!id) return;
  const existing = map.get(id) || {
    id,
    institutionName: institutionName || "Linked bank",
    accounts: [],
  };
  existing.institutionName = existing.institutionName || institutionName || "Linked bank";
  const normalizedAccountId = String(accountId || "").trim();
  if (normalizedAccountId && !existing.accounts?.some(account => account.id === normalizedAccountId)) {
    existing.accounts = [...(existing.accounts || []), { id: normalizedAccountId }];
  }
  map.set(id, existing);
}

function deriveConnectionsFromPortfolio(
  cards: PortfolioCard[],
  bankAccounts: BankAccount[],
  plaidInvestments: PlaidInvestmentAccount[] = []
): PlaidConnection[] {
  const map = new Map<string, PlaidConnection>();
  cards.forEach(card => {
    addDerivedConnection(
      map,
      card?._plaidConnectionId,
      card?.institution || card?.issuer || "Card issuer",
      card?._plaidAccountId || card?.id
    );
  });
  bankAccounts.forEach(account => {
    addDerivedConnection(
      map,
      account?._plaidConnectionId,
      account?.bank || "Linked bank",
      account?._plaidAccountId || account?.id
    );
  });
  plaidInvestments.forEach(account => {
    addDerivedConnection(
      map,
      account?._plaidConnectionId,
      account?.institution || "Investment account",
      account?._plaidAccountId || account?.id
    );
  });
  return Array.from(map.values());
}

function normalizeConnectionDisplayKey(connection: PlaidConnection) {
  const connectionId = String(connection?.id || "").trim();
  if (connectionId) return `connection:${connectionId}`;
  const institutionId = String(connection?.institutionId || "").trim().toLowerCase();
  if (institutionId) return `id:${institutionId}`;
  const name = String(connection?.institutionName || "").trim().toLowerCase().replace(/\s+/g, " ");
  return name ? `name:${name}` : `connection:${connection?.id || ""}`;
}

function mergeConnectionAccounts(
  left: PlaidConnectionAccount[] = [],
  right: PlaidConnectionAccount[] = []
) {
  const seen = new Set<string>();
  const merged: PlaidConnectionAccount[] = [];
  [...left, ...right].forEach(account => {
    const id = String(account?.id || account?.plaidAccountId || "").trim();
    const key = id || JSON.stringify(account || {});
    if (seen.has(key)) return;
    seen.add(key);
    merged.push(account);
  });
  return merged;
}

function mergeConnectionRows(connections: PlaidConnection[]) {
  const grouped = new Map<string, PlaidConnection>();
  const previousIdOwner = new Map<string, string>();
  connections.forEach(connection => {
    const ownerId = String(connection?.id || "").trim();
    const previousIds = Array.isArray((connection as PlaidConnection & { _previousPlaidConnectionIds?: string[] })?._previousPlaidConnectionIds)
      ? (connection as PlaidConnection & { _previousPlaidConnectionIds?: string[] })._previousPlaidConnectionIds || []
      : [];
    if (!ownerId || previousIds.length === 0) return;
    previousIds.forEach(previousId => {
      const normalizedPreviousId = String(previousId || "").trim();
      if (normalizedPreviousId) previousIdOwner.set(normalizedPreviousId, ownerId);
    });
  });

  connections.forEach(connection => {
    if (!connection?.id) return;
    const key = normalizeConnectionDisplayKey(connection);
    const aliasOwnerId = previousIdOwner.get(String(connection.id || "").trim());
    const targetKey = aliasOwnerId ? `connection:${aliasOwnerId}` : key;
    const existing = grouped.get(targetKey);
    if (!existing) {
      grouped.set(targetKey, {
        ...connection,
        _repairConnection: connection._needsReconnect ? connection : connection._repairConnection,
      });
      return;
    }

    const useIncomingAsPrimary = Boolean(existing._serverOnly && !connection._serverOnly);
    const primary = useIncomingAsPrimary ? { ...connection } : { ...existing };
    const secondary = useIncomingAsPrimary ? existing : connection;
    const repairConnection =
      existing._repairConnection ||
      connection._repairConnection ||
      (existing._needsReconnect ? existing : null) ||
      (connection._needsReconnect ? connection : null) ||
      undefined;

    grouped.set(targetKey, {
      ...primary,
      institutionName: primary.institutionName || secondary.institutionName,
      institutionId: primary.institutionId || secondary.institutionId || null,
      institutionLogo: primary.institutionLogo || secondary.institutionLogo,
      accounts: mergeConnectionAccounts(primary.accounts, secondary.accounts),
      _needsReconnect: Boolean(existing._needsReconnect || connection._needsReconnect),
      _freeTierPaused: Boolean(existing._freeTierPaused || connection._freeTierPaused),
      _pendingSync: Boolean(existing._pendingSync || connection._pendingSync),
      _serverOnly: Boolean(existing._serverOnly && connection._serverOnly),
      _serverItemError: existing._serverItemError || connection._serverItemError || null,
      _repairConnection: repairConnection,
    });
  });
  return Array.from(grouped.values());
}

export default function PlaidSection({
  cards,
  setCards,
  bankAccounts,
  setBankAccounts,
  financialConfig,
  setFinancialConfig,
  cardCatalog,
}: PlaidSectionProps) {
  const spinningIconStyle = { animation: "spin .8s linear infinite", transformOrigin: "center" } as const;
  const [plaidConnections, setPlaidConnections] = useState<PlaidConnection[]>([]);
  const [isPlaidConnecting, setIsPlaidConnecting] = useState(false);
  const [reconnectingId, setReconnectingId] = useState<string | null>(null);
  const [switchingActiveId, setSwitchingActiveId] = useState<string | null>(null);
  const [confirmingDisconnect, setConfirmingDisconnect] = useState<DisconnectPromptState | null>(null);
  const [disconnectingId, setDisconnectingId] = useState<string | null>(null);
  const [connectionStatus, setConnectionStatus] = useState<{
    tone: "error" | "info";
    message: string;
    title?: string;
    repair?: { label: string; run: () => void };
  } | null>(null);
  const [activeFreeConnectionId, setActiveFreeConnectionId] = useState<string | null>(null);
  const [hasFreeTierPausedConnections, setHasFreeTierPausedConnections] = useState(false);
  const [repairingPortfolioLinks, setRepairingPortfolioLinks] = useState(false);
  const derivedConnections = useMemo(
    () => deriveConnectionsFromPortfolio(cards, bankAccounts, financialConfig?.plaidInvestments || []),
    [cards, bankAccounts, financialConfig?.plaidInvestments]
  );
  const displayConnections = useMemo(
    () => mergeConnectionRows([...plaidConnections, ...derivedConnections]),
    [plaidConnections, derivedConnections]
  );
  const reconnectQueue = displayConnections.filter((connection) => connection?._needsReconnect);
  const visibleConnections = displayConnections;
  const manualFallbackLinkCount = useMemo(() => {
    const isRepairableFallback = (record: unknown) => {
      const account = record as {
        _plaidManualFallback?: boolean;
        _plaidConnectionId?: string;
        _plaidAccountId?: string;
      };
      return Boolean(
        account?._plaidManualFallback &&
        String(account?._plaidConnectionId || "").trim() &&
        String(account?._plaidAccountId || "").trim()
      );
    };
    return (
      cards.filter(isRepairableFallback).length +
      bankAccounts.filter(isRepairableFallback).length +
      (financialConfig?.plaidInvestments || []).filter(isRepairableFallback).length +
      (financialConfig?.nonCardDebts || []).filter(isRepairableFallback).length
    );
  }, [cards, bankAccounts, financialConfig?.plaidInvestments, financialConfig?.nonCardDebts]);

  const shouldRefreshForPlaidInventory = (message: string) =>
    message.includes("Institution limit reached") ||
    message.includes("hidden bank connection") ||
    message.includes("Plaid item inventory");

  const reloadConnections = async (portfolioState?: {
    cards?: PortfolioCard[];
    bankAccounts?: BankAccount[];
    plaidInvestments?: PlaidInvestmentAccount[];
    nonCardDebts?: NonCardDebt[];
  }) => {
    const sourceCards = portfolioState?.cards || cards;
    const sourceBankAccounts = portfolioState?.bankAccounts || bankAccounts;
    const sourcePlaidInvestments = portfolioState?.plaidInvestments || financialConfig?.plaidInvestments || [];
    const sourceNonCardDebts = portfolioState?.nonCardDebts || financialConfig?.nonCardDebts || [];
    const accessState = await reconcilePlaidConnectionAccess(sourceCards, sourceBankAccounts, {
      includeServerInventory: true,
      plaidInvestments: sourcePlaidInvestments,
      nonCardDebts: sourceNonCardDebts,
    });
    if (accessState.cardsChanged) setCards(accessState.updatedCards);
    if (accessState.bankAccountsChanged) setBankAccounts(accessState.updatedBankAccounts);
    if (accessState.plaidInvestmentsChanged) {
      setFinancialConfig({
        type: "SET_FIELD",
        field: "plaidInvestments",
        value: accessState.updatedPlaidInvestments || [],
      });
    }
    if (accessState.nonCardDebtsChanged) {
      setFinancialConfig({
        type: "SET_FIELD",
        field: "nonCardDebts",
        value: accessState.updatedNonCardDebts || [],
      });
    }
    setPlaidConnections(accessState.connections || []);
    setActiveFreeConnectionId(accessState.activeFreeConnectionId || null);
    setHasFreeTierPausedConnections(accessState.pausedConnectionIds.length > 0);
    return accessState;
  };

  // Load connections on mount
  useEffect(() => {
    let cancelled = false;
    const seedLocalConnections = async () => {
      try {
        const [localConnections, preferredId] = await Promise.all([
          getConnections(),
          getPreferredFreeConnectionId().catch(() => null),
        ]);
        const normalizedConnections = (localConnections || []).filter(Boolean) as PlaidConnection[];
        if (cancelled) return;
        setPlaidConnections(normalizedConnections);
        setActiveFreeConnectionId(preferredId || null);
        setHasFreeTierPausedConnections(normalizedConnections.some(connection => Boolean(connection?._freeTierPaused)));
      } catch {
        /* Derived portfolio rows still keep the screen populated while the server inventory loads. */
      }
    };

    void seedLocalConnections();
    reloadConnections().catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);

  const handleDisconnect = async (conn: PlaidConnection, options: { keepManual: boolean }) => {
    const keepManual = options.keepManual === true;
    setConfirmingDisconnect(null);
    setDisconnectingId(conn.id);
    try {
      await removeConnection(conn.id);
      const plaidInvests = financialConfig?.plaidInvestments || [];
      const nonCardDebts = financialConfig?.nonCardDebts || [];
      const disconnectedState = disconnectConnectionPortfolioRecords(
        conn,
        cards,
        bankAccounts,
        plaidInvests,
        { removeLinkedRecords: !keepManual, nonCardDebts }
      );

      if (disconnectedState.cardsChanged) {
        setCards(disconnectedState.updatedCards);
      }
      if (disconnectedState.bankAccountsChanged) {
        setBankAccounts(disconnectedState.updatedBankAccounts);
      }
      if (disconnectedState.plaidInvestmentsChanged) {
        setFinancialConfig({
          type: "SET_FIELD",
          field: "plaidInvestments",
          value: disconnectedState.updatedPlaidInvestments,
        });
      }
      if (disconnectedState.nonCardDebtsChanged) {
        setFinancialConfig({
          type: "SET_FIELD",
          field: "nonCardDebts",
          value: disconnectedState.updatedNonCardDebts,
        });
      }

      const nextPlaidInvestments = disconnectedState.plaidInvestmentsChanged
        ? disconnectedState.updatedPlaidInvestments
        : plaidInvests;
      const nextNonCardDebts = disconnectedState.nonCardDebtsChanged
        ? disconnectedState.updatedNonCardDebts
        : nonCardDebts;
      if (!keepManual) {
        await purgeStoredTransactionsForConnection(conn).catch(() => 0);
      }
      await reloadConnections({
        cards: disconnectedState.updatedCards,
        bankAccounts: disconnectedState.updatedBankAccounts,
        plaidInvestments: nextPlaidInvestments,
        nonCardDebts: nextNonCardDebts,
      });
      setConnectionStatus(
        keepManual
          ? {
              tone: "info",
              message: `${conn.institutionName || "This bank"} was disconnected. Linked cards and cash accounts were kept as manual records. Auto-tracked investment balances were removed.`,
            }
          : null
      );
      window.toast?.success?.(
        keepManual
          ? "Disconnected. Linked accounts kept for manual handling."
          : "Disconnected and removed from Portfolio."
      );
    } catch (error) {
      const message = error instanceof Error ? error.message : "Failed to disconnect this bank.";
      setConnectionStatus({ tone: "error", message });
      window.toast?.error?.(message);
    } finally {
      setDisconnectingId(null);
    }
  };

  const handleConnect = async () => {
    if (isPlaidConnecting) return;
    setConnectionStatus(null);
    setIsPlaidConnecting(true);
    try {
      await connectBank(
        async connection => {
          await finalizeConnection(connection, "Bank linked successfully!");
        },
        (err: unknown) => {
          void log.error("plaid", "Bank link flow failed", err);
          const rawMessage = err instanceof Error ? err.message : "Failed to link bank";
          const repair = mapPlaidLinkFailure(err);
          if (!repair) return; // user cancelled
          setConnectionStatus({
            tone: "error",
            title: repair.title,
            message: repair.body,
            ...(repair.action === "retry"
              ? { repair: { label: "Try Again", run: () => void handleConnect() } }
              : {}),
          });
          if (shouldRefreshForPlaidInventory(rawMessage)) void reloadConnections().catch(() => {});
          window.toast?.error?.(repair.title);
        }
      );
    } catch (err) {
      void log.error("plaid", "Plaid initialization failed", err);
      const rawMessage = err instanceof Error ? err.message : "Failed to initialize Plaid";
      const repair = mapPlaidLinkFailure(err);
      if (repair) {
        setConnectionStatus({ tone: "error", title: repair.title, message: repair.body });
        window.toast?.error?.(repair.title);
      }
      if (shouldRefreshForPlaidInventory(rawMessage)) void reloadConnections().catch(() => {});
    } finally {
      setIsPlaidConnecting(false);
    }
  };

  const finalizeConnection = async (connection: PlaidConnection, successToast: string) => {
    try {
      const plaidInvestments = financialConfig?.plaidInvestments || [];
      const nonCardDebts = financialConfig?.nonCardDebts || [];
      const {
        updatedCards: hydratedCards,
        updatedBankAccounts: hydratedBanks,
        updatedPlaidInvestments: allInvests,
        updatedNonCardDebts: allDebts,
        importedPlaidInvestments,
        importedNonCardDebts,
        duplicateCandidates = [],
      } = ensureConnectionAccountsPresent(
        connection,
        cards,
        bankAccounts,
        cardCatalog as null | undefined,
        plaidInvestments,
        { nonCardDebts }
      ) as {
        updatedCards: PortfolioCard[];
        updatedBankAccounts: BankAccount[];
        updatedPlaidInvestments: PlaidInvestmentAccount[];
        updatedNonCardDebts: NonCardDebt[];
        importedPlaidInvestments: number;
        importedNonCardDebts: number;
        duplicateCandidates: Array<{
          kind: "card" | "bank" | "debt";
          plaidAccountId: string;
          importedId: string;
          importedLabel: string;
          institution: string;
          existingIds: string[];
        }>;
      };
      const importedDebtRecords = (allDebts as NonCardDebt[]).filter(
        (debt) => !nonCardDebts.some((existing) => existing.id === debt.id)
      );
      const duplicateReview = reviewPlaidDuplicateCandidates({
        connection,
        newCards: hydratedCards.filter((card) => !cards.some((existing) => existing.id === card.id)),
        newBankAccounts: hydratedBanks.filter((account) => !bankAccounts.some((existing) => existing.id === account.id)),
        newNonCardDebts: importedDebtRecords,
        duplicateCandidates,
        cards,
        bankAccounts,
        nonCardDebts,
      });
      const dedupedConnectionState = dedupePlaidPortfolioRecords(
        [...cards, ...duplicateReview.newCards],
        [...bankAccounts, ...duplicateReview.newBankAccounts]
      );
      let allCards = dedupedConnectionState.cards as PortfolioCard[];
      let allBanks = dedupedConnectionState.bankAccounts as BankAccount[];
      // After dedup review, the existing manual debts (possibly now Plaid-linked) plus new
      // non-duplicate imports. nonCardDebts already reflects in-place link mutations from review.
      let allNonCardDebts = [...nonCardDebts, ...(duplicateReview.newNonCardDebts || importedDebtRecords)] as NonCardDebt[];
      let initialSyncPending = false;
      await saveConnectionLinks(connection);

      setCards(allCards);
      setBankAccounts(allBanks);
      if (importedPlaidInvestments > 0) {
        setFinancialConfig({ type: "SET_FIELD", field: "plaidInvestments", value: allInvests });
      }
      if (importedNonCardDebts > 0) {
        setFinancialConfig({ type: "SET_FIELD", field: "nonCardDebts", value: allNonCardDebts });
      }

      try {
        const refreshed = await fetchBalancesAndLiabilities(connection.id, { maxRetries: 0 }) as PlaidConnection | null;
        if (refreshed) {
          initialSyncPending = Boolean(refreshed._pendingSync);
          const syncData = applyBalanceSync(refreshed, allCards, allBanks, allInvests, allNonCardDebts) as BalanceSyncResult;
          const dedupedSyncState = dedupePlaidPortfolioRecords(
            syncData.updatedCards,
            syncData.updatedBankAccounts
          );
          allCards = dedupedSyncState.cards as PortfolioCard[];
          allBanks = dedupedSyncState.bankAccounts as BankAccount[];
          setCards(allCards);
          setBankAccounts(allBanks);
          if (syncData.updatedPlaidInvestments) {
            let nextPlaidInvestments = syncData.updatedPlaidInvestments;
            try {
              const holdingsResult = await fetchInvestmentHoldings({ connectionId: connection.id });
              nextPlaidInvestments = mergeInvestmentHoldingsIntoPlaidInvestments(
                syncData.updatedPlaidInvestments,
                holdingsResult
              ) as PlaidInvestmentAccount[];
            } catch (holdingsErr) {
              void log.warn("plaid", "Investment holdings fetch after connect failed", {
                error: holdingsErr instanceof Error ? holdingsErr.message : String(holdingsErr),
              });
            }
            setFinancialConfig({
              type: "SET_FIELD",
              field: "plaidInvestments",
              value: nextPlaidInvestments,
            });
          }
          if (syncData.updatedNonCardDebts) {
            allNonCardDebts = syncData.updatedNonCardDebts;
            setFinancialConfig({
              type: "SET_FIELD",
              field: "nonCardDebts",
              value: allNonCardDebts,
            });
          }
          await saveConnectionLinks(refreshed);
        }
      } catch (balErr) {
        const message = balErr instanceof Error ? balErr.message : String(balErr);
        void log.warn("plaid", "Balance fetch after connect failed", { message });
        window.toast?.info?.("Connected. If balances do not refresh yet, tap Sync after the backend finishes updating.");
      }

      await reloadConnections();
      if (initialSyncPending) {
        const institutionName = connection.institutionName || "Bank";
        setConnectionStatus({
          tone: "info",
          message: `${institutionName} is linked. Balances are syncing in the background.`,
        });
        window.toast?.success?.(`${institutionName} linked. Balances are syncing in the background.`);
      } else {
        setConnectionStatus(null);
        window.toast?.success?.(successToast);
      }

      const importedCount =
        duplicateReview.newCards.length +
        duplicateReview.newBankAccounts.length +
        (duplicateReview.newNonCardDebts || []).length +
        importedPlaidInvestments;
      const ambiguousDuplicateCount = duplicateReview.ambiguousCount;
      if (importedCount > 0) {
        setTimeout(() => {
          window.alert(
            `${importedCount} account${importedCount !== 1 ? "s" : ""} imported!\n\n` +
            'Plaid may assign generic names like "Credit Card" instead of the actual product name.\n\n' +
            "Please go to the Accounts tab and tap the Edit button on each imported account to verify and update:\n" +
            "• Card name (e.g. Sapphire Preferred)\n" +
            "• APR\n" +
            "• Annual fee & due date\n" +
            "• Statement close & payment due days"
          );
        }, 500);
      }
      if (ambiguousDuplicateCount > 0) {
        setTimeout(() => {
          window.alert(
            `${ambiguousDuplicateCount} imported account${ambiguousDuplicateCount !== 1 ? "s may" : " may"} overlap existing records, but the match was ambiguous.\n\nCatalyst kept them separate so nothing was merged automatically. Review them in Portfolio and keep or remove the duplicates you want.`
          );
        }, importedCount > 0 ? 900 : 500);
      }
    } catch (err) {
      void log.error("plaid", "Post-connect processing failed", err);
    }
  };

  const handleReconnect = async (conn: PlaidConnection) => {
    if (reconnectingId) return;
    setConnectionStatus(null);
    setReconnectingId(conn.id);
    try {
      await reconnectBank(
        conn,
        async connection => {
          await finalizeConnection(connection, `${connection.institutionName || "Bank"} reconnected successfully!`);
        },
        (err: unknown) => {
          const repair = mapPlaidLinkFailure(err, { reconnect: true });
          if (!repair) return; // user cancelled
          setConnectionStatus({
            tone: "error",
            title: repair.title,
            message: repair.body,
            ...(repair.action === "retry" || repair.action === "reconnect"
              ? { repair: { label: "Try Again", run: () => void handleReconnect(conn) } }
              : {}),
          });
          window.toast?.error?.(repair.title);
        }
      );
    } catch (err) {
      const repair = mapPlaidLinkFailure(err, { reconnect: true });
      if (repair) {
        setConnectionStatus({ tone: "error", title: repair.title, message: repair.body });
        window.toast?.error?.(repair.title);
      }
    } finally {
      setReconnectingId(null);
      await reloadConnections();
    }
  };

  const handleKeepLive = async (conn: PlaidConnection) => {
    if (!conn?.id || switchingActiveId) return;
    setSwitchingActiveId(conn.id);
    try {
      await setPreferredFreeConnectionId(conn.id);
      const accessState = await reloadConnections();
      const baseCards = accessState.cardsChanged ? accessState.updatedCards : cards;
      const baseBankAccounts = accessState.bankAccountsChanged ? accessState.updatedBankAccounts : bankAccounts;
      const basePlaidInvestments = financialConfig?.plaidInvestments || [];
      const baseNonCardDebts = accessState.nonCardDebtsChanged ? accessState.updatedNonCardDebts || [] : financialConfig?.nonCardDebts || [];

      try {
        const forceSyncResult = await forceBackendSync({ connectionId: conn.id });
        const forceSyncSucceeded = Boolean(forceSyncResult?.success);
        const refreshed = await fetchBalancesAndLiabilities(conn.id) as PlaidConnection | null;
        if (refreshed && !refreshed._error && !refreshed._pendingSync) {
          const hydratedState = ensureConnectionAccountsPresent(
            refreshed,
            baseCards,
            baseBankAccounts,
            cardCatalog as null | undefined,
            basePlaidInvestments,
            { nonCardDebts: baseNonCardDebts }
          ) as {
            updatedCards: PortfolioCard[];
            updatedBankAccounts: BankAccount[];
            updatedPlaidInvestments: PlaidInvestmentAccount[];
            updatedNonCardDebts: NonCardDebt[];
            importedPlaidInvestments: number;
            importedNonCardDebts: number;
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
            connection: refreshed,
            newCards: hydratedState.updatedCards.filter((card) => !baseCards.some((existing) => existing.id === card.id)),
            newBankAccounts: hydratedState.updatedBankAccounts.filter((account) => !baseBankAccounts.some((existing) => existing.id === account.id)),
            newNonCardDebts: (hydratedState.updatedNonCardDebts || []).filter((debt) => !baseNonCardDebts.some((existing) => existing.id === debt.id)),
            duplicateCandidates: hydratedState.duplicateCandidates || [],
            cards: baseCards,
            bankAccounts: baseBankAccounts,
            nonCardDebts: baseNonCardDebts,
          });
          const dedupedMergedState = dedupePlaidPortfolioRecords(
            [...baseCards, ...duplicateReview.newCards],
            [...baseBankAccounts, ...duplicateReview.newBankAccounts]
          );
          const mergedCards = dedupedMergedState.cards as PortfolioCard[];
          const mergedBanks = dedupedMergedState.bankAccounts as BankAccount[];
          const mergedDebts = [...baseNonCardDebts, ...(duplicateReview.newNonCardDebts || [])] as NonCardDebt[];
          const syncData = applyBalanceSync(
            refreshed,
            mergedCards,
            mergedBanks,
            hydratedState.updatedPlaidInvestments,
            mergedDebts
          ) as BalanceSyncResult;
          const dedupedSyncState = dedupePlaidPortfolioRecords(
            syncData.updatedCards,
            syncData.updatedBankAccounts
          );
          setCards(dedupedSyncState.cards as PortfolioCard[]);
          setBankAccounts(dedupedSyncState.bankAccounts as BankAccount[]);
          if (syncData.updatedPlaidInvestments) {
            setFinancialConfig({
              type: "SET_FIELD",
              field: "plaidInvestments",
              value: syncData.updatedPlaidInvestments,
            });
          }
          if (syncData.updatedNonCardDebts) {
            setFinancialConfig({
              type: "SET_FIELD",
              field: "nonCardDebts",
              value: syncData.updatedNonCardDebts,
            });
          }
          await saveConnectionLinks(refreshed);
          const restoredCount =
            duplicateReview.newCards.length +
            duplicateReview.newBankAccounts.length +
            (duplicateReview.newNonCardDebts || []).length +
            hydratedState.importedPlaidInvestments;
          if (restoredCount > 0) {
            window.toast?.info?.(
              `Restored ${restoredCount} ${restoredCount === 1 ? "linked account" : "linked accounts"} from ${conn.institutionName || "this bank"}.`
            );
          }
          if (duplicateReview.ambiguousCount > 0) {
            window.toast?.info?.(
              `${duplicateReview.ambiguousCount} possible duplicate account${duplicateReview.ambiguousCount === 1 ? "" : "s"} were kept separate for review in Portfolio.`
            );
          }
        } else if (!forceSyncSucceeded || refreshed?._pendingSync) {
          window.toast?.info?.(
            forceSyncResult?.message || `${conn.institutionName || "This bank"} is now live. Fresh balances may take another moment to arrive.`
          );
        }
      } catch (error) {
        void log.warn("plaid", "Active live bank refresh did not complete immediately", {
          connectionId: conn.id,
          error: error instanceof Error ? error.message : String(error),
        });
      }

      setConnectionStatus({
        tone: "info",
        message: `${conn.institutionName || "This bank"} is now your active live-sync institution on Free. Other linked banks stay available as manual snapshots.`,
      });
      window.toast?.success?.(`${conn.institutionName || "Bank"} kept as your live sync institution`);
    } catch (error) {
      const message = error instanceof Error ? error.message : "Could not switch active bank";
      setConnectionStatus({ tone: "error", message });
      window.toast?.error?.(message);
    } finally {
      setSwitchingActiveId(null);
    }
  };

  const handleRepairPortfolioLinks = async () => {
    if (repairingPortfolioLinks) return;
    setConnectionStatus(null);
    setRepairingPortfolioLinks(true);
    try {
      const accessState = await reloadConnections();
      const repairedCount = Number(accessState.repairedPortfolioLinks || 0);
      if (repairedCount > 0) {
        const message = `Restored synced status for ${repairedCount} portfolio account${repairedCount === 1 ? "" : "s"}.`;
        setConnectionStatus({ tone: "info", message });
        window.toast?.success?.(message);
        return;
      }
      const message = "Your bank links look current. If a balance still looks stale, refresh balances from Portfolio.";
      setConnectionStatus({ tone: "info", message });
      window.toast?.info?.(message);
    } catch (error) {
      const message = error instanceof Error ? error.message : "Could not repair linked portfolio accounts.";
      setConnectionStatus({ tone: "error", message });
      window.toast?.error?.(message);
    } finally {
      setRepairingPortfolioLinks(false);
    }
  };

  return (
    <section
      style={{
        padding: "18px 2px 22px",
        borderTop: `1px solid ${(T.status.purple || "#8a2be2")}32`,
        borderBottom: `1px solid ${T.border.subtle}`,
        background: "transparent",
      }}
    >
      <Label>Bank Connections</Label>
      <p style={{ fontSize: 11, color: T.text.secondary, lineHeight: 1.6, marginBottom: 16 }}>
        Securely link your bank and credit card accounts to automatically fetch balances. Plaid access tokens stay on
        the Worker; this device stores metadata only.
      </p>
      <div style={{ marginBottom: 16 }}>
        <TrustSummarySheet surface="plaid" compact />
      </div>

      {connectionStatus && (
        <NoticeBanner
          tone={connectionStatus.tone === "error" ? "error" : "info"}
          compact
          style={{ marginBottom: 14 }}
          title={connectionStatus.title || (connectionStatus.tone === "error" ? "Connection Issue" : "Connection Update")}
          message={connectionStatus.message}
          action={
            connectionStatus.repair ? (
              <button type="button"
                onClick={() => {
                  const repair = connectionStatus.repair;
                  setConnectionStatus(null);
                  repair?.run();
                }}
                style={{
                  minHeight: 34,
                  padding: "0 12px",
                  borderRadius: T.radius.sm,
                  border: `1px solid ${T.accent.primary}35`,
                  background: `${T.accent.primary}14`,
                  color: T.accent.primary,
                  cursor: "pointer",
                  fontSize: 12,
                  fontWeight: 800,
                  display: "inline-flex",
                  alignItems: "center",
                  gap: 6,
                }}
              >
                <RefreshCw size={14} />
                {connectionStatus.repair.label}
              </button>
            ) : undefined
          }
        />
      )}

      {reconnectQueue.length > 0 && (
        <NoticeBanner
          tone="info"
          compact
          style={{ marginBottom: 14 }}
          title="Bank attention needed"
          message={`${reconnectQueue.length} linked bank${reconnectQueue.length === 1 ? "" : "s"} need repair. Use the Repair button on the bank row; it keeps the existing connection record and does not count as a new bank.`}
        />
      )}

      {manualFallbackLinkCount > 0 && (
        <NoticeBanner
          tone="info"
          compact
          style={{ marginBottom: 14 }}
          title="Portfolio link repair available"
          message={`${manualFallbackLinkCount} portfolio account${manualFallbackLinkCount === 1 ? " is" : "s are"} tied to healthy bank connections but still marked manual after restore. Repairing keeps your names and notes, then restores synced status.`}
          action={
            <button type="button"
              onClick={() => void handleRepairPortfolioLinks()}
              disabled={repairingPortfolioLinks}
              style={{
                minHeight: 34,
                padding: "0 12px",
                borderRadius: T.radius.sm,
                border: `1px solid ${T.accent.primary}35`,
                background: `${T.accent.primary}14`,
                color: T.accent.primary,
                cursor: repairingPortfolioLinks ? "not-allowed" : "pointer",
                fontSize: 12,
                fontWeight: 800,
                display: "inline-flex",
                alignItems: "center",
                gap: 6,
                opacity: repairingPortfolioLinks ? 0.72 : 1,
              }}
            >
              {repairingPortfolioLinks ? <RefreshCw size={14} style={spinningIconStyle} /> : <RefreshCw size={14} />}
              {repairingPortfolioLinks ? "Repairing..." : "Repair Links"}
            </button>
          }
        />
      )}

      <div style={{ display: "flex", flexDirection: "column", gap: 12, marginBottom: 20 }}>
        {displayConnections.length === 0 ? (
          <NoticeBanner
            tone="info"
            title="No linked accounts yet."
            message="Link a bank once and Catalyst will keep balances, cards, and transactions synced without manual re-entry."
          />
        ) : (
          <div style={{
            background: "transparent",
            borderRadius: 0,
            border: "none",
            borderTop: `1px solid ${(T.status.purple || "#8a2be2")}22`,
            borderBottom: `1px solid ${T.border.subtle}`,
            overflow: "hidden",
          }}>
            {[...visibleConnections]
              .sort((a, b) => (a.institutionName || "").localeCompare(b.institutionName || ""))
              .map((conn, index, arr) => {
                const isDisconnectPromptOpen = confirmingDisconnect?.id === conn.id;
                const isLast = index === arr.length - 1;
                const repairConnection = conn._repairConnection || conn;
                const repairId = repairConnection.id;

                return (
                  <div
                    key={conn.id}
                    style={{
                      borderBottom: isLast ? "none" : `1px solid ${T.border.subtle}`,
                    }}
                  >
                    <ListRow
                      isLast
                      icon={
                        <BrandMark
                          identifier={conn.institutionName || "Linked bank"}
                          kind="institution"
                          size="md"
                          fallback={conn.institutionName || "Linked bank"}
                          imageFit="cover"
                          imagePadding={0}
                          style={{
                            width: 36,
                            height: 36,
                            minWidth: 36,
                            minHeight: 36,
                            borderRadius: 12,
                          }}
                        />
                      }
                      title={conn.institutionName || "Unknown Bank"}
                      description={
                        conn._freeTierPaused
                          ? "Paused on Free plan"
                          : hasFreeTierPausedConnections && activeFreeConnectionId === conn.id
                            ? "Active live sync on Free plan"
                            : conn._needsReconnect
                              ? conn._serverItemError
                                ? `Needs repair: ${conn._serverItemError}`
                                : "Needs repair"
                              : conn._pendingSync
                                ? (conn.accounts?.length || 0) > 0
                                  ? "Connected. Syncing balances"
                                  : "Connected. Syncing account details"
                                : `${conn.accounts?.length || 0} linked account${(conn.accounts?.length || 0) === 1 ? "" : "s"}`
                      }
                      action={
                        isDisconnectPromptOpen ? null : (
                          <div style={{ display: "flex", gap: 8 }}>
                            {conn._freeTierPaused && (
                              <button type="button"
                                onClick={() => handleKeepLive(conn)}
                                disabled={switchingActiveId === conn.id}
                                aria-label={`Keep ${conn.institutionName || "bank"} as your active live sync institution`}
                                style={{
                                  padding: "0 12px",
                                  height: 36,
                                  minHeight: 36,
                                  borderRadius: T.radius.sm,
                                  border: `1px solid ${T.accent.emerald}35`,
                                  background: `${T.accent.emerald}12`,
                                  color: T.accent.emerald,
                                  cursor: switchingActiveId === conn.id ? "not-allowed" : "pointer",
                                  fontSize: 12,
                                  fontWeight: 700,
                                  display: "flex",
                                  alignItems: "center",
                                  gap: 6,
                                  opacity: switchingActiveId === conn.id ? 0.7 : 1,
                                }}
                              >
                                {switchingActiveId === conn.id ? <RefreshCw size={14} style={spinningIconStyle} /> : null}
                                {switchingActiveId === conn.id ? "Applying..." : "Keep Live"}
                              </button>
                            )}
                            {conn._needsReconnect && (
                              <button type="button"
                                onClick={() => handleReconnect(repairConnection)}
                                disabled={reconnectingId === repairId || conn._freeTierPaused}
                                aria-label={`Repair ${conn.institutionName || "bank"}`}
                                style={{
                                  padding: "0 12px",
                                  height: 36,
                                  minHeight: 36,
                                  borderRadius: T.radius.sm,
                                  border: `1px solid ${T.accent.primary}35`,
                                  background: `${T.accent.primary}14`,
                                  color: T.accent.primary,
                                  cursor: reconnectingId === repairId || conn._freeTierPaused ? "not-allowed" : "pointer",
                                  fontSize: 12,
                                  fontWeight: 700,
                                  display: "flex",
                                  alignItems: "center",
                                  gap: 6,
                                  opacity: reconnectingId === repairId || conn._freeTierPaused ? 0.7 : 1,
                                }}
                              >
                                {reconnectingId === repairId ? (
                                  <RefreshCw size={14} style={spinningIconStyle} />
                                ) : (
                                  <RefreshCw size={14} />
                                )}
                                {reconnectingId === repairId ? "Repairing..." : "Repair"}
                              </button>
                            )}
                            <button type="button"
                              onClick={() => setConfirmingDisconnect({ id: conn.id })}
                              aria-label={`Disconnect ${conn.institutionName || "bank"}`}
                              style={{
                                width: 36,
                                minWidth: 36,
                                height: 36,
                                minHeight: 36,
                                borderRadius: T.radius.sm,
                                border: "none",
                                background: T.status.redDim,
                                color: T.status.red,
                                cursor: "pointer",
                                display: "flex",
                                alignItems: "center",
                                justifyContent: "center",
                              }}
                            >
                              <Unplug size={16} />
                            </button>
                          </div>
                        )
                      }
                    />

                    {isDisconnectPromptOpen && (
                      <div
                        style={{
                          margin: "0 12px 12px",
                          padding: "14px 14px 12px",
                          borderRadius: 0,
                          borderTop: `1px solid ${T.status.red}32`,
                          borderBottom: `1px solid ${T.border.subtle}`,
                          background: "transparent",
                        }}
                      >
                        <div style={{ fontSize: 12, fontWeight: 800, color: T.text.primary, marginBottom: 4 }}>
                          Disconnect {conn.institutionName || "this bank"}?
                        </div>
                        <div style={{ fontSize: 11, lineHeight: 1.5, color: T.text.secondary, marginBottom: 12 }}>
                          Remove linked data for the cleanest disconnect, or keep cards and cash accounts as manual records if you still want to manage them yourself. Transactions and auto-tracked investments are always removed.
                        </div>
                        <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
                            <button type="button"
                              onClick={() => setConfirmingDisconnect(null)}
                              disabled={disconnectingId === conn.id}
                              style={{
                                minHeight: 38,
                                padding: "0 12px",
                                borderRadius: T.radius.sm,
                                border: `1px solid ${T.border.default}`,
                                background: T.bg.card,
                                color: T.text.secondary,
                                cursor: disconnectingId === conn.id ? "not-allowed" : "pointer",
                                fontSize: 12,
                                fontWeight: 600,
                                opacity: disconnectingId === conn.id ? 0.6 : 1,
                              }}
                            >
                              Cancel
                            </button>
                            <button type="button"
                              onClick={() => handleDisconnect(conn, { keepManual: true })}
                              disabled={disconnectingId === conn.id}
                              style={{
                                minHeight: 38,
                                padding: "0 12px",
                                borderRadius: T.radius.sm,
                                border: `1px solid ${T.border.default}`,
                                background: T.bg.elevated,
                                color: T.text.primary,
                                cursor: disconnectingId === conn.id ? "not-allowed" : "pointer",
                                fontSize: 12,
                                fontWeight: 700,
                                opacity: disconnectingId === conn.id ? 0.6 : 1,
                              }}
                            >
                              Keep Manual
                            </button>
                          </div>
                          <button type="button"
                            onClick={() => handleDisconnect(conn, { keepManual: false })}
                            disabled={disconnectingId === conn.id}
                            style={{
                              minHeight: 38,
                              padding: "0 12px",
                              borderRadius: T.radius.sm,
                              border: `1px solid ${T.status.red}44`,
                              background: `${T.status.red}18`,
                              color: T.status.red,
                              cursor: disconnectingId === conn.id ? "not-allowed" : "pointer",
                              fontSize: 12,
                              fontWeight: 700,
                              opacity: disconnectingId === conn.id ? 0.6 : 1,
                            }}
                          >
                            {disconnectingId === conn.id ? "Removing..." : "Remove Linked Data"}
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}
          </div>
        )}
      </div>

      <button type="button"
        onClick={handleConnect}
        disabled={isPlaidConnecting || !!reconnectingId}
        style={{
          width: "100%",
          padding: 14,
          borderRadius: T.radius.md,
          border: "none",
          background: T.accent.primary,
          color: "white",
          fontSize: 14,
          fontWeight: 700,
          cursor: isPlaidConnecting || reconnectingId ? "not-allowed" : "pointer",
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          gap: 8,
          opacity: isPlaidConnecting || reconnectingId ? 0.7 : 1,
          transition: "opacity .2s",
        }}
      >
        {isPlaidConnecting ? <RefreshCw size={18} style={spinningIconStyle} /> : <Plus size={18} />}
        {isPlaidConnecting ? "Connecting..." : "Link New Bank"}
      </button>
    </section>
  );
}
