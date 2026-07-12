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
  usePersistentImageSource: (source: string | null) => ({ src: source, isObjectUrl: false, fallBackToNetwork: () => false }),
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
  const element = container?.querySelector(`[aria-label="${label}"]`) as T | null;
  expect(element).toBeTruthy();
  return element as T;
}

function buttonByText(text: string) {
  const button = Array.from(container?.querySelectorAll("button") || []).find((candidate) => candidate.textContent?.trim() === text);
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
  vi.restoreAllMocks();
});

beforeEach(() => {
  dbStore.clear();
  toast.info.mockClear();
  toast.success.mockClear();
  trackAdded.mockClear();
  trackUpdated.mockClear();
  vi.spyOn(window, "confirm").mockReturnValue(true);
});

describe("LoyaltyProgramsPanel", () => {
  it("updates a balance from the list with one open action and one save action", async () => {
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

    const actions = container?.querySelector('[data-loyalty-program-actions="hyatt"]');
    expect(actions?.closest(".measured-collapse")?.getAttribute("data-collapsed")).toBe("true");
    const summary = byLabel<HTMLButtonElement>("Toggle World of Hyatt actions");
    expect(summary.style.justifyItems).toBe("stretch");
    expect(summary.style.alignItems).toBe("stretch");
    click(summary);
    expect(actions?.closest(".measured-collapse")?.getAttribute("data-collapsed")).toBe("false");

    const actionGrid = actions?.querySelector('[data-loyalty-program-action-grid="true"]') as HTMLElement | null;
    expect(actionGrid?.style.display).toBe("grid");
    expect(actionGrid?.style.gridTemplateColumns).toContain("repeat(2");
    expect(actionGrid?.querySelectorAll("button")).toHaveLength(3);
    expect(Array.from(actionGrid?.querySelectorAll("button") || []).every((button) => button.style.width === "100%")).toBe(true);

    const updateButton = byLabel<HTMLButtonElement>("Update World of Hyatt balance");
    expect(updateButton.dataset.variant).toBe("tertiary");
    expect(updateButton.querySelector("svg")).toBeTruthy();
    click(updateButton);
    change(byLabel<HTMLInputElement>("New World of Hyatt balance"), "13500");
    click(byLabel<HTMLButtonElement>("Save World of Hyatt balance"));
    await flush();

    expect((dbStore.get("loyalty-programs") as Array<{ balance: number }>)[0]?.balance).toBe(13500);
    expect(trackUpdated).toHaveBeenCalledWith(expect.objectContaining({ source: "quick_balance" }));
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
    expect(byLabel<HTMLButtonElement>("Toggle Delta SkyMiles actions").textContent).toContain("Airline · Estimate unavailable · No expiration risk set");
    expect(elementByText("No expiration risk set").style.color).toBe(normalizedColor(T.text.dim));

    const riskLine = Array.from(container?.querySelectorAll("span") || []).find((candidate) => (
      !candidate.querySelector("span") && /days until expiration$/.test(candidate.textContent?.trim() || "")
    ));
    expect(riskLine).toBeTruthy();
    expect(riskLine?.style.color).toBe(normalizedColor(T.status.amber));

    const estimateLabel = elementByText("Est. value");
    expect((estimateLabel.parentElement?.children.item(1) as HTMLElement | null)?.style.color).toBe(normalizedColor(T.text.primary));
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

  it("anchors the switch knob independently of global button alignment", async () => {
    await renderPanel({ includeInNetWorth: true });

    const netWorthSwitch = byLabel<HTMLButtonElement>("Include estimated points value in net worth");
    const knob = netWorthSwitch.querySelector("span") as HTMLSpanElement | null;
    expect(netWorthSwitch.style.position).toBe("relative");
    expect(knob?.style.position).toBe("absolute");
    expect(knob?.style.left).toBe("3px");
    expect(knob?.style.top).toBe("50%");
    expect(knob?.style.transform).toContain("translateX(20px)");
    expect(knob?.style.transform).toContain("translateY(-50%)");
  });

  it("orders program pickers alphabetically with custom first and other last", async () => {
    await renderPanel();
    const addProgramButton = buttonByText("Add program");
    expect(addProgramButton.dataset.variant).toBe("tertiary");
    expect(addProgramButton.querySelector("svg")).toBeTruthy();
    click(addProgramButton);

    const commonOptions = Array.from(byLabel<HTMLSelectElement>("Common program").options).map((option) => option.text);
    expect(commonOptions[0]).toBe("Custom program");
    expect(commonOptions.slice(1)).toEqual([...commonOptions.slice(1)].sort((left, right) => left.localeCompare(right)));

    const typeOptions = Array.from(byLabel<HTMLSelectElement>("Program type").options).map((option) => option.text);
    expect(typeOptions).toEqual(["Airline", "Hotel", "Rental", "Other"]);
  });

  it("adds, edits, deletes, and toggles the net-worth estimate", async () => {
    const onIncludeInNetWorthChange = vi.fn();
    await renderPanel({ onIncludeInNetWorthChange });

    click(buttonByText("Add program"));
    change(byLabel<HTMLSelectElement>("Common program"), "world-of-hyatt");
    change(byLabel<HTMLInputElement>("Point balance"), "22000");
    click(buttonByText("Save program"));
    await flush();

    expect(container?.textContent).toContain("22,000 pts");
    expect(trackAdded).toHaveBeenCalledWith(expect.objectContaining({ source: "catalog" }));

    click(byLabel<HTMLButtonElement>("Toggle World of Hyatt actions"));
    click(buttonByText("Details"));
    change(byLabel<HTMLInputElement>("Elite tier"), "Discoverist");
    click(buttonByText("Save changes"));
    await flush();
    expect(container?.textContent).toContain("Discoverist");

    const netWorthSwitch = byLabel<HTMLButtonElement>("Include estimated points value in net worth");
    expect(netWorthSwitch.getAttribute("role")).toBe("switch");
    expect(netWorthSwitch.getAttribute("aria-checked")).toBe("false");
    expect(container?.querySelector('input[type="checkbox"]')).toBeNull();
    expect(container?.textContent).toContain("lands with your next audit snapshot");
    click(netWorthSwitch);
    expect(onIncludeInNetWorthChange).toHaveBeenCalledWith(true);

    click(buttonByText("Delete"));
    await flush();
    expect(container?.textContent).not.toContain("22,000 pts");
    expect(dbStore.get("loyalty-programs")).toEqual([]);
  });
});
