/* @vitest-environment jsdom */

import { act } from "react";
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
import {
  buttonByText,
  byLabel,
  change,
  cleanupPanel,
  click,
  container,
  flush,
  renderPanel,
} from "./CardIncentivesPanel.test.helpers.js";

afterEach(() => {
  cleanupPanel();
  document.body.innerHTML = "";
  document.body.style.cssText = "";
  document.documentElement.style.cssText = "";
  vi.useRealTimers();
  vi.restoreAllMocks();
});

beforeEach(() => {
  vi.useFakeTimers({ now: new Date(2026, 6, 13, 12, 0, 0), toFake: ["Date"] });
  dbStore.clear();
  window.localStorage.clear();
  toast.warning.mockClear();
  toast.success.mockClear();
  toast.info.mockClear();
  vi.spyOn(window, "confirm").mockReturnValue(true);
  vi.spyOn(window, "scrollTo").mockImplementation(() => {});
});

describe("CardIncentivesPanel", () => {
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
    expect(header?.querySelector('[data-rewards-tracker-body="true"]')).toBeNull();
    expect(row?.style.background).toBe("transparent");
    expect(row?.style.borderRadius).toBe("0px");
    expect(row?.querySelector('[data-brand-kind="issuer"][data-brand-identifier="discover"]')).toBeTruthy();
    expect(footer).toBeTruthy();

    click(disclosure as HTMLButtonElement);
    expect(disclosure?.getAttribute("aria-expanded")).toBe("false");
    expect(container?.querySelector<HTMLElement>("#card-incentives-content")?.hidden).toBe(true);
    expect(window.localStorage.getItem("rewards-section-expanded:card-incentives")).toBe("false");
  });

  it("drives add, validation, edit-cancel, and posting confirmation through the shared sheet", async () => {
    await renderPanel(undefined, {
      id: 4,
      target: "incentive",
    });
    await flush();

    const browseSheet = document.querySelector<HTMLElement>(
      '[role="dialog"][aria-label="Browse Incentives"]'
    );
    const cardFilter = browseSheet?.querySelector<HTMLSelectElement>(
      'select[aria-label="Filter available card incentives by card"]'
    );
    expect(browseSheet).toBeTruthy();
    expect(container?.querySelector("[data-card-incentive-browse]")).toBeNull();
    expect(cardFilter?.value).toBe("all");
    act(() => {
      if (!cardFilter) return;
      cardFilter.value = "discover";
      cardFilter.dispatchEvent(new Event("change", { bubbles: true }));
    });
    expect(cardFilter?.value).toBe("discover");
    expect(browseSheet?.querySelector(
      '[aria-label="Track $25 Automatic Payments Statement Credit for Chase Freedom Rise"]'
    )).toBeNull();

    click(byLabel<HTMLButtonElement>("Track Unlimited Cashback Match for Discover it Cash Back"));
    expect(document.querySelector('[role="dialog"][aria-label="Browse Incentives"]')).toBeNull();
    expect(document.querySelectorAll('[role="dialog"]')).toHaveLength(1);
    expect(document.querySelector('[data-rewards-entry-sheet="true"]')).toBeTruthy();

    click(buttonByText("Start tracking"));
    expect(toast.warning).toHaveBeenCalledWith(
      "Enter the account-open date and the exact issuer match-end date."
    );

    click(byLabel<HTMLButtonElement>("Issuer match end date"));
    click(buttonByText("Today"));
    click(byLabel<HTMLButtonElement>("Confirm new cardmember incentive eligibility"));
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
    expect(stored[0]).not.toHaveProperty("projection");
    expect(summarizeCardIncentiveValues(stored)).toEqual({ projectedValueUsd: 0, realizedValueUsd: 0 });
    expect(container?.textContent).toContain("Tracking only · catalog value withheld");
    expect(container?.textContent).toContain("Catalog monetary terms do not have content-bound evidence");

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

    expect(container?.textContent).not.toContain("Discover it Cash Back");
  });

  it("drives Freedom Rise add, validation, enrollment, and cancellation through shared sheets", async () => {
    await renderPanel(undefined, {
      id: 5,
      target: "incentive",
    });
    await flush();

    click(byLabel<HTMLButtonElement>(
      "Track $25 Automatic Payments Statement Credit for Chase Freedom Rise"
    ));
    expect(document.querySelector('[role="dialog"][aria-label="Browse Incentives"]')).toBeNull();
    expect(document.querySelectorAll('[role="dialog"]')).toHaveLength(1);
    expect(document.querySelector('[data-rewards-entry-sheet="true"]')?.getAttribute("aria-label")).toBe(
      "Track card incentive"
    );
    expect(document.body.textContent).toContain("Reference enrollment deadline: Jul 13, 2026 · verify with the issuer");

    click(buttonByText("Start tracking"));
    expect(toast.warning).toHaveBeenCalledWith("Confirm this account received the issuer incentive.");

    const eligibilityCheckbox = byLabel<HTMLButtonElement>("Confirm new cardmember incentive eligibility");
    expect(eligibilityCheckbox.getAttribute("role")).toBe("switch");
    expect(eligibilityCheckbox.getAttribute("aria-checked")).toBe("false");
    const eligibilityTrack = eligibilityCheckbox.querySelector<HTMLElement>(
      '[data-rewards-switch-track="true"]'
    );
    expect(eligibilityTrack?.style.width).toBe("34px");
    expect(eligibilityTrack?.style.height).toBe("20px");
    click(eligibilityCheckbox);
    expect(eligibilityCheckbox.getAttribute("aria-checked")).toBe("true");
    click(buttonByText("Start tracking"));
    await flush();

    let stored = dbStore.get("cw-card-incentives") as Array<Record<string, unknown>>;
    expect(stored).toHaveLength(1);
    expect(stored[0]).toMatchObject({
      kind: "task_chain",
      cardId: "rise",
      status: "action_required",
      accountOpenedAt: "2026-04-13",
    });
    expect(stored[0]).not.toHaveProperty("projection");
    expect(summarizeCardIncentiveValues(stored)).toEqual({
      projectedValueUsd: 0,
      realizedValueUsd: 0,
    });
    expect(container?.textContent).toContain("Tracking only · catalog value withheld");
    expect(container?.textContent).not.toContain("$25.00");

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

    expect(container?.textContent).not.toContain("Chase Freedom Rise");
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
    expect(stored[0]).not.toHaveProperty("projection");
    expect(summarizeCardIncentiveValues(stored)).toEqual({
      projectedValueUsd: 0,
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
