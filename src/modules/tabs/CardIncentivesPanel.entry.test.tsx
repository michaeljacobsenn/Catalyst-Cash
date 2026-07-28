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

function entryPathSelect(sheet: HTMLElement | null | undefined) {
  const select = sheet?.querySelector<HTMLSelectElement>(
    'select[data-rewards-entry-path-select="true"]',
  );
  expect(select).toBeTruthy();
  return select as HTMLSelectElement;
}

function chooseEntryPath(sheet: HTMLElement, value: "browse" | "manual") {
  const select = entryPathSelect(sheet);
  act(() => {
    select.value = value;
    select.dispatchEvent(new Event("change", { bubbles: true }));
  });
}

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

describe("CardIncentivesPanel entry flows", () => {
  it("hides the blank incentives header while universal actions remain available", async () => {
    await renderPanel([]);
    await flush();

    const panel = container?.querySelector<HTMLElement>('[data-rewards-open-section="card-incentives"]');
    const header = container?.querySelector<HTMLElement>('[data-rewards-tracker-section-header="card-incentives"]');
    const disclosure = container?.querySelector<HTMLButtonElement>('[data-rewards-section-disclosure="card-incentives"]');
    const content = container?.querySelector<HTMLElement>("#card-incentives-content");

    expect(panel).toBeTruthy();
    expect(header).toBeNull();
    expect(disclosure).toBeNull();
    expect(content?.hidden).toBe(true);
    expect(container?.textContent).not.toContain(
      "Track issuer programs such as annual credits, spend bonuses, and temporary earning boosts."
    );
    expect(window.localStorage.getItem("rewards-section-expanded:card-incentives")).toBeNull();
  });

  it("opens Pro browse in a standalone sheet and explains when a Vault card has no recent reference", async () => {
    await renderPanel([{
      id: "freedom-unlimited",
      institution: "Chase",
      name: "Freedom Unlimited",
    }], {
      id: 1,
      target: "incentive",
    });
    await flush();

    const browseSheet = document.querySelector<HTMLElement>(
      '[role="dialog"][aria-label="Browse Incentives"]'
    );
    const browseEmpty = browseSheet?.querySelector<HTMLElement>(
      '[data-card-incentive-browse-empty="true"]'
    );
    const cardFilter = browseSheet?.querySelector<HTMLSelectElement>(
      'select[aria-label="Filter available card incentives by card"]'
    );
    expect(browseSheet).toBeTruthy();
    expect(browseSheet?.querySelector('[data-rewards-add-manually="true"]')).toBeNull();
    expect(entryPathSelect(browseSheet).value).toBe("browse");
    expect(browseEmpty).toBeTruthy();
    expect(browseEmpty?.textContent).toContain("No recent Card Incentive references yet");
    expect(browseEmpty?.textContent).not.toContain("No verified Card Incentive");
    expect(browseSheet?.textContent).toContain("recent issuer references");
    expect(browseEmpty?.textContent).toContain("Welcome bonuses stay in Track Bonuses");
    expect(cardFilter?.dataset.rewardsCardFilterSelect).toBe("true");
    expect(cardFilter?.value).toBe("all");
    expect(container?.querySelector("[data-card-incentive-browse]")).toBeNull();
    expect(container?.querySelector('[data-rewards-tracker-section-header="card-incentives"]')).toBeNull();
  });

  it("keeps browse behind Pro while leaving manual incentive entry free", async () => {
    const onUpgrade = vi.fn();
    await renderPanel([{
      id: "manual-card",
      institution: "Discover",
      name: "Discover it Cash Back",
    }], {
      id: 2,
      target: "incentive",
    }, {
      proEnabled: false,
      onUpgrade,
    });
    await flush();

    const browseSheet = document.querySelector<HTMLElement>(
      '[role="dialog"][aria-label="Browse Incentives"]'
    );
    expect(browseSheet).toBeTruthy();
    expect(browseSheet?.querySelector('[data-rewards-browse-pro-gate="true"]')).toBeTruthy();
    expect(browseSheet?.querySelector("[data-card-incentive-browse]")).toBeNull();
    const select = entryPathSelect(browseSheet);
    const manualOption = select.querySelector<HTMLOptionElement>('option[value="manual"]');
    expect(select.value).toBe("browse");
    expect(manualOption?.disabled).toBe(false);
    expect(browseSheet?.querySelector('[data-rewards-add-manually="true"]')).toBeNull();

    click(buttonByText("See Pro", browseSheet as HTMLElement));
    expect(onUpgrade).toHaveBeenCalledTimes(1);
    expect(document.querySelector('[role="dialog"][aria-label="Browse Incentives"]')).toBeNull();
    expect(document.querySelector("[data-card-incentive-browse]")).toBeNull();
  });

  it("adds and confirms a clearly labeled manual incentive for Free from the category sheet", async () => {
    const onUpgrade = vi.fn();
    await renderPanel([{
      id: "manual-card",
      institution: "Discover",
      name: "Discover it Cash Back",
    }], {
      id: 3,
      target: "incentive",
    }, {
      proEnabled: false,
      onUpgrade,
    });
    await flush();

    const browseSheet = document.querySelector<HTMLElement>(
      '[role="dialog"][aria-label="Browse Incentives"]'
    );
    expect(browseSheet).toBeTruthy();
    expect(browseSheet?.querySelector('[data-rewards-add-manually="true"]')).toBeNull();
    chooseEntryPath(browseSheet as HTMLElement, "manual");

    expect(document.querySelector('[role="dialog"][aria-label="Browse Incentives"]')).toBeNull();
    expect(document.querySelectorAll('[role="dialog"]')).toHaveLength(1);
    expect(document.querySelector('[data-rewards-entry-sheet="true"]')?.getAttribute("aria-label")).toBe(
      "Add card incentive"
    );
    expect(onUpgrade).not.toHaveBeenCalled();
    expect(document.body.textContent).toContain(
      "Manual entries are user-provided and are not catalog verified."
    );

    click(buttonByText("Save incentive"));
    expect(toast.warning).toHaveBeenCalledWith(
      "Choose a card and enter the issuer program name."
    );
    const incentiveType = byLabel<HTMLSelectElement>("Card incentive type");
    expect(incentiveType.tagName).toBe("SELECT");
    expect(incentiveType.dataset.nativeSelect).toBe("true");

    change(byLabel<HTMLInputElement>("Manual incentive name"), "Annual Travel Credit");
    change(byLabel<HTMLInputElement>("Manual incentive estimated value"), "300");
    click(byLabel<HTMLButtonElement>("Manual incentive deadline"));
    click(buttonByText("Today"));
    click(byLabel<HTMLButtonElement>("Confirm manual incentive details"));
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

});
