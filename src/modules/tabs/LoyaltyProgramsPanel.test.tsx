/* @vitest-environment jsdom */

import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { T } from "../constants.js";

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

async function renderPanel(props: React.ComponentProps<typeof LoyaltyProgramsPanel> = {}) {
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => {
    root?.render(<LoyaltyProgramsPanel proEnabled {...props} />);
    await Promise.resolve();
  });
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

function elementByText(text: string) {
  const element = Array.from(container?.querySelectorAll("*") || []).find((candidate) => candidate.textContent?.trim() === text);
  expect(element).toBeTruthy();
  return element as HTMLElement;
}

function normalizedColor(color: string) {
  const element = document.createElement("div");
  element.style.color = color;
  return element.style.color;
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
  it("hides zero-value loyalty details until a balance is tracked", async () => {
    await renderPanel();
    await flush();

    expect(document.querySelector('[data-rewards-metric-grid="loyalty-programs"]')).toBeNull();
    expect(document.querySelector('[data-loyalty-net-worth-toggle="true"]')).toBeNull();
    expect(container?.textContent).not.toContain("Add your first airline");
    expect(container?.querySelector('[data-rewards-tracker-body="true"]')?.textContent).toContain(
      "Track loyalty balances, redemption values, and expiration risk in one place."
    );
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
    expect(row?.querySelector('[data-loyalty-program-logo-fallback="World of Hyatt"]')).toBeTruthy();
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

  it("keeps routine loyalty information calm while preserving real expiration risk", async () => {
    const nearRiskDate = new Date(Date.now() + 10 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
    await renderPanel({
      demoPrograms: [
        {
          id: "delta",
          name: "Delta SkyMiles",
          type: "airline",
          balance: 34000,
          expirationMode: "none",
          status: "active",
        },
        {
          id: "hyatt",
          name: "World of Hyatt",
          type: "hotel",
          balance: 19500,
          eliteTier: "Discoverist",
          expirationMode: "fixed",
          expiresAt: nearRiskDate,
          status: "active",
        },
      ],
    });

    expect(container?.textContent).toContain("Airline");
    expect(container?.textContent).toContain("Discoverist");
    const deltaRow = container?.querySelector<HTMLElement>('[data-loyalty-program-row="delta"]');
    expect(deltaRow?.textContent).toContain("Airline");
    expect(deltaRow?.textContent).toContain("Estimate unavailable");
    expect(deltaRow?.textContent).toContain("No expiration risk set");
    expect(elementByText("No expiration risk set").style.color).toBe(normalizedColor(T.text.secondary));

    const riskLine = Array.from(container?.querySelectorAll("span") || []).find((candidate) => (
      !candidate.querySelector("span") && /days until expiration$/.test(candidate.textContent?.trim() || "")
    ));
    expect(riskLine).toBeTruthy();
    expect(riskLine?.parentElement?.style.color).toBe(normalizedColor(T.status.amber));

    const estimateLabel = elementByText("Est. value");
    expect((estimateLabel.parentElement?.children.item(1) as HTMLElement | null)?.style.color).toBe(normalizedColor(T.status.green));
    expect(container?.querySelectorAll("[data-loyalty-program-logo-fallback]")).toHaveLength(2);
  });

  it("falls back to the Gift glyph when a program logo fails", async () => {
    await renderPanel({
      demoPrograms: [{
        id: "hyatt",
        name: "World of Hyatt",
        type: "hotel",
        balance: 19500,
        logoUrl: "https://images.example.com/hyatt.png",
        expirationMode: "none",
        status: "active",
      }],
    });

    const logo = container?.querySelector('[data-loyalty-program-logo="World of Hyatt"]');
    expect(logo).toBeTruthy();
    act(() => logo?.dispatchEvent(new Event("error")));
    expect(container?.querySelector('[data-loyalty-program-logo-fallback="World of Hyatt"] svg')).toBeTruthy();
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

    const addProgramButton = buttonByText("Add");
    expect(addProgramButton.dataset.variant).toBe("tertiary");
    click(addProgramButton);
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
    expect(toggle.textContent).toContain("+$363.00");
    expect(toggle.textContent).toContain("Future audit snapshots");

    click(buttonByText("Delete"));
    await flush();
    expect(container?.textContent).not.toContain("22,000 pts");
    expect(dbStore.get("loyalty-programs")).toEqual([]);
  });

  it("keeps cancellation and required validation inside the top-layer sheet", async () => {
    await renderPanel();

    click(buttonByText("Add"));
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
    expect(dbStore.has("loyalty-programs")).toBe(false);
  });

  it("sorts program choices and only shows custom fields for Other", async () => {
    await renderPanel();

    click(buttonByText("Add"));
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

    click(buttonByText("Add"));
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

    click(buttonByText("Add"));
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

  it("tracks transferable card rewards manually and resets them on an official update", async () => {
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

    click(buttonByText("Add"));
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

    expect(row?.textContent).toContain("10,300 pts");
    expect(row?.textContent).toContain("10,000 official + 300 est.");
    expect(row?.textContent).toContain("1 purchases");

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
