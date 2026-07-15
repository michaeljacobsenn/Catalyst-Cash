/* @vitest-environment jsdom */

import React from "react";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import InputForm from "./InputForm.js";
import { CashAccountSection } from "./inputForm/CashAccountSection.js";
import { DebtBalancesSection } from "./inputForm/DebtBalancesSection.js";
import { PendingChargesSection } from "./inputForm/PendingChargesSection.js";
import { ValidationFeedback } from "./inputForm/FeedbackSections.js";

const mocks = vi.hoisted(() => ({
  auditError: null as string | null,
  setCards: vi.fn(),
  setBankAccounts: vi.fn(),
  privacyMode: false,
}));

vi.mock("../contexts/AuditContext.js", () => ({
  useAudit: () => ({ error: mocks.auditError }),
}));

vi.mock("../contexts/PortfolioContext.js", () => ({
  usePortfolio: () => ({
    setCards: mocks.setCards,
    setBankAccounts: mocks.setBankAccounts,
  }),
}));

vi.mock("../hooks/useResponsiveLayout.js", () => ({
  useResponsiveLayout: () => ({ isNarrowPhone: false, isTablet: false }),
}));

vi.mock("../onlineStatus.js", () => ({
  useOnlineStatus: () => true,
}));

vi.mock("../privacyDisplay.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../privacyDisplay.js")>()),
  usePrivacyMode: () => mocks.privacyMode,
}));

vi.mock("./inputForm/asyncData.js", () => ({
  loadAuditQuota: vi.fn(async (setAuditQuota) => setAuditQuota({ allowed: true, remaining: 3, limit: 3 })),
  loadHoldingValues: vi.fn(async () => undefined),
  loadRecentPlaidTransactions: vi.fn(async () => undefined),
}));

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
let container: HTMLDivElement | null = null;

function setInputValue(input: HTMLInputElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
  setter?.call(input, value);
  input.dispatchEvent(new Event("input", { bubbles: true }));
}

function render(element: React.ReactNode) {
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => {
    root?.render(element);
  });
}

async function renderAsync(element: React.ReactNode) {
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => {
    root?.render(element);
    await Promise.resolve();
  });
}

function text() {
  return document.body.textContent || "";
}

function makeFinancialConfig(overrides = {}) {
  return {
    weeklySpendAllowance: 400,
    emergencyFloor: 1000,
    savingsGoals: [],
    otherAssets: [],
    budgetCategories: [],
    ...overrides,
  };
}

function makeInputFormProps(overrides = {}) {
  return {
    onSubmit: vi.fn(),
    isLoading: false,
    lastAudit: null,
    renewals: [],
    cardAnnualFees: [],
    cards: [
      {
        id: "card-1",
        institution: "Chase",
        name: "Freedom",
        _plaidBalance: 1250,
        type: "credit",
      },
    ],
    bankAccounts: [
      {
        id: "checking-1",
        bank: "Ally",
        name: "Primary Checking",
        accountType: "checking",
        _plaidBalance: 2400,
      },
      {
        id: "savings-1",
        bank: "Ally",
        name: "Emergency Vault",
        accountType: "savings",
        _plaidBalance: 7500,
      },
    ],
    toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() },
    financialConfig: makeFinancialConfig(),
    setFinancialConfig: vi.fn(),
    aiProvider: "backend",
    personalRules: "",
    setPersonalRules: vi.fn(),
    instructionHash: null,
    setInstructionHash: vi.fn(),
    db: { get: vi.fn(async () => null), set: vi.fn(async () => undefined) },
    onBack: vi.fn(),
    proEnabled: true,
    aiModel: "gpt-5.4-mini",
    setAiModel: vi.fn(),
    onConnectPlaid: vi.fn(),
    ...overrides,
  };
}

beforeEach(() => {
  mocks.auditError = null;
  mocks.setCards.mockClear();
  mocks.setBankAccounts.mockClear();
  mocks.privacyMode = false;
});

afterEach(() => {
  if (root) act(() => root?.unmount());
  root = null;
  container?.remove();
  container = null;
  document.body.innerHTML = "";
});

describe("InputForm high-stakes money wiring", () => {
  it("renders account and debt sections from current portfolio data", async () => {
    await renderAsync(<InputForm {...makeInputFormProps()} />);

    expect(text()).toContain("Checking & Cash");
    expect(text()).toContain("Primary Checking");
    expect(text()).toContain("$2,400.00");
    expect(text()).toContain("Savings & Vault");
    expect(text()).toContain("Emergency Vault");
    expect(text()).toContain("$7,500.00");
    expect(text()).toContain("Credit Card Balances");
    expect(text()).toContain("Freedom");
    expect(text()).toContain("$1,250.00");
  });

  it("shows the audit error banner without clearing entered context", async () => {
    mocks.auditError = "Checking balance must be a number";
    await renderAsync(<InputForm {...makeInputFormProps()} />);

    expect(text()).toContain("Audit blocked");
    expect(text()).toContain("Checking balance must be a number");
    expect(text()).toContain("Primary Checking");
  });

  it("sanitizes and commits a checking override only when Enter is pressed", async () => {
    const onOverrideAccount = vi.fn();
    render(
      <CashAccountSection
        meta={{
          total: 2400,
          accounts: [{ id: "checking-1", displayLabel: "Primary Checking", amount: 2400 }],
        }}
        toneColor="#43F19A"
        title="Checking & Cash"
        accountOverrides={{}}
        onOverrideAccount={onOverrideAccount}
        onResetAccount={vi.fn()}
        inputLabel="Checking balance"
        hiddenAccounts={[]}
        onRemoveAccount={vi.fn()}
        onRestoreAccount={vi.fn()}
      />
    );

    const editButton = document.body.querySelector<HTMLButtonElement>('button[aria-label="Edit Primary Checking override"]');
    expect(editButton).toBeTruthy();
    await act(async () => editButton?.click());

    const input = document.body.querySelector<HTMLInputElement>('input[aria-label="Primary Checking override"]');
    expect(input).toBeTruthy();
    if (!input) throw new Error("Primary Checking override input missing");
    await act(async () => {
      input?.dispatchEvent(new Event("focus", { bubbles: true }));
      setInputValue(input, "12abc.3.4");
    });

    expect(onOverrideAccount).not.toHaveBeenCalled();
    await act(async () => {
      input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    });

    expect(onOverrideAccount).toHaveBeenCalledWith("checking-1", "123.4");
  });

  it("cancels a linked cash balance draft on blur without creating an override", async () => {
    const onOverrideAccount = vi.fn();
    const onResetAccount = vi.fn();
    render(
      <CashAccountSection
        meta={{
          total: 2400,
          accounts: [{ id: "checking-1", displayLabel: "Primary Checking", amount: 2400 }],
        }}
        toneColor="#43F19A"
        title="Checking & Cash"
        accountOverrides={{}}
        onOverrideAccount={onOverrideAccount}
        onResetAccount={onResetAccount}
        inputLabel="Checking balance"
        hiddenAccounts={[]}
        onRemoveAccount={vi.fn()}
        onRestoreAccount={vi.fn()}
      />
    );

    const editButton = document.body.querySelector<HTMLButtonElement>('button[aria-label="Edit Primary Checking override"]');
    expect(editButton).toBeTruthy();
    await act(async () => editButton?.click());

    const input = document.body.querySelector<HTMLInputElement>('input[aria-label="Primary Checking override"]');
    expect(input?.value).toBe("2400");
    expect(onOverrideAccount).not.toHaveBeenCalled();
    await act(async () => {
      input?.focus();
      input?.blur();
    });

    expect(document.body.querySelector('input[aria-label="Primary Checking override"]')).toBeNull();
    expect(text()).toContain("Linked balance");
    expect(text()).toContain("$2,400.00");
    expect(onOverrideAccount).not.toHaveBeenCalled();
    expect(onResetAccount).not.toHaveBeenCalled();
  });

  it("displays validation errors and warnings together", () => {
    render(
      <ValidationFeedback
        validationErrors={[{ message: "Savings cannot be negative" }]}
        validationWarnings={[{ message: "Checking balance seems unusually high" }]}
      />
    );

    expect(text()).toContain("Savings cannot be negative");
    expect(text()).toContain("Checking balance seems unusually high");
  });

  it("renders pending charges with exact total and chosen card", () => {
    render(
      <PendingChargesSection
        pendingCharges={[{ cardId: "card-1", amount: "42.55", description: "Gas hold", confirmed: false }]}
        cardOptions={[{ label: "Chase", options: [{ value: "card-1", label: "Freedom" }] }]}
        onAddCharge={vi.fn()}
        onSelectCard={vi.fn()}
        onChangeAmount={vi.fn()}
        onRemoveCharge={vi.fn()}
        onChangeDescription={vi.fn()}
        onToggleConfirmed={vi.fn()}
      />
    );

    expect(text()).toContain("$42.55 in unposted charges will be included.");
    expect(document.body.querySelector<HTMLSelectElement>('select[aria-label="Pending charge card 1"]')?.value).toBe("card-1");
    expect(document.body.querySelector<HTMLInputElement>('input[aria-label="Pending charge description 1"]')?.value).toBe("Gas hold");
  });

  it("masks pending charge summary total in privacy mode", () => {
    mocks.privacyMode = true;

    render(
      <PendingChargesSection
        pendingCharges={[{ cardId: "card-1", amount: "42.55", description: "Gas hold", confirmed: false }]}
        cardOptions={[{ label: "Chase", options: [{ value: "card-1", label: "Freedom" }] }]}
        onAddCharge={vi.fn()}
        onSelectCard={vi.fn()}
        onChangeAmount={vi.fn()}
        onRemoveCharge={vi.fn()}
        onChangeDescription={vi.fn()}
        onToggleConfirmed={vi.fn()}
      />
    );

    expect(text()).toContain("$•••••• in unposted charges will be included.");
    expect(text()).not.toContain("$42.55 in unposted charges");
  });

  it("sanitizes pending charge amount changes", async () => {
    const onChangeAmount = vi.fn();
    render(
      <PendingChargesSection
        pendingCharges={[{ cardId: "card-1", amount: "", description: "", confirmed: false }]}
        cardOptions={[{ label: "Chase", options: [{ value: "card-1", label: "Freedom" }] }]}
        onAddCharge={vi.fn()}
        onSelectCard={vi.fn()}
        onChangeAmount={onChangeAmount}
        onRemoveCharge={vi.fn()}
        onChangeDescription={vi.fn()}
        onToggleConfirmed={vi.fn()}
      />
    );

    const input = document.body.querySelector<HTMLInputElement>('input[aria-label="Pending charge amount 1"]');
    expect(input).toBeTruthy();
    if (!input) throw new Error("Pending charge amount input missing");
    await act(async () => {
      setInputValue(input, "$88.1x2.3");
    });

    expect(onChangeAmount).toHaveBeenCalledWith(0, "8812.3");
  });

  it("renders live debt rows with total balance and live-balance state", () => {
    render(
      <DebtBalancesSection
        debts={[{ cardId: "card-1", name: "Chase Freedom", balance: 1250 }]}
        hasAvailableCards
        addableDebtCards={[]}
        cardOptions={[{ label: "Chase", options: [{ value: "card-1", label: "Freedom" }] }]}
        liveDebtBalanceByCardId={new Map([["card-1", 1250]])}
        debtOverrides={{}}
        totalBalance={1250}
        onAddDebtCard={vi.fn()}
        onRemoveDebtRow={vi.fn()}
        onSelectDebtCard={vi.fn()}
        onEnableDebtOverride={vi.fn()}
        onResetDebtOverride={vi.fn()}
        onChangeDebtBalance={vi.fn()}
      />
    );

    expect(text()).toContain("Credit Card Balances");
    expect(text()).toContain("Chase Freedom");
    expect(text()).toContain("Live balance");
    expect(text()).toContain("$1,250.00");
  });

  it("cancels a linked debt balance draft on blur without enabling an override", async () => {
    const onEnableDebtOverride = vi.fn();
    const onChangeDebtBalance = vi.fn();
    render(
      <DebtBalancesSection
        debts={[{ cardId: "card-1", name: "Chase Freedom", balance: 1250 }]}
        hasAvailableCards
        addableDebtCards={[]}
        cardOptions={[{ label: "Chase", options: [{ value: "card-1", label: "Freedom" }] }]}
        liveDebtBalanceByCardId={new Map([["card-1", 1250]])}
        debtOverrides={{}}
        totalBalance={1250}
        onAddDebtCard={vi.fn()}
        onRemoveDebtRow={vi.fn()}
        onSelectDebtCard={vi.fn()}
        onEnableDebtOverride={onEnableDebtOverride}
        onResetDebtOverride={vi.fn()}
        onChangeDebtBalance={onChangeDebtBalance}
      />
    );

    const editButton = document.body.querySelector<HTMLButtonElement>('button[aria-label="Edit debt balance 1"]');
    expect(editButton).toBeTruthy();
    await act(async () => editButton?.click());

    const input = document.body.querySelector<HTMLInputElement>('input[aria-label="Debt balance 1"]');
    expect(input?.value).toBe("1250");
    expect(onEnableDebtOverride).not.toHaveBeenCalled();
    await act(async () => {
      input?.focus();
      input?.blur();
    });

    expect(document.body.querySelector('input[aria-label="Debt balance 1"]')).toBeNull();
    expect(text()).toContain("Live balance");
    expect(text()).toContain("$1,250.00");
    expect(onEnableDebtOverride).not.toHaveBeenCalled();
    expect(onChangeDebtBalance).not.toHaveBeenCalled();
  });

  it("masks live debt summary and balance displays in privacy mode", () => {
    mocks.privacyMode = true;

    render(
      <DebtBalancesSection
        debts={[{ cardId: "card-1", name: "Chase Freedom", balance: 1250 }]}
        hasAvailableCards
        addableDebtCards={[]}
        cardOptions={[{ label: "Chase", options: [{ value: "card-1", label: "Freedom" }] }]}
        liveDebtBalanceByCardId={new Map([["card-1", 1250]])}
        debtOverrides={{}}
        totalBalance={1250}
        onAddDebtCard={vi.fn()}
        onRemoveDebtRow={vi.fn()}
        onSelectDebtCard={vi.fn()}
        onEnableDebtOverride={vi.fn()}
        onResetDebtOverride={vi.fn()}
        onChangeDebtBalance={vi.fn()}
      />
    );

    expect(text()).toContain("$••••••");
    expect(text()).not.toContain("$1,250.00");
  });

  it("masks cash account summary and linked balance displays in privacy mode", () => {
    mocks.privacyMode = true;

    render(
      <CashAccountSection
        meta={{
          total: 2400,
          accounts: [{ id: "checking-1", displayLabel: "Primary Checking", amount: 2400 }],
        }}
        toneColor="#43F19A"
        title="Checking & Cash"
        accountOverrides={{}}
        onOverrideAccount={vi.fn()}
        onResetAccount={vi.fn()}
        inputLabel="Checking balance"
        hiddenAccounts={[]}
        onRemoveAccount={vi.fn()}
        onRestoreAccount={vi.fn()}
      />
    );

    expect(text()).toContain("$••••••");
    expect(text()).not.toContain("$2,400.00");
  });

  it("shows hidden cash accounts as restorable instead of counted in audit", () => {
    render(
      <CashAccountSection
        meta={{ total: null, accounts: [] }}
        toneColor="#43F19A"
        title="Savings & Vault"
        accountOverrides={{}}
        onOverrideAccount={vi.fn()}
        onResetAccount={vi.fn()}
        inputLabel="Savings balance"
        hiddenAccounts={[{ id: "savings-1", displayLabel: "Emergency Vault", amount: 7500 }]}
        onRemoveAccount={vi.fn()}
        onRestoreAccount={vi.fn()}
      />
    );

    expect(text()).toContain("0 in audit");
    expect(text()).toContain("No accounts are currently included.");
    expect(Array.from(document.body.querySelectorAll("button")).some((button) => button.textContent?.includes("Add"))).toBe(true);
  });
});
