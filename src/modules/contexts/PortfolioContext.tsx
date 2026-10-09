  import { App as CapApp } from "@capacitor/app";
  import { Capacitor } from "@capacitor/core";
  import {
    createContext,
    useContext,
    useCallback,
    useEffect,
    useMemo,
    useRef,
    useState,
    type Dispatch,
    type ReactNode,
    type SetStateAction,
  } from "react";
  import type {
    BankAccount,
    Card,
    IssuerCardCatalog,
    MarketPriceMap, NonCardDebt, Renewal,
  } from "../../types/index.js";
  import { BADGES_UPDATED_EVENT } from "../badges.js";
  import { localIsoDate } from "../dateHelpers.js";
  import { repairKnownPlaidCardProductIdentities } from "../cardProductIdentity.js";
  import { normalizeCardsAnnualFeeProvenance } from "../cardAnnualFeeProvenance.js";
  import { ensureCardIds } from "../cards.js";
  import { loadCardCatalog } from "../issuerCards.js";
import { log } from "../logger.js";
import { hasDemoRecords, stripDemoRecords } from "../demoReset.js";
import { sanitizeManualInvestmentHoldings } from "../investmentHoldings.js";
  import { fetchMarketPrices } from "../marketData.js";
  import { pruneStoredSignupBonusReferencesForActiveCards } from "../signupBonusCleanup.js";
  import { scheduleBillReminders, schedulePlaidReconnectNotification } from "../notifications.js";
  import {
    FULL_PROFILE_QA_ACTIVE_KEY,
    shouldRecoverFromFullProfileQaSeed,
    stripFullProfileQaRecords,
  } from "../qaSeed.js";
  import { rolloverRenewalForToday } from "../renewalSchedule";
  import { buildVaultCardAnnualFees } from "../tabs/renewals/cardAnnualFees.js";
  import { advanceExpiredDate,db } from "../utils.js";
import { keepIdentityIfEqual } from "./stateIdentity.js";
import { hydrateStorageWithRetry } from "./storageHydration.js";
  import { useSettings } from "./SettingsContext.js";

interface PortfolioProviderProps {
  children: ReactNode;
}

export interface BadgeMap {
  [badgeId: string]: number | undefined;
}

export interface PortfolioContextValue {
  cards: Card[];
  setCards: Dispatch<SetStateAction<Card[]>>;
  bankAccounts: BankAccount[];
  setBankAccounts: Dispatch<SetStateAction<BankAccount[]>>;
  renewals: Renewal[];
  setRenewals: Dispatch<SetStateAction<Renewal[]>>;
  persistRenewals: (renewals: Renewal[]) => Promise<void>;
  adoptPersistedRenewals: (renewals: Renewal[]) => void;
  cardCatalog: IssuerCardCatalog | null;
  setCardCatalog: Dispatch<SetStateAction<IssuerCardCatalog | null>>;
  cardCatalogUpdatedAt: number | null;
  setCardCatalogUpdatedAt: Dispatch<SetStateAction<number | null>>;
  badges: BadgeMap;
  setBadges: Dispatch<SetStateAction<BadgeMap>>;
  marketPrices: MarketPriceMap;
  setMarketPrices: Dispatch<SetStateAction<MarketPriceMap>>;
  cardAnnualFees: Renewal[];
  isPortfolioReady: boolean;
  rehydratePortfolio: () => Promise<void>;
  liabilitySum?: number;
  refreshLiabilities?: () => Promise<void>;
}

const PortfolioContext = createContext<PortfolioContextValue | null>(null);

  export { PortfolioContext };

async function pruneStoredCardIncentives(cards: Card[]) {
  const { pruneStoredCardIncentiveReferencesForActiveCards } =
    await import("../cardIncentiveCleanup.js");
  return pruneStoredCardIncentiveReferencesForActiveCards(db, cards);
}

function mergeUniqueById<T extends { id?: string | null }>(existing: T[] = [], incoming: T[] = []) {
  if (!incoming.length) return existing;
  const map = new Map(existing.map((item) => [item.id, item]));
  for (const item of incoming) {
    if (item.id && !map.has(item.id)) map.set(item.id, item);
  }
  return Array.from(map.values());
}

async function rebuildPlaidLinkedPortfolio(
  cards: Card[],
  bankAccounts: BankAccount[],
  nonCardDebts: NonCardDebt[],
  plaidConnections: Array<{ id?: string; accounts?: unknown[] }>,
  cardCatalog: IssuerCardCatalog | null
) {
  const plaid = await import("../plaid/portfolioFlow.js");
  let nextCards = [...cards];
  let nextBankAccounts = [...bankAccounts];
  let nextNonCardDebts = [...nonCardDebts];

  for (const connection of plaidConnections || []) {
    const connectionId = String(connection?.id || "").trim();
    if (!connectionId) continue;

    const seedMatch = plaid.autoMatchAccounts(
      connection,
      nextCards,
      nextBankAccounts,
      cardCatalog as unknown as null | undefined,
      [],
      { allowLikelyDuplicates: false, nonCardDebts: nextNonCardDebts }
    );
    if (seedMatch.newCards.length > 0) {
      nextCards = mergeUniqueById(nextCards, seedMatch.newCards);
    }
    if (seedMatch.newBankAccounts.length > 0) {
      nextBankAccounts = mergeUniqueById(nextBankAccounts, seedMatch.newBankAccounts);
    }
    if ((seedMatch.newNonCardDebts || []).length > 0) {
      nextNonCardDebts = mergeUniqueById(nextNonCardDebts, seedMatch.newNonCardDebts);
    }
    await plaid.saveConnectionLinks(connection).catch(() => false);

    try {
      const refreshed = await plaid.fetchBalancesAndLiabilities(connectionId);
      if (!refreshed) continue;

      const refreshedMatch = plaid.autoMatchAccounts(
        refreshed,
        nextCards,
        nextBankAccounts,
        cardCatalog as unknown as null | undefined,
        [],
        { allowLikelyDuplicates: false, nonCardDebts: nextNonCardDebts }
      );
      if (refreshedMatch.newCards.length > 0) {
        nextCards = mergeUniqueById(nextCards, refreshedMatch.newCards);
      }
      if (refreshedMatch.newBankAccounts.length > 0) {
        nextBankAccounts = mergeUniqueById(nextBankAccounts, refreshedMatch.newBankAccounts);
      }
      if ((refreshedMatch.newNonCardDebts || []).length > 0) {
        nextNonCardDebts = mergeUniqueById(nextNonCardDebts, refreshedMatch.newNonCardDebts);
      }

      const syncState = plaid.applyBalanceSync(refreshed, nextCards, nextBankAccounts, [], nextNonCardDebts) as {
        updatedCards: Card[];
        updatedBankAccounts: BankAccount[];
        updatedNonCardDebts?: NonCardDebt[];
      };
      nextCards = syncState.updatedCards;
      nextBankAccounts = syncState.updatedBankAccounts;
      nextNonCardDebts = syncState.updatedNonCardDebts || nextNonCardDebts;
      await plaid.saveConnectionLinks(refreshed).catch(() => false);
    } catch (error) {
      void log.warn("portfolio", "Plaid recovery sync skipped for connection", {
        connectionId,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }

  return { cards: nextCards, bankAccounts: nextBankAccounts, nonCardDebts: nextNonCardDebts };
}

export function PortfolioProvider({ children }: PortfolioProviderProps) {
  const { financialConfig, isSettingsReady } = useSettings();

  const [cards, setCards] = useState<Card[]>([]);
  const [bankAccounts, setBankAccounts] = useState<BankAccount[]>([]);
  const [renewals, setRenewals] = useState<Renewal[]>([]);
  const [cardCatalog, setCardCatalog] = useState<IssuerCardCatalog | null>(null);
  const [cardCatalogUpdatedAt, setCardCatalogUpdatedAt] = useState<number | null>(null);
  const [badges, setBadges] = useState<BadgeMap>({});
  const [marketPrices, setMarketPrices] = useState<MarketPriceMap>({});
  const [isPortfolioReady, setIsPortfolioReady] = useState<boolean>(false);
  const rehydratePromiseRef = useRef<Promise<void> | null>(null);
  const isRehydratingPortfolioRef = useRef(false);
  const hasReconciledRenewalLedgerOrphansRef = useRef(false);
  const isPortfolioReadyRef = useRef(false);
  const cardsRef = useRef<Card[]>([]);
  const bankAccountsRef = useRef<BankAccount[]>([]);
  const renewalsRef = useRef<Renewal[]>([]);
  const loadPlaidHelpers = async () => import("../plaid/portfolioFlow.js");

  useEffect(() => {
    const handleBadgeUpdate = (event: Event) => {
      const detail = (event as CustomEvent<{ badges?: BadgeMap }>).detail;
      if (detail?.badges && typeof detail.badges === "object") {
        setBadges((previous) => keepIdentityIfEqual(previous, detail.badges || {}));
      }
    };
    window.addEventListener(BADGES_UPDATED_EVENT, handleBadgeUpdate);
    return () => window.removeEventListener(BADGES_UPDATED_EVENT, handleBadgeUpdate);
  }, []);

  useEffect(() => {
    isPortfolioReadyRef.current = isPortfolioReady;
  }, [isPortfolioReady]);

  useEffect(() => {
    cardsRef.current = cards;
  }, [cards]);

  useEffect(() => {
    bankAccountsRef.current = bankAccounts;
  }, [bankAccounts]);

  useEffect(() => {
    renewalsRef.current = renewals;
  }, [renewals]);

  const persistPortfolioSlice = useCallback((key: "card-portfolio" | "bank-accounts" | "renewals", value: unknown) => {
    if (!isPortfolioReadyRef.current || isRehydratingPortfolioRef.current) return;
    if (hasDemoRecords(value)) return;
    void db.set(key, value).catch((error) => {
      void log.warn("portfolio", "Immediate portfolio persistence failed", {
        key,
        error: error instanceof Error ? error.message : String(error),
      });
    });
  }, []);

  const setCardsAndPersist = useCallback<Dispatch<SetStateAction<Card[]>>>((nextValue) => {
    setCards((previous) => {
      const candidate = typeof nextValue === "function" ? (nextValue as (value: Card[]) => Card[])(previous) : nextValue;
      const next = normalizeCardsAnnualFeeProvenance(candidate);
      cardsRef.current = next;
      persistPortfolioSlice("card-portfolio", next);
      void pruneStoredCardIncentives(next).catch((error) => {
        void log.warn("portfolio", "Card incentive cleanup failed", {
          error: error instanceof Error ? error.message : String(error),
        });
      });
      return next;
    });
  }, [persistPortfolioSlice]);

  const setBankAccountsAndPersist = useCallback<Dispatch<SetStateAction<BankAccount[]>>>((nextValue) => {
    setBankAccounts((previous) => {
      const next = typeof nextValue === "function" ? (nextValue as (value: BankAccount[]) => BankAccount[])(previous) : nextValue;
      bankAccountsRef.current = next;
      persistPortfolioSlice("bank-accounts", next);
      return next;
    });
  }, [persistPortfolioSlice]);

  const setRenewalsAndPersist = useCallback<Dispatch<SetStateAction<Renewal[]>>>((nextValue) => {
    setRenewals((previous) => {
      const next = typeof nextValue === "function" ? (nextValue as (value: Renewal[]) => Renewal[])(previous) : nextValue;
      renewalsRef.current = next;
      persistPortfolioSlice("renewals", next);
      return next;
    });
  }, [persistPortfolioSlice]);

  const persistRenewals = useCallback(async (nextRenewals: Renewal[]) => {
    if (!isPortfolioReadyRef.current) {
      throw new Error("Renewals are not ready to save.");
    }
    if (isRehydratingPortfolioRef.current && rehydratePromiseRef.current) {
      await rehydratePromiseRef.current;
    }
    if (hasDemoRecords(nextRenewals)) {
      renewalsRef.current = nextRenewals;
      setRenewals(nextRenewals);
      return;
    }
    const saved = await db.set("renewals", nextRenewals);
    if (saved !== true) throw new Error("Renewal persistence failed.");
    renewalsRef.current = nextRenewals;
    setRenewals(nextRenewals);
  }, []);

  const adoptPersistedRenewals = useCallback((nextRenewals: Renewal[]) => {
    renewalsRef.current = nextRenewals;
    setRenewals(nextRenewals);
  }, []);

  const flushPortfolioState = useCallback(async () => {
    if (!isPortfolioReadyRef.current || isRehydratingPortfolioRef.current) return;
    if (hasDemoRecords(cardsRef.current) || hasDemoRecords(bankAccountsRef.current) || hasDemoRecords(renewalsRef.current)) return;
    await Promise.all([
      db.set("card-portfolio", cardsRef.current),
      db.set("bank-accounts", bankAccountsRef.current),
      db.set("renewals", renewalsRef.current),
    ]).catch((error) => {
      void log.warn("portfolio", "Portfolio persistence flush failed", {
        error: error instanceof Error ? error.message : String(error),
      });
    });
  }, []);

  useEffect(() => {
    const flush = () => {
      void flushPortfolioState();
    };
    const onVisibilityChange = () => {
      if (document.visibilityState === "hidden") flush();
    };
    document.addEventListener("visibilitychange", onVisibilityChange);

    let pauseHandle: { remove: () => Promise<void> } | null = null;
    if (Capacitor.isNativePlatform()) {
      void CapApp.addListener("pause", flush).then((handle) => {
        pauseHandle = handle;
      }).catch(() => {});
    }

    return () => {
      document.removeEventListener("visibilitychange", onVisibilityChange);
      pauseHandle?.remove().catch(() => {});
    };
  }, [flushPortfolioState]);

  const rehydratePortfolio = useCallback(async (): Promise<void> => {
    if (rehydratePromiseRef.current) return rehydratePromiseRef.current;

    const task = (async (): Promise<void> => {
      isRehydratingPortfolioRef.current = true;
      const hydrationStartedAt = new Date().toISOString();
      let publishedStoredState = false;
      try {
      let plaidHelpers: Awaited<ReturnType<typeof loadPlaidHelpers>> | null = null;
      const getPlaidHelpers = async () => {
        plaidHelpers ||= await loadPlaidHelpers();
        return plaidHelpers;
      };
      const [rn, cp, ba, renewalsSeedVersion, loadedBadges, plaidConnections, qaSeedActive, catalogResult] = (await Promise.all([
        db.get("renewals"),
        db.get("card-portfolio"),
        db.get("bank-accounts"),
        db.get("renewals-seed-version"),
        db.get("unlocked-badges"),
        getPlaidHelpers().then(plaid => plaid.getConnections().catch(() => [])),
        db.get(FULL_PROFILE_QA_ACTIVE_KEY),
        loadCardCatalog(),
      ])) as [
        Renewal[] | null,
        Card[] | null,
        BankAccount[] | null,
        string | null,
        BadgeMap | null,
        Array<{ id?: string; _needsReconnect?: boolean; accounts?: unknown[] }>,
        boolean | null,
        { catalog?: IssuerCardCatalog; updatedAt?: number | null },
      ];

      await Promise.all([
        rn === null ? db.set("renewals", []) : Promise.resolve(),
        cp === null ? db.set("card-portfolio", []) : Promise.resolve(),
        ba === null ? db.set("bank-accounts", []) : Promise.resolve(),
      ]);

      if (loadedBadges) setBadges((previous) => keepIdentityIfEqual(previous, loadedBadges));

      const [deletedRenewalTombstones, tombstoneReconciliation] = await Promise.all([
        import("../renewalTombstones.js").then(async (mod) => ({
          keys: await mod.getDeletedRenewalKeys(),
          intents: await mod.getDeletedRenewalIntents(),
        })),
        import("../renewalTombstoneReconciliation.js"),
      ]);
      const seedVersion = renewalsSeedVersion || null;
      let activeRenewals: Renewal[] | null = rn ?? null;
      try {
        const { resolveRenewalsForPortfolioHydration } = await import(
          "../renewalFinancialState/runtime.js"
        );
        activeRenewals = await resolveRenewalsForPortfolioHydration(activeRenewals || []);
      } catch (error) {
        void log.warn("portfolio", "Renewal financial recovery could not complete during hydration", {
          error: error instanceof Error ? error.message : String(error),
        });
      }

      if (activeRenewals === null) {
        activeRenewals = [];
        db.set("renewals-seed-version", "public-v1");
      } else if (activeRenewals.length === 0) {
        db.set("renewals-seed-version", "public-v1");
      } else if (seedVersion !== "public-v1") {
        db.set("renewals-seed-version", "public-v1");
      }

      let renewalsChanged = false;
      const renewalReferenceDate = localIsoDate();
      const renewalsBeforeTombstones: Renewal[] = activeRenewals || [];
      const reconciledRenewals: Renewal[] = tombstoneReconciliation.reconcilePortfolioRenewalsWithTombstones(
        renewalsBeforeTombstones,
        deletedRenewalTombstones.keys,
        deletedRenewalTombstones.intents,
        renewalReferenceDate
      );
      if (
        reconciledRenewals.length !== renewalsBeforeTombstones.length ||
        reconciledRenewals.some((renewal, index) => renewal !== renewalsBeforeTombstones[index])
      ) renewalsChanged = true;

      activeRenewals = reconciledRenewals.map((renewal: Renewal) => {
        const rollover = rolloverRenewalForToday(renewal, renewalReferenceDate);
        if (rollover.changed) renewalsChanged = true;
        return rollover.renewal;
      });
      const renewalIds = ensureCardIds(activeRenewals) as { cards: Renewal[]; changed: boolean };
      activeRenewals = renewalIds.cards;
      renewalsChanged ||= renewalIds.changed;

      const storedCards: Card[] = cp || [];
      let activeCards: Card[] = normalizeCardsAnnualFeeProvenance(storedCards);
      let activeBankAccounts: BankAccount[] = ba || [];
      let cardsChanged = JSON.stringify(activeCards) !== JSON.stringify(storedCards);
      let banksChanged = false;
      let debtsChanged = false;
      const preDemoPortfolio = (financialConfig as {
        _preDemoPortfolioSnapshot?: {
          cards?: Card[];
          bankAccounts?: BankAccount[];
          renewals?: Renewal[];
        };
      } | null)?._preDemoPortfolioSnapshot;
      if (hasDemoRecords(activeCards) || hasDemoRecords(activeBankAccounts) || hasDemoRecords(activeRenewals)) {
        if (preDemoPortfolio) {
          activeCards = Array.isArray(preDemoPortfolio.cards) ? preDemoPortfolio.cards : [];
          activeBankAccounts = Array.isArray(preDemoPortfolio.bankAccounts) ? preDemoPortfolio.bankAccounts : [];
          activeRenewals = Array.isArray(preDemoPortfolio.renewals) ? preDemoPortfolio.renewals : [];
        } else {
          activeCards = stripDemoRecords(activeCards);
          activeBankAccounts = stripDemoRecords(activeBankAccounts);
          activeRenewals = stripDemoRecords(activeRenewals);
        }
        cardsChanged = true;
        banksChanged = true;
        renewalsChanged = true;
      }
      activeRenewals = keepIdentityIfEqual(renewalsRef.current, activeRenewals);
      const normalizedHydratedCards = normalizeCardsAnnualFeeProvenance(activeCards);
      cardsChanged ||= JSON.stringify(normalizedHydratedCards) !== JSON.stringify(activeCards);
      activeCards = keepIdentityIfEqual(cardsRef.current, normalizedHydratedCards);
      activeBankAccounts = keepIdentityIfEqual(bankAccountsRef.current, activeBankAccounts);
      renewalsRef.current = activeRenewals;
      cardsRef.current = activeCards;
      bankAccountsRef.current = activeBankAccounts;
      setRenewals(activeRenewals);
      setCards(activeCards);
      setBankAccounts(activeBankAccounts);
      if (catalogResult.catalog) setCardCatalog(catalogResult.catalog);
      if (catalogResult.updatedAt) setCardCatalogUpdatedAt(catalogResult.updatedAt);
      isPortfolioReadyRef.current = true;
      setIsPortfolioReady(true);
      publishedStoredState = true;

      let activePlaidInvestments = Array.isArray(financialConfig?.plaidInvestments) ? financialConfig.plaidInvestments : [];
      let activeNonCardDebts = Array.isArray(financialConfig?.nonCardDebts) ? financialConfig.nonCardDebts : [];
      const plaidCleanup = await getPlaidHelpers();
      const disconnectedPlaidItemIds = Array.from(await plaidCleanup.getDisconnectedPlaidItemIds().catch(() => new Set<string>()));
      if (disconnectedPlaidItemIds.length > 0) {
        const disconnectedCleanup = plaidCleanup.removeDisconnectedPlaidPortfolioRecords(
          activeCards,
          activeBankAccounts,
          activePlaidInvestments,
          disconnectedPlaidItemIds,
          { removeDetachedManualFallbacks: true, nonCardDebts: activeNonCardDebts }
        );
        if (disconnectedCleanup.cardsChanged || disconnectedCleanup.bankAccountsChanged || disconnectedCleanup.plaidInvestmentsChanged || disconnectedCleanup.nonCardDebtsChanged) {
          activeCards = disconnectedCleanup.updatedCards;
          activeBankAccounts = disconnectedCleanup.updatedBankAccounts;
          activePlaidInvestments = disconnectedCleanup.updatedPlaidInvestments || [];
          activeNonCardDebts = disconnectedCleanup.updatedNonCardDebts || [];
          cardsChanged = cardsChanged || disconnectedCleanup.cardsChanged;
          banksChanged = banksChanged || disconnectedCleanup.bankAccountsChanged;
          debtsChanged = debtsChanged || disconnectedCleanup.nonCardDebtsChanged;
          if (disconnectedCleanup.plaidInvestmentsChanged || disconnectedCleanup.nonCardDebtsChanged) {
            const latestFinancialConfig = ((await db.get("financial-config")) || financialConfig || {});
            await db.set("financial-config", sanitizeManualInvestmentHoldings({
              ...latestFinancialConfig,
              plaidInvestments: activePlaidInvestments,
              nonCardDebts: activeNonCardDebts,
            }));
          }
        }
      }

      const shouldRecoverQaSeed = shouldRecoverFromFullProfileQaSeed({
        qaSeedActive: Boolean(qaSeedActive),
        cards: activeCards,
        bankAccounts: activeBankAccounts,
        renewals: activeRenewals,
        plaidConnections,
      });
      if (shouldRecoverQaSeed) {
        const stripped = stripFullProfileQaRecords({
          cards: activeCards,
          bankAccounts: activeBankAccounts,
          renewals: activeRenewals,
        });
        activeCards = stripped.cards;
        activeBankAccounts = stripped.bankAccounts;
        activeRenewals = stripped.renewals;
        cardsChanged = cardsChanged || stripped.removedCardCount > 0;
        banksChanged = banksChanged || stripped.removedBankAccountCount > 0;
        renewalsChanged = renewalsChanged || stripped.removedRenewalCount > 0;

        if (plaidConnections.length > 0) {
          const preRecoveryCardCount = activeCards.length;
          const preRecoveryBankCount = activeBankAccounts.length;
          const preRecoveryDebtState = JSON.stringify(activeNonCardDebts);
          const recovered = await rebuildPlaidLinkedPortfolio(
            activeCards,
            activeBankAccounts,
            activeNonCardDebts,
            plaidConnections,
            catalogResult.catalog || null
          );
          activeCards = recovered.cards;
          activeBankAccounts = recovered.bankAccounts;
          activeNonCardDebts = recovered.nonCardDebts;
          cardsChanged = cardsChanged || activeCards.length !== preRecoveryCardCount;
          banksChanged = banksChanged || activeBankAccounts.length !== preRecoveryBankCount;
          debtsChanged = debtsChanged || JSON.stringify(activeNonCardDebts) !== preRecoveryDebtState;
        }

        await db.del(FULL_PROFILE_QA_ACTIVE_KEY).catch(() => false);
        void log.warn("portfolio", "Recovered portfolio state from linked Plaid connections after removing QA seed fixtures.");
        if (typeof window !== "undefined") {
          window.toast?.info?.("Removed seeded QA data and restored your linked accounts.");
        }
      }

      const cardProductRepairs = repairKnownPlaidCardProductIdentities(activeCards) as { cards: Card[]; changed: boolean };
      activeCards = cardProductRepairs.cards;
      cardsChanged ||= cardProductRepairs.changed;

      activeCards = activeCards.map((card: Card) => {
        if (!card.annualFeeDue) return card;
        const newDate = advanceExpiredDate(card.annualFeeDue, 1, "years");
        if (newDate !== card.annualFeeDue) {
          cardsChanged = true;
          return { ...card, annualFeeDue: newDate };
        }
        return card;
      });

      const cardIds = ensureCardIds(activeCards) as { cards: Card[]; changed: boolean };
      activeCards = cardIds.cards;
      cardsChanged ||= cardIds.changed;
      const reconnectIds = (plaidConnections || [])
        .filter(connection => connection?._needsReconnect)
        .map(connection => String(connection.id || "").trim())
        .filter(Boolean);
      if (reconnectIds.length > 0) {
        void schedulePlaidReconnectNotification(plaidConnections).catch(() => {});
      }
      if (reconnectIds.length > 0) {
        const reconnectConnections = plaidConnections.filter(
          (connection) => connection?._needsReconnect && Array.isArray(connection.accounts) && connection.accounts.length > 0
        );
        if (reconnectConnections.length > 0) {
          const plaidReconnect = await getPlaidHelpers();
          const preReconnectCardCount = activeCards.length;
          const preReconnectBankCount = activeBankAccounts.length;
          for (const connection of reconnectConnections) {
            const hydrated = plaidReconnect.ensureConnectionAccountsPresent(
              connection,
              activeCards,
              activeBankAccounts,
              null,
              activePlaidInvestments,
              { allowLikelyDuplicates: false, nonCardDebts: activeNonCardDebts }
            );
            activeCards = hydrated.updatedCards;
            activeBankAccounts = hydrated.updatedBankAccounts;
            activePlaidInvestments = hydrated.updatedPlaidInvestments;
            activeNonCardDebts = hydrated.updatedNonCardDebts || activeNonCardDebts;
            cardsChanged = cardsChanged || Boolean(hydrated.changed);
            banksChanged = banksChanged || Boolean(hydrated.changed);
            debtsChanged = debtsChanged || (hydrated.importedNonCardDebts || 0) > 0;
          }

          if (activeCards.length !== preReconnectCardCount) cardsChanged = true;
          if (activeBankAccounts.length !== preReconnectBankCount) banksChanged = true;
          if (reconnectConnections.length > 0) {
            const latestFinancialConfig = ((await db.get("financial-config")) || financialConfig || {});
            await db.set("financial-config", sanitizeManualInvestmentHoldings({ ...latestFinancialConfig, plaidInvestments: activePlaidInvestments, nonCardDebts: activeNonCardDebts }));
          }
        }
      }
      const hasPlaidPortfolioState =
        plaidConnections.length > 0 ||
        activeCards.some((card) => card?._plaidAccountId || card?._plaidConnectionId) ||
        activeCards.some((card) => card?._plaidManualFallback === true && /^plaid_/i.test(String(card?.id || ""))) ||
        activeBankAccounts.some((account) => account?._plaidAccountId || account?._plaidConnectionId) ||
        activeBankAccounts.some((account) => account?._plaidManualFallback === true && /^plaid_/i.test(String(account?.id || ""))) ||
        (Array.isArray(financialConfig?.plaidInvestments) && financialConfig.plaidInvestments.length > 0);
      if (hasPlaidPortfolioState) {
        const plaidAccess = await getPlaidHelpers();
        const dedupedPlaidState = plaidAccess.dedupePlaidPortfolioRecords(activeCards, activeBankAccounts);
        if (dedupedPlaidState.changed) {
          activeCards = dedupedPlaidState.cards;
          activeBankAccounts = dedupedPlaidState.bankAccounts;
          cardsChanged = true;
          banksChanged = true;
        }
        const accessState = await plaidAccess.reconcilePlaidConnectionAccess(activeCards, activeBankAccounts, {
          plaidInvestments: activePlaidInvestments,
          nonCardDebts: activeNonCardDebts,
        });
        if (accessState.plaidInvestmentsChanged || accessState.nonCardDebtsChanged) {
          const latestFinancialConfig = ((await db.get("financial-config")) || financialConfig || {});
          activePlaidInvestments = accessState.updatedPlaidInvestments || [];
          activeNonCardDebts = accessState.updatedNonCardDebts || activeNonCardDebts;
          debtsChanged = debtsChanged || Boolean(accessState.nonCardDebtsChanged);
          await db.set("financial-config", sanitizeManualInvestmentHoldings({ ...latestFinancialConfig, plaidInvestments: activePlaidInvestments, nonCardDebts: activeNonCardDebts }));
        }
        if (accessState.cardsChanged || accessState.bankAccountsChanged) {
          activeCards = accessState.updatedCards;
          activeBankAccounts = accessState.updatedBankAccounts;
          cardsChanged = cardsChanged || accessState.cardsChanged;
          banksChanged = banksChanged || accessState.bankAccountsChanged;
        }
      }
      await pruneStoredSignupBonusReferencesForActiveCards(db, activeCards).catch(() => ({ changed: false }));
      await pruneStoredCardIncentives(activeCards).catch(() => ({ changed: false }));
      if (!hasReconciledRenewalLedgerOrphansRef.current) {
        const hydratedRenewalIds = activeRenewals.map((renewal) => String(renewal.id || ""));
        await import("../renewalLedgerLinks/storage.js")
          .then(({ reconcileOrphanRenewalLedgerLinks }) => (
            reconcileOrphanRenewalLedgerLinks(hydratedRenewalIds, { hydrationStartedAt })
          ))
          .then(() => {
            hasReconciledRenewalLedgerOrphansRef.current = true;
          })
          .catch((error) => {
            void log.warn("portfolio", "Renewal Ledger orphan reconciliation failed", {
              error: error instanceof Error ? error.message : String(error),
            });
          });
      }
      activeRenewals = keepIdentityIfEqual(renewalsRef.current, activeRenewals);
      const normalizedFinalCards = normalizeCardsAnnualFeeProvenance(activeCards);
      cardsChanged ||= JSON.stringify(normalizedFinalCards) !== JSON.stringify(activeCards);
      activeCards = keepIdentityIfEqual(cardsRef.current, normalizedFinalCards);
      activeBankAccounts = keepIdentityIfEqual(bankAccountsRef.current, activeBankAccounts);
      if (renewalsChanged) db.set("renewals", activeRenewals);
      renewalsRef.current = activeRenewals;
      setRenewals(activeRenewals);
      scheduleBillReminders(activeRenewals).catch(() => {});
      if (cardsChanged) db.set("card-portfolio", activeCards);
      cardsRef.current = activeCards;
      setCards(activeCards);

      if (banksChanged) {
        db.set("bank-accounts", activeBankAccounts);
      }
      bankAccountsRef.current = activeBankAccounts;
      setBankAccounts(activeBankAccounts);

      // Safety persist: guarantee the latest Plaid-linked debt state is written even if only an
      // in-place balance repair occurred (the per-block writes above cover import/disconnect).
      if (debtsChanged) {
        const latestFinancialConfig = ((await db.get("financial-config")) || financialConfig || {});
        await db.set("financial-config", sanitizeManualInvestmentHoldings({ ...latestFinancialConfig, nonCardDebts: activeNonCardDebts }));
      }

      if (catalogResult.catalog) setCardCatalog(catalogResult.catalog);
      if (catalogResult.updatedAt) setCardCatalogUpdatedAt(catalogResult.updatedAt);
      } catch (error: unknown) {
        void log.error("portfolio", "Portfolio context initialization failed", error);
        if (!publishedStoredState) throw error;
      } finally {
        isRehydratingPortfolioRef.current = false;
        rehydratePromiseRef.current = null;
      }
    })();

    rehydratePromiseRef.current = task;
    return task;
  }, [financialConfig, isPortfolioReady]);

  useEffect(() => {
    const initPortfolio = async (): Promise<void> => {
      try {
        await hydrateStorageWithRetry(rehydratePortfolio);
      } catch (error) {
        void log.error("portfolio", "Portfolio remained unavailable after hydration retries", error);
      }
    };

    void initPortfolio();
  }, []);

  useEffect(() => {
    if (isPortfolioReady && !isRehydratingPortfolioRef.current && !hasDemoRecords(renewals)) db.set("renewals", renewals);
  }, [renewals, isPortfolioReady]);

  useEffect(() => {
    if (isPortfolioReady && !isRehydratingPortfolioRef.current && !hasDemoRecords(cards)) db.set("card-portfolio", cards);
  }, [cards, isPortfolioReady]);

  useEffect(() => {
    if (isPortfolioReady && !isRehydratingPortfolioRef.current && !hasDemoRecords(bankAccounts)) db.set("bank-accounts", bankAccounts);
  }, [bankAccounts, isPortfolioReady]);

  useEffect(() => {
    if (!isPortfolioReady || !renewals.length || (!cards.length && !bankAccounts.length)) return undefined;
    let cancelled = false;
    void import("../renewalPaymentLinking.js")
      .then(({ relinkRenewalPaymentMethods }) => {
        if (cancelled) return;
        const result = relinkRenewalPaymentMethods(renewals, cards, bankAccounts);
        if (result.changed) setRenewals(result.renewals);
      })
      .catch((error) => {
        void log.warn("portfolio", "Renewal payment links could not be refreshed", {
          error: error instanceof Error ? error.message : String(error),
        });
      });
    return () => {
      cancelled = true;
    };
  }, [bankAccounts, cards, isPortfolioReady, renewals]);

  useEffect(() => {
    if (!isPortfolioReady || !isSettingsReady) return;
    const holdings = financialConfig?.holdings || {};
    const symbols = [
      ...new Set(
        Object.values(holdings as NonNullable<typeof financialConfig.holdings>)
          .flat()
          .filter(
            (holding): holding is { symbol: string } =>
              typeof holding === "object" && holding !== null && "symbol" in holding && typeof holding.symbol === "string"
          )
          .map((holding) => holding.symbol)
      ),
    ];
    if (symbols.length === 0) return;
    fetchMarketPrices(symbols)
      .then((prices: MarketPriceMap | null | undefined) => {
        if (prices && Object.keys(prices).length > 0) setMarketPrices(prices);
      })
      .catch(() => {});
  }, [isPortfolioReady, isSettingsReady, financialConfig?.holdings]);
  const cardAnnualFees = useMemo<Renewal[]>(() => buildVaultCardAnnualFees(cards, {
    currencyCode: financialConfig?.currencyCode || null,
  }), [cards, financialConfig?.currencyCode]);
  const value = useMemo<PortfolioContextValue>(() => ({
    cards,
    setCards: setCardsAndPersist,
    bankAccounts,
    setBankAccounts: setBankAccountsAndPersist,
    renewals,
    setRenewals: setRenewalsAndPersist,
    persistRenewals,
    adoptPersistedRenewals,
    cardCatalog,
    setCardCatalog,
    cardCatalogUpdatedAt,
    setCardCatalogUpdatedAt,
    badges,
    setBadges,
    marketPrices,
    setMarketPrices,
    cardAnnualFees,
    isPortfolioReady,
    rehydratePortfolio,
  }), [
    cards,
    setCardsAndPersist,
    bankAccounts,
    setBankAccountsAndPersist,
    renewals,
    setRenewalsAndPersist,
    persistRenewals,
    adoptPersistedRenewals,
    cardCatalog,
    cardCatalogUpdatedAt,
    badges,
    marketPrices,
    cardAnnualFees,
    isPortfolioReady,
    rehydratePortfolio,
  ]);

  return <PortfolioContext.Provider value={value}>{children}</PortfolioContext.Provider>;
}

export const usePortfolio = (): PortfolioContextValue => {
  const context = useContext(PortfolioContext);
  if (!context) throw new Error("usePortfolio must be used within a PortfolioProvider");
  return context;
};
