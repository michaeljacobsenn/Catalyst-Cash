/* @vitest-environment jsdom */

import React from "react";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";

import AddAccountSheet from "./AddAccountSheet.js";
import {
  buildBankPayload,
  canSubmitBankForm,
  createInitialBankForm,
  optionalNumber,
} from "./addAccount/helpers.js";

vi.mock("../haptics.js", () => ({
  haptic: {
    selection: vi.fn(),
    success: vi.fn(),
  },
}));

vi.mock("../SearchableSelect.js", () => ({
  default: ({ value, onChange, placeholder, options = [] }) => (
    <select aria-label={placeholder} value={value || ""} onChange={(event) => onChange(event.currentTarget.value)}>
      <option value="">{placeholder}</option>
      {options.map((option) => (
        <option key={option.value} value={option.value}>{option.label}</option>
      ))}
    </select>
  ),
}));

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
let container: HTMLDivElement | null = null;

function makeProps(overrides = {}) {
  return {
    show: true,
    step: "bank",
    onClose: vi.fn(),
    onSetStep: vi.fn(),
    onAddCard: vi.fn(),
    onAddBank: vi.fn(),
    onAddInvestment: vi.fn(),
    onAddGoal: vi.fn(),
    onAddDebt: vi.fn(),
    onAddAsset: vi.fn(),
    onPlaidConnect: vi.fn(),
    plaidLoading: false,
    plaidResult: null,
    plaidError: null,
    plaidImportNotice: null,
    cardCatalog: undefined,
    currencyCode: "USD",
    ...overrides,
  };
}

function renderSheet(overrides = {}) {
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  const props = makeProps(overrides);
  act(() => {
    root?.render(<AddAccountSheet {...props} />);
  });
  return props;
}

function selectByLabel(label: string, value: string) {
  const select = document.body.querySelector(`select[aria-label="${label}"]`) as HTMLSelectElement | null;
  expect(select).toBeTruthy();
  if (!select) throw new Error(`Missing select: ${label}`);
  act(() => {
    select.value = value;
    select.dispatchEvent(new Event("change", { bubbles: true }));
  });
}

function clickButton(label: string) {
  const button = Array.from(document.body.querySelectorAll("button")).find((item) => item.textContent?.includes(label));
  expect(button).toBeTruthy();
  if (!button) throw new Error(`Missing button: ${label}`);
  act(() => {
    button.dispatchEvent(new MouseEvent("click", { bubbles: true }));
  });
  return button as HTMLButtonElement;
}

function setInput(placeholder: string, value: string, index = 0) {
  const inputs = Array.from(document.body.querySelectorAll(`input[placeholder="${placeholder}"]`)) as HTMLInputElement[];
  expect(inputs[index]).toBeTruthy();
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
  act(() => {
    setter?.call(inputs[index], value);
    inputs[index].dispatchEvent(new Event("input", { bubbles: true }));
  });
}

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

describe("add account bank helpers", () => {
  it("parses only complete finite financial amounts", () => {
    expect(optionalNumber("1234.56")).toBe(1234.56);
    expect(optionalNumber("1,234.56")).toBe(1234.56);
    expect(optionalNumber("")).toBeNull();
    expect(optionalNumber("not money")).toBeNull();
    expect(optionalNumber("1234oops")).toBeNull();
    expect(optionalNumber("1e6")).toBeNull();
  });

  it("fails bank submission closed and never attests an invalid amount", () => {
    const form = { ...createInitialBankForm(), bank: "Chase", productName: "Chase Total Checking", balance: "", apy: "abc" };

    expect(canSubmitBankForm(form)).toBe(false);
    expect(buildBankPayload(form)).toEqual({
      bank: "Chase",
      accountType: "checking",
      name: "Chase Total Checking",
      balance: null,
      apy: null,
      notes: "",
    });
  });

  it("attests only the balance and APY values the user actually entered", () => {
    const form = {
      ...createInitialBankForm(),
      bank: "Chase",
      accountType: "savings",
      productName: "Chase Savings",
      balance: "1234.56",
      apy: "0.5",
    };

    expect(buildBankPayload(form, "2026-07-22T12:00:00.000Z")).toMatchObject({
      balance: 1234.56,
      balanceObservedAt: "2026-07-22T12:00:00.000Z",
      apy: 0.5,
      apyObservedAt: "2026-07-22T12:00:00.000Z",
    });
  });
});

describe("AddAccountSheet manual card names", () => {
  it("shows a product-only label while submitting the canonical catalog name", () => {
    const props = renderSheet({ step: "card" });

    selectByLabel("Select Issuer…", "American Express");
    const cardSelect = document.body.querySelector('select[aria-label="Select Card…"]') as HTMLSelectElement | null;
    const goldOption = Array.from(cardSelect?.options || [])
      .find((option) => option.value === "American Express Gold Credit Card");
    expect(goldOption?.textContent).toBe("Gold");
    expect(Array.from(cardSelect?.options || []).some((option) => option.textContent === "American Express Gold Credit Card")).toBe(false);

    selectByLabel("Select Card…", "American Express Gold Credit Card");
    clickButton("Next");
    clickButton("Next");
    clickButton("Add Card");

    expect(props.onAddCard).toHaveBeenCalledWith(expect.objectContaining({
      institution: "American Express",
      name: "American Express Gold Credit Card",
      annualFee: null,
      annualFeeSource: "legacy_unknown",
      annualFeeCurrencyCode: null,
      annualFeeRecordBinding: null,
    }));
  });

  it("stamps a manually entered annual fee with the active currency", () => {
    const props = renderSheet({ step: "card", currencyCode: "CHF" });

    selectByLabel("Select Issuer…", "Chase");
    selectByLabel("Select Card…", "Chase Sapphire Preferred");
    clickButton("Next");
    setInput("0.00", "95", 2);
    clickButton("Next");
    clickButton("Add Card");

    expect(props.onAddCard).toHaveBeenCalledWith(expect.objectContaining({
      annualFee: 95,
      annualFeeSource: "user_confirmed",
      annualFeeCurrencyCode: "CHF",
      annualFeeRecordBinding: null,
    }));
  });

  it("timestamps a manual card balance only when the user enters one", () => {
    const props = renderSheet({ step: "card" });

    selectByLabel("Select Issuer…", "Chase");
    selectByLabel("Select Card…", "Chase Freedom Unlimited");
    clickButton("Next");
    setInput("0.00", "0", 0);
    clickButton("Next");
    clickButton("Add Card");

    expect(props.onAddCard).toHaveBeenCalledWith(expect.objectContaining({
      balance: 0,
      balanceObservedAt: expect.any(String),
    }));
  });
});

describe("AddAccountSheet manual bank accounts", () => {
  it("does not submit while the manual bank product is incomplete", () => {
    const props = renderSheet();

    selectByLabel("Select Bank…", "Chase");
    clickButton("Add Account");

    expect(props.onAddBank).not.toHaveBeenCalled();
  });

  it("submits a checking account with valid balance and APY amounts", () => {
    const props = renderSheet();

    selectByLabel("Select Bank…", "Chase");
    selectByLabel("Select Product…", "Chase Total Checking");
    clickButton("Next");
    setInput("0.00", "1234.56", 0);
    setInput("0.00", "4.25", 1);
    clickButton("Add Account");

    expect(props.onAddBank).toHaveBeenCalledWith({
      bank: "Chase",
      accountType: "checking",
      name: "Chase Total Checking",
      balance: 1234.56,
      balanceObservedAt: expect.any(String),
      apy: 4.25,
      apyObservedAt: expect.any(String),
      notes: "",
    });
    expect(props.onClose).toHaveBeenCalledTimes(1);
  });

  it("blocks partial garbage and out-of-range evidence instead of coercing it", () => {
    const props = renderSheet();

    selectByLabel("Select Bank…", "Chase");
    selectByLabel("Select Product…", "Chase Secure Banking");
    clickButton("Next");
    setInput("0.00", "1234oops", 0);
    setInput("0.00", "101", 1);
    const balanceInput = document.body.querySelector<HTMLInputElement>('input[aria-label="Current account balance"]');
    expect(balanceInput?.getAttribute("aria-label")).toBe("Current account balance");
    const apyInput = document.body.querySelector<HTMLInputElement>('input[aria-label="APY percentage"]');
    const submitButton = Array.from(document.body.querySelectorAll<HTMLButtonElement>("button"))
      .find((button) => button.textContent?.includes("Add Account"));
    expect(balanceInput?.getAttribute("aria-invalid")).toBe("true");
    expect(apyInput?.getAttribute("aria-invalid")).toBe("true");
    expect(document.getElementById(balanceInput?.getAttribute("aria-describedby") || "")?.textContent)
      .toContain("valid balance");
    expect(document.getElementById(apyInput?.getAttribute("aria-describedby") || "")?.textContent)
      .toContain("APY from 0% to 100%");
    expect(submitButton?.disabled).toBe(true);
    clickButton("Add Account");

    expect(props.onAddBank).not.toHaveBeenCalled();
    expect(props.onClose).not.toHaveBeenCalled();
  });

  it("switches type selection and submits a savings account product", () => {
    const props = renderSheet();

    selectByLabel("Select Bank…", "Chase");
    clickButton("Savings");
    selectByLabel("Select Product…", "Chase Savings");
    clickButton("Add Account");

    expect(props.onAddBank).toHaveBeenCalledWith(expect.objectContaining({
      bank: "Chase",
      accountType: "savings",
      name: "Chase Savings",
    }));
  });
});

describe("AddAccountSheet presentation system", () => {
  it("uses Goal and Asset labels in the Vault add menu", () => {
    renderSheet({ step: null });

    const labels = Array.from(document.body.querySelectorAll("button")).map((button) => button.textContent?.trim());
    expect(labels).toContain("Goal");
    expect(labels).toContain("Asset");
    expect(labels).not.toContain("Savings Goal");
    expect(labels).not.toContain("Other Asset");
  });

  it("uses a clearly selected rounded account-type control", () => {
    renderSheet();

    const group = document.body.querySelector('[role="group"][aria-label="Account type"]');
    const buttons = Array.from(group?.querySelectorAll("button") || []) as HTMLButtonElement[];
    expect(buttons.map((button) => button.textContent)).toEqual(["Checking", "Savings"]);
    expect(buttons[0]?.getAttribute("aria-pressed")).toBe("true");
    expect(buttons.every((button) => button.style.borderRadius === "13px")).toBe(true);
    expect(buttons[0]?.style.background).toContain("linear-gradient");
  });

  it("keeps the three multi-step sheets on the shared navigation system", () => {
    (["card", "bank", "debt"] as const).forEach((step) => {
      const { unmount } = (() => {
        renderSheet({ step });
        return { unmount: () => {
          act(() => root?.unmount());
          root = null;
          container?.remove();
          container = null;
          document.body.innerHTML = "";
        } };
      })();
      expect(document.body.querySelector('[data-manual-add-step-control="true"]')).toBeTruthy();
      expect(document.body.querySelector('[data-manual-add-navigation="true"]')).toBeTruthy();
      unmount();
    });
  });

  it("moves header Back through the current form before returning to account choices", () => {
    const props = renderSheet({ step: "bank" });

    selectByLabel("Select Bank…", "Chase");
    selectByLabel("Select Product…", "Chase Total Checking");
    clickButton("Next");

    const previousStepButton = document.body.querySelector<HTMLButtonElement>(
      'button[aria-label="Back to previous bank step"]',
    );
    expect(previousStepButton).toBeTruthy();
    act(() => previousStepButton?.click());

    expect(props.onSetStep).not.toHaveBeenCalled();
    const accountChoicesButton = document.body.querySelector<HTMLButtonElement>(
      'button[aria-label="Back to add account choices"]',
    );
    expect(accountChoicesButton).toBeTruthy();
    act(() => accountChoicesButton?.click());
    expect(props.onSetStep).toHaveBeenCalledWith(null);
  });

  it("uses the shared elevated primary action on each single-step sheet", () => {
    const expectedTitles = { invest: "Add Investment", goal: "Add Goal", asset: "Add Asset" } as const;
    (["invest", "goal", "asset"] as const).forEach((step) => {
      renderSheet({ step });
      expect(document.body.textContent).toContain(expectedTitles[step]);
      const action = document.body.querySelector<HTMLButtonElement>('[data-manual-add-primary-action="true"]');
      expect(action, step).toBeTruthy();
      expect(action?.style.borderRadius).toBe("14px");
      expect(document.body.querySelector('[data-manual-entry-surface="true"]')).toBeTruthy();
      act(() => root?.unmount());
      root = null;
      container?.remove();
      container = null;
      document.body.innerHTML = "";
    });
  });

  it("keeps card rates and billing controls on one right-aligned value rail", () => {
    renderSheet({ step: "card" });
    clickButton("Rates");

    const section = Array.from(document.body.querySelectorAll("section"))
      .find((item) => item.textContent?.includes("Rates & Billing"));
    expect(section).toBeTruthy();

    const rows = Array.from(section?.querySelectorAll<HTMLElement>('[data-manual-entry-row="true"]') || []);
    expect(rows.length).toBeGreaterThan(0);
    expect(new Set(rows.map((row) => row.style.gridTemplateColumns)).size).toBe(1);

    const rails = Array.from(section?.querySelectorAll<HTMLElement>("[data-form-value-rail]") || []);
    expect(rails.length).toBeGreaterThanOrEqual(4);
    expect(rails.every((rail) => rail.style.justifyContent === "flex-end")).toBe(true);

    const toggles = rails
      .filter((rail) => rail.dataset.formValueRail === "toggle")
      .map((rail) => rail.querySelector<HTMLButtonElement>("button"));
    expect(toggles.every((toggle) => toggle?.style.width === "64px")).toBe(true);

    const feeDate = section?.querySelector<HTMLButtonElement>('button[aria-label="Annual fee due date"]');
    expect(feeDate?.style.justifyContent).toBe("flex-end");

    const moneyInput = section?.querySelector<HTMLInputElement>('[data-form-value-rail="money"] input');
    expect(moneyInput?.style.width).toBe("4.5ch");
  });
});
