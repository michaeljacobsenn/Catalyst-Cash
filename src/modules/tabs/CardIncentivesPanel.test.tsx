/* @vitest-environment jsdom */

import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { dbStore, toast } = vi.hoisted(() => ({
  dbStore: new Map<string, unknown>(),
  toast: { warning: vi.fn(), success: vi.fn(), info: vi.fn() },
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
vi.mock("../haptics.js", () => ({
  haptic: { success: vi.fn(), warning: vi.fn(), selection: vi.fn() },
}));

import { summarizeCardIncentiveValues } from "../cardIncentives.js";
import CardIncentivesPanel from "./CardIncentivesPanel.js";

globalThis.IS_REACT_ACT_ENVIRONMENT = true;
let root: Root | null = null;
let container: HTMLDivElement | null = null;

async function renderPanel() {
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => {
    root?.render(
      <CardIncentivesPanel
        activeCreditCards={[{
          id: "discover",
          institution: "Discover",
          name: "Discover it Cash Back",
          ownedSince: "2026-07-13",
        }]}
        transactions={[{
          id: "purchase",
          date: "2026-07-13",
          amount: 100,
          category: "shopping",
          description: "Eligible purchase",
          linkedCardId: "discover",
        }]}
      />
    );
    await Promise.resolve();
  });
}

async function flush() {
  await act(async () => {
    await Promise.resolve();
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

function buttonByText(text: string, scope: ParentNode = document) {
  const button = Array.from(scope.querySelectorAll("button")).find(
    (candidate) => candidate.textContent?.trim() === text
  );
  expect(button).toBeTruthy();
  return button as HTMLButtonElement;
}

function byLabel<T extends Element>(label: string) {
  const element = document.querySelector(`[aria-label="${label}"]`) as T | null;
  expect(element).toBeTruthy();
  return element as T;
}

function click(element: Element) {
  act(() => element.dispatchEvent(new MouseEvent("click", { bubbles: true })));
}

function change(element: HTMLInputElement, value: string) {
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(element, value);
    element.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

afterEach(() => {
  if (root) act(() => root?.unmount());
  root = null;
  container?.remove();
  container = null;
  document.body.innerHTML = "";
  document.body.style.cssText = "";
  document.documentElement.style.cssText = "";
  vi.restoreAllMocks();
});

beforeEach(() => {
  dbStore.clear();
  toast.warning.mockClear();
  toast.success.mockClear();
  vi.spyOn(window, "confirm").mockReturnValue(true);
  vi.spyOn(window, "scrollTo").mockImplementation(() => {});
});

describe("CardIncentivesPanel", () => {
  it("drives add, validation, edit-cancel, posting confirmation, archive, and cancellation through the shared sheet", async () => {
    await renderPanel();
    await flush();

    click(buttonByText("Add"));
    click(byLabel<HTMLButtonElement>("Track Unlimited Cashback Match for Discover it Cash Back"));
    expect(document.querySelector('[data-rewards-entry-sheet="true"]')).toBeTruthy();

    click(buttonByText("Start tracking"));
    expect(toast.warning).toHaveBeenCalledWith(
      "Enter the account-open date and the exact issuer match-end date."
    );

    click(byLabel<HTMLButtonElement>("Issuer match end date"));
    click(buttonByText("Today"));
    click(byLabel<HTMLInputElement>("Confirm new cardmember incentive eligibility"));
    click(buttonByText("Start tracking"));
    await flush();

    let stored = dbStore.get("cw-card-incentives") as Array<Record<string, unknown>>;
    expect(stored).toHaveLength(1);
    expect(stored[0]).toMatchObject({
      kind: "earnings_match",
      cardId: "discover",
      accountOpenedAt: "2026-07-13",
      matchEndsAt: "2026-07-13",
      status: "tracking",
    });
    expect(summarizeCardIncentiveValues(stored).realizedValueUsd).toBe(0);
    expect(container?.textContent).toContain("Estimate — not realized");
    expect(container?.textContent).toContain("Not included in realized Value Proof");

    click(buttonByText("Edit"));
    expect(document.querySelector('[data-rewards-entry-sheet="true"]')?.getAttribute("aria-label")).toBe(
      "Edit incentive tracker"
    );
    const editSheet = document.querySelector('[data-rewards-entry-sheet="true"]') as HTMLElement;
    click(buttonByText("Cancel", editSheet));
    await flush();
    expect(document.querySelector('[data-rewards-entry-sheet="true"]')).toBeNull();

    click(buttonByText("Confirm posted"));
    click(buttonByText("Confirm posted payout"));
    expect(toast.warning).toHaveBeenCalledWith(
      "Enter the amount and date shown in the issuer account."
    );
    change(byLabel<HTMLInputElement>("Posted incentive amount"), "7.50");
    click(byLabel<HTMLButtonElement>("Incentive posted date"));
    click(buttonByText("Today"));
    click(buttonByText("Confirm posted payout"));
    await flush();

    stored = dbStore.get("cw-card-incentives") as Array<Record<string, unknown>>;
    expect(stored[0]).toMatchObject({
      status: "received",
      confirmedPayout: {
        valueUsd: 7.5,
        postedAt: "2026-07-13",
        confirmationSource: "user",
      },
    });
    expect(summarizeCardIncentiveValues(stored)).toEqual({
      projectedValueUsd: 0,
      realizedValueUsd: 7.5,
    });

    click(buttonByText("Archive"));
    await flush();
    expect(container?.textContent).toContain("No incentive programs are being tracked yet.");

    click(buttonByText("Add"));
    click(byLabel<HTMLButtonElement>("Track Unlimited Cashback Match for Discover it Cash Back"));
    click(byLabel<HTMLButtonElement>("Issuer match end date"));
    click(buttonByText("Today"));
    click(byLabel<HTMLInputElement>("Confirm new cardmember incentive eligibility"));
    click(buttonByText("Start tracking"));
    await flush();
    click(buttonByText("Cancel"));
    await flush();

    stored = dbStore.get("cw-card-incentives") as Array<Record<string, unknown>>;
    expect(stored[0]).toMatchObject({ status: "cancelled" });
  });
});
