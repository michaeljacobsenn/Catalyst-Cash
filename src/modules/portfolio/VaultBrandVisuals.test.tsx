/* @vitest-environment jsdom */

import React from "react";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { BankAccount, Card, CatalystCashConfig, PlaidInvestmentAccount } from "../../types/index.js";

const mockState = vi.hoisted(() => ({
  portfolio: {
    bankAccounts: [] as BankAccount[],
    cards: [] as Card[],
    cardCatalog: [] as unknown[],
    marketPrices: {},
    setBankAccounts: vi.fn(),
    setCards: vi.fn(),
    setMarketPrices: vi.fn(),
  },
  settings: {
    financialConfig: {} as CatalystCashConfig,
    setFinancialConfig: vi.fn(),
  },
}));

vi.mock("../contexts/PortfolioContext.js", () => ({
  usePortfolio: () => mockState.portfolio,
}));

vi.mock("../contexts/SettingsContext.js", () => ({
  useSettings: () => mockState.settings,
  useOptionalSettings: () => mockState.settings,
}));

vi.mock("../plaid/accountLifecycle.js", () => ({
  detachStoredPlaidAccount: vi.fn(async () => true),
}));

vi.mock("../plaid/investments.js", () => ({
  fetchInvestmentHoldings: vi.fn(async () => []),
  mergeInvestmentHoldingsIntoPlaidInvestments: vi.fn((accounts: PlaidInvestmentAccount[]) => accounts),
}));

vi.mock("../plaid/connectionState.js", () => ({
  getConnections: vi.fn(() => new Promise(() => {})),
}));

vi.mock("../marketData.js", () => ({
  fetchMarketPrices: vi.fn(async () => ({})),
  getManualMarketRefreshStatus: vi.fn(() => new Promise(() => {})),
}));

import BankAccountsSection from "./BankAccountsSection";
import CreditCardsSection from "./CreditCardsSection";
import InvestmentsSection from "./InvestmentsSection";

globalThis.IS_REACT_ACT_ENVIRONMENT = true;
globalThis.ResizeObserver = class ResizeObserver {
  observe() {}
  unobserve() {}
  disconnect() {}
};

let root: Root | null = null;
let container: HTMLDivElement | null = null;

beforeEach(() => {
  mockState.portfolio.bankAccounts = [];
  mockState.portfolio.cards = [];
  mockState.portfolio.cardCatalog = [];
  mockState.portfolio.marketPrices = {};
  mockState.portfolio.setBankAccounts = vi.fn();
  mockState.portfolio.setCards = vi.fn();
  mockState.portfolio.setMarketPrices = vi.fn();
  mockState.settings.financialConfig = {
    holdings: { roth: [], k401: [], brokerage: [], crypto: [], hsa: [] },
    plaidInvestments: [],
    trackBrokerage: true,
    trackHSA: true,
    currencyCode: "USD",
  } as unknown as CatalystCashConfig;
  mockState.settings.setFinancialConfig = vi.fn();
});

afterEach(() => {
  if (root) {
    act(() => {
      root?.unmount();
    });
  }
  root = null;
  container?.remove();
  container = null;
  document.body.innerHTML = "";
  vi.clearAllMocks();
});

function render(element: React.ReactNode) {
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => {
    root?.render(element);
  });
}

function renderBankAccounts() {
  render(<BankAccountsSection collapsedSections={{ bankAccounts: false }} setCollapsedSections={vi.fn()} />);
}

function renderCreditCards() {
  render(<CreditCardsSection collapsedSections={{ creditCards: false }} setCollapsedSections={vi.fn()} />);
}

function renderInvestments() {
  render(<InvestmentsSection collapsedSections={{ investments: false }} setCollapsedSections={vi.fn()} />);
}

describe("Vault brand visuals", () => {
  it("renders savings rows with institution BrandMark instead of the savings bucket icon", () => {
    mockState.portfolio.bankAccounts = [
      { id: "sav-1", bank: "Ally", accountType: "savings", name: "Emergency Fund", balance: 12000 },
    ];

    renderBankAccounts();

    expect(container?.querySelector("[data-brand-kind='institution'][data-brand-identifier='ally']")).toBeTruthy();
    expect(container?.querySelector("[data-brand-source='savings-bucket']")).toBeNull();
  });

  it("renders savings and checking accounts from the same institution with the same mark path", () => {
    mockState.portfolio.bankAccounts = [
      { id: "chk-1", bank: "Capital One", accountType: "checking", name: "360 Checking", balance: 2400 },
      { id: "sav-1", bank: "Capital One", accountType: "savings", name: "360 Performance Savings", balance: 18000 },
    ];

    renderBankAccounts();

    expect(container?.querySelectorAll("[data-brand-kind='institution'][data-brand-identifier='capitalone']")).toHaveLength(2);
  });

  it("keeps linked-bank sync metadata inline under the account name", () => {
    mockState.portfolio.bankAccounts = [
      {
        id: "chk-1",
        bank: "Capital One",
        accountType: "checking",
        name: "depository Account 8744",
        balance: 665.92,
        _plaidAccountId: "plaid-checking-1",
        _plaidBalance: 665.92,
        _plaidLastSync: "2026-06-19T10:00:00.000Z",
      },
    ];

    renderBankAccounts();

    const titleMeta = container?.querySelector("[data-bank-account-title-meta='true']");
    expect(titleMeta?.textContent).toContain("Checking");
    expect(titleMeta?.textContent).toContain("Sync 06/19");
    expect(titleMeta?.textContent).not.toContain("Linked balance");
    expect((titleMeta as HTMLElement | null)?.style.whiteSpace).toBe("nowrap");
    expect((titleMeta as HTMLElement | null)?.style.flexWrap).toBe("nowrap");
    const editButton = container?.querySelector<HTMLButtonElement>("button.hover-btn");
    expect(editButton?.getAttribute("aria-label")).toBe("Edit depository Account 8744");
    expect([editButton?.style.width, editButton?.style.minHeight, editButton?.style.maxHeight]).toEqual(["44px", "44px", "44px"]);
    expect(container?.querySelector("[data-financial-row-grid='true']")?.children).toHaveLength(2);
  });

  it("renders credit card issuer groups with one issuer BrandMark", () => {
    mockState.portfolio.cards = [
      { id: "card-1", institution: "Capital One", issuer: "Capital One", name: "SavorOne", balance: 120, limit: 5000, last4: "1184" },
      { id: "card-2", institution: "Capital One", issuer: "Capital One", name: "Venture", balance: 50, limit: 8000, last4: "8812" },
    ];

    renderCreditCards();

    expect(container?.querySelectorAll("[data-brand-kind='issuer'][data-brand-identifier='capitalone']")).toHaveLength(1);
    expect(container?.querySelector("[data-card-brand-visual='true']")).toBeNull();
  });

  it("shows a product-only card name under the separate issuer while preserving card art", () => {
    mockState.portfolio.cards = [
      {
        id: "chase-preferred",
        institution: "Chase",
        issuer: "Chase",
        name: "Chase Sapphire Preferred",
        balance: 0,
        limit: 20000,
      },
    ];

    renderCreditCards();

    const titleCopy = container?.querySelector("[data-card-title-copy='true']");
    expect(titleCopy?.textContent).toBe("Sapphire Preferred");
    expect(titleCopy?.textContent).not.toContain("Chase");
    expect(container?.querySelector("[data-brand-kind='issuer'][data-brand-identifier='chase']")).toBeTruthy();
    expect(container?.querySelector("[data-card-art-image='true']")).toBeTruthy();
    expect(container?.querySelector("button[aria-label='Edit Sapphire Preferred']")).toBeTruthy();
  });

  it("coordinates Vault group rails with supported institution colors", () => {
    mockState.portfolio.cards = [
      { id: "card-1", institution: "Fidelity Investments", issuer: "Fidelity Investments", name: "Fidelity Rewards Visa", balance: 0, limit: 9000 },
    ];

    renderCreditCards();

    const group = Array.from(container?.querySelectorAll("button") || [])
      .find((button) => button.textContent?.includes("Fidelity Investments"))
      ?.parentElement;
    expect(group?.style.borderLeftColor).toBe("rgba(54, 135, 39, 0.55)");
  });

  it("renders linked credit card metadata inline under the card name", () => {
    mockState.portfolio.cards = [
      {
        id: "card-1",
        institution: "Capital One",
        issuer: "Capital One",
        name: "SavorOne",
        balance: 120,
        limit: 5000,
        last4: "1184",
        _plaidAccountId: "plaid-card-1",
        _plaidBalance: 120,
        _plaidLastSync: "2026-06-19T10:00:00.000Z",
      },
    ];

    renderCreditCards();

    const chip = container?.querySelector("[data-card-last4='true']");
    expect(chip?.textContent).toContain("1184");
    const titleMeta = container?.querySelector("[data-card-title-meta='true']") as HTMLElement | null;
    expect(titleMeta?.textContent).toContain("Sync 06/19");
    expect(titleMeta?.textContent).not.toContain("Linked balance");
    expect(titleMeta?.getAttribute("data-card-last4-line")).toBe("true");
    expect(titleMeta?.style.whiteSpace).toBe("nowrap");
    expect(titleMeta?.style.flexWrap).toBe("nowrap");
    const editButton = container?.querySelector<HTMLButtonElement>("button[aria-label^='Edit']");
    expect([editButton?.style.width, editButton?.style.minHeight, editButton?.style.maxHeight]).toEqual(["28px", "28px", "28px"]);
    expect(chip?.closest("[data-card-title-stack='true']")).toBeTruthy();
    expect(container?.querySelector("[data-card-brand-visual='true'] [data-card-last4='true']")).toBeNull();
  });

  it("uses compact value rails for credit card rows without utilization meters", () => {
    mockState.portfolio.cards = [
      { id: "card-1", institution: "Capital One", issuer: "Capital One", name: "Quicksilver Cash Rewards", balance: 0, last4: "2742" },
      { id: "card-2", institution: "Chase", issuer: "Chase", name: "Amazon Visa", balance: 83.93, limit: 1000, last4: "9578" },
    ];

    renderCreditCards();

    expect(container?.querySelector("[data-card-value-rail='compact']")).toBeTruthy();
    expect(container?.querySelector("[data-card-value-rail='metered']")).toBeTruthy();
  });

  it("keeps credit card issuer visuals when no last-four is available", () => {
    mockState.portfolio.cards = [
      { id: "card-1", institution: "Chase", issuer: "Chase", name: "Freedom", balance: 0, limit: 7000 },
    ];

    renderCreditCards();

    expect(container?.querySelector("[data-brand-kind='issuer'][data-brand-identifier='chase']")).toBeTruthy();
    expect(container?.querySelector("[data-card-last4='true']")).toBeNull();
  });

  it("derives the credit card metadata chip from mask when explicit last-four is absent", () => {
    mockState.portfolio.cards = [
      { id: "card-1", institution: "Chase", issuer: "Chase", name: "Freedom", balance: 0, limit: 7000, mask: "•••• 4211" },
    ];

    renderCreditCards();

    const chip = container?.querySelector("[data-card-last4='true']");
    expect(chip?.textContent).toContain("4211");
    expect(container?.querySelector("[data-card-brand-visual='true'] [data-card-last4='true']")).toBeNull();
  });

  it("preserves an untouched legacy fee as non-guidance provenance", async () => {
    mockState.portfolio.cards = [{
      id: "legacy-fee",
      institution: "Chase",
      issuer: "Chase",
      name: "Chase Sapphire Preferred",
      balance: 0,
      limit: 5000,
      annualFee: 550,
    }];

    renderCreditCards();
    const issuerButton = Array.from(container?.querySelectorAll("button") || [])
      .find((button) => button.textContent?.includes("Chase"));
    await act(async () => issuerButton?.dispatchEvent(new MouseEvent("click", { bubbles: true })));
    const editButton = container?.querySelector<HTMLButtonElement>("button[aria-label^='Edit']");
    await act(async () => editButton?.dispatchEvent(new MouseEvent("click", { bubbles: true })));
    const saveButton = Array.from(document.body.querySelectorAll("button"))
      .find((button) => button.textContent?.includes("Save"));
    await act(async () => saveButton?.dispatchEvent(new MouseEvent("click", { bubbles: true })));

    const nextCards = mockState.portfolio.setCards.mock.calls.at(-1)?.[0] as Card[];
    expect(nextCards?.[0]).toMatchObject({
      annualFee: 550,
      annualFeeSource: "legacy_unknown",
      annualFeeCurrencyCode: null,
      annualFeeRecordBinding: null,
    });
  });

  it("stamps a touched fee with the active user currency", async () => {
    mockState.settings.financialConfig = {
      ...mockState.settings.financialConfig,
      currencyCode: "CHF",
    } as CatalystCashConfig;
    mockState.portfolio.cards = [{
      id: "edited-fee",
      institution: "Chase",
      issuer: "Chase",
      name: "Chase Sapphire Preferred",
      balance: 0,
      limit: 5000,
      annualFee: 550,
    }];

    renderCreditCards();
    const issuerButton = Array.from(container?.querySelectorAll("button") || [])
      .find((button) => button.textContent?.includes("Chase"));
    await act(async () => issuerButton?.dispatchEvent(new MouseEvent("click", { bubbles: true })));
    const editButton = container?.querySelector<HTMLButtonElement>("button[aria-label^='Edit']");
    await act(async () => editButton?.dispatchEvent(new MouseEvent("click", { bubbles: true })));
    const nextButton = Array.from(document.body.querySelectorAll("button"))
      .find((button) => button.textContent?.trim() === "Next");
    await act(async () => nextButton?.dispatchEvent(new MouseEvent("click", { bubbles: true })));
    const feeInput = document.body.querySelector<HTMLInputElement>("input[aria-label='Annual fee']");
    const valueSetter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
    await act(async () => {
      valueSetter?.call(feeInput, "95");
      feeInput?.dispatchEvent(new Event("input", { bubbles: true }));
    });
    const saveButton = Array.from(document.body.querySelectorAll("button"))
      .find((button) => button.textContent?.includes("Save"));
    await act(async () => saveButton?.dispatchEvent(new MouseEvent("click", { bubbles: true })));

    const nextCards = mockState.portfolio.setCards.mock.calls.at(-1)?.[0] as Card[];
    expect(nextCards?.[0]).toMatchObject({
      annualFee: 95,
      annualFeeSource: "user_confirmed",
      annualFeeCurrencyCode: "CHF",
      annualFeeRecordBinding: null,
    });
  });

  it("saves linked credit cards as cancelled manual records from the edit form", async () => {
    mockState.portfolio.cards = [
      {
        id: "card-1",
        institution: "Chase",
        issuer: "Chase",
        name: "Freedom",
        balance: 12,
        limit: 7000,
        mask: "4211",
        _plaidAccountId: "acct-card-1",
        _plaidConnectionId: "conn-1",
        _plaidBalance: 12,
        _plaidAvailable: 6988,
        _plaidLimit: 7000,
      },
    ];

    renderCreditCards();

    const issuerButton = Array.from(container?.querySelectorAll("button") || [])
      .find((button) => button.textContent?.includes("Chase"));
    expect(issuerButton).toBeTruthy();
    await act(async () => {
      issuerButton?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });

    const editButton = container?.querySelector<HTMLButtonElement>("button[aria-label^='Edit']");
    expect(editButton).toBeTruthy();
    await act(async () => {
      editButton?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });

    const cancelledCheckbox = document.body.querySelector("input[aria-label='Mark card as cancelled']") as HTMLInputElement | null;
    expect(cancelledCheckbox).toBeTruthy();
    expect(document.body.textContent).toContain("Stops Plaid from re-importing this account.");
    await act(async () => {
      cancelledCheckbox?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });

    const saveButton = Array.from(document.body.querySelectorAll("button")).find((button) => button.textContent?.includes("Save"));
    expect(saveButton).toBeTruthy();
    await act(async () => {
      saveButton?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
      await Promise.resolve();
    });

    const nextCards = mockState.portfolio.setCards.mock.calls.at(-1)?.[0] as typeof mockState.portfolio.cards;
    expect(nextCards?.[0]).toMatchObject({
      id: "card-1",
      isCancelled: true,
      _plaidManualFallback: true,
      _plaidDetachedReason: "card_cancelled",
    });
    expect("_plaidAccountId" in (nextCards?.[0] || {})).toBe(false);
    expect("_plaidConnectionId" in (nextCards?.[0] || {})).toBe(false);
  });

  it("renders Plaid brokerage rows with institution BrandMark", () => {
    mockState.settings.financialConfig = {
      holdings: { roth: [], k401: [], brokerage: [], crypto: [], hsa: [] },
      plaidInvestments: [
        { id: "inv-1", institution: "Fidelity", name: "Brokerage", bucket: "brokerage", _plaidBalance: 54000, _plaidAccountId: "acct-1", _plaidConnectionId: "conn-1" },
      ],
      trackBrokerage: true,
      trackHSA: true,
    } as unknown as CatalystCashConfig;

    renderInvestments();

    expect(container?.querySelector("[data-brand-kind='institution'][data-brand-identifier='fidelity']")).toBeTruthy();
  });

  it("renders Plaid HSA rows with institution BrandMark", () => {
    mockState.settings.financialConfig = {
      holdings: { roth: [], k401: [], brokerage: [], crypto: [], hsa: [] },
      plaidInvestments: [
        { id: "hsa-1", institution: "HealthEquity", name: "HSA", bucket: "hsa", _plaidBalance: 3200, _plaidAccountId: "acct-1", _plaidConnectionId: "conn-1" },
      ],
      trackBrokerage: true,
      trackHSA: true,
    } as unknown as CatalystCashConfig;

    renderInvestments();

    expect(container?.querySelector("[data-brand-kind='institution'][data-brand-identifier='healthequity']")).toBeTruthy();
  });

  it("keeps Plaid investment rows compact with flat position controls", () => {
    mockState.settings.financialConfig = {
      holdings: { roth: [], k401: [], brokerage: [], crypto: [], hsa: [] },
      plaidInvestments: [
        {
          id: "vanguard-roth",
          institution: "Vanguard",
          name: "Roth IRA",
          bucket: "roth",
          _plaidBalance: 49200,
          _plaidAccountId: "acct-roth",
          _plaidConnectionId: "conn-vanguard",
          _plaidHoldingsLastSync: "2026-06-03",
          holdings: [
            { id: "vfix", accountId: "acct-roth", securityId: "sec-vfix", symbol: "VFIX", name: "Vanguard Target Retirement 2050 Fund", quantity: 10, price: 20, value: 200 },
          ],
        },
      ],
      trackBrokerage: true,
      trackHSA: true,
    } as unknown as CatalystCashConfig;

    renderInvestments();

    const row = container?.querySelector("[data-plaid-investment-account-row='true']") as HTMLElement | null;
    const identity = container?.querySelector("[data-plaid-investment-account-identity='true']") as HTMLElement | null;
    expect(row).toBeTruthy();
    expect(row?.style.gridTemplateColumns).toContain("minmax(0, 1fr) auto");
    expect(identity?.style.gridTemplateColumns).toContain("30px minmax(0, 1fr)");
    expect(identity?.textContent).toContain("Vanguard");
    expect(identity?.textContent).toContain("Roth IRA");

    const detailsButton = container?.querySelector("[data-plaid-investment-details-toggle='true']") as HTMLButtonElement | null;
    expect(detailsButton).toBeTruthy();
    expect(detailsButton?.textContent).toContain("Details");
    expect(container?.textContent).not.toContain("Holdings");
    expect(container?.textContent).not.toContain("Show positions");
    expect(detailsButton?.style.borderRadius).toBe("0px");
    expect(detailsButton?.style.background).toBe("transparent");
    expect(detailsButton?.style.borderBottom).toContain("1px solid");

    act(() => {
      detailsButton?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });

    const panel = container?.querySelector("[data-plaid-investment-holdings-panel='true']") as HTMLElement | null;
    expect(panel).toBeTruthy();
    expect(panel?.style.gridColumn).toBe("1 / -1");
    expect(panel?.style.borderRadius).toBe("0px");
    expect(panel?.style.background).toBe("transparent");
  });

  it("shows the allocation chart when Plaid accounts have holding values without account balances", () => {
    mockState.settings.financialConfig = {
      holdings: { roth: [], k401: [], brokerage: [], crypto: [], hsa: [] },
      plaidInvestments: [
        {
          id: "vanguard-roth",
          institution: "Vanguard",
          name: "Roth IRA",
          bucket: "roth",
          _plaidBalance: 0,
          _plaidAccountId: "acct-roth",
          _plaidConnectionId: "conn-vanguard",
          holdings: [
            { id: "vfix", accountId: "acct-roth", securityId: "sec-vfix", symbol: "VFIX", name: "Target Retirement", quantity: 10, price: 20, value: 200 },
          ],
        },
        {
          id: "vanguard-brokerage",
          institution: "Vanguard",
          name: "Brokerage Account",
          bucket: "brokerage",
          _plaidBalance: 0,
          _plaidAccountId: "acct-brokerage",
          _plaidConnectionId: "conn-vanguard",
          holdings: [
            { id: "vmfxx", accountId: "acct-brokerage", securityId: "sec-vmfxx", symbol: "VMFXX", name: "Money Market", quantity: 50, price: 1, value: 50 },
          ],
        },
      ],
      trackBrokerage: true,
      trackHSA: true,
    } as unknown as CatalystCashConfig;

    renderInvestments();

    expect(container?.querySelector("[data-vault-allocation-chart='investments']")).toBeTruthy();
    expect(container?.textContent).toContain("Allocation");
    expect(container?.textContent).toContain("80%");
  });

  it("renders manual crypto holdings as compact text rows without per-holding asset marks", () => {
    mockState.settings.financialConfig = {
      holdings: { roth: [], k401: [], brokerage: [], crypto: [{ id: "btc-1", symbol: "BTC-USD", shares: 0.25, manualValue: 15000 }], hsa: [] },
      plaidInvestments: [],
      trackBrokerage: true,
      trackHSA: true,
      trackCrypto: true,
    } as unknown as CatalystCashConfig;

    renderInvestments();

    expect(container?.textContent).toContain("BTC");
    expect(container?.querySelector("[data-brand-kind='asset'][data-brand-identifier='btc']")).toBeNull();
  });

  it("keeps manual equity holdings compact without generic security visuals", () => {
    mockState.settings.financialConfig = {
      holdings: { roth: [], k401: [], brokerage: [{ id: "aapl-1", symbol: "AAPL", shares: 5, manualValue: 1000 }], crypto: [], hsa: [] },
      plaidInvestments: [],
      trackBrokerage: true,
      trackHSA: true,
    } as unknown as CatalystCashConfig;

    renderInvestments();

    expect(container?.textContent).toContain("AAPL");
    expect(container?.querySelector("[data-investment-holding-visual='security']")).toBeNull();
    expect(container?.querySelector("[data-brand-kind='asset']")).toBeNull();
  });

  it("renders expanded Plaid crypto holdings with asset BrandMark", () => {
    mockState.settings.financialConfig = {
      holdings: { roth: [], k401: [], brokerage: [], crypto: [], hsa: [] },
      plaidInvestments: [
        {
          id: "coinbase-1",
          institution: "Coinbase",
          name: "Coinbase Crypto",
          bucket: "crypto",
          _plaidBalance: 5200,
          _plaidAccountId: "acct-crypto",
          _plaidConnectionId: "conn-crypto",
          holdings: [
            { id: "btc", accountId: "acct-crypto", securityId: "btc-sec", symbol: "BTC", name: "Bitcoin", quantity: 0.1, price: 68000, value: 6800 },
            { id: "eth", accountId: "acct-crypto", securityId: "eth-sec", symbol: "ETH", name: "Ethereum", quantity: 1.5, price: 3200, value: 4800 },
          ],
        },
      ],
      trackBrokerage: true,
      trackHSA: true,
      trackCrypto: true,
    } as unknown as CatalystCashConfig;

    renderInvestments();

    expect(container?.querySelector("[data-brand-kind='institution'][data-brand-identifier='coinbase']")).toBeTruthy();
    const showButton = container?.querySelector("[data-plaid-investment-details-toggle='true']");
    expect(showButton?.textContent).toContain("Details");
    act(() => {
      showButton?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });

    expect(container?.querySelector("[data-brand-kind='asset'][data-brand-identifier='btc']")).toBeTruthy();
    expect(container?.querySelector("[data-brand-kind='asset'][data-brand-identifier='eth']")).toBeTruthy();
  });

  it("keeps transparent Apple issuer artwork visible on its contrast plate", () => {
    mockState.portfolio.cards = [
      { id: "card-apple", institution: "Apple", issuer: "Apple", name: "Apple Card", balance: 48, limit: 6000, last4: "3310" },
    ];

    renderCreditCards();

    expect(container?.querySelector("[data-brand-kind='issuer'][data-brand-identifier='apple']")).toBeTruthy();
    expect(container?.querySelector("[data-brand-source='backend-brand-asset']")).toBeTruthy();
    expect(container?.querySelector("[data-brand-light-plate='true']")).toBeTruthy();
  });

  it("composes Citi light-plate metadata through issuer card visuals", () => {
    mockState.portfolio.cards = [
      { id: "card-1", institution: "Citi", issuer: "Citi", name: "Custom Cash", balance: 48, limit: 6000, last4: "3310" },
    ];

    renderCreditCards();

    expect(container?.querySelector("[data-brand-kind='issuer'][data-brand-identifier='citi']")).toBeTruthy();
    expect(container?.querySelector("[data-brand-light-plate='true']")).toBeTruthy();
  });
});
