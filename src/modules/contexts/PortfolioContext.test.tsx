/* @vitest-environment jsdom */
import React, { act, useEffect, useRef } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const { dbStore, dbGet, dbSet, dbDel, getDisconnectedPlaidItemIds, pruneStoredCardIncentiveReferencesForActiveCards, reconcileOrphanRenewalLedgerLinks } = vi.hoisted(() => {
  const dbStore = new Map<string, unknown>();
  return {
    dbStore,
    dbGet: vi.fn(async (key: string) => (dbStore.has(key) ? dbStore.get(key) : null)),
    dbSet: vi.fn(async (key: string, value: unknown) => {
      dbStore.set(key, value);
    }),
    dbDel: vi.fn(async (key: string) => {
      dbStore.delete(key);
    }),
    getDisconnectedPlaidItemIds: vi.fn(),
    pruneStoredCardIncentiveReferencesForActiveCards: vi.fn(async () => ({ changed: false })),
    reconcileOrphanRenewalLedgerLinks: vi.fn(async () => ({ changed: false })),
  };
});

vi.mock("@capacitor/app", () => ({
  App: {
    addListener: vi.fn(async () => ({ remove: vi.fn(async () => {}) })),
  },
}));

vi.mock("@capacitor/core", () => ({
  Capacitor: {
    isNativePlatform: vi.fn(() => false),
  },
}));

vi.mock("../utils.js", () => ({
  db: {
    get: dbGet,
    set: dbSet,
    del: dbDel,
  },
  advanceExpiredDate: vi.fn((date: string) => date),
}));

vi.mock("./storageHydration.js", () => ({
  hydrateStorageWithRetry: (task: () => Promise<unknown>) => task(),
}));

vi.mock("../cards.js", () => ({
  ensureCardIds: vi.fn((cards) => {
    let changed = false;
    const normalizedCards = cards.map((card: { id?: string }, index: number) => {
      if (card?.id) return card;
      changed = true;
      return { ...card, id: `renewal-test-${index}` };
    });
    return { cards: normalizedCards, changed };
  }),
  getCardLabel: vi.fn(card => card?.nickname || card?.name || "Card"),
}));

vi.mock("../issuerCards.js", () => ({
  loadCardCatalog: vi.fn(async () => ({ catalog: { issuers: [] }, updatedAt: 1770000000000 })),
}));

vi.mock("../logger.js", () => ({
  log: {
    error: vi.fn(),
    info: vi.fn(),
    warn: vi.fn(),
  },
}));

vi.mock("../investmentHoldings.js", () => ({
  sanitizeManualInvestmentHoldings: vi.fn(config => config),
}));

vi.mock("../marketData.js", () => ({
  fetchMarketPrices: vi.fn(async () => ({})),
}));

vi.mock("../renewalPaymentLinking.js", () => ({
  relinkRenewalPaymentMethods: vi.fn((renewals) => ({ renewals, changed: false })),
}));

vi.mock("../renewalLedgerLinks/storage.js", () => ({
  reconcileOrphanRenewalLedgerLinks,
}));

vi.mock("../plaid/portfolioFlow.js", () => ({
  getConnections: vi.fn(async () => dbStore.get("plaid-connections") || []),
  getDisconnectedPlaidItemIds,
  removeDisconnectedPlaidPortfolioRecords: vi.fn((cards, bankAccounts, plaidInvestments) => ({
    updatedCards: cards,
    updatedBankAccounts: bankAccounts,
    updatedPlaidInvestments: plaidInvestments,
    cardsChanged: false,
    bankAccountsChanged: false,
    plaidInvestmentsChanged: false,
  })),
  applyBalanceSync: vi.fn((connection, cards, bankAccounts, plaidInvestments, nonCardDebts) => ({
    updatedCards: cards,
    updatedBankAccounts: bankAccounts,
    updatedPlaidInvestments: plaidInvestments,
    updatedNonCardDebts: nonCardDebts,
  })),
  autoMatchAccounts: vi.fn(() => ({
    newCards: [],
    newBankAccounts: [],
    newNonCardDebts: [],
  })),
  dedupePlaidPortfolioRecords: vi.fn((cards, bankAccounts) => ({
    cards,
    bankAccounts,
    changed: false,
  })),
  ensureConnectionAccountsPresent: vi.fn((connection, cards, bankAccounts, _cardCatalog, plaidInvestments, options) => ({
    updatedCards: cards,
    updatedBankAccounts: bankAccounts,
    updatedPlaidInvestments: plaidInvestments,
    updatedNonCardDebts: options?.nonCardDebts || [],
    changed: false,
  })),
  fetchBalancesAndLiabilities: vi.fn(async () => null),
  reconcilePlaidConnectionAccess: vi.fn(async (_cards, _bankAccounts, options = {}) => ({
    updatedPlaidInvestments: options.plaidInvestments || [],
    updatedNonCardDebts: options.nonCardDebts || [],
    plaidInvestmentsChanged: false,
    nonCardDebtsChanged: false,
  })),
  saveConnectionLinks: vi.fn(async () => false),
}));

vi.mock("../cardIncentiveCleanup.js", () => ({
  pruneStoredCardIncentiveReferencesForActiveCards,
}));

vi.mock("../signupBonusCleanup.js", () => ({
  pruneStoredSignupBonusReferencesForActiveCards: vi.fn(async () => ({ changed: false })),
}));

vi.mock("../notifications.js", () => ({
  scheduleBillReminders: vi.fn(async () => {}),
  schedulePlaidReconnectNotification: vi.fn(async () => {}),
}));

vi.mock("../qaSeed.js", () => ({
  FULL_PROFILE_QA_ACTIVE_KEY: "full-profile-qa-seed-active",
  shouldRecoverFromFullProfileQaSeed: vi.fn(() => false),
  stripFullProfileQaRecords: vi.fn(),
}));

vi.mock("../renewalSchedule", () => ({
  rolloverRenewalForToday: vi.fn(renewal => ({ renewal, changed: false })),
}));

vi.mock("./SettingsContext.js", () => ({
  useSettings: vi.fn(() => ({
    financialConfig: {},
    isSettingsReady: true,
  })),
}));

import { PortfolioProvider, usePortfolio } from "./PortfolioContext.js";

const mountedRoots: Array<{ root: Root; container: HTMLDivElement }> = [];

function renderInDom(element: React.ReactElement) {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  mountedRoots.push({ root, container });
  act(() => {
    root.render(element);
  });
}

async function waitForAssertion(assertion: () => void) {
  const deadline = Date.now() + 1500;
  let lastError: unknown = null;
  while (Date.now() < deadline) {
    try {
      assertion();
      return;
    } catch (error) {
      lastError = error;
      await act(async () => {
        await new Promise(resolve => setTimeout(resolve, 20));
      });
    }
  }
  throw lastError;
}

function Probe({ onSnapshot }: { onSnapshot: (snapshot: { ready: boolean; cards: number; banks: number; renewals: number }) => void }) {
  const portfolio = usePortfolio();

  useEffect(() => {
    onSnapshot({
      ready: portfolio.isPortfolioReady,
      cards: portfolio.cards.length,
      banks: portfolio.bankAccounts.length,
      renewals: portfolio.renewals.length,
    });
  }, [onSnapshot, portfolio.bankAccounts.length, portfolio.cards.length, portfolio.isPortfolioReady, portfolio.renewals.length]);

  return null;
}

function RemoveCardsProbe() {
  const portfolio = usePortfolio();

  useEffect(() => {
    if (portfolio.isPortfolioReady) portfolio.setCards([]);
  }, [portfolio.isPortfolioReady, portfolio.setCards]);

  return null;
}

function PersistRenewalsProbe({ onResult }: { onResult: (result: string) => void }) {
  const portfolio = usePortfolio();
  useEffect(() => {
    if (!portfolio.isPortfolioReady) return;
    void portfolio.persistRenewals([{ id: "acknowledged", name: "Acknowledged", amount: 10, interval: 1, intervalUnit: "months" }])
      .then(() => onResult("saved"))
      .catch((error) => onResult(error instanceof Error ? error.message : "failed"));
  }, [onResult, portfolio.isPortfolioReady, portfolio.persistRenewals]);
  return null;
}

function RehydrateAfterReadyProbe({ onResult }: { onResult: () => void }) {
  const portfolio = usePortfolio();
  const requestedRef = useRef(false);

  useEffect(() => {
    if (!portfolio.isPortfolioReady || requestedRef.current) return;
    requestedRef.current = true;
    void portfolio.rehydratePortfolio()
      .then(() => portfolio.rehydratePortfolio())
      .then(onResult);
  }, [onResult, portfolio.isPortfolioReady, portfolio.rehydratePortfolio]);

  return null;
}

describe("PortfolioProvider launch hydration", () => {
  beforeEach(() => {
    dbStore.clear();
    dbGet.mockReset();
    dbGet.mockImplementation(async (key: string) => (dbStore.has(key) ? dbStore.get(key) : null));
    dbSet.mockClear();
    dbDel.mockClear();
    getDisconnectedPlaidItemIds.mockReset();
    pruneStoredCardIncentiveReferencesForActiveCards.mockClear();
    reconcileOrphanRenewalLedgerLinks.mockClear();
  });

  afterEach(() => {
    while (mountedRoots.length > 0) {
      const mounted = mountedRoots.pop();
      if (!mounted) continue;
      act(() => {
        mounted.root.unmount();
      });
      mounted.container.remove();
    }
  });

  it("backfills and persists stable ids for legacy stored renewals", async () => {
    getDisconnectedPlaidItemIds.mockResolvedValue(new Set());
    dbStore.set("renewals", [
      {
        name: "Legacy Cloud Plan",
        amount: 20,
        interval: 1,
        intervalUnit: "months",
        nextDue: "2026-07-22",
      },
    ]);

    const snapshots: Array<{ ready: boolean; cards: number; banks: number; renewals: number }> = [];
    renderInDom(
      <PortfolioProvider>
        <Probe onSnapshot={snapshot => snapshots.push(snapshot)} />
      </PortfolioProvider>
    );

    await waitForAssertion(() => {
      const stored = dbStore.get("renewals") as Array<{ id?: string }>;
      expect(stored[0]?.id).toMatch(/^renewal-test-/);
    });
  });

  it("does not treat a false native renewal write as acknowledged persistence", async () => {
    getDisconnectedPlaidItemIds.mockResolvedValue(new Set());
    dbSet.mockImplementation(async (key: string, value: unknown) => {
      if (key === "renewals" && Array.isArray(value) && value.some((item) => item?.id === "acknowledged")) return false;
      dbStore.set(key, value);
      return true;
    });
    const results: string[] = [];
    renderInDom(<PortfolioProvider><PersistRenewalsProbe onResult={(result) => results.push(result)} /></PortfolioProvider>);
    await waitForAssertion(() => expect(results).toContain("Renewal persistence failed."));
    expect(dbStore.get("renewals")).not.toEqual(expect.arrayContaining([expect.objectContaining({ id: "acknowledged" })]));
  });

  it("reconciles orphan relationships once during hydration, not after renewal mutations", async () => {
    getDisconnectedPlaidItemIds.mockResolvedValue(new Set());
    dbStore.set("renewals", [{ id: "existing-renewal", name: "Existing", amount: 8 }]);
    dbSet.mockImplementation(async (key: string, value: unknown) => {
      dbStore.set(key, value);
      return true;
    });
    const results: string[] = [];

    renderInDom(<PortfolioProvider><PersistRenewalsProbe onResult={(result) => results.push(result)} /></PortfolioProvider>);

    await waitForAssertion(() => expect(results).toContain("saved"));
    expect(reconcileOrphanRenewalLedgerLinks).toHaveBeenCalledTimes(1);
    expect(reconcileOrphanRenewalLedgerLinks).toHaveBeenCalledWith(
      ["existing-renewal"],
      { hydrationStartedAt: expect.any(String) }
    );
  });

  it("does not rerun orphan reconciliation during foreground portfolio rehydration", async () => {
    getDisconnectedPlaidItemIds.mockResolvedValue(new Set());
    dbStore.set("renewals", [{ id: "existing-renewal", name: "Existing", amount: 8 }]);
    let foregroundRehydrated = false;

    renderInDom(
      <PortfolioProvider>
        <RehydrateAfterReadyProbe onResult={() => { foregroundRehydrated = true; }} />
      </PortfolioProvider>
    );

    await waitForAssertion(() => expect(foregroundRehydrated).toBe(true));
    expect(reconcileOrphanRenewalLedgerLinks).toHaveBeenCalledTimes(1);
  });

  it("keeps cached portfolio state ready when orphan reconciliation fails", async () => {
    getDisconnectedPlaidItemIds.mockResolvedValue(new Set());
    reconcileOrphanRenewalLedgerLinks.mockRejectedValueOnce(new Error("relationship storage unavailable"));
    dbStore.set("renewals", [{ id: "existing-renewal", name: "Existing", amount: 8 }]);
    const snapshots: Array<{ ready: boolean; cards: number; banks: number; renewals: number }> = [];

    renderInDom(
      <PortfolioProvider>
        <Probe onSnapshot={(snapshot) => snapshots.push(snapshot)} />
      </PortfolioProvider>
    );

    await waitForAssertion(() => {
      expect(snapshots).toContainEqual({ ready: true, cards: 0, banks: 0, renewals: 1 });
    });
  });

  it("never publishes or persists empty portfolio state when native hydration fails", async () => {
    const storedRenewals = [{ id: "live-renewal", name: "Live renewal", amount: 12 }];
    const storedCards = [{ id: "live-card", name: "Live card" }];
    const storedBankAccounts = [{ id: "live-bank", name: "Live bank" }];
    dbStore.set("renewals", storedRenewals);
    dbStore.set("card-portfolio", storedCards);
    dbStore.set("bank-accounts", storedBankAccounts);
    dbGet.mockImplementation(async (key: string) => {
      if (key === "renewals") throw new Error("native storage unavailable");
      return dbStore.has(key) ? dbStore.get(key) : null;
    });

    const snapshots: Array<{ ready: boolean; cards: number; banks: number; renewals: number }> = [];
    renderInDom(
      <PortfolioProvider>
        <Probe onSnapshot={snapshot => snapshots.push(snapshot)} />
      </PortfolioProvider>
    );

    await waitForAssertion(() => {
      expect(dbGet).toHaveBeenCalledWith("renewals");
    });
    await act(async () => {
      await Promise.resolve();
    });

    expect(snapshots.at(-1)).toEqual({ ready: false, cards: 0, banks: 0, renewals: 0 });
    expect(dbStore.get("renewals")).toBe(storedRenewals);
    expect(dbStore.get("card-portfolio")).toBe(storedCards);
    expect(dbStore.get("bank-accounts")).toBe(storedBankAccounts);
    expect(dbSet).not.toHaveBeenCalledWith("renewals", []);
    expect(dbSet).not.toHaveBeenCalledWith("card-portfolio", []);
    expect(dbSet).not.toHaveBeenCalledWith("bank-accounts", []);
  });

  it("runs card-incentive cleanup immediately when a card is deleted", async () => {
    getDisconnectedPlaidItemIds.mockResolvedValue(new Set());
    dbStore.set("card-portfolio", [{ id: "card-to-delete", name: "Delete Me" }]);

    renderInDom(
      <PortfolioProvider>
        <RemoveCardsProbe />
      </PortfolioProvider>
    );

    await waitForAssertion(() => {
      expect(pruneStoredCardIncentiveReferencesForActiveCards).toHaveBeenCalledWith(
        expect.anything(),
        []
      );
    });
  });

  it("self-heals stored Merrill credit-card identities and persists the repair", async () => {
    getDisconnectedPlaidItemIds.mockResolvedValue(new Set());
    dbStore.set("card-portfolio", [{
      id: "plaid_merrill_card",
      institution: "Merrill",
      name: "Customized Cash Rewards Visa Signature",
      notes: "Auto-imported from Plaid (···3092). Review card name and rewards before relying on Best Card rankings.",
      last4: "3092",
      _plaidAccountId: "acct_merrill_card",
      _plaidConnectionId: "item_merrill",
      _plaidReviewRequired: true,
      _plaidReviewReason: "issuer-catalog-miss",
    }]);

    const snapshots: Array<{ ready: boolean; cards: number; banks: number; renewals: number }> = [];
    renderInDom(
      <PortfolioProvider>
        <Probe onSnapshot={snapshot => snapshots.push(snapshot)} />
      </PortfolioProvider>
    );

    await waitForAssertion(() => {
      const stored = dbStore.get("card-portfolio") as Array<Record<string, unknown>>;
      expect(stored[0]).toMatchObject({
        id: "plaid_merrill_card",
        institution: "Bank of America",
        name: "Bank of America Customized Cash Rewards credit card",
        last4: "3092",
        _plaidAccountId: "acct_merrill_card",
        _plaidConnectionId: "item_merrill",
      });
      expect(stored[0]).not.toHaveProperty("_plaidReviewRequired");
      expect(stored[0]).not.toHaveProperty("_plaidReviewReason");
      expect(snapshots).toContainEqual({ ready: true, cards: 1, banks: 0, renewals: 0 });
    });
  });

  it("publishes cached portfolio rows before Plaid maintenance completes", async () => {
    getDisconnectedPlaidItemIds.mockReturnValue(new Promise(() => {}));
    dbStore.set("card-portfolio", [
      {
        id: "card_amex_delta",
        name: "Delta SkyMiles Gold Business",
        institution: "American Express",
        _plaidAccountId: "acct_delta",
        _plaidConnectionId: "item_amex",
      },
    ]);
    dbStore.set("bank-accounts", [
      {
        id: "bank_ally_savings",
        name: "Savings Account",
        bank: "Ally",
        accountType: "savings",
        _plaidAccountId: "acct_ally",
        _plaidConnectionId: "item_ally",
      },
    ]);
    dbStore.set("renewals", [
      {
        id: "icloud",
        name: "iCloud+",
        amount: 2.99,
        interval: 1,
        intervalUnit: "months",
        nextDue: "2026-05-22",
      },
    ]);

    const snapshots: Array<{ ready: boolean; cards: number; banks: number; renewals: number }> = [];
    renderInDom(
      <PortfolioProvider>
        <Probe onSnapshot={snapshot => snapshots.push(snapshot)} />
      </PortfolioProvider>
    );

    await waitForAssertion(() => {
      expect(snapshots).toContainEqual({ ready: true, cards: 1, banks: 1, renewals: 1 });
    });
    expect(getDisconnectedPlaidItemIds).toHaveBeenCalledTimes(1);
  });
});
