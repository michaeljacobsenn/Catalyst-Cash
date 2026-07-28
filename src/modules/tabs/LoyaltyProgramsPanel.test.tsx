/* @vitest-environment jsdom */

import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { dbStore, toast, trackAdded, trackUpdated } = vi.hoisted(() => ({
  dbStore: new Map<string, unknown>(),
  toast: { info: vi.fn(), success: vi.fn() },
  trackAdded: vi.fn(async () => true),
  trackUpdated: vi.fn(async () => true),
}));

vi.mock("../utils.js", () => ({
  db: {
    get: vi.fn(async (key: string) => dbStore.get(key) ?? null),
    set: vi.fn(async (key: string, value: unknown) => {
      dbStore.set(key, value);
      return true;
    }),
  },
}));
vi.mock("../Toast.js", () => ({ useToast: () => toast }));
vi.mock("../subscription.js", () => ({ shouldShowGating: () => true }));
vi.mock("../hooks/usePersistentImageSource.js", () => ({
  usePersistentImageSource: (source: string | null) => ({ src: source, isObjectUrl: false, fallBackToNetwork: () => false, markLoaded: () => {} }),
}));
vi.mock("../loyaltyAnalytics.js", () => ({
  trackLoyaltyProgramAdded: trackAdded,
  trackLoyaltyBalanceUpdated: trackUpdated,
}));

import LoyaltyProgramsPanel from "./LoyaltyProgramsPanel.js";

globalThis.IS_REACT_ACT_ENVIRONMENT = true;
let root: Root | null = null;
let container: HTMLDivElement | null = null;
let panelProps: React.ComponentProps<typeof LoyaltyProgramsPanel> = {};
let nextEntryRequestId = 0;

function renderCurrentPanel() {
  root?.render(<LoyaltyProgramsPanel proEnabled {...panelProps} />);
}

async function renderPanel(props: React.ComponentProps<typeof LoyaltyProgramsPanel> = {}) {
  panelProps = props;
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => {
    renderCurrentPanel();
    await Promise.resolve();
  });
}

async function rerenderPanel(props: Partial<React.ComponentProps<typeof LoyaltyProgramsPanel>>) {
  panelProps = { ...panelProps, ...props };
  await act(async () => {
    renderCurrentPanel();
    await Promise.resolve();
  });
}

async function requestAddPoints() {
  const entryRequest = {
    id: ++nextEntryRequestId,
    target: "points" as const,
  };
  await rerenderPanel({ entryRequest });
  await flush();
  return entryRequest;
}

async function flush() {
  await act(async () => {
    await Promise.resolve();
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

function byLabel<T extends Element>(label: string) {
  const element = document.querySelector(`[aria-label="${label}"]`) as T | null;
  expect(element).toBeTruthy();
  return element as T;
}

function buttonByText(text: string) {
  const button = Array.from(document.querySelectorAll("button")).find((candidate) => candidate.textContent?.trim() === text);
  expect(button).toBeTruthy();
  return button as HTMLButtonElement;
}

function click(element: Element) {
  act(() => element.dispatchEvent(new MouseEvent("click", { bubbles: true })));
}

function change(element: HTMLInputElement | HTMLSelectElement, value: string) {
  act(() => {
    const prototype = element instanceof HTMLSelectElement ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(prototype, "value")?.set?.call(element, value);
    element.dispatchEvent(new Event(element instanceof HTMLSelectElement ? "change" : "input", { bubbles: true }));
  });
}

afterEach(() => {
  if (root) act(() => root?.unmount());
  root = null;
  container?.remove();
  container = null;
  panelProps = {};
  nextEntryRequestId = 0;
  (window as Window & { __privacyMode?: boolean }).__privacyMode = false;
  vi.restoreAllMocks();
});

beforeEach(() => {
  (window as Window & { __privacyMode?: boolean }).__privacyMode = false;
  dbStore.clear();
  toast.info.mockClear();
  toast.success.mockClear();
  trackAdded.mockClear();
  trackUpdated.mockClear();
  vi.spyOn(window, "confirm").mockReturnValue(true);
});

describe("LoyaltyProgramsPanel", () => {
  it("hides the blank points header while the universal request opens its editor", async () => {
    await renderPanel({ activeCreditCards: [] });
    await flush();

    const header = container?.querySelector<HTMLElement>('[data-rewards-tracker-section-header="loyalty-balances"]');
    const disclosure = container?.querySelector<HTMLButtonElement>('[data-rewards-section-disclosure="loyalty-balances"]');
    const content = container?.querySelector<HTMLElement>('[data-rewards-section-content="loyalty-balances"]');
    expect(document.querySelector('[data-rewards-metric-grid="loyalty-programs"]')).toBeNull();
    expect(document.querySelector('[data-loyalty-net-worth-toggle="true"]')).toBeNull();
    expect(header).toBeNull();
    expect(disclosure).toBeNull();
    expect(content?.hidden).toBe(true);
    expect(container?.textContent).not.toContain("Track loyalty balances, redemption values, and expiration risk in one place.");
    expect(Array.from(container?.querySelectorAll("button") || []).some((button) => button.textContent?.trim() === "Add")).toBe(false);

    await requestAddPoints();

    expect(container?.querySelector('[data-rewards-tracker-section-header="loyalty-balances"]')).toBeNull();
    expect(container?.querySelector('[data-rewards-section-disclosure="loyalty-balances"]')).toBeNull();
    expect(content?.hidden).toBe(true);
    expect(document.body.querySelector('[data-rewards-entry-sheet="true"]')?.getAttribute("aria-label")).toBe("Add loyalty balance");
    expect(document.body.querySelector('[data-loyalty-program-form="true"]')).toBeTruthy();
  });

  it("keeps manual Points entry free beyond the former program-count gate", async () => {
    dbStore.set("loyalty-programs", [
      { id: "one", name: "Program One", type: "other", balance: 100, expirationMode: "none", status: "active" },
      { id: "two", name: "Program Two", type: "other", balance: 200, expirationMode: "none", status: "active" },
      { id: "three", name: "Program Three", type: "other", balance: 300, expirationMode: "none", status: "active" },
    ]);
    const onUpgrade = vi.fn();
    await renderPanel({ proEnabled: false, onUpgrade });
    await flush();

    await requestAddPoints();

    expect(document.body.querySelector('[data-rewards-entry-sheet="true"]')?.getAttribute("aria-label")).toBe("Add loyalty balance");
    expect(document.body.querySelector('[data-loyalty-program-form="true"]')).toBeTruthy();
    expect(onUpgrade).not.toHaveBeenCalled();
    expect(toast.info).not.toHaveBeenCalledWith(expect.stringContaining("Free tracks up to"));
  });

  it("sets an official balance from the list with one open action and one save action", async () => {
    dbStore.set("loyalty-programs", [{
      id: "hyatt",
      catalogId: "world-of-hyatt",
      name: "World of Hyatt",
      type: "hotel",
      balance: 12000,
      rewardCurrency: "HYATT_POINTS",
      expirationMode: "none",
      status: "active",
    }]);
    await renderPanel();
    await flush();

    const row = document.querySelector<HTMLElement>('[data-loyalty-program-row="hyatt"]');
    expect(container?.querySelector('[data-rewards-tracker-body="true"]')).toBeNull();
    expect(row?.textContent).toContain("Hotel");
    expect(row?.textContent).not.toContain("hotel");
    expect(row?.querySelector('[data-loyalty-program-logo="World of Hyatt"]')).toBeTruthy();
    expect(row?.querySelector('[data-loyalty-program-logo-fallback="World of Hyatt"]')).toBeNull();
    const risk = row?.querySelector('[data-loyalty-row-risk="true"]');
    const actions = row?.querySelector('[data-loyalty-row-actions="true"]');
    expect(risk?.nextElementSibling).toBe(actions);
    expect(row?.querySelector('[aria-label="Set official World of Hyatt balance"]')?.textContent).toBe("Official");

    click(byLabel<HTMLButtonElement>("Set official World of Hyatt balance"));
    change(byLabel<HTMLInputElement>("New World of Hyatt official balance"), "13,500");
    const saveBalanceButton = byLabel<HTMLButtonElement>("Save World of Hyatt official balance");
    expect(saveBalanceButton.dataset.variant).toBe("tertiary");
    expect(saveBalanceButton.closest("form")?.dataset.loyaltyQuickBalance).toBe("true");
    click(saveBalanceButton);
    await flush();

    expect((dbStore.get("loyalty-programs") as Array<{ balance: number }>)[0]?.balance).toBe(13500);
    expect(trackUpdated).toHaveBeenCalledWith(expect.objectContaining({ source: "official_balance" }));
  });

  it("masks loyalty balances, points totals, and estimated value in Privacy Mode", async () => {
    (window as Window & { __privacyMode?: boolean }).__privacyMode = true;
    dbStore.set("loyalty-programs", [{
      id: "hyatt-private",
      catalogId: "world-of-hyatt",
      name: "World of Hyatt",
      type: "hotel",
      balance: 19500,
      rewardCurrency: "HYATT_POINTS",
      expirationMode: "none",
      status: "active",
    }]);

    await renderPanel();
    await flush();

    expect(container?.textContent).toContain("•••••• pts");
    expect(container?.textContent).toContain("$••••••");
    expect(container?.textContent).not.toContain("19,500");
    expect(container?.textContent).not.toContain("$312.00");
  });

  it("keeps the net-worth switch compact and aligned with its value", async () => {
    await renderPanel({ includeInNetWorth: true, demoPrograms: [{ id: "hyatt", name: "World of Hyatt", type: "hotel", balance: 1000 }] });

    const netWorthSwitch = byLabel<HTMLButtonElement>("Include estimated points value in net worth");
    const track = netWorthSwitch.querySelector<HTMLElement>('span[aria-hidden="true"]');
    const knob = track?.querySelector<HTMLElement>("span");
    expect(netWorthSwitch.style.gridTemplateColumns).toBe("36px minmax(0, 1fr) auto");
    expect(track?.style.width).toBe("34px");
    expect(track?.style.justifyContent).toBe("flex-end");
    expect(knob?.style.width).toBe("14px");
  });

  it("adds, edits, deletes, and toggles the net-worth estimate", async () => {
    const onIncludeInNetWorthChange = vi.fn();
    await renderPanel({ onIncludeInNetWorthChange });

    await requestAddPoints();
    const addSheet = document.body.querySelector<HTMLElement>("[data-rewards-entry-sheet=\"true\"]");
    expect(addSheet?.getAttribute("aria-label")).toBe("Add loyalty balance");
    expect(container?.querySelector("[data-loyalty-program-form=\"true\"]")).toBeNull();
    expect(addSheet?.querySelector("[data-loyalty-program-form=\"true\"]")).toBeTruthy();
    change(byLabel<HTMLSelectElement>("Select Program"), "world-of-hyatt");
    change(byLabel<HTMLInputElement>("Point balance"), "22000");
    click(buttonByText("Save program"));
    await flush();

    expect(container?.textContent).toContain("22,000 pts");
    expect(trackAdded).toHaveBeenCalledWith(expect.objectContaining({ source: "catalog" }));

    click(buttonByText("Details"));
    expect(document.body.querySelector("[data-rewards-entry-sheet=\"true\"]")?.getAttribute("aria-label")).toBe("Edit loyalty balance");
    change(byLabel<HTMLInputElement>("Elite tier"), "Discoverist");
    click(buttonByText("Save changes"));
    await flush();
    expect(container?.textContent).toContain("Discoverist");

    const toggle = byLabel<HTMLButtonElement>("Include estimated points value in net worth");
    expect(toggle.getAttribute("aria-checked")).toBe("false");
    click(toggle);
    expect(onIncludeInNetWorthChange).toHaveBeenCalledWith(true);
    expect(toggle.getAttribute("aria-checked")).toBe("true");
    expect(toggle.textContent).toContain("+$0.00");
    expect(toggle.textContent).toContain("Future audit snapshots");

    click(buttonByText("Delete"));
    await flush();
    expect(container?.textContent).not.toContain("22,000 pts");
    expect(dbStore.get("loyalty-programs")).toEqual([]);
  });

  it("keeps cancellation and required validation inside the top-layer sheet", async () => {
    await renderPanel();

    const entryRequest = await requestAddPoints();
    const form = document.body.querySelector<HTMLFormElement>("[data-loyalty-program-form=\"true\"]");
    expect(form?.closest("[data-rewards-entry-sheet=\"true\"]")).toBeTruthy();
    expect(form?.checkValidity()).toBe(false);

    click(buttonByText("Save program"));
    expect(document.body.querySelector("[data-rewards-entry-sheet=\"true\"]")).toBeTruthy();
    expect(dbStore.has("loyalty-programs")).toBe(false);

    change(byLabel<HTMLSelectElement>("Select Program"), "world-of-hyatt");
    change(byLabel<HTMLInputElement>("Point balance"), "12500");
    change(byLabel<HTMLSelectElement>("Expiration tracking"), "fixed");
    expect(form?.checkValidity()).toBe(false);
    change(byLabel<HTMLInputElement>("Expiration date"), "2027-01-31");
    expect(form?.checkValidity()).toBe(true);

    click(buttonByText("Cancel"));
    expect(document.body.querySelector("[data-rewards-entry-sheet=\"true\"]")).toBeNull();

    await rerenderPanel({ entryRequest });
    expect(document.body.querySelector("[data-rewards-entry-sheet=\"true\"]")).toBeNull();
    expect(dbStore.has("loyalty-programs")).toBe(false);
  });

  it("sorts program choices and only shows custom fields for Other", async () => {
    await renderPanel();

    await requestAddPoints();
    const programSelect = byLabel<HTMLSelectElement>("Select Program");
    const optionLabels = Array.from(programSelect.options, (option) => option.text);
    expect(optionLabels).toEqual([...optionLabels].sort((left, right) => left.localeCompare(right)));
    expect(document.querySelector('[aria-label="Program name"]')).toBeTruthy();

    change(programSelect, "world-of-hyatt");
    expect(document.querySelector('[aria-label="Program name"]')).toBeNull();
    expect(document.querySelector('[aria-label="Program type"]')).toBeNull();

    change(programSelect, "");
    expect(document.querySelector('[aria-label="Program name"]')).toBeTruthy();
    expect(document.querySelector('[aria-label="Program type"]')).toBeTruthy();
  });

  it("keeps card-earned balance estimates behind Pro", async () => {
    const onUpgrade = vi.fn();
    await renderPanel({
      proEnabled: false,
      onUpgrade,
      activeCreditCards: [{
        id: "sapphire",
        institution: "Chase",
        name: "Chase Sapphire Preferred",
        _plaidAccountId: "plaid-sapphire",
      }],
    });

    await requestAddPoints();
    change(byLabel<HTMLSelectElement>("Select Program"), "chase-ultimate-rewards");
    change(byLabel<HTMLInputElement>("Point balance"), "10000");
    const toggle = byLabel<HTMLButtonElement>("Estimate points from card activity");
    click(toggle);

    expect(toggle.getAttribute("aria-checked")).toBe("false");
    expect(toggle.querySelector<HTMLElement>("span")?.style.transform).toBe("translateX(20px)");
    await act(async () => new Promise((resolve) => setTimeout(resolve, 320)));
    expect(toggle.querySelector<HTMLElement>("span")?.style.transform).toBe("translateX(0)");
    expect(toast.info).toHaveBeenCalledWith("Card-earned balance estimates are a Pro feature.");
    expect(onUpgrade).toHaveBeenCalledTimes(1);
    expect(document.querySelector('[aria-label="Linked card for estimate"]')).toBeNull();
  });

  it("bounces the estimate switch off when no eligible card exists", async () => {
    await renderPanel({ activeCreditCards: [] });

    await requestAddPoints();
    change(byLabel<HTMLSelectElement>("Select Program"), "world-of-hyatt");
    const toggle = byLabel<HTMLButtonElement>("Estimate points from card activity");
    click(toggle);

    expect(toggle.getAttribute("aria-checked")).toBe("false");
    expect(toggle.querySelector<HTMLElement>("span")?.style.transform).toBe("translateX(20px)");
    expect(document.querySelector('[aria-label="Linked card for estimate"]')).toBeNull();
    expect(toast.info).toHaveBeenCalledWith("No linked card directly earns this program's currency. Link or identify the exact card product first.");

    await act(async () => new Promise((resolve) => setTimeout(resolve, 320)));
    expect(toggle.querySelector<HTMLElement>("span")?.style.transform).toBe("translateX(0)");
  });

  it("tracks transferable card rewards without applying unverified earn rates and resets on an official update", async () => {
    const chaseCard = {
      id: "sapphire",
      institution: "Chase",
      name: "Chase Sapphire Preferred",
      _plaidAccountId: "plaid-sapphire",
    };
    await renderPanel({
      activeCreditCards: [chaseCard],
      transactions: [{
        id: "future-dining",
        date: "2099-01-02",
        amount: 100,
        category: "dining",
        merchantName: "Local Cafe",
        linkedCardId: "sapphire",
      }],
    });

    await requestAddPoints();
    change(byLabel<HTMLSelectElement>("Select Program"), "chase-ultimate-rewards");
    change(byLabel<HTMLInputElement>("Point balance"), "10000");
    click(byLabel<HTMLButtonElement>("Estimate points from card activity"));
    change(byLabel<HTMLSelectElement>("Linked card for estimate"), "sapphire");
    click(buttonByText("Save program"));
    await flush();

    const row = document.querySelector<HTMLElement>('[data-loyalty-program-row]');
    expect(row?.textContent).toContain("Card rewards");
    expect(row?.textContent).toContain("Estimated");
    expect(row?.textContent).toContain("10,000 official + 0 est.");

    click(byLabel<HTMLButtonElement>("Update Chase Ultimate Rewards estimate"));
    await flush();

    expect(row?.textContent).toContain("10,000 pts");
    expect(row?.textContent).toContain("10,000 official + 0 est.");
    expect(toast.success).toHaveBeenCalledWith(expect.stringContaining("1 not counted"));
    expect(row?.textContent).not.toContain("10,300 pts");

    click(byLabel<HTMLButtonElement>("Set official Chase Ultimate Rewards balance"));
    change(byLabel<HTMLInputElement>("New Chase Ultimate Rewards official balance"), "12000");
    click(byLabel<HTMLButtonElement>("Save Chase Ultimate Rewards official balance"));
    await flush();

    expect(row?.textContent).toContain("12,000 pts");
    expect(row?.textContent).toContain("12,000 official + 0 est.");
    expect(trackUpdated).toHaveBeenCalledWith(expect.objectContaining({ source: "official_balance" }));
  });

  it("renders the saved net-worth preference and can turn it off", async () => {
    const onIncludeInNetWorthChange = vi.fn();
    dbStore.set("loyalty-programs", [{
      id: "hyatt",
      catalogId: "world-of-hyatt",
      name: "World of Hyatt",
      type: "hotel",
      balance: 12000,
      rewardCurrency: "HYATT_POINTS",
      expirationMode: "none",
      status: "active",
    }]);
    await renderPanel({ includeInNetWorth: true, onIncludeInNetWorthChange });
    await flush();

    const toggle = byLabel<HTMLButtonElement>("Include estimated points value in net worth");
    expect(toggle.getAttribute("aria-checked")).toBe("true");
    click(toggle);

    expect(onIncludeInNetWorthChange).toHaveBeenCalledWith(false);
    expect(toggle.getAttribute("aria-checked")).toBe("false");
    expect(toggle.textContent).toContain("Off");
  });
});
