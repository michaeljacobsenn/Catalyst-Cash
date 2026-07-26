/* @vitest-environment jsdom */

import React from "react";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import InputForm from "./InputForm.js";
import { CashAccountSection } from "./inputForm/CashAccountSection.js";
import { DebtBalancesSection } from "./inputForm/DebtBalancesSection.js";
import { InvestmentBalancesSection } from "./inputForm/InvestmentBalancesSection.js";

const mocks = vi.hoisted(() => ({
  setCards: vi.fn(),
  setBankAccounts: vi.fn(),
  layout: { isNarrowPhone: true, isTablet: false },
}));

vi.mock("../contexts/AuditContext.js", () => ({
  useAudit: () => ({ error: null }),
}));

vi.mock("../contexts/PortfolioContext.js", () => ({
  usePortfolio: () => ({
    setCards: mocks.setCards,
    setBankAccounts: mocks.setBankAccounts,
  }),
}));

vi.mock("../hooks/useResponsiveLayout.js", () => ({
  useResponsiveLayout: () => mocks.layout,
}));

vi.mock("../onlineStatus.js", () => ({
  useOnlineStatus: () => true,
}));

vi.mock("./inputForm/asyncData.js", () => ({
  loadAuditQuota: vi.fn(async (setAuditQuota) => setAuditQuota({ allowed: true, remaining: 3, limit: 3 })),
  loadHoldingValues: vi.fn(async () => undefined),
  loadRecentPlaidTransactions: vi.fn(async () => undefined),
}));

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
let container: HTMLDivElement | null = null;

async function render(element: React.ReactNode) {
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => {
    root?.render(element);
    await Promise.resolve();
  });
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
    bankAccounts: [],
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

function buttonByLabel(label: string) {
  const button = document.body.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`);
  expect(button).toBeTruthy();
  if (!button) throw new Error(`Missing button: ${label}`);
  return button;
}

function expectInlineNarrowDeleteRow(label: string, childCount: number) {
  const button = buttonByLabel(label);
  const row = button.parentElement as HTMLElement | null;
  expect(row).toBeTruthy();
  if (!row) throw new Error(`Missing row for ${label}`);
  expect(row.style.display).toBe("grid");
  expect(row.style.alignItems).toBe("center");
  expect(row.style.gridTemplateColumns).toContain("34px");
  expect(row.style.paddingLeft).toBe("12px");
  expect(row.children).toHaveLength(childCount);
  expect(button.style.height).toBe("34px");
  expect(button.style.alignSelf || "center").toBe("center");
  return row;
}

beforeEach(() => {
  mocks.setCards.mockClear();
  mocks.setBankAccounts.mockClear();
  mocks.layout = { isNarrowPhone: true, isTablet: false };
});

afterEach(() => {
  if (root) act(() => root?.unmount());
  root = null;
  container?.remove();
  container = null;
  document.body.innerHTML = "";
});

describe("audit setup narrow item rows", () => {
  it("keeps savings goal and other asset delete buttons inline", async () => {
    await render(
      <InputForm
        {...makeInputFormProps({
          financialConfig: makeFinancialConfig({
            savingsGoals: [
              {
                id: "goal-emergency",
                name: "Emergency Fund With A Longer Planning Name",
                currentAmount: 1750,
                targetAmount: 13000,
                targetDate: "2026-12-16",
              },
            ],
            otherAssets: [
              {
                id: "asset-civic",
                name: "2018 Honda Civic With Extended Trim Name",
                value: 8500,
                liquid: false,
              },
            ],
          }),
        })}
      />,
    );

    const goalRow = expectInlineNarrowDeleteRow("Remove Emergency Fund With A Longer Planning Name from this audit", 2);
    expect(goalRow.children[0].textContent).toContain("$1,750.00 / $13,000.00");
    const assetRow = expectInlineNarrowDeleteRow("Remove 2018 Honda Civic With Extended Trim Name from this audit", 2);
    expect(assetRow.children[0].textContent).toContain("$8,500.00");
  });

  it("keeps cash, debt, and investment delete buttons inline", async () => {
    await render(
      <>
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
        <DebtBalancesSection
          debts={[{ cardId: "card-1", name: "American Express Blue Business Plus Card", balance: 1250 }]}
          hasAvailableCards={true}
          addableDebtCards={[]}
          cardOptions={[{ label: "American Express", options: [{ value: "card-1", label: "Blue Biz Plus" }] }]}
          liveDebtBalanceByCardId={new Map([["card-1", 1250]])}
          debtOverrides={{}}
          totalBalance={1250}
          onAddDebtCard={vi.fn()}
          onRemoveDebtRow={vi.fn()}
          onSelectDebtCard={vi.fn()}
          onEnableDebtOverride={vi.fn()}
          onResetDebtOverride={vi.fn()}
          onChangeDebtBalance={vi.fn()}
          cardDisplayNames={{ "card-1": "Blue Biz Plus" }}
        />
        <InvestmentBalancesSection
          visibleSources={[
            {
              id: "brokerage",
              bucket: "brokerage",
              label: "Brokerage",
              detail: "Manual balance",
              accent: "#43F19A",
              amount: 4200,
              sourceType: "manual-balance",
              editable: false,
            },
          ]}
          hiddenSources={[]}
          totalBalance={4200}
          formValues={{ roth: "", brokerage: "", k401Balance: "" }}
          onChangeField={vi.fn()}
          onRemoveSource={vi.fn()}
          onRestoreSource={vi.fn()}
        />
      </>,
    );

    expectInlineNarrowDeleteRow("Remove Primary Checking from this audit", 3);
    expectInlineNarrowDeleteRow("Remove American Express Blue Business Plus Card from this audit", 3);
    expect(document.body.textContent).toContain("Blue Biz Plus");
    expectInlineNarrowDeleteRow("Remove Brokerage from this audit", 3);
  });

  it.each([
    ["narrow phone", { isNarrowPhone: true, isTablet: false }],
    ["tablet", { isNarrowPhone: false, isTablet: true }],
  ])("keeps a blank debt card picker and amount inline on %s", async (_label, layout) => {
    mocks.layout = layout;
    await render(
      <DebtBalancesSection
        debts={[{ cardId: "", name: "", balance: "" }]}
        hasAvailableCards={true}
        addableDebtCards={[]}
        cardOptions={[{ label: "Chase", options: [{ value: "card-1", label: "Freedom" }] }]}
        liveDebtBalanceByCardId={new Map()}
        debtOverrides={{}}
        totalBalance={0}
        onAddDebtCard={vi.fn()}
        onRemoveDebtRow={vi.fn()}
        onSelectDebtCard={vi.fn()}
        onEnableDebtOverride={vi.fn()}
        onResetDebtOverride={vi.fn()}
        onChangeDebtBalance={vi.fn()}
      />,
    );

    const select = document.body.querySelector<HTMLSelectElement>('select[aria-label="Debt card 1"]');
    const amount = document.body.querySelector<HTMLInputElement>('input[aria-label="Debt balance 1"]');
    const remove = buttonByLabel("Remove Card 1 from this audit");
    const row = remove.parentElement as HTMLElement | null;
    expect(select).toBeTruthy();
    expect(amount).toBeTruthy();
    expect(row).toBeTruthy();
    if (!select || !amount || !row) throw new Error("Blank debt row controls missing");
    expect(row.children).toHaveLength(3);
    expect(row.children[0]?.contains(select)).toBe(true);
    expect(row.children[1]?.contains(amount)).toBe(true);
    expect(row.children[0]?.getAttribute("style")).not.toContain("grid-column");
    expect(row.children[1]?.getAttribute("style")).not.toContain("grid-column");
    expect(row.style.alignItems).toBe("center");
    expect(row.style.paddingTop).toBe("30px");
    expect(select.style.minHeight).toBe("44px");
    const pickerShell = select.parentElement?.parentElement as HTMLElement | undefined;
    const pickerLabel = pickerShell?.firstElementChild as HTMLElement | undefined;
    expect(pickerShell?.style.position).toBe("relative");
    expect(pickerLabel?.style.position).toBe("absolute");
    expect(pickerLabel?.style.bottom).toBe("calc(100% + 6px)");
  });
});
