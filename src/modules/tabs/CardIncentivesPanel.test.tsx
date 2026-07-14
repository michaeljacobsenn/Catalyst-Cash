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

async function renderPanel(
  activeCreditCards: React.ComponentProps<typeof CardIncentivesPanel>["activeCreditCards"] = [
    {
      id: "discover",
      institution: "Discover",
      name: "Discover it Cash Back",
      ownedSince: "2026-07-13",
    },
    {
      id: "rise",
      institution: "Chase",
      name: "Chase Freedom Rise",
      ownedSince: "2026-04-13",
    },
  ]
) {
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => {
    root?.render(
      <CardIncentivesPanel
        activeCreditCards={activeCreditCards}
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
  vi.useRealTimers();
  vi.restoreAllMocks();
});

beforeEach(() => {
  vi.useFakeTimers({ now: new Date(2026, 6, 13, 12, 0, 0), toFake: ["Date"] });
  dbStore.clear();
  toast.warning.mockClear();
  toast.success.mockClear();
  vi.spyOn(window, "confirm").mockReturnValue(true);
  vi.spyOn(window, "scrollTo").mockImplementation(() => {});
});

describe("CardIncentivesPanel", () => {
  it("renders the shared empty state when no cards match and nothing is tracked", async () => {
    await renderPanel([]);
    await flush();

    const panel = container?.querySelector<HTMLElement>('[data-rewards-open-section="card-incentives"]');
    const disclosure = container?.querySelector<HTMLButtonElement>('[data-rewards-section-disclosure="card-incentives"]');
    const emptyState = container?.querySelector<HTMLElement>('[data-rewards-tracker-body="true"]');

    expect(panel).toBeTruthy();
    expect(disclosure?.textContent).toContain("0 tracked");
    expect(buttonByText("Add", container as HTMLDivElement)).toBeTruthy();
    expect(Array.from((container as HTMLDivElement).querySelectorAll("button")).some(
      (button) => button.textContent?.trim() === "Browse"
    )).toBe(false);
    if (disclosure?.getAttribute("aria-expanded") === "false") {
      click(disclosure);
    }
    expect(emptyState?.textContent).toContain(
      "No incentive programs are being tracked yet. Add a confirmed issuer program to begin."
    );

    click(buttonByText("Add", container as HTMLDivElement));
    expect(toast.info).toHaveBeenCalledWith(
      "Add a card to your Vault before adding an incentive."
    );
  });

  it("adds and confirms a clearly labeled manual incentive for an unlinked Vault card", async () => {
    await renderPanel([{
      id: "manual-card",
      institution: "Discover",
      name: "Discover it Cash Back",
    }]);
    await flush();

    expect(buttonByText("Browse")).toBeTruthy();
    click(buttonByText("Add"));
    expect(document.querySelector('[data-rewards-entry-sheet="true"]')?.getAttribute("aria-label")).toBe(
      "Add card incentive"
    );
    expect(document.body.textContent).toContain(
      "Manual entries are user-provided and are not catalog verified."
    );

    click(buttonByText("Save incentive"));
    expect(toast.warning).toHaveBeenCalledWith(
      "Choose a card and enter the issuer program name."
    );

    change(byLabel<HTMLInputElement>("Manual incentive name"), "Annual Travel Credit");
    change(byLabel<HTMLInputElement>("Manual incentive estimated value"), "300");
    click(byLabel<HTMLButtonElement>("Manual incentive deadline"));
    click(buttonByText("Today"));
    click(byLabel<HTMLInputElement>("Confirm manual incentive details"));
    click(buttonByText("Save incentive"));
    await flush();

    let stored = dbStore.get("cw-card-incentives") as Array<Record<string, unknown>>;
    expect(stored).toHaveLength(1);
    expect(stored[0]).toMatchObject({
      kind: "manual",
      cardId: "manual-card",
      cardName: "Discover it Cash Back",
      title: "Annual Travel Credit",
      manualType: "statement_credit",
      matchEndsAt: "2026-07-13",
      projection: { estimatedValueUsd: 300, label: "estimate" },
    });
    expect(container?.textContent).toContain("Annual Travel Credit");
    expect(container?.textContent).toContain("Manual entry · not catalog verified");
    expect(container?.textContent).toContain("Estimated value — not realized: $300.00");
    expect(summarizeCardIncentiveValues(stored)).toEqual({
      projectedValueUsd: 300,
      realizedValueUsd: 0,
    });

    click(buttonByText("Edit"));
    expect(document.querySelector('[data-rewards-entry-sheet="true"]')?.getAttribute("aria-label")).toBe(
      "Edit card incentive"
    );
    const manualEditSheet = document.querySelector('[data-rewards-entry-sheet="true"]') as HTMLElement;
    click(buttonByText("Cancel", manualEditSheet));
    await flush();

    click(buttonByText("Confirm posted"));
    change(byLabel<HTMLInputElement>("Manual incentive posted amount"), "300");
    click(byLabel<HTMLButtonElement>("Manual incentive posted date"));
    click(buttonByText("Today"));
    click(buttonByText("Confirm posted payout"));
    await flush();

    stored = dbStore.get("cw-card-incentives") as Array<Record<string, unknown>>;
    expect(stored[0]).toMatchObject({
      status: "received",
      confirmedPayout: {
        valueUsd: 300,
        postedAt: "2026-07-13",
        confirmationSource: "user",
      },
    });
    expect(summarizeCardIncentiveValues(stored)).toEqual({
      projectedValueUsd: 0,
      realizedValueUsd: 300,
    });
  });

  it("uses the shared Rewards section and compact row styling", async () => {
    dbStore.set("cw-card-incentives", [{
      id: "incentive:discover-it-cash-back-cashback-match:discover",
      definitionId: "incentive:discover-it-cash-back-cashback-match",
      kind: "earnings_match",
      cardId: "discover",
      cardName: "Discover it Cash Back",
      issuer: "Discover",
      status: "tracking",
      createdAt: "2026-07-13T12:00:00.000Z",
      updatedAt: "2026-07-13T12:00:00.000Z",
      accountOpenedAt: "2026-07-13",
      matchEndsAt: "2027-07-13",
      eligibilityConfirmedAt: "2026-07-13T12:00:00.000Z",
    }]);

    await renderPanel();
    await flush();

    const panel = container?.querySelector<HTMLElement>('[data-rewards-open-section="card-incentives"]');
    const header = container?.querySelector<HTMLElement>('[data-rewards-tracker-section-header="card-incentives"]');
    const disclosure = container?.querySelector<HTMLButtonElement>('[data-rewards-section-disclosure="card-incentives"]');
    const row = container?.querySelector<HTMLElement>('[data-rewards-list-row="card-incentive"]');
    const footer = container?.querySelector<HTMLElement>('[data-rewards-record-footer="card-incentive"]');

    expect(panel).toBeTruthy();
    expect(panel?.style.background).toBe("transparent");
    expect(header?.style.borderRadius).toBe("12px");
    expect(disclosure?.getAttribute("aria-expanded")).toBe("true");
    expect(row?.style.background).toBe("transparent");
    expect(row?.style.borderRadius).toBe("0px");
    expect(footer).toBeTruthy();

    click(disclosure as HTMLButtonElement);
    expect(disclosure?.getAttribute("aria-expanded")).toBe("false");
    expect(container?.querySelector<HTMLElement>("#card-incentives-content")?.hidden).toBe(true);
    expect(window.localStorage.getItem("rewards-section-expanded:card-incentives")).toBe("false");
  });

  it("drives add, validation, edit-cancel, posting confirmation, archive, and cancellation through the shared sheet", async () => {
    await renderPanel();
    await flush();

    click(buttonByText("Browse"));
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

    click(buttonByText("Browse"));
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

  it("drives Freedom Rise add, validation, enrollment, cancellation, and archive through shared sheets", async () => {
    await renderPanel();
    await flush();

    click(buttonByText("Browse"));
    click(byLabel<HTMLButtonElement>(
      "Track $25 automatic payments statement credit for Chase Freedom Rise"
    ));
    expect(document.querySelector('[data-rewards-entry-sheet="true"]')?.getAttribute("aria-label")).toBe(
      "Track card incentive"
    );
    expect(document.body.textContent).toContain("Auto-pay enrollment deadline: Jul 13, 2026");

    click(buttonByText("Start tracking"));
    expect(toast.warning).toHaveBeenCalledWith("Confirm this account received the issuer incentive.");

    const eligibilityCheckbox = byLabel<HTMLInputElement>("Confirm new cardmember incentive eligibility");
    expect(eligibilityCheckbox.style.width).toBe("16px");
    expect(eligibilityCheckbox.style.height).toBe("16px");
    click(eligibilityCheckbox);
    click(buttonByText("Start tracking"));
    await flush();

    let stored = dbStore.get("cw-card-incentives") as Array<Record<string, unknown>>;
    expect(stored).toHaveLength(1);
    expect(stored[0]).toMatchObject({
      kind: "task_chain",
      cardId: "rise",
      status: "action_required",
      accountOpenedAt: "2026-04-13",
      projection: { estimatedValueUsd: 25, label: "estimate" },
    });
    expect(summarizeCardIncentiveValues(stored)).toEqual({
      projectedValueUsd: 25,
      realizedValueUsd: 0,
    });
    expect(container?.textContent).toContain("Expected issuer credit — not realized: $25.00");

    click(buttonByText("Mark auto-pay enrolled"));
    expect(document.querySelector('[data-rewards-entry-sheet="true"]')?.getAttribute("aria-label")).toBe(
      "Record auto-pay enrollment"
    );
    click(buttonByText("Save checklist progress"));
    await flush();

    stored = dbStore.get("cw-card-incentives") as Array<Record<string, unknown>>;
    expect(stored[0]).toMatchObject({
      status: "holding",
      taskProgress: [{ taskId: "enroll-autopay", completedAt: "2026-07-13" }],
    });
    expect(summarizeCardIncentiveValues(stored).realizedValueUsd).toBe(0);
    expect(container?.textContent).toContain("through Oct 11, 2026");

    click(buttonByText("Cancel"));
    await flush();
    stored = dbStore.get("cw-card-incentives") as Array<Record<string, unknown>>;
    expect(stored[0]).toMatchObject({ status: "cancelled" });

    click(buttonByText("Archive"));
    await flush();
    expect(container?.textContent).toContain("No incentive programs are being tracked yet.");
  });

  it("requires 90-day completion and a user-confirmed posting before realizing Freedom Rise value", async () => {
    dbStore.set("cw-card-incentives", [{
      id: "incentive:chase-freedom-rise-autopay-25:rise",
      definitionId: "incentive:chase-freedom-rise-autopay-25",
      kind: "task_chain",
      cardId: "rise",
      cardName: "Chase Freedom Rise",
      issuer: "Chase",
      status: "holding",
      createdAt: "2026-01-13T12:00:00.000Z",
      updatedAt: "2026-04-13T12:00:00.000Z",
      accountOpenedAt: "2026-01-13",
      eligibilityConfirmedAt: "2026-01-13T12:00:00.000Z",
      taskProgress: [{ taskId: "enroll-autopay", completedAt: "2026-04-13" }],
      projection: {
        estimatedValueUsd: 25,
        calculatedAt: "2026-04-13T12:00:00.000Z",
        label: "estimate",
      },
    }]);

    await renderPanel();
    await flush();
    expect(container?.textContent).toContain("through Jul 12, 2026");
    expect(summarizeCardIncentiveValues(dbStore.get("cw-card-incentives")).realizedValueUsd).toBe(0);

    click(buttonByText("Confirm 90 days"));
    expect(document.querySelector('[data-rewards-entry-sheet="true"]')?.getAttribute("aria-label")).toBe(
      "Confirm 90-day enrollment"
    );
    click(buttonByText("Save checklist progress"));
    await flush();

    let stored = dbStore.get("cw-card-incentives") as Array<Record<string, unknown>>;
    expect(stored[0]).toMatchObject({
      status: "awaiting_post",
      taskProgress: [
        { taskId: "enroll-autopay", completedAt: "2026-04-13" },
        { taskId: "remain-enrolled", completedAt: "2026-07-13" },
      ],
    });
    expect(summarizeCardIncentiveValues(stored)).toEqual({
      projectedValueUsd: 25,
      realizedValueUsd: 0,
    });
    expect(container?.textContent).toContain("Posting window: Aug 23, 2026 to Sep 6, 2026");

    click(buttonByText("Confirm posted"));
    change(byLabel<HTMLInputElement>("Posted incentive amount"), "25");
    click(byLabel<HTMLButtonElement>("Incentive posted date"));
    click(buttonByText("Today"));
    click(buttonByText("Confirm posted payout"));
    await flush();

    stored = dbStore.get("cw-card-incentives") as Array<Record<string, unknown>>;
    expect(stored[0]).toMatchObject({
      status: "received",
      confirmedPayout: {
        valueUsd: 25,
        postedAt: "2026-07-13",
        confirmationSource: "user",
      },
    });
    expect(summarizeCardIncentiveValues(stored)).toEqual({
      projectedValueUsd: 0,
      realizedValueUsd: 25,
    });
  });
});
