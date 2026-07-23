/* @vitest-environment jsdom */

import React, { useState } from "react";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { fireEvent } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import BankAccountsSection from "./BankAccountsSection.js";
import type { PortfolioCollapsedSections } from "./types.js";

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const mocks = vi.hoisted(() => ({
  bankAccounts: [
    {
      id: "other-savings",
      bank: "Other Bank",
      accountType: "savings",
      name: "Other savings",
      balance: 500,
      apy: 3,
    },
    {
      id: "target-savings",
      bank: "Target Bank",
      subtype: "money_market",
      name: "Target money market",
      balance: 10000,
      apy: 0,
    },
  ],
  setBankAccounts: vi.fn(),
  connections: [] as Array<{ id: string; _needsReconnect?: boolean }>,
}));

vi.mock("../components/BrandMark.js", () => ({
  default: ({ fallback }: { fallback?: string }) => <span>{fallback}</span>,
}));

vi.mock("../contexts/PortfolioContext.js", () => ({
  usePortfolio: () => ({
    bankAccounts: mocks.bankAccounts,
    setBankAccounts: mocks.setBankAccounts,
  }),
}));

vi.mock("../plaid/accountLifecycle.js", () => ({
  detachStoredPlaidAccount: vi.fn(async () => true),
}));

vi.mock("../plaid/connectionState.js", () => ({
  getConnections: vi.fn(async () => mocks.connections),
}));

vi.mock("../privacyDisplay.js", () => ({
  maskCurrencyNode: (node: React.ReactNode) => node,
  usePrivacyMode: () => false,
}));

let container: HTMLDivElement | null = null;
let root: Root | null = null;

function Harness({ focusAccountId = "target-savings" }: { focusAccountId?: string }) {
  const [collapsedSections, setCollapsedSections] = useState<PortfolioCollapsedSections>({
    savingsAccounts: true,
  });
  return (
    <BankAccountsSection
      collapsedSections={collapsedSections}
      setCollapsedSections={setCollapsedSections}
      focusAccountIds={[focusAccountId]}
    />
  );
}

function MissingTargetHarness({ onConsumed }: { onConsumed: () => void }) {
  const [collapsedSections, setCollapsedSections] = useState<PortfolioCollapsedSections>({
    savingsAccounts: true,
  });
  return (
    <BankAccountsSection
      collapsedSections={collapsedSections}
      setCollapsedSections={setCollapsedSections}
      focusAccountIds={["removed-savings"]}
      onFocusConsumed={onConsumed}
    />
  );
}

function ConsumingFocusHarness({ onConsumed }: { onConsumed: () => void }) {
  const [collapsedSections, setCollapsedSections] = useState<PortfolioCollapsedSections>({
    savingsAccounts: true,
  });
  const [focusAccountIds, setFocusAccountIds] = useState(["target-savings"]);
  return (
    <BankAccountsSection
      collapsedSections={collapsedSections}
      setCollapsedSections={setCollapsedSections}
      focusAccountIds={focusAccountIds}
      onFocusConsumed={() => {
        onConsumed();
        setFocusAccountIds([]);
      }}
    />
  );
}

async function flushEffects() {
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
    await vi.dynamicImportSettled();
  });
}

beforeEach(() => {
  vi.useFakeTimers();
  mocks.bankAccounts.splice(0, mocks.bankAccounts.length,
    {
      id: "other-savings",
      bank: "Other Bank",
      accountType: "savings",
      name: "Other savings",
      balance: 500,
      apy: 3,
    },
    {
      id: "target-savings",
      bank: "Target Bank",
      subtype: "money_market",
      name: "Target money market",
      balance: 10000,
      apy: 0,
    }
  );
  mocks.setBankAccounts.mockClear();
  mocks.connections.splice(0, mocks.connections.length);
  Object.defineProperty(HTMLElement.prototype, "scrollIntoView", {
    configurable: true,
    value: vi.fn(),
  });
  vi.stubGlobal("matchMedia", vi.fn(() => ({
    matches: true,
    media: "(prefers-reduced-motion: reduce)",
    onchange: null,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    addListener: vi.fn(),
    removeListener: vi.fn(),
    dispatchEvent: vi.fn(),
  })));
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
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
  vi.clearAllTimers();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  document.body.innerHTML = "";
});

describe("BankAccountsSection opportunity focus", () => {
  it("expands, scrolls to, and retains focus on the exact money-market account", async () => {
    act(() => {
      root?.render(<Harness />);
    });
    await flushEffects();

    act(() => {
      vi.advanceTimersByTime(100);
    });

    const focusedRow = document.activeElement as HTMLElement;
    expect(focusedRow.getAttribute("data-financial-row")).toBe("true");
    expect(focusedRow.getAttribute("role")).toBe("group");
    expect(focusedRow.getAttribute("aria-label")).toBe("Savings account Target money market");
    expect(focusedRow.textContent).toContain("Target money market");
    expect(focusedRow.textContent).toContain("0% APY");
    const editButton = focusedRow.querySelector<HTMLButtonElement>('button[aria-label="Edit Target money market"]');
    expect(editButton?.style.minHeight).toBe("44px");
    expect(editButton?.style.minWidth).toBe("44px");
    expect(focusedRow.tabIndex).toBe(-1);
    expect(focusedRow.style.boxShadow).toContain("inset 3px");

    const savingsHeader = Array.from(
      container?.querySelectorAll<HTMLElement>("[data-portfolio-category-row='true']") || []
    ).find((node) => node.textContent?.includes("Savings"));
    expect(savingsHeader?.dataset.expanded).toBe("true");
    expect(HTMLElement.prototype.scrollIntoView).toHaveBeenCalledWith({ behavior: "auto", block: "center" });

    act(() => {
      vi.advanceTimersByTime(2200);
    });

    expect(document.activeElement).toBe(focusedRow);
    expect(focusedRow.style.boxShadow).not.toContain("inset 3px");
  });

  it("keeps the row highlight bounded after the parent consumes the focus request", async () => {
    const onConsumed = vi.fn();
    act(() => {
      root?.render(<ConsumingFocusHarness onConsumed={onConsumed} />);
    });
    await flushEffects();

    act(() => {
      vi.advanceTimersByTime(100);
    });

    const focusedRow = document.activeElement as HTMLElement;
    expect(onConsumed).toHaveBeenCalledTimes(1);
    expect(focusedRow.textContent).toContain("Target money market");
    expect(focusedRow.style.boxShadow).toContain("inset 3px");

    act(() => {
      vi.advanceTimersByTime(2_099);
    });
    expect(focusedRow.style.boxShadow).toContain("inset 3px");

    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(document.activeElement).toBe(focusedRow);
    expect(focusedRow.style.boxShadow).not.toContain("inset 3px");
  });

  it("expands and focuses the current Savings section when the requested account is stale", async () => {
    const onConsumed = vi.fn();
    act(() => {
      root?.render(<MissingTargetHarness onConsumed={onConsumed} />);
    });
    await flushEffects();
    act(() => {
      vi.advanceTimersByTime(100);
    });

    const savingsHeader = Array.from(
      container?.querySelectorAll<HTMLElement>("[data-portfolio-category-row='true']") || []
    ).find((node) => node.textContent?.includes("Savings"));
    expect(savingsHeader?.dataset.expanded).toBe("true");
    expect(document.activeElement).toBe(savingsHeader);
    expect(onConsumed).toHaveBeenCalledTimes(1);
  });
});

async function openFocusedAccountEditor(accountId = "other-savings") {
  act(() => {
    root?.render(<Harness focusAccountId={accountId} />);
  });
  await flushEffects();
  act(() => {
    vi.advanceTimersByTime(100);
  });
  const accountName = accountId === "other-savings" ? "Other savings" : "Target money market";
  const editButton = container?.querySelector<HTMLButtonElement>(`button[aria-label="Edit ${accountName}"]`);
  expect(editButton).toBeTruthy();
  fireEvent.click(editButton as HTMLButtonElement);
  await flushEffects();
}

function lastSavedAccount(accountId = "other-savings") {
  const savedAccounts = mocks.setBankAccounts.mock.calls.at(-1)?.[0] as Array<Record<string, unknown>>;
  return savedAccounts.find((account) => account.id === accountId);
}

function saveAccountEdit() {
  const saveButton = Array.from(document.querySelectorAll<HTMLButtonElement>("button"))
    .find((button) => /save account/i.test(button.textContent || ""));
  expect(saveButton).toBeTruthy();
  fireEvent.click(saveButton as HTMLButtonElement);
}

function clickEditorButton(label: string) {
  const button = Array.from(document.querySelectorAll<HTMLButtonElement>("button"))
    .find((candidate) => candidate.textContent?.includes(label));
  expect(button).toBeTruthy();
  fireEvent.click(button as HTMLButtonElement);
}

describe("BankAccountsSection financial evidence timestamps", () => {
  it("does not attest APY or manual balance evidence when only notes change", async () => {
    await openFocusedAccountEditor();

    fireEvent.change(document.querySelector<HTMLInputElement>('input[aria-label="Account notes"]') as HTMLInputElement, {
      target: { value: "Emergency fund" },
    });
    saveAccountEdit();

    const savedAccount = lastSavedAccount();
    expect(savedAccount?.notes).toBe("Emergency fund");
    expect(savedAccount).not.toHaveProperty("apyObservedAt");
    expect(savedAccount).not.toHaveProperty("balanceObservedAt");
  });

  it("updates only APY evidence when APY changes", async () => {
    Object.assign(mocks.bankAccounts[0], {
      apyObservedAt: "2026-01-02T00:00:00.000Z",
      balanceObservedAt: "2026-01-03T00:00:00.000Z",
    });
    vi.setSystemTime(new Date("2026-07-21T14:30:00.000Z"));
    await openFocusedAccountEditor();

    fireEvent.change(document.querySelector<HTMLInputElement>('input[aria-label="APY percentage"]') as HTMLInputElement, {
      target: { value: "4.25" },
    });
    saveAccountEdit();

    expect(lastSavedAccount()).toMatchObject({
      apy: 4.25,
      apyObservedAt: "2026-07-21T14:30:00.100Z",
      balanceObservedAt: "2026-01-03T00:00:00.000Z",
    });
  });

  it("updates only manual-balance evidence when the manual balance changes", async () => {
    Object.assign(mocks.bankAccounts[0], {
      apyObservedAt: "2026-01-02T00:00:00.000Z",
      balanceObservedAt: "2026-01-03T00:00:00.000Z",
    });
    vi.setSystemTime(new Date("2026-07-21T14:30:00.000Z"));
    await openFocusedAccountEditor();

    fireEvent.change(document.querySelector<HTMLInputElement>('input[aria-label="Current account balance"]') as HTMLInputElement, {
      target: { value: "725" },
    });
    saveAccountEdit();

    expect(lastSavedAccount()).toMatchObject({
      balance: 725,
      balanceObservedAt: "2026-07-21T14:30:00.100Z",
      apyObservedAt: "2026-01-02T00:00:00.000Z",
    });
  });

  it("blocks partial numeric garbage instead of saving a parsed prefix", async () => {
    await openFocusedAccountEditor();

    const balanceInput = document.querySelector<HTMLInputElement>('input[aria-label="Current account balance"]') as HTMLInputElement;
    fireEvent.change(balanceInput, { target: { value: "725oops" } });
    const saveButton = Array.from(document.querySelectorAll<HTMLButtonElement>("button"))
      .find((button) => /save account/i.test(button.textContent || ""));

    expect(balanceInput.getAttribute("aria-invalid")).toBe("true");
    expect(document.getElementById(balanceInput.getAttribute("aria-describedby") || "")?.textContent)
      .toContain("valid balance");
    expect(saveButton?.disabled).toBe(true);
    saveAccountEdit();
    expect(mocks.setBankAccounts).not.toHaveBeenCalled();
  });

  it("re-attests an unchanged APY only after explicit confirmation", async () => {
    Object.assign(mocks.bankAccounts[0], {
      apyObservedAt: "2026-01-02T00:00:00.000Z",
      balanceObservedAt: "2026-01-03T00:00:00.000Z",
    });
    vi.setSystemTime(new Date("2026-07-21T14:30:00.000Z"));
    await openFocusedAccountEditor();

    clickEditorButton("Confirm Current APY");
    saveAccountEdit();

    expect(lastSavedAccount()).toMatchObject({
      apy: 3,
      apyObservedAt: "2026-07-21T14:30:00.100Z",
      balanceObservedAt: "2026-01-03T00:00:00.000Z",
    });
  });

  it("re-attests an unchanged manual balance only after explicit confirmation", async () => {
    Object.assign(mocks.bankAccounts[0], {
      apyObservedAt: "2026-01-02T00:00:00.000Z",
      balanceObservedAt: "2026-01-03T00:00:00.000Z",
    });
    vi.setSystemTime(new Date("2026-07-21T14:30:00.000Z"));
    await openFocusedAccountEditor();

    clickEditorButton("Confirm Current Balance");
    saveAccountEdit();

    expect(lastSavedAccount()).toMatchObject({
      balance: 500,
      balanceObservedAt: "2026-07-21T14:30:00.100Z",
      apyObservedAt: "2026-01-02T00:00:00.000Z",
    });
  });

  it("updates balance evidence while a disconnected Plaid account uses manual fallback", async () => {
    Object.assign(mocks.bankAccounts[0], {
      _plaidAccountId: "plaid-account",
      _plaidConnectionId: "plaid-connection",
      _plaidBalance: 500,
      balanceObservedAt: "2026-01-03T00:00:00.000Z",
    });
    mocks.connections.push({ id: "plaid-connection", _needsReconnect: true });
    vi.setSystemTime(new Date("2026-07-21T14:30:00.000Z"));
    await openFocusedAccountEditor();

    fireEvent.change(document.querySelector<HTMLInputElement>('input[aria-label="Current account balance"]') as HTMLInputElement, {
      target: { value: "650" },
    });
    saveAccountEdit();

    expect(lastSavedAccount()).toMatchObject({
      balance: 650,
      balanceObservedAt: "2026-07-21T14:30:00.100Z",
    });
  });
});
