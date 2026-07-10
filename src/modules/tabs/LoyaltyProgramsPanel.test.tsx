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

    click(byLabel<HTMLButtonElement>("Update World of Hyatt balance"));
    change(byLabel<HTMLInputElement>("New World of Hyatt balance"), "13500");
    click(byLabel<HTMLButtonElement>("Save World of Hyatt balance"));
    await flush();

    expect((dbStore.get("loyalty-programs") as Array<{ balance: number }>)[0]?.balance).toBe(13500);
    expect(trackUpdated).toHaveBeenCalledWith(expect.objectContaining({ source: "quick_balance" }));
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

    click(buttonByText("Details"));
    change(byLabel<HTMLInputElement>("Elite tier"), "Discoverist");
    click(buttonByText("Save changes"));
    await flush();
    expect(container?.textContent).toContain("Discoverist");

    const checkbox = container?.querySelector('input[type="checkbox"]') as HTMLInputElement;
    click(checkbox);
    expect(onIncludeInNetWorthChange).toHaveBeenCalledWith(true);

    click(buttonByText("Delete"));
    await flush();
    expect(container?.textContent).not.toContain("22,000 pts");
    expect(dbStore.get("loyalty-programs")).toEqual([]);
  });
});
