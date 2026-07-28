import { beforeEach, describe, expect, it, vi } from "vitest";

const { trackPlaidTelemetry } = vi.hoisted(() => ({
  trackPlaidTelemetry: vi.fn(async () => true),
}));

const { dbStore } = vi.hoisted(() => ({
  dbStore: new Map(),
}));

vi.mock("./funnelAnalytics.js", async () => {
  const actual = await vi.importActual("./funnelAnalytics.js");
  return {
    ...actual,
    trackPlaidTelemetry,
  };
});

vi.mock("./utils.js", async () => {
  const actual = await vi.importActual("./utils.js");
  return {
    ...actual,
    db: {
      get: vi.fn(async (key) => (dbStore.has(key) ? dbStore.get(key) : null)),
      set: vi.fn(async (key, value) => {
        dbStore.set(key, value);
        return true;
      }),
      del: vi.fn(async (key) => {
        dbStore.delete(key);
      }),
    },
  };
});

import {
  PLAID_MANUAL_SYNC_COOLDOWNS,
  getPreferredFreeConnectionSwitchCooldownRemaining,
  shouldEnforcePreferredFreeConnectionSwitchCooldown,
} from "./plaid/connectionState.js";
import { dedupeConnectionAccounts } from "./plaid/connectionState.js";
import {
  applyBalanceSync,
  autoMatchAccounts,
  dedupePlaidPortfolioRecords,
  ensureConnectionAccountsPresent,
} from "./plaid/matching.js";
import {
  applyFreshAccountBalanceSnapshots,
  collectConnectionCreditLimits,
  hydrateConnectionWithCachedCreditLimits,
} from "./plaid/syncBalances.js";
import {
  capturePlaidOAuthRedirect,
  normalizePlaidLinkExitError,
} from "./plaid/linkOAuth.js";
import {
  disconnectConnectionPortfolioRecords,
  materializeManualFallbackForConnections,
  removeDisconnectedPlaidPortfolioRecords,
} from "./plaid/connectionPortfolio.js";
import {
  filterDisconnectedPlaidServerItems,
  mergeServerPlaidItemInventory,
  reconcileHealthyPlaidPortfolioLinks,
} from "./plaid/inventory.js";
import {
  filterTransactionsForConnection,
  mapTransactionsFromSyncStatus,
  mergeStoredTransactionHistory,
} from "./plaid/transactions.js";
import {
  mergeInvestmentHoldingsIntoPlaidInvestments,
} from "./plaid/investments.js";
import { normalizePlaidBalanceSnapshot } from "./plaid/balanceSnapshot.js";
import { purgeStoredTransactionsForPlaidAccountIds } from "./plaid/accountLifecycle.js";

beforeEach(() => {
  trackPlaidTelemetry.mockClear();
  trackPlaidTelemetry.mockResolvedValue(true);
  dbStore.clear();
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("Plaid per-account balance freshness", () => {
  it("advances evidence only for accounts present in the fresh balance payload", () => {
    const previousObservedAt = "2026-07-01T12:00:00.000Z";
    const freshObservedAt = "2026-07-22T12:00:00.000Z";
    const accounts = applyFreshAccountBalanceSnapshots(
      [
        {
          plaidAccountId: "acct-present",
          type: "depository",
          balance: { current: 100 },
          balanceObservedAt: previousObservedAt,
        },
        {
          plaidAccountId: "acct-omitted",
          type: "depository",
          balance: { current: 5000 },
          balanceObservedAt: previousObservedAt,
        },
      ],
      [
        { account_id: "acct-present", balances: { current: 125 } },
        { account_id: "acct-omitted", balances: {} },
      ],
      freshObservedAt
    );

    expect(accounts[0]).toMatchObject({
      balance: { current: 125 },
      balanceObservedAt: freshObservedAt,
    });
    expect(accounts[1]).toMatchObject({
      balance: { current: 5000 },
      balanceObservedAt: previousObservedAt,
    });
  });
});

describe("Plaid OAuth redirects", () => {
  it("captures Plaid OAuth return URLs without treating normal app links as Plaid", () => {
    expect(capturePlaidOAuthRedirect("https://catalystcash.app/plaid-oauth?oauth_state_id=abc123")).toBe(true);
    expect(capturePlaidOAuthRedirect("catalystcash://plaid-oauth?oauth_state_id=abc123")).toBe(true);
    expect(capturePlaidOAuthRedirect("catalystcash://settings")).toBe(false);
  });
});

describe("Plaid transaction history storage", () => {
  it("preserves pending replacement identity and item scope in normalized rows", () => {
    expect(
      mapTransactionsFromSyncStatus(
        {
          id: "item-1",
          institutionName: "Bank",
          accounts: [{ plaidAccountId: "account-1", name: "Card", subtype: "credit card" }],
        },
        {
          hasData: true,
          transactions: {
            transactions: [{
              transaction_id: "posted-1",
              pending_transaction_id: "pending-1",
              account_id: "account-1",
              date: "2026-07-16",
              amount: 19.99,
              pending: false,
              name: "Example",
            }],
          },
        }
      )
    ).toEqual([
      expect.objectContaining({
        id: "posted-1",
        pendingTransactionId: "pending-1",
        itemId: "item-1",
        accountId: "account-1",
        pending: false,
      }),
    ]);
  });

  it("purges transactions for a deleted Plaid account from normalized and raw cached records", async () => {
    dbStore.set("plaid-transactions", {
      data: [
        { id: "normalized", accountId: "acct_deleted", date: "2026-05-01" },
        { id: "raw", account_id: "acct_deleted", date: "2026-05-02" },
        { id: "kept", accountId: "acct_live", date: "2026-05-03" },
        { id: "manual", date: "2026-05-04" },
      ],
      fetchedAt: "2026-05-05T00:00:00.000Z",
    });

    await expect(purgeStoredTransactionsForPlaidAccountIds(["acct_deleted"])).resolves.toBe(2);

    const stored = dbStore.get("plaid-transactions");
    expect(stored.data).toEqual([
      { id: "kept", accountId: "acct_live", date: "2026-05-03" },
      { id: "manual", date: "2026-05-04" },
    ]);
  });

  it("merges fresh sync results into retained local transaction history", () => {
    const dateDaysAgo = (days) => {
      const date = new Date();
      date.setDate(date.getDate() - days);
      return date.toISOString().slice(0, 10);
    };
    const oldDate = dateDaysAgo(45);
    const updatedDate = dateDaysAgo(10);
    const newDate = dateDaysAgo(5);
    const previous = [
      { id: "old", date: oldDate, amount: 12, description: "Coffee" },
      { id: "updated", date: updatedDate, amount: 20, description: "Old name", category: "shopping" },
    ];
    const next = [
      { id: "updated", date: updatedDate, amount: 20, description: "New name", category: "food and drink" },
      { id: "new", date: newDate, amount: 30, description: "Market" },
    ];

    expect(mergeStoredTransactionHistory(previous, next, { retentionDays: 60 })).toEqual([
      { id: "new", date: newDate, amount: 30, description: "Market" },
      { id: "updated", date: updatedDate, amount: 20, description: "New name", category: "food and drink" },
      { id: "old", date: oldDate, amount: 12, description: "Coffee" },
    ]);
  });

  it("drops transactions outside the retention window", () => {
    const stale = new Date();
    stale.setDate(stale.getDate() - 450);
    const recent = new Date();
    recent.setDate(recent.getDate() - 3);

    expect(
      mergeStoredTransactionHistory(
        [
          { id: "stale", date: stale.toISOString().slice(0, 10), amount: 1 },
          { id: "recent", date: recent.toISOString().slice(0, 10), amount: 2 },
        ],
        [],
        { retentionDays: 395 }
      )
    ).toEqual([{ id: "recent", date: recent.toISOString().slice(0, 10), amount: 2 }]);
  });
});

describe("Plaid investment holdings", () => {
  it("maps Plaid holdings and securities onto the matching investment account", () => {
    const investments = [
      {
        id: "inv-1",
        institution: "Merrill",
        name: "Brokerage",
        bucket: "brokerage",
        _plaidBalance: 1234,
        _plaidAccountId: "acct-1",
        _plaidConnectionId: "item-1",
      },
      {
        id: "inv-2",
        institution: "Fidelity",
        name: "IRA",
        bucket: "roth",
        _plaidBalance: 5000,
        _plaidAccountId: "acct-2",
        _plaidConnectionId: "item-2",
      },
    ];

    const result = mergeInvestmentHoldingsIntoPlaidInvestments(investments, {
      holdingsByItem: {
        "item-1": {
          last_synced_at: "2026-05-09 12:00:00",
          securities: [
            { security_id: "sec-vti", ticker_symbol: "VTI", name: "Vanguard Total Stock Market ETF", type: "etf" },
            { security_id: "sec-cash", name: "Cash Sweep", type: "cash" },
          ],
          holdings: [
            {
              account_id: "acct-1",
              security_id: "sec-cash",
              quantity: 1,
              institution_price: 234,
              institution_value: 234,
            },
            {
              account_id: "acct-1",
              security_id: "sec-vti",
              quantity: 4,
              institution_price: 250,
              institution_value: 1000,
              cost_basis: 900,
              iso_currency_code: "USD",
            },
          ],
        },
      },
    });

    expect(result[0].holdings).toEqual([
      expect.objectContaining({
        accountId: "acct-1",
        securityId: "sec-vti",
        symbol: "VTI",
        value: 1000,
        costBasis: 900,
      }),
      expect.objectContaining({
        accountId: "acct-1",
        securityId: "sec-cash",
        name: "Cash Sweep",
        value: 234,
      }),
    ]);
    expect(result[0]._plaidHoldingsLastSync).toBe("2026-05-09 12:00:00");
    expect(result[1]).toBe(investments[1]);
  });
});

describe("Plaid Link errors", () => {
  it("keeps the live Plaid display message and normal retry semantics for Discover outages", () => {
    const err = normalizePlaidLinkExitError(
      {
        error_code: "INSTITUTION_NOT_RESPONDING",
        error_type: "INSTITUTION_ERROR",
        error_message: "this institution is not currently responding to this request. please try again soon",
      },
      {
        institution: {
          institution_id: "ins_33",
          name: "Discover",
        },
      }
    );

    expect(err.message).toBe("this institution is not currently responding to this request. please try again soon");
    expect(err.message).not.toContain("KI756737");
    expect(err.code).toBe("INSTITUTION_NOT_RESPONDING");
    expect(err.type).toBe("INSTITUTION_ERROR");
    expect(err.institutionName).toBe("Discover");
    expect(err.knownIssueId).toBeUndefined();
    expect(err.retryable).toBeUndefined();
  });

  it("keeps the Plaid message for other institution errors", () => {
    const err = normalizePlaidLinkExitError(
      {
        display_message: "The bank could not be reached.",
        error_code: "INSTITUTION_NOT_RESPONDING",
        error_type: "INSTITUTION_ERROR",
      },
      {
        institution: {
          institution_id: "ins_56",
          name: "Chase",
        },
      }
    );

    expect(err.message).toBe("The bank could not be reached.");
    expect(err.institutionId).toBe("ins_56");
    expect(err.knownIssueId).toBeUndefined();
  });
});

describe("Plaid matching", () => {
  it("deduplicates connection accounts while preserving linked portfolio IDs and freshest balances", () => {
    const accounts = dedupeConnectionAccounts([
      {
        plaidAccountId: "acct_1",
        name: "Savings Account",
        type: "depository",
        subtype: "savings",
        linkedBankAccountId: "bank_1",
        balance: { current: 100, available: 100 },
      },
      {
        plaidAccountId: "acct_1",
        name: "Savings Account",
        type: "depository",
        subtype: "savings",
        balance: { current: 250, available: 250 },
      },
    ]);

    expect(accounts).toHaveLength(1);
    expect(accounts[0].linkedBankAccountId).toBe("bank_1");
    expect(accounts[0].balance.current).toBe(250);
  });

  it("creates a new credit card and links the plaid account immediately", () => {
    const connection = {
      id: "item_1",
      institutionName: "American Express",
      linkedAt: "2026-04-10T12:00:00.000Z",
      accounts: [
        {
          plaidAccountId: "acct_123",
          name: "Delta Gold Business Card",
          officialName: "Delta Gold Business Card",
          type: "credit",
          subtype: "credit card",
          mask: "4242",
          linkedCardId: null,
          linkedBankAccountId: null,
          firstActivityDate: "2026-04-08",
          balance: null,
        },
      ],
    };

    const { newCards, matched, unmatched } = autoMatchAccounts(connection, [], [], null);
    expect(newCards).toHaveLength(1);
    expect(newCards[0].id).toBe("plaid_acct_123");
    expect(newCards[0].last4).toBe("4242");
    expect(newCards[0].ownedSince).toBe("2026-04-08");
    expect(newCards[0].ownedSinceEstimated).toBe(true);
    expect(connection.accounts[0].linkedCardId).toBe("plaid_acct_123");
    expect(matched).toHaveLength(1);
    expect(unmatched).toHaveLength(0);
  });

  it("imports known Merrill credit cards as canonical Bank of America products", () => {
    const connection = {
      id: "item_merrill_cards",
      institutionName: "Merrill",
      accounts: [
        {
          plaidAccountId: "acct_customized",
          name: "Customized Cash Rewards Visa Signature",
          officialName: "Customized Cash Rewards Visa Signature",
          type: "credit",
          subtype: "credit card",
          mask: "3092",
          balance: { current: 25, available: 4975, limit: 5000 },
        },
        {
          plaidAccountId: "acct_unlimited",
          name: "Unlimited Cash Rewards Visa Signature",
          officialName: "Unlimited Cash Rewards Visa Signature",
          type: "credit",
          subtype: "credit card",
          mask: "7490",
          balance: { current: 50, available: 9950, limit: 10000 },
        },
      ],
    };

    const { newCards, matched, unmatched } = autoMatchAccounts(connection, [], [], null);

    expect(newCards).toEqual([
      expect.objectContaining({
        institution: "Bank of America",
        name: "Bank of America Customized Cash Rewards credit card",
        last4: "3092",
      }),
      expect.objectContaining({
        institution: "Bank of America",
        name: "Bank of America Unlimited Cash Rewards credit card",
        last4: "7490",
      }),
    ]);
    expect(newCards.every((card) => !card._plaidReviewRequired && !card._plaidReviewReason)).toBe(true);
    expect(connection.accounts.map((account) => account.linkedCardId)).toEqual([
      "plaid_acct_customized",
      "plaid_acct_unlimited",
    ]);
    expect(matched).toHaveLength(2);
    expect(unmatched).toHaveLength(0);
  });

  it("does not revive cancelled cards from Plaid import matching", () => {
    const connection = {
      id: "item_1",
      institutionName: "American Express",
      accounts: [
        {
          plaidAccountId: "acct_123",
          name: "Delta Gold Business Card",
          officialName: "Delta Gold Business Card",
          type: "credit",
          subtype: "credit card",
          mask: "4242",
          linkedCardId: null,
          linkedBankAccountId: null,
          balance: { current: 25, available: 975, limit: 1000 },
        },
      ],
    };
    const cards = [
      {
        id: "cancelled_delta",
        institution: "American Express",
        name: "Delta Gold Business Card",
        last4: "4242",
        isCancelled: true,
        cancelledAt: "2026-06-03",
      },
    ];

    const { newCards, matched, unmatched } = autoMatchAccounts(connection, cards, [], null);

    expect(newCards).toHaveLength(0);
    expect(matched).toHaveLength(0);
    expect(unmatched).toHaveLength(1);
    expect(connection.accounts[0].linkedCardId).toBeNull();
  });

  it("imports unknown Plaid card issuers with review-safe names instead of dropping support", () => {
    const connection = {
      id: "item_local_cu",
      institutionName: "Hudson Valley Credit Union",
      accounts: [
        {
          plaidAccountId: "acct_local_card",
          name: "Credit Card",
          officialName: "Credit Card",
          type: "credit",
          subtype: "credit card",
          mask: "9876",
          linkedCardId: null,
          linkedBankAccountId: null,
          balance: { current: 25, available: 975, limit: 1000 },
        },
      ],
    };

    const { newCards, matched, unmatched } = autoMatchAccounts(connection, [], [], null);

    expect(newCards).toHaveLength(1);
    expect(newCards[0]).toMatchObject({
      id: "plaid_acct_local_card",
      institution: "Hudson Valley Credit Union",
      name: "Hudson Valley Credit Union credit card ···9876",
      _plaidReviewRequired: true,
      _plaidReviewReason: "issuer-catalog-miss,generic-plaid-name,unverified-card-product",
    });
    expect(newCards[0].notes).toContain("Review card name and rewards");
    expect(connection.accounts[0].linkedCardId).toBe("plaid_acct_local_card");
    expect(matched).toHaveLength(1);
    expect(unmatched).toHaveLength(0);
  });

  it("keeps user-set card and bank account names through re-match repair and balance sync", () => {
    const cardConnection = {
      id: "item_chase",
      institutionName: "Chase",
      lastSync: "2026-06-12T12:00:00.000Z",
      accounts: [
        {
          plaidAccountId: "acct_card_new",
          name: "CARD 1234",
          officialName: "CARD 1234",
          type: "credit",
          subtype: "credit card",
          mask: "1234",
          linkedCardId: null,
          linkedBankAccountId: null,
          balance: { current: 44, available: 956, limit: 1000 },
        },
      ],
    };
    const cards = [
      {
        id: "card_user_named",
        institution: "Chase",
        name: "Household Travel Card",
        last4: "1234",
        _nameUserSet: true,
        _plaidAccountId: "acct_card_old",
        _plaidConnectionId: "item_chase",
      },
    ];

    const cardMatch = autoMatchAccounts(cardConnection, cards, [], null);
    expect(cardMatch.newCards).toHaveLength(0);
    expect(cardMatch.matched).toHaveLength(1);
    expect(cardMatch.repairedLinks).toBe(1);
    expect(cardConnection.accounts[0].linkedCardId).toBe("card_user_named");
    expect(cards[0].name).toBe("Household Travel Card");
    expect(cards[0]._nameUserSet).toBe(true);

    const syncedCards = applyBalanceSync(cardConnection, cards, []);
    expect(syncedCards.updatedCards[0].name).toBe("Household Travel Card");
    expect(syncedCards.updatedCards[0]._nameUserSet).toBe(true);

    const bankConnection = {
      id: "item_ally",
      institutionName: "Ally Bank",
      lastSync: "2026-06-12T12:00:00.000Z",
      accounts: [
        {
          plaidAccountId: "acct_bank_new",
          name: "ONLINE SAVINGS 4321",
          officialName: "ONLINE SAVINGS 4321",
          type: "depository",
          subtype: "savings",
          mask: "4321",
          linkedCardId: null,
          linkedBankAccountId: null,
          balance: { current: 1200, available: 1200 },
        },
      ],
    };
    const bankAccounts = [
      {
        id: "bank_user_named",
        bank: "Ally",
        accountType: "savings",
        name: "Emergency Fund",
        notes: "Auto-imported from Plaid (···4321)",
        _nameUserSet: true,
        _plaidAccountId: "acct_bank_old",
        _plaidConnectionId: "item_ally",
      },
    ];

    const bankMatch = autoMatchAccounts(bankConnection, [], bankAccounts, null);
    expect(bankMatch.newBankAccounts).toHaveLength(0);
    expect(bankMatch.matched).toHaveLength(1);
    expect(bankMatch.repairedLinks).toBe(1);
    expect(bankConnection.accounts[0].linkedBankAccountId).toBe("bank_user_named");
    expect(bankAccounts[0].name).toBe("Emergency Fund");
    expect(bankAccounts[0]._nameUserSet).toBe(true);

    const syncedBanks = applyBalanceSync(bankConnection, [], bankAccounts);
    expect(syncedBanks.updatedBankAccounts[0].name).toBe("Emergency Fund");
    expect(syncedBanks.updatedBankAccounts[0]._nameUserSet).toBe(true);
  });

  it("keeps generic Plaid card placeholder names unlocked for auto-naming", () => {
    const connection = {
      id: "item_chase_generic",
      institutionName: "Chase",
      accounts: [
        {
          plaidAccountId: "acct_generic_card",
          name: "CARD 1234",
          officialName: "CARD 1234",
          type: "credit",
          subtype: "credit card",
          mask: "1234",
          linkedCardId: null,
          linkedBankAccountId: null,
          balance: { current: 25, available: 975, limit: 1000 },
        },
      ],
    };

    const { newCards, matched, unmatched } = autoMatchAccounts(connection, [], [], null);

    expect(newCards).toHaveLength(1);
    expect(newCards[0].name).toBe("Chase credit card ···1234");
    expect(newCards[0].name).not.toBe("CARD 1234");
    expect(newCards[0]._nameUserSet).toBeUndefined();
    expect(newCards[0]._plaidReviewReason).toContain("generic-plaid-name");
    expect(connection.accounts[0].linkedCardId).toBe("plaid_acct_generic_card");
    expect(matched).toHaveLength(1);
    expect(unmatched).toHaveLength(0);
  });

  it("classifies Plaid cash account subtypes into visible checking and savings sections", () => {
    const connection = {
      id: "item_cash",
      institutionName: "Fidelity",
      accounts: [
        {
          plaidAccountId: "acct_cash_management",
          name: "Cash Management",
          officialName: "Cash Management",
          type: "depository",
          subtype: "cash management",
          mask: "1111",
          linkedCardId: null,
          linkedBankAccountId: null,
          balance: { current: 1200, available: 1200 },
        },
        {
          plaidAccountId: "acct_money_market",
          name: "Money Market",
          officialName: "Money Market",
          type: "depository",
          subtype: "money market",
          mask: "2222",
          linkedCardId: null,
          linkedBankAccountId: null,
          balance: { current: 5000, available: 5000 },
        },
      ],
    };

    const { newBankAccounts } = autoMatchAccounts(connection, [], [], null);

    expect(newBankAccounts.map((account) => [account.name, account.accountType])).toEqual([
      ["Cash Management", "checking"],
      ["Money Market", "savings"],
    ]);
  });

  it("keeps Capital One 360 account names under the Capital One institution", () => {
    const connection = {
      id: "item_capital_one_360",
      institutionName: "Capital One 360",
      accounts: [
        {
          plaidAccountId: "acct_360_checking",
          name: "360 Checking",
          officialName: "360 Checking",
          type: "depository",
          subtype: "checking",
          mask: "1234",
          linkedCardId: null,
          linkedBankAccountId: null,
          balance: { current: 1200, available: 1180 },
        },
      ],
    };

    const { newBankAccounts } = autoMatchAccounts(connection, [], [], null);

    expect(newBankAccounts).toHaveLength(1);
    expect(newBankAccounts[0]).toMatchObject({
      bank: "Capital One",
      name: "360 Checking",
      accountType: "checking",
    });
  });

  it("classifies Merrill CMA brokerage-style accounts as investments instead of checking", () => {
    const connection = {
      id: "item_merrill",
      institutionName: "Merrill Lynch",
      accounts: [
        {
          plaidAccountId: "acct_cma",
          name: "Cash Management Account",
          officialName: "Merrill Lynch CMA",
          type: "depository",
          subtype: "checking",
          mask: "1111",
          balance: { current: 42000, available: 42000 },
        },
      ],
    };

    const { newBankAccounts, newPlaidInvestments, matched } = autoMatchAccounts(connection, [], [], null, []);

    expect(newBankAccounts).toHaveLength(0);
    expect(newPlaidInvestments).toEqual([
      expect.objectContaining({
        id: "plaid_acct_cma",
        institution: "Merrill Lynch",
        bucket: "brokerage",
        _plaidBalance: 42000,
      }),
    ]);
    expect(connection.accounts[0].linkedInvestmentId).toBe("plaid_acct_cma");
    expect(connection.accounts[0].linkedBankAccountId).toBeNull();
    expect(matched[0].linkedType).toBe("investment");
  });

  it("keeps true Merrill checking accounts under cash accounts", () => {
    const connection = {
      id: "item_merrill_checking",
      institutionName: "Merrill Lynch",
      accounts: [
        {
          plaidAccountId: "acct_checking",
          name: "Merrill Checking",
          officialName: "Merrill Checking",
          type: "depository",
          subtype: "checking",
          mask: "2222",
          balance: { current: 1200, available: 1190 },
        },
      ],
    };

    const { newBankAccounts, newPlaidInvestments } = autoMatchAccounts(connection, [], [], null, []);

    expect(newPlaidInvestments).toHaveLength(0);
    expect(newBankAccounts).toEqual([
      expect.objectContaining({
        id: "plaid_acct_checking",
        accountType: "checking",
        name: "Merrill Checking",
      }),
    ]);
  });

  it("migrates existing misclassified Merrill CMA bank records while preserving local labels and notes", () => {
    const connection = {
      id: "item_merrill",
      institutionName: "Merrill Lynch",
      accounts: [
        {
          plaidAccountId: "acct_cma",
          name: "Cash Management Account",
          officialName: "Merrill Lynch CMA",
          type: "depository",
          subtype: "checking",
          mask: "1111",
          balance: { current: 43000, available: 43000 },
          linkedBankAccountId: "bank_cma",
        },
      ],
    };
    const bankAccounts = [
      {
        id: "bank_cma",
        bank: "Merrill Lynch",
        accountType: "checking",
        name: "Merrill CMA - taxable",
        notes: "Keep this custom note",
        _plaidAccountId: "acct_cma",
        _plaidConnectionId: "item_merrill",
        _plaidBalance: 42000,
      },
    ];

    const hydrated = ensureConnectionAccountsPresent(connection, [], bankAccounts, null, []);

    expect(hydrated.updatedBankAccounts).toHaveLength(0);
    expect(hydrated.updatedPlaidInvestments).toEqual([
      expect.objectContaining({
        id: "bank_cma",
        institution: "Merrill Lynch",
        name: "Merrill CMA - taxable",
        notes: "Keep this custom note",
        bucket: "brokerage",
        _plaidAccountId: "acct_cma",
      }),
    ]);
  });

  it("matches by institution + last4 from existing card metadata", () => {
    const connection = {
      id: "item_1",
      institutionName: "American Express",
      accounts: [
        {
          plaidAccountId: "acct_123",
          name: "Amex Gold",
          officialName: "Amex Gold",
          type: "credit",
          subtype: "credit card",
          mask: "9999",
          linkedCardId: null,
          linkedBankAccountId: null,
          balance: null,
        },
      ],
    };

    const cards = [
      {
        id: "card_existing",
        institution: "Amex",
        name: "Gold",
        notes: "Auto-imported from Plaid (···9999)",
      },
    ];

    const { newCards, matched } = autoMatchAccounts(connection, cards, [], null);
    expect(newCards).toHaveLength(0);
    expect(matched).toHaveLength(1);
    expect(connection.accounts[0].linkedCardId).toBe("card_existing");
  });

  it("keeps name-only card overlaps separate and flags them for duplicate review", () => {
    const connection = {
      id: "item_1",
      institutionName: "American Express",
      accounts: [
        {
          plaidAccountId: "acct_123",
          name: "Blue Cash Everyday",
          officialName: "Blue Cash Everyday",
          type: "credit",
          subtype: "credit card",
          mask: null,
          linkedCardId: null,
          linkedBankAccountId: null,
          balance: null,
        },
      ],
    };

    const cards = [
      {
        id: "card_existing",
        institution: "American Express",
        name: "Blue Cash Everyday Card",
        nickname: "",
        notes: "",
      },
    ];

    const { newCards, duplicateCandidates, matched } = autoMatchAccounts(connection, cards, [], null);
    expect(newCards).toHaveLength(1);
    expect(matched).toHaveLength(1);
    expect(connection.accounts[0].linkedCardId).toBe("plaid_acct_123");
    expect(duplicateCandidates).toEqual([
      expect.objectContaining({
        kind: "card",
        plaidAccountId: "acct_123",
        importedId: "plaid_acct_123",
        existingIds: ["card_existing"],
      }),
    ]);
  });

  it("keeps likely bank overlaps separate and flags them for duplicate review", () => {
    const connection = {
      id: "item_1",
      institutionName: "Ally Bank",
      accounts: [
        {
          plaidAccountId: "acct_ally_1",
          name: "High Yield Savings",
          officialName: "High Yield Savings",
          type: "depository",
          subtype: "savings",
          mask: "1234",
          linkedCardId: null,
          linkedBankAccountId: null,
          balance: { current: 500 },
        },
      ],
    };

    const bankAccounts = [
      {
        id: "bank_existing",
        bank: "Ally",
        accountType: "savings",
        name: "High Yield Savings Account",
      },
    ];

    const { newBankAccounts, duplicateCandidates, matched } = autoMatchAccounts(connection, [], bankAccounts, null);
    expect(newBankAccounts).toHaveLength(1);
    expect(matched).toHaveLength(1);
    expect(connection.accounts[0].linkedBankAccountId).toBe("plaid_acct_ally_1");
    expect(duplicateCandidates).toEqual([
      expect.objectContaining({
        kind: "bank",
        plaidAccountId: "acct_ally_1",
        importedId: "plaid_acct_ally_1",
        existingIds: ["bank_existing"],
      }),
    ]);
  });

  it("does not reuse an already-linked card solely on issuer and last4", () => {
    const connection = {
      id: "item_1",
      institutionName: "American Express",
      accounts: [
        {
          plaidAccountId: "acct_123",
          name: "Blue Cash Everyday",
          officialName: "Blue Cash Everyday",
          type: "credit",
          subtype: "credit card",
          mask: "9999",
          linkedCardId: null,
          linkedBankAccountId: null,
          balance: null,
        },
      ],
    };

    const cards = [
      {
        id: "linked_delta",
        institution: "American Express",
        name: "Delta SkyMiles Gold Business American Express Card",
        last4: "9999",
        _plaidAccountId: "acct_existing",
      },
    ];

    const { newCards, duplicateCandidates, matched } = autoMatchAccounts(connection, cards, [], null);
    expect(newCards).toHaveLength(1);
    expect(newCards[0].id).toBe("plaid_acct_123");
    expect(matched).toHaveLength(1);
    expect(connection.accounts[0].linkedCardId).toBe("plaid_acct_123");
    expect(duplicateCandidates).toEqual([]);
  });

  it("repairs an existing linked card when Plaid rotates the account id during reconnect", () => {
    const connection = {
      id: "item_1",
      institutionName: "Capital One",
      accounts: [
        {
          plaidAccountId: "acct_new",
          name: "Quicksilver Cash Rewards",
          officialName: "Quicksilver Cash Rewards",
          type: "credit",
          subtype: "credit card",
          mask: "1234",
          linkedCardId: null,
          linkedBankAccountId: null,
          balance: { current: 45, available: 955, limit: 1000 },
        },
      ],
    };

    const cards = [
      {
        id: "card_existing",
        institution: "Capital One",
        name: "Quicksilver Cash Rewards",
        last4: "1234",
        _plaidAccountId: "acct_old",
        _plaidConnectionId: "item_1",
      },
    ];

    const { newCards, matched, repairedLinks } = autoMatchAccounts(connection, cards, [], null);
    expect(newCards).toHaveLength(0);
    expect(matched).toHaveLength(1);
    expect(repairedLinks).toBe(1);
    expect(connection.accounts[0].linkedCardId).toBe("card_existing");
    expect(cards[0]._plaidAccountId).toBe("acct_new");
    expect(cards[0]._plaidBalance).toBe(45);
  });

  it("repairs an existing linked bank account when Plaid rotates the account id during reconnect", () => {
    const connection = {
      id: "item_ally",
      institutionName: "Ally Bank",
      accounts: [
        {
          plaidAccountId: "acct_new",
          name: "High Yield Savings",
          officialName: "High Yield Savings",
          type: "depository",
          subtype: "savings",
          mask: "7777",
          linkedCardId: null,
          linkedBankAccountId: null,
          balance: { current: 1200, available: 1200 },
        },
      ],
    };

    const bankAccounts = [
      {
        id: "bank_existing",
        bank: "Ally",
        accountType: "savings",
        name: "High Yield Savings",
        notes: "Auto-imported from Plaid (···7777)",
        _plaidAccountId: "acct_old",
        _plaidConnectionId: "item_ally",
      },
    ];

    const { newBankAccounts, matched, repairedLinks } = autoMatchAccounts(connection, [], bankAccounts, null);
    expect(newBankAccounts).toHaveLength(0);
    expect(matched).toHaveLength(1);
    expect(repairedLinks).toBe(1);
    expect(connection.accounts[0].linkedBankAccountId).toBe("bank_existing");
    expect(bankAccounts[0]._plaidAccountId).toBe("acct_new");
    expect(bankAccounts[0]._plaidBalance).toBe(1200);
  });

  it("deduplicates repaired cards while preserving manual metadata and the latest Plaid link", () => {
    const { cards } = dedupePlaidPortfolioRecords(
      [
        {
          id: "card_existing",
          institution: "Capital One",
          name: "Savor Cash Rewards",
          last4: "1111",
          paymentDueDay: 27,
          annualFee: 0,
          _plaidAccountId: "acct_old",
          _plaidConnectionId: "item_1",
        },
        {
          id: "plaid_acct_new",
          institution: "Capital One",
          name: "Savor Cash Rewards",
          last4: "1111",
          _plaidAccountId: "acct_new",
          _plaidConnectionId: "item_1",
          _plaidBalance: 12,
        },
      ],
      []
    );

    expect(cards).toHaveLength(1);
    expect(cards[0].id).toBe("card_existing");
    expect(cards[0].paymentDueDay).toBe(27);
    expect(cards[0]._plaidAccountId).toBe("acct_new");
    expect(cards[0]._plaidBalance).toBe(12);
  });

  it("does not materialize likely duplicates during non-interactive hydration", () => {
    const connection = {
      id: "item_1",
      institutionName: "American Express",
      accounts: [
        {
          plaidAccountId: "acct_123",
          name: "Blue Cash Everyday",
          officialName: "Blue Cash Everyday",
          type: "credit",
          subtype: "credit card",
          mask: null,
          linkedCardId: null,
          linkedBankAccountId: null,
          balance: null,
        },
      ],
    };

    const cards = [
      {
        id: "card_existing",
        institution: "American Express",
        name: "Blue Cash Everyday Card",
        nickname: "",
        notes: "",
      },
    ];

    const { newCards, matched, unmatched, duplicateCandidates } = autoMatchAccounts(
      connection,
      cards,
      [],
      null,
      [],
      { allowLikelyDuplicates: false }
    );
    expect(newCards).toHaveLength(0);
    expect(matched).toHaveLength(0);
    expect(unmatched).toHaveLength(1);
    expect(duplicateCandidates).toHaveLength(0);
    expect(connection.accounts[0].linkedCardId).toBeNull();
  });

  it("does not re-materialize Plaid accounts the user deleted locally", () => {
    const connection = {
      id: "item_1",
      institutionName: "American Express",
      _ignoredPlaidAccountIds: ["acct_deleted"],
      accounts: [
        {
          plaidAccountId: "acct_deleted",
          name: "Gold Card",
          officialName: "Gold Card",
          type: "credit",
          subtype: "credit card",
          mask: "4242",
          balance: { current: 99, available: 901, limit: 1000 },
        },
      ],
    };

    const { newCards, matched, unmatched } = autoMatchAccounts(connection, [], [], null);
    expect(newCards).toHaveLength(0);
    expect(matched).toHaveLength(0);
    expect(unmatched).toEqual([connection.accounts[0]]);
  });

  it("materializes linked investment accounts even before a balance is available", () => {
    const connection = {
      id: "item_vanguard",
      institutionName: "Vanguard",
      accounts: [
        {
          plaidAccountId: "acct_roth",
          name: "Roth IRA",
          officialName: "Roth IRA",
          type: "investment",
          subtype: "ira",
          mask: "1111",
          balance: null,
        },
        {
          plaidAccountId: "acct_brokerage",
          name: "Brokerage Account",
          officialName: "Brokerage Account",
          type: "other",
          subtype: "brokerage",
          mask: "2222",
          balance: null,
        },
      ],
    };

    const { matched, newPlaidInvestments } = autoMatchAccounts(connection, [], [], null, []);

    expect(matched).toHaveLength(2);
    expect(newPlaidInvestments).toEqual([
      expect.objectContaining({
        id: "plaid_acct_roth",
        institution: "Vanguard",
        bucket: "roth",
        _plaidBalance: 0,
      }),
      expect.objectContaining({
        id: "plaid_acct_brokerage",
        institution: "Vanguard",
        bucket: "brokerage",
        _plaidBalance: 0,
      }),
    ]);
    expect(connection.accounts[0].linkedInvestmentId).toBe("plaid_acct_roth");
    expect(connection.accounts[1].linkedInvestmentId).toBe("plaid_acct_brokerage");
  });
});

describe("Plaid free live-connection access", () => {
  it("enforces active-bank switch cooldown only for over-limit free users in live gating", () => {
    expect(
      shouldEnforcePreferredFreeConnectionSwitchCooldown({
        gatingEnforced: true,
        tier: "free",
        connectionCount: 2,
        limit: 1,
      }),
    ).toBe(true);

    expect(
      shouldEnforcePreferredFreeConnectionSwitchCooldown({
        gatingEnforced: true,
        tier: "pro",
        connectionCount: 4,
        limit: 5,
      }),
    ).toBe(false);

    expect(
      shouldEnforcePreferredFreeConnectionSwitchCooldown({
        gatingEnforced: false,
        tier: "free",
        connectionCount: 3,
        limit: 1,
      }),
    ).toBe(false);
  });

  it("computes remaining free active-bank switch cooldown from the last manual change", () => {
    const now = new Date("2026-03-26T16:00:00.000Z").getTime();
    const changedAt = "2026-03-25T16:00:00.000Z";
    expect(PLAID_MANUAL_SYNC_COOLDOWNS.free).toBe(7 * 24 * 60 * 60 * 1000);
    expect(getPreferredFreeConnectionSwitchCooldownRemaining(changedAt, now)).toBe(6 * 24 * 60 * 60 * 1000);
    expect(getPreferredFreeConnectionSwitchCooldownRemaining("2026-03-19T16:00:00.000Z", now)).toBe(0);
    expect(getPreferredFreeConnectionSwitchCooldownRemaining(null, now)).toBe(0);
  });
});

describe("Plaid server inventory reconciliation", () => {
  it("suppresses server items the user intentionally disconnected", () => {
    const serverItems = filterDisconnectedPlaidServerItems(
      [
        { itemId: "item_keep", institutionName: "Chase" },
        { itemId: "item_removed", institutionName: "Citi" },
      ],
      new Set(["item_removed"])
    );

    expect(serverItems).toEqual([{ itemId: "item_keep", institutionName: "Chase" }]);
  });

  it("keeps local account metadata when server inventory reports the same institution with a new item id", () => {
    const merged = mergeServerPlaidItemInventory(
      [
        {
          id: "old_item_chase",
          institutionName: "Chase",
          accounts: [
            {
              plaidAccountId: "acct_card_1",
              id: "acct_card_1",
              linkedCardId: "card_1",
            },
          ],
        },
      ],
      [
        {
          itemId: "new_item_chase",
          institutionName: "Chase",
          institutionId: "ins_56",
          error: null,
        },
      ]
    );

    expect(merged).toHaveLength(1);
    expect(merged[0]).toMatchObject({
      id: "new_item_chase",
      institutionName: "Chase",
      institutionId: "ins_56",
      _serverOnly: false,
      _pendingSync: false,
    });
    expect(merged[0]._previousPlaidConnectionIds).toEqual(["old_item_chase"]);
    expect(merged[0].accounts).toEqual([
      expect.objectContaining({ plaidAccountId: "acct_card_1", linkedCardId: "card_1" }),
    ]);
  });

  it("keeps truly hidden server items as pending placeholders without replacing local rows", () => {
    const merged = mergeServerPlaidItemInventory(
      [
        {
          id: "item_amex",
          institutionName: "American Express",
          accounts: [{ plaidAccountId: "acct_amex" }],
        },
      ],
      [
        {
          itemId: "item_amex",
          institutionName: "American Express",
          institutionId: "ins_10",
        },
        {
          itemId: "item_vanguard",
          institutionName: "Vanguard",
          institutionId: "ins_115616",
        },
      ]
    );

    expect(merged).toHaveLength(2);
    expect(merged.find((connection) => connection.id === "item_amex")?.accounts).toHaveLength(1);
    expect(merged.find((connection) => connection.id === "item_vanguard")).toMatchObject({
      accounts: [],
      _serverOnly: true,
      _pendingSync: true,
    });
  });
});

describe("Plaid disconnect portfolio cleanup", () => {
  it("marks user-kept linked cards as manual records that later cleanup preserves", () => {
    const connection = {
      id: "item_keep",
      institutionName: "Chase",
      accounts: [{ plaidAccountId: "acct_keep", linkedCardId: "plaid_acct_keep" }],
    };
    const cards = [
      {
        id: "plaid_acct_keep",
        name: "Freedom",
        institution: "Chase",
        balance: 10,
        limit: 1000,
        _plaidAccountId: "acct_keep",
        _plaidConnectionId: "item_keep",
        _plaidBalance: 25,
      },
    ];

    const kept = disconnectConnectionPortfolioRecords(connection, cards, [], [], { removeLinkedRecords: false });
    expect(kept.updatedCards[0]).toMatchObject({
      id: "plaid_acct_keep",
      balance: 25,
      _plaidManualFallback: true,
      _plaidDetachedReason: "user_keep_manual",
    });
    expect(kept.updatedCards[0]._plaidAccountId).toBeUndefined();
    expect(kept.updatedCards[0]._plaidConnectionId).toBeUndefined();

    const cleaned = removeDisconnectedPlaidPortfolioRecords(kept.updatedCards, [], [], ["item_keep"], {
      removeDetachedManualFallbacks: true,
    });
    expect(cleaned.updatedCards).toHaveLength(1);
    expect(cleaned.cardsChanged).toBe(false);
  });

  it("removes legacy detached Plaid fallback cards that were not explicitly kept as manual", () => {
    const cleaned = removeDisconnectedPlaidPortfolioRecords(
      [
        {
          id: "plaid_legacy_acct",
          name: "Old Plaid Card",
          _plaidManualFallback: true,
        },
        {
          id: "manual_card",
          name: "Actual Manual Card",
        },
      ],
      [],
      [],
      ["removed_item"],
      { removeDetachedManualFallbacks: true }
    );

    expect(cleaned.updatedCards).toEqual([expect.objectContaining({ id: "manual_card" })]);
    expect(cleaned.removedCards).toBe(1);
  });
});

describe("Plaid sync fallback", () => {
  it("reconnects and repairs a legacy Merrill card by canonical issuer plus last4", () => {
    const connection = {
      id: "item_merrill_new",
      institutionName: "Merrill",
      lastSync: "2026-07-18T12:00:00.000Z",
      accounts: [{
        plaidAccountId: "acct_merrill_new",
        name: "Unlimited Cash Rewards Visa Signature",
        officialName: "Unlimited Cash Rewards Visa Signature",
        type: "credit",
        subtype: "credit card",
        mask: "7490",
        linkedCardId: null,
        balance: { current: 125, available: 9875, limit: 10000 },
      }],
    };
    const cards = [{
      id: "legacy_merrill_card",
      institution: "Merrill",
      name: "Unlimited Cash Rewards Visa Signature",
      last4: "7490",
      _plaidAccountId: "acct_merrill_old",
      _plaidConnectionId: "item_merrill_old",
      _plaidReviewRequired: true,
      _plaidReviewReason: "issuer-catalog-miss",
    }];

    const synced = applyBalanceSync(connection, cards, []);

    expect(connection.accounts[0].linkedCardId).toBe("legacy_merrill_card");
    expect(synced.updatedCards).toEqual([
      expect.objectContaining({
        id: "legacy_merrill_card",
        institution: "Bank of America",
        name: "Bank of America Unlimited Cash Rewards credit card",
        _plaidAccountId: "acct_merrill_new",
        _plaidConnectionId: "item_merrill_new",
        _plaidBalance: 125,
      }),
    ]);
    expect(synced.updatedCards[0]).not.toHaveProperty("_plaidReviewRequired");
    expect(synced.updatedCards[0]).not.toHaveProperty("_plaidReviewReason");
  });

  it("derives a credit limit from current plus available when Plaid omits limit", () => {
    expect(
      normalizePlaidBalanceSnapshot({
        current: 104.51,
        available: 895.49,
        limit: null,
        iso_currency_code: "USD",
      }, null, { deriveLimit: true })
    ).toEqual({
      current: 104.51,
      available: 895.49,
      limit: 1000,
      currency: "USD",
    });
  });

  it("does not invent limits for non-credit accounts from current plus available", () => {
    expect(
      normalizePlaidBalanceSnapshot(
        {
          current: 2998.86,
          available: 2998.86,
          limit: null,
          iso_currency_code: "USD",
        },
        null,
        { deriveLimit: false }
      )
    ).toEqual({
      current: 2998.86,
      available: 2998.86,
      limit: null,
      currency: "USD",
    });
  });

  it("clears stale inherited non-credit limits from previous saved sync state", () => {
    expect(
      normalizePlaidBalanceSnapshot(
        {
          current: 2998.86,
          available: 2998.86,
          limit: null,
          iso_currency_code: "USD",
        },
        {
          current: 2998.86,
          available: 2998.86,
          limit: 5997.72,
          currency: "USD",
        },
        { deriveLimit: false }
      )
    ).toEqual({
      current: 2998.86,
      available: 2998.86,
      limit: null,
      currency: "USD",
    });
  });

  it("restores cached credit limits by institution and last4 when Plaid reconnect data is incomplete", () => {
    const connection = {
      institutionName: "Capital One",
      accounts: [
        {
          plaidAccountId: "acct_cap1",
          type: "credit",
          mask: "0319",
          balance: { current: 0, available: null, limit: null },
        },
      ],
    };

    hydrateConnectionWithCachedCreditLimits(connection, {
      "capital one::0319": 10000,
    });

    expect(connection.accounts[0].balance).toMatchObject({
      current: 0,
      available: null,
      limit: 10000,
    });
  });

  it("collects only positive credit limits into the reconnect cache", () => {
    const cache = collectConnectionCreditLimits(
      {
        institutionName: "Capital One",
        accounts: [
          { type: "credit", mask: "0319", balance: { limit: 10000 } },
          { type: "credit", mask: "7649", balance: { limit: null } },
          { type: "depository", mask: "0001", balance: { limit: 5000 } },
        ],
      },
      {}
    );

    expect(cache).toEqual({
      "capital one::0319": 10000,
    });
  });

  it("materializes missing linked accounts from a refreshed connection before applying balances", () => {
    const connection = {
      id: "item_amex",
      institutionName: "American Express",
      lastSync: "2026-03-26T14:30:00.000Z",
      accounts: [
        {
          plaidAccountId: "acct_delta",
          name: "Delta Gold Business Card",
          officialName: "Delta Gold Business Card",
          type: "credit",
          subtype: "credit card",
          mask: "4242",
          linkedCardId: null,
          linkedBankAccountId: null,
          balance: { current: 27.29, available: 2972.71, limit: 3000 },
          liability: {},
        },
      ],
    };

    const hydrated = ensureConnectionAccountsPresent(connection, [], [], null, []);
    expect(hydrated.importedCards).toBe(1);
    expect(hydrated.updatedCards[0].id).toBe("plaid_acct_delta");

    const { updatedCards } = applyBalanceSync(connection, hydrated.updatedCards, [], []);
    expect(updatedCards).toHaveLength(1);
    expect(updatedCards[0]._plaidBalance).toBe(27.29);
    expect(updatedCards[0]._plaidConnectionId).toBe("item_amex");
    expect(connection.accounts[0].linkedCardId).toBe("plaid_acct_delta");
  });

  it("updates balances when linked ids are missing but plaid account ids exist", () => {
    const connection = {
      id: "item_1",
      lastSync: "2026-03-01T00:00:00.000Z",
      linkedAt: "2026-02-20T00:00:00.000Z",
      accounts: [
        {
          plaidAccountId: "acct_123",
          type: "credit",
          subtype: "credit card",
          linkedCardId: null,
          linkedBankAccountId: null,
          firstActivityDate: "2026-02-18",
          balance: { current: 321.45, available: null, limit: 1000 },
        },
      ],
    };

    const cards = [
      {
        id: "card_1",
        institution: "Amex",
        name: "Gold",
        limit: null,
        _plaidAccountId: "acct_123",
        _plaidManualFallback: true,
      },
    ];

    const { updatedCards } = applyBalanceSync(connection, cards, []);
    expect(updatedCards[0]._plaidBalance).toBe(321.45);
    expect(updatedCards[0]._plaidLimit).toBe(1000);
    expect(updatedCards[0].limit).toBe(1000);
    expect(updatedCards[0]._plaidManualFallback).toBe(false);
    expect(updatedCards[0].ownedSince).toBe("2026-02-18");
    expect(updatedCards[0].ownedSinceEstimated).toBe(true);
    expect(connection.accounts[0].linkedCardId).toBe("card_1");
  });

  it("skips balance updates for Plaid accounts deleted from local tracking", () => {
    const connection = {
      id: "item_1",
      lastSync: "2026-03-01T00:00:00.000Z",
      _ignoredPlaidAccountIds: ["acct_deleted"],
      accounts: [
        {
          plaidAccountId: "acct_deleted",
          type: "credit",
          subtype: "credit card",
          linkedCardId: "card_1",
          balance: { current: 321.45, available: null, limit: 1000 },
        },
      ],
    };

    const cards = [
      {
        id: "card_1",
        institution: "Amex",
        name: "Gold",
        _plaidAccountId: "acct_deleted",
        _plaidBalance: 10,
      },
    ];

    const { updatedCards } = applyBalanceSync(connection, cards, []);
    expect(updatedCards[0]._plaidBalance).toBe(10);
    expect(connection.accounts).toEqual([]);
  });

  it("preserves recovered limits when syncing a reconnect that only has current and available", () => {
    const connection = {
      id: "item_cap1",
      lastSync: "2026-04-12T00:00:00.000Z",
      accounts: [
        {
          plaidAccountId: "acct_cap1",
          type: "credit",
          subtype: "credit card",
          linkedCardId: "card_cap1",
          linkedBankAccountId: null,
          balance: { current: 104.51, available: 895.49, limit: null },
          liability: {},
        },
      ],
    };

    const cards = [
      {
        id: "card_cap1",
        institution: "Capital One",
        name: "Savor Cash Rewards",
        limit: null,
      },
    ];

    const { updatedCards } = applyBalanceSync(connection, cards, []);
    expect(updatedCards[0]._plaidLimit).toBe(1000);
    expect(updatedCards[0].limit).toBe(1000);
  });
});

describe("Plaid transaction filtering", () => {
  it("keeps only transactions for the requested connection accounts", () => {
    const connection = {
      id: "item_1",
      institutionName: "American Express",
      accounts: [
        { plaidAccountId: "acct_amex_1" },
        { plaidAccountId: "acct_amex_2" },
      ],
    };

    const transactions = [
      { transaction_id: "txn_1", account_id: "acct_amex_1", amount: 10 },
      { transaction_id: "txn_2", account_id: "acct_amex_2", amount: 20 },
      { transaction_id: "txn_3", account_id: "acct_chase_1", amount: 30 },
      { transaction_id: "txn_4", account_id: null, amount: 40 },
    ];

    expect(filterTransactionsForConnection(transactions, connection)).toEqual([
      { transaction_id: "txn_1", account_id: "acct_amex_1", amount: 10 },
      { transaction_id: "txn_2", account_id: "acct_amex_2", amount: 20 },
    ]);
  });

  it("maps merchant identity and linked account ids into normalized transactions", () => {
    const connection = {
      id: "item_1",
      institutionName: "American Express",
      accounts: [
        {
          plaidAccountId: "acct_amex_1",
          name: "Gold Card",
          subtype: "credit card",
          linkedCardId: "card_gold",
          linkedBankAccountId: null,
        },
      ],
    };

    const mapped = mapTransactionsFromSyncStatus(connection, {
      hasData: true,
      transactions: {
        transactions: [
          {
            transaction_id: "txn_1",
            account_id: "acct_amex_1",
            amount: 24.15,
            date: "2026-03-26",
            merchant_name: "DoorDash",
            name: "DOORDASH *1234",
            personal_finance_category: {
              primary: "FOOD_AND_DRINK",
              detailed: "RESTAURANT",
            },
            pending: false,
          },
        ],
      },
    });

    expect(mapped).toEqual([
      expect.objectContaining({
        id: "txn_1",
        merchantName: "DoorDash",
        merchantBrand: "doordash",
        merchantKey: "brand:doordash",
        description: "DoorDash",
        name: "DOORDASH *1234",
        linkedCardId: "card_gold",
        linkedBankAccountId: null,
        accountId: "acct_amex_1",
        accountName: "Gold Card",
        accountType: "credit card",
        category: "food and drink",
        subcategory: "restaurant",
      }),
    ]);
  });
});

describe("Plaid manual fallback", () => {
  it("promotes lost card balances into editable manual fields while preserving link metadata", () => {
    const { updatedCards, updatedBankAccounts, changed } = materializeManualFallbackForConnections(
      [
        {
          id: "card_1",
          institution: "Chase",
          name: "Sapphire Preferred",
          balance: null,
          limit: 5000,
          _plaidConnectionId: "item_1",
          _plaidAccountId: "acct_card_1",
          _plaidBalance: 321.45,
          _plaidAvailable: 4678.55,
          _plaidLimit: 7000,
          _plaidLastSync: "2026-07-21T12:00:00.000Z",
        },
      ],
      [
        {
          id: "bank_1",
          bank: "Ally",
          accountType: "checking",
          name: "Checking",
          balance: null,
          _plaidConnectionId: "item_1",
          _plaidAccountId: "acct_bank_1",
          _plaidBalance: 1000,
          _plaidAvailable: 975,
        },
      ],
      ["item_1"],
      { keepLinkMetadata: true }
    );

    expect(changed).toBe(true);
    expect(updatedCards[0]).toMatchObject({
      balance: 321.45,
      balanceObservedAt: "2026-07-21T12:00:00.000Z",
      limit: 7000,
      _plaidBalance: null,
      _plaidAvailable: null,
      _plaidBalanceObservedAt: null,
      _plaidLimit: null,
      _plaidManualFallback: true,
      _plaidConnectionId: "item_1",
      _plaidAccountId: "acct_card_1",
    });
    expect(updatedBankAccounts[0]).toMatchObject({
      balance: 975,
      _plaidBalance: null,
      _plaidAvailable: null,
      _plaidManualFallback: true,
      _plaidConnectionId: "item_1",
      _plaidAccountId: "acct_bank_1",
    });
    return vi.waitFor(() => {
      expect(trackPlaidTelemetry).toHaveBeenCalledWith("manual_fallback_used", expect.objectContaining({
        surface: "portfolio",
        reason: "plaid_unavailable",
        recordType: "portfolio_account",
        count: 2,
        hasPlaid: true,
      }));
      expect(JSON.stringify(trackPlaidTelemetry.mock.calls)).not.toContain("acct_card_1");
      expect(JSON.stringify(trackPlaidTelemetry.mock.calls)).not.toContain("acct_bank_1");
      expect(JSON.stringify(trackPlaidTelemetry.mock.calls)).not.toContain("Sapphire Preferred");
      expect(JSON.stringify(trackPlaidTelemetry.mock.calls)).not.toContain("321.45");
    });
  });

  it("can fully detach link metadata when a connection is intentionally released", () => {
    const { updatedCards, changed } = materializeManualFallbackForConnections(
      [
        {
          id: "card_1",
          institution: "Chase",
          name: "Freedom",
          balance: null,
          _plaidConnectionId: "item_1",
          _plaidAccountId: "acct_card_1",
          _plaidBalance: 88.5,
        },
      ],
      [],
      ["item_1"],
      { keepLinkMetadata: false }
    );

    expect(changed).toBe(true);
    expect(updatedCards[0]).toMatchObject({
      balance: 88.5,
      _plaidBalance: null,
      _plaidManualFallback: true,
    });
    expect(updatedCards[0]._plaidConnectionId).toBeUndefined();
    expect(updatedCards[0]._plaidAccountId).toBeUndefined();
  });

  it("keeps the original Plaid observation time when a disconnected card is retained manually", () => {
    const result = disconnectConnectionPortfolioRecords(
      { id: "item_1", accounts: [{ plaidAccountId: "acct_card_1" }] },
      [{
        id: "card_1",
        institution: "Chase",
        name: "Freedom",
        balance: null,
        _plaidConnectionId: "item_1",
        _plaidAccountId: "acct_card_1",
        _plaidBalance: 88.5,
        _plaidLastSync: "2026-07-20T12:00:00.000Z",
      }],
      [],
      [],
      { removeLinkedRecords: false }
    );

    expect(result.updatedCards[0]).toMatchObject({
      balance: 88.5,
      balanceObservedAt: "2026-07-20T12:00:00.000Z",
      _plaidBalance: null,
      _plaidBalanceObservedAt: null,
      _plaidManualFallback: true,
      _plaidDetachedReason: "user_keep_manual",
    });
  });

  it("promotes linked loan balances and reports debt-specific fallback changes", async () => {
    const result = materializeManualFallbackForConnections(
      [],
      [],
      ["item_loan"],
      {
        keepLinkMetadata: true,
        nonCardDebts: [
          {
            id: "debt_1",
            name: "SoFi Personal Loan",
            balance: null,
            apr: 9.5,
            minPayment: 120,
            _plaidConnectionId: "item_loan",
            _plaidAccountId: "acct_loan",
            _plaidBalance: 7400,
          },
        ],
      }
    );

    expect(result).toMatchObject({
      cardsChanged: false,
      bankAccountsChanged: false,
      nonCardDebtsChanged: true,
      changed: true,
    });
    expect(result.updatedNonCardDebts[0]).toMatchObject({
      balance: 7400,
      _plaidBalance: null,
      _plaidManualFallback: true,
      _plaidConnectionId: "item_loan",
      _plaidAccountId: "acct_loan",
    });
    await vi.waitFor(() => {
      expect(trackPlaidTelemetry).toHaveBeenCalledWith("manual_fallback_used", expect.objectContaining({
        reason: "plaid_unavailable",
        recordType: "debt",
        count: 1,
      }));
    });
  });

  it("does not let manual fallback telemetry failure affect fallback behavior", async () => {
    trackPlaidTelemetry.mockRejectedValueOnce(new Error("telemetry unavailable"));

    const { updatedCards, changed } = materializeManualFallbackForConnections(
      [
        {
          id: "card_1",
          name: "Freedom",
          balance: null,
          _plaidConnectionId: "item_1",
          _plaidAccountId: "acct_card_1",
          _plaidBalance: 88.5,
        },
      ],
      [],
      ["item_1"],
      { keepLinkMetadata: true }
    );

    expect(changed).toBe(true);
    expect(updatedCards[0]).toMatchObject({
      balance: 88.5,
      _plaidManualFallback: true,
    });
    await vi.waitFor(() => expect(trackPlaidTelemetry).toHaveBeenCalledWith(
      "manual_fallback_used",
      expect.any(Object)
    ));
  });

  it("repairs restored fallback rows when their stored Plaid connection is healthy", () => {
    const connection = {
      id: "item_healthy",
      institutionName: "Capital One",
      lastSync: "2026-05-08T12:00:00.000Z",
      accounts: [
        {
          plaidAccountId: "acct_card",
          type: "credit",
          balance: { current: 123.45, available: 876.55, limit: 1000 },
        },
        {
          plaidAccountId: "acct_bank",
          type: "depository",
          balance: { current: 450.12, available: 430.12 },
        },
      ],
    };
    const cards = [
      {
        id: "card_1",
        institution: "Capital One",
        name: "User-renamed Venture",
        notes: "Do not overwrite",
        _plaidManualFallback: true,
        _plaidConnectionId: "item_healthy",
        _plaidAccountId: "acct_card",
        balance: 999,
      },
    ];
    const bankAccounts = [
      {
        id: "bank_1",
        bank: "Capital One",
        name: "360 Checking",
        notes: "Payroll account",
        _plaidManualFallback: true,
        _plaidConnectionId: "item_healthy",
        _plaidAccountId: "acct_bank",
        balance: 12,
      },
    ];

    const result = reconcileHealthyPlaidPortfolioLinks([connection], cards, bankAccounts, [], {
      trustedConnectionIds: new Set(["item_healthy"]),
    });

    expect(result.repairedCount).toBe(2);
    expect(result.cardsChanged).toBe(true);
    expect(result.bankAccountsChanged).toBe(true);
    expect(result.connectionsChanged).toBe(true);
    expect(result.updatedCards[0]).toMatchObject({
      name: "User-renamed Venture",
      notes: "Do not overwrite",
      _plaidManualFallback: false,
      _plaidBalance: 123.45,
      _plaidAvailable: 876.55,
      _plaidLimit: 1000,
      _plaidLastSync: "2026-05-08T12:00:00.000Z",
    });
    expect(result.updatedBankAccounts[0]).toMatchObject({
      name: "360 Checking",
      notes: "Payroll account",
      _plaidManualFallback: false,
      _plaidBalance: 450.12,
      _plaidAvailable: 430.12,
      _plaidLastSync: "2026-05-08T12:00:00.000Z",
    });
    expect(result.updatedConnections[0].accounts[0].linkedCardId).toBe("card_1");
    expect(result.updatedConnections[0].accounts[1].linkedBankAccountId).toBe("bank_1");
  });

  it("does not repair restored fallback rows from reconnect-needed connections", () => {
    const connection = {
      id: "item_broken",
      institutionName: "Chase",
      _needsReconnect: true,
      accounts: [{ plaidAccountId: "acct_card", balance: { current: 44 } }],
    };
    const cards = [
      {
        id: "card_1",
        institution: "Chase",
        name: "Freedom",
        _plaidManualFallback: true,
        _plaidConnectionId: "item_broken",
        _plaidAccountId: "acct_card",
      },
    ];

    const result = reconcileHealthyPlaidPortfolioLinks([connection], cards, [], [], {
      trustedConnectionIds: new Set(["item_broken"]),
    });

    expect(result.repairedCount).toBe(0);
    expect(result.cardsChanged).toBe(false);
    expect(result.connectionsChanged).toBe(false);
    expect(result.updatedCards[0]).toBe(cards[0]);
  });

  it("repairs restored fallback rows when the local connection row is only backend-confirmed", () => {
    const connection = {
      id: "item_server",
      institutionName: "American Express",
      lastSync: "2026-05-09T12:00:00.000Z",
      _serverBacked: true,
      accounts: [
        {
          plaidAccountId: "acct_card",
          type: "credit",
          balance: { current: 88.12, available: 911.88, limit: 1000 },
        },
      ],
    };
    const cards = [
      {
        id: "card_1",
        institution: "American Express",
        name: "Blue Cash Everyday",
        _plaidManualFallback: true,
        _plaidConnectionId: "item_server",
        _plaidAccountId: "acct_card",
        balance: 88.12,
      },
    ];

    const result = reconcileHealthyPlaidPortfolioLinks([connection], cards, [], [], {
      trustedConnectionIds: new Set(["different_local_connection"]),
    });

    expect(result.repairedCount).toBe(1);
    expect(result.updatedCards[0]).toMatchObject({
      _plaidManualFallback: false,
      _plaidConnectionId: "item_server",
      _plaidBalance: 88.12,
      _plaidAvailable: 911.88,
      _plaidLimit: 1000,
    });
  });

  it("repairs restored fallback rows through a previous connection id alias", () => {
    const connection = {
      id: "item_server_new",
      institutionName: "Chase",
      lastSync: "2026-05-09T12:00:00.000Z",
      _serverBacked: true,
      _previousPlaidConnectionIds: ["item_local_old"],
      accounts: [
        {
          plaidAccountId: "acct_card",
          type: "credit",
          balance: { current: 12.34, available: 987.66, limit: 1000 },
        },
      ],
    };
    const cards = [
      {
        id: "card_1",
        institution: "Chase",
        name: "Freedom",
        _plaidManualFallback: true,
        _plaidConnectionId: "item_local_old",
        _plaidAccountId: "acct_card",
        balance: 12.34,
      },
    ];

    const result = reconcileHealthyPlaidPortfolioLinks([connection], cards, [], [], {
      trustedConnectionIds: new Set(["item_local_old"]),
    });

    expect(result.repairedCount).toBe(1);
    expect(result.updatedCards[0]).toMatchObject({
      _plaidManualFallback: false,
      _plaidConnectionId: "item_server_new",
      _plaidBalance: 12.34,
      _plaidAvailable: 987.66,
      _plaidLimit: 1000,
    });
    expect(result.updatedConnections[0].accounts[0].linkedCardId).toBe("card_1");
  });

  it("can disconnect a connection while keeping linked cards and banks as manual records", () => {
    const connection = {
      id: "item_amex",
      accounts: [
        { plaidAccountId: "acct_card_1" },
        { plaidAccountId: "acct_bank_1" },
        { plaidAccountId: "acct_inv_1" },
      ],
    };

    const result = disconnectConnectionPortfolioRecords(
      connection,
      [
        {
          id: "card_1",
          institution: "American Express",
          name: "Blue Cash Everyday",
          balance: null,
          limit: 10000,
          _plaidConnectionId: "item_amex",
          _plaidAccountId: "acct_card_1",
          _plaidBalance: 3720.27,
          _plaidAvailable: 6279.73,
          _plaidLimit: 10000,
        },
      ],
      [
        {
          id: "bank_1",
          bank: "American Express",
          accountType: "checking",
          name: "Rewards Checking",
          balance: null,
          _plaidAccountId: "acct_bank_1",
          _plaidBalance: 1250,
          _plaidAvailable: 1200,
        },
      ],
      [
        {
          id: "inv_1",
          institution: "American Express",
          name: "Brokerage",
          bucket: "brokerage",
          _plaidBalance: 2500,
          _plaidAccountId: "acct_inv_1",
          _plaidConnectionId: "item_amex",
        },
      ],
      { removeLinkedRecords: false }
    );

    expect(result.updatedCards).toHaveLength(1);
    expect(result.updatedCards[0]).toMatchObject({
      balance: 3720.27,
      limit: 10000,
      _plaidManualFallback: true,
    });
    expect(result.updatedCards[0]._plaidConnectionId).toBeUndefined();
    expect(result.updatedCards[0]._plaidAccountId).toBeUndefined();

    expect(result.updatedBankAccounts).toHaveLength(1);
    expect(result.updatedBankAccounts[0]).toMatchObject({
      balance: 1200,
      _plaidManualFallback: true,
    });
    expect(result.updatedBankAccounts[0]._plaidConnectionId).toBeUndefined();
    expect(result.updatedBankAccounts[0]._plaidAccountId).toBeUndefined();

    expect(result.updatedPlaidInvestments).toHaveLength(0);
  });

  it("can fully remove linked records when disconnecting a connection", () => {
    const connection = {
      id: "item_amex",
      accounts: [{ plaidAccountId: "acct_card_1" }, { plaidAccountId: "acct_bank_1" }],
    };

    const result = disconnectConnectionPortfolioRecords(
      connection,
      [
        {
          id: "card_1",
          institution: "American Express",
          name: "Gold",
          _plaidConnectionId: "item_amex",
          _plaidAccountId: "acct_card_1",
        },
        {
          id: "card_2",
          institution: "Chase",
          name: "Freedom",
        },
      ],
      [
        {
          id: "bank_1",
          bank: "American Express",
          accountType: "checking",
          name: "Checking",
          _plaidAccountId: "acct_bank_1",
        },
      ],
      [],
      { removeLinkedRecords: true }
    );

    expect(result.updatedCards).toEqual([
      expect.objectContaining({
        id: "card_2",
        name: "Freedom",
      }),
    ]);
    expect(result.updatedBankAccounts).toEqual([]);
    expect(result.removedCards).toBe(1);
    expect(result.removedBankAccounts).toBe(1);
  });

  it("purges records for disconnected Plaid item IDs instead of preserving them as manual cards", () => {
    const result = removeDisconnectedPlaidPortfolioRecords(
      [
        {
          id: "plaid_card_1",
          institution: "American Express",
          name: "Gold",
          _plaidConnectionId: "item_amex",
          _plaidAccountId: "acct_card_1",
        },
        {
          id: "manual_card_1",
          institution: "Chase",
          name: "Freedom",
        },
      ],
      [
        {
          id: "plaid_bank_1",
          bank: "Capital One",
          name: "Checking",
          _plaidConnectionId: "item_capital_one",
          _plaidAccountId: "acct_bank_1",
        },
      ],
      [
        {
          id: "plaid_inv_1",
          institution: "Fidelity",
          name: "Brokerage",
          _plaidConnectionId: "item_amex",
        },
      ],
      ["item_amex", "item_capital_one"]
    );

    expect(result.updatedCards).toEqual([
      expect.objectContaining({ id: "manual_card_1" }),
    ]);
    expect(result.updatedBankAccounts).toEqual([]);
    expect(result.updatedPlaidInvestments).toEqual([]);
    expect(result.removedCards).toBe(1);
    expect(result.removedBankAccounts).toBe(1);
    expect(result.removedPlaidInvestments).toBe(1);
  });

  it("cleans up legacy detached Plaid fallback cards after a remove-accounts disconnect", () => {
    const result = removeDisconnectedPlaidPortfolioRecords(
      [
        {
          id: "plaid_card_1",
          institution: "American Express",
          name: "Gold",
          _plaidManualFallback: true,
        },
        {
          id: "manual_card_1",
          institution: "Chase",
          name: "Freedom",
          _plaidManualFallback: true,
        },
      ],
      [],
      [],
      ["item_amex"],
      { removeDetachedManualFallbacks: true }
    );

    expect(result.updatedCards).toEqual([
      expect.objectContaining({ id: "manual_card_1" }),
    ]);
    expect(result.removedCards).toBe(1);
  });
});

describe("Plaid loan import (Phase 1)", () => {
  const loanConnection = (overrides = {}) => ({
    id: "item_loans",
    institutionName: "Sallie Mae",
    accounts: [
      {
        plaidAccountId: "acct_student",
        name: "Smart Option Student Loan",
        officialName: "Smart Option Student Loan",
        type: "loan",
        subtype: "student",
        mask: "5566",
        linkedCardId: null,
        linkedBankAccountId: null,
        balance: { current: 18400 },
      },
      {
        plaidAccountId: "acct_auto",
        name: "Auto Loan",
        officialName: "Auto Loan",
        type: "loan",
        subtype: "auto",
        mask: "7788",
        linkedCardId: null,
        linkedBankAccountId: null,
        balance: { current: 9200 },
      },
    ],
    ...overrides,
  });

  // The audit (decisionRules.classifyDebtKind) matches the NAME string, so an imported student
  // loan must carry "student loan" in its name for guardrails to fire.
  const STUDENT_LOAN_NAME_RE = /\b(federal|student loan|student)\b/;

  it("imports loan accounts as tracked nonCardDebts with balance and audit-legible names", () => {
    const { newNonCardDebts, matched, unmatched } = autoMatchAccounts(
      loanConnection(),
      [],
      [],
      null,
      [],
      { nonCardDebts: [] }
    );

    expect(newNonCardDebts).toHaveLength(2);
    const student = newNonCardDebts.find((d) => d._plaidAccountId === "acct_student");
    expect(student).toMatchObject({
      balance: 18400,
      _plaidConnectionId: "item_loans",
      type: "student-loan",
    });
    // Name keeps "Student Loan" so decisionRules classifies it as a student loan.
    expect(STUDENT_LOAN_NAME_RE.test(student.name.toLowerCase())).toBe(true);
    expect(matched).toHaveLength(2);
    expect(unmatched).toHaveLength(0);
  });

  it("synthesizes a loan-legible name when Plaid's name lacks a loan label", () => {
    const conn = loanConnection({
      institutionName: "Navient",
      accounts: [
        {
          plaidAccountId: "acct_bare",
          name: "Account 5566",
          officialName: "Account 5566",
          type: "loan",
          subtype: "student",
          mask: "5566",
          balance: { current: 5000 },
        },
      ],
    });
    const { newNonCardDebts } = autoMatchAccounts(conn, [], [], null, [], { nonCardDebts: [] });
    expect(newNonCardDebts[0].name.toLowerCase()).toContain("student loan");
  });

  it("synthesizes personal-loan names and types when Plaid only provides a generic account label", () => {
    const conn = loanConnection({
      institutionName: "SoFi",
      accounts: [
        {
          plaidAccountId: "acct_personal",
          name: "Account 9012",
          officialName: "Account 9012",
          type: "loan",
          subtype: "personal",
          mask: "9012",
          balance: { current: 7400 },
        },
      ],
    });
    const { newNonCardDebts } = autoMatchAccounts(conn, [], [], null, [], { nonCardDebts: [] });
    expect(newNonCardDebts[0]).toMatchObject({
      type: "personal-loan",
      name: "Account 9012 Personal Loan",
    });
  });

  it("surfaces a duplicate candidate instead of double-counting a matching manual loan", () => {
    const manualDebts = [
      { id: "manual_student", name: "Sallie Mae Student Loan", balance: 18450, apr: 5.4, minPayment: 210 },
    ];
    const { newNonCardDebts, duplicateCandidates } = autoMatchAccounts(
      loanConnection({ accounts: [loanConnection().accounts[0]] }),
      [],
      [],
      null,
      [],
      { nonCardDebts: manualDebts, allowLikelyDuplicates: true }
    );
    expect(duplicateCandidates).toHaveLength(1);
    expect(duplicateCandidates[0]).toMatchObject({ kind: "debt", existingIds: ["manual_student"] });
    // Still imports (user resolves), but the candidate flags the overlap.
    expect(newNonCardDebts).toHaveLength(1);
  });

  it("ensureConnectionAccountsPresent returns merged debts and an import count", () => {
    const hydrated = ensureConnectionAccountsPresent(
      loanConnection(),
      [],
      [],
      null,
      [],
      { nonCardDebts: [] }
    );
    expect(hydrated.importedNonCardDebts).toBe(2);
    expect(hydrated.updatedNonCardDebts).toHaveLength(2);
    expect(hydrated.changed).toBe(true);
  });

  it("syncs a linked loan's balance via applyBalanceSync (Plaid-wins on balance)", () => {
    const debts = [
      { id: "plaid_acct_student", name: "Smart Option Student Loan", balance: 18400, apr: 0, minPayment: 0, _plaidAccountId: "acct_student", _plaidConnectionId: "item_loans" },
    ];
    const refreshed = {
      id: "item_loans",
      institutionName: "Sallie Mae",
      lastSync: "2026-05-30T00:00:00.000Z",
      accounts: [
        { plaidAccountId: "acct_student", type: "loan", subtype: "student", linkedDebtId: "plaid_acct_student", balance: { current: 17950 } },
      ],
    };
    const { updatedNonCardDebts } = applyBalanceSync(refreshed, [], [], [], debts);
    expect(updatedNonCardDebts[0].balance).toBe(17950);
    expect(updatedNonCardDebts[0]._plaidBalance).toBe(17950);
  });

  it("removes a disconnected loan from nonCardDebts (no orphaned debt)", () => {
    const debts = [
      { id: "plaid_acct_student", name: "Student Loan", balance: 18400, apr: 0, minPayment: 0, _plaidAccountId: "acct_student", _plaidConnectionId: "item_loans" },
      { id: "manual_personal", name: "Personal Loan", balance: 2000, apr: 9, minPayment: 75 },
    ];
    const result = removeDisconnectedPlaidPortfolioRecords([], [], [], ["item_loans"], { nonCardDebts: debts });
    expect(result.nonCardDebtsChanged).toBe(true);
    expect(result.removedNonCardDebts).toBe(1);
    expect(result.updatedNonCardDebts).toEqual([
      expect.objectContaining({ id: "manual_personal" }),
    ]);
  });

  it("keep-manual disconnect converts a linked loan to a manual debt", () => {
    const debts = [
      { id: "plaid_acct_student", name: "Student Loan", balance: 18400, apr: 0, minPayment: 0, _plaidBalance: 18400, _plaidAccountId: "acct_student", _plaidConnectionId: "item_loans" },
    ];
    const result = disconnectConnectionPortfolioRecords(
      { id: "item_loans", accounts: [{ plaidAccountId: "acct_student" }] },
      [],
      [],
      [],
      { removeLinkedRecords: false, nonCardDebts: debts }
    );
    expect(result.nonCardDebtsChanged).toBe(true);
    expect(result.updatedNonCardDebts[0]).toMatchObject({
      balance: 18400,
      _plaidManualFallback: true,
      _plaidDetachedReason: "user_keep_manual",
    });
    expect(result.updatedNonCardDebts[0]._plaidConnectionId).toBeUndefined();
  });
});

describe("Plaid loan terms (Phase 2 — applyBalanceSync)", () => {
  const linkedDebt = (overrides = {}) => ({
    id: "plaid_acct_loan",
    name: "Student Loan",
    balance: 18400,
    apr: 0,
    minPayment: 0,
    _plaidAccountId: "acct_loan",
    _plaidConnectionId: "item_loans",
    ...overrides,
  });

  it("maps student-loan APR / minimum / due day onto the linked debt (Plaid-wins)", () => {
    const refreshed = {
      id: "item_loans",
      lastSync: "2026-05-30T00:00:00.000Z",
      accounts: [
        {
          plaidAccountId: "acct_loan",
          type: "loan",
          subtype: "student",
          linkedDebtId: "plaid_acct_loan",
          balance: { current: 17950 },
          liability: { kind: "student", apr: 5.4, minimumPayment: 210, nextPaymentDueDate: "2026-06-18T00:00:00Z" },
        },
      ],
    };
    const { updatedNonCardDebts } = applyBalanceSync(refreshed, [], [], [], [linkedDebt()]);
    expect(updatedNonCardDebts[0]).toMatchObject({
      balance: 17950,
      apr: 5.4,
      minPayment: 210,
      dueDay: 18,
    });
    expect(updatedNonCardDebts[0]._plaidLiability?.kind).toBe("student");
  });

  it("maps mortgage rate / monthly payment onto the linked debt", () => {
    const refreshed = {
      id: "item_loans",
      lastSync: "2026-05-30T00:00:00.000Z",
      accounts: [
        {
          plaidAccountId: "acct_loan",
          type: "loan",
          subtype: "mortgage",
          linkedDebtId: "plaid_acct_loan",
          balance: { current: 312000 },
          liability: { kind: "mortgage", apr: 6.125, minimumPayment: 2150, nextPaymentDueDate: "2026-06-01T00:00:00Z" },
        },
      ],
    };
    const { updatedNonCardDebts } = applyBalanceSync(refreshed, [], [], [], [linkedDebt({ name: "Mortgage" })]);
    expect(updatedNonCardDebts[0]).toMatchObject({ balance: 312000, apr: 6.125, minPayment: 2150, dueDay: 1 });
  });

  it("does NOT inject terms for a personal/auto loan with no liability object (no regression)", () => {
    const refreshed = {
      id: "item_loans",
      lastSync: "2026-05-30T00:00:00.000Z",
      accounts: [
        {
          plaidAccountId: "acct_loan",
          type: "loan",
          subtype: "other",
          linkedDebtId: "plaid_acct_loan",
          balance: { current: 4200 },
          // no liability object — personal/auto loans aren't in student/mortgage arrays
        },
      ],
    };
    const manual = linkedDebt({ name: "Personal Loan", apr: 9.5, minPayment: 120 });
    const { updatedNonCardDebts } = applyBalanceSync(refreshed, [], [], [], [manual]);
    // Balance still syncs, but manual apr/minPayment are preserved (not zeroed).
    expect(updatedNonCardDebts[0]).toMatchObject({ balance: 4200, apr: 9.5, minPayment: 120 });
    expect(updatedNonCardDebts[0]._plaidLiability).toBeUndefined();
  });

  it("tolerates null liability fields without writing garbage", () => {
    const refreshed = {
      id: "item_loans",
      lastSync: "2026-05-30T00:00:00.000Z",
      accounts: [
        {
          plaidAccountId: "acct_loan",
          type: "loan",
          subtype: "student",
          linkedDebtId: "plaid_acct_loan",
          balance: { current: 9000 },
          liability: { kind: "student", apr: null, minimumPayment: null, nextPaymentDueDate: null },
        },
      ],
    };
    const manual = linkedDebt({ apr: 6.8, minPayment: 95 });
    const { updatedNonCardDebts } = applyBalanceSync(refreshed, [], [], [], [manual]);
    // Null fields → keep existing values, only balance updates.
    expect(updatedNonCardDebts[0]).toMatchObject({ balance: 9000, apr: 6.8, minPayment: 95 });
  });
});
