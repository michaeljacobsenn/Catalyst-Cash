/* @vitest-environment jsdom */

import React, { useState } from "react";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { RewardOffer } from "../rewardOffers.js";
import type { FreeRewardOfferStage2Resolution } from "../rewardOfferGate.js";
import type { RewardsEntryRequest } from "./RewardsActionPanel.js";

const mocks = vi.hoisted(() => ({
  toastWarning: vi.fn(),
  toastSuccess: vi.fn(),
  trackGate: vi.fn(async () => true),
  trackFirstOffer: vi.fn(async () => true),
  hapticWarning: vi.fn(),
  hapticSuccess: vi.fn(),
  hapticSelection: vi.fn(),
}));

vi.mock("../Toast.js", () => ({
  useToast: () => ({ warning: mocks.toastWarning, success: mocks.toastSuccess }),
}));

vi.mock("../funnelAnalytics.js", () => ({
  trackRewardOfferGateHit: mocks.trackGate,
  trackFirstRewardOfferCreated: mocks.trackFirstOffer,
}));

vi.mock("../haptics.js", () => ({
  haptic: {
    warning: mocks.hapticWarning,
    success: mocks.hapticSuccess,
    selection: mocks.hapticSelection,
  },
}));

vi.mock("../publicOffersCatalog.js", () => ({
  formatPublicOfferTitle: (value: unknown) => String(value || ""),
  getBrowseablePublicOffersForCards: () => [{
    id: "pub:catalog-offer",
    title: "Catalog Target offer",
    matchedCardId: "card-1",
    matchedCardName: "Freedom",
    cardName: "Freedom",
    merchantName: "Target",
    category: "online_shopping",
    percentBack: 10,
    fixedValue: null,
    minSpend: 50,
    maxReward: 15,
    startsAt: null,
    expiresAt: "2099-12-31",
    period: "once",
    periodLimit: null,
    notes: null,
  }],
}));

import RewardOffersPanel from "./RewardOffersPanel.js";

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const treatment: FreeRewardOfferStage2Resolution = {
  arm: "treatment",
  cohort: "stage2_treatment",
  stageEnabled: true,
  enrollment: null,
};
const off: FreeRewardOfferStage2Resolution = {
  arm: "off",
  cohort: "stage2_off",
  stageEnabled: false,
  enrollment: null,
};
const card = { id: "card-1", type: "credit", institution: "Chase", name: "Freedom Unlimited", nickname: "Freedom" };
const activeOffer = (id: string, merchantName = id): RewardOffer => ({
  id,
  cardId: "card-1",
  merchantName,
  category: "online_shopping",
  fixedValue: 10,
  expiresAt: "2099-12-31",
});
let root: Root | null = null;
let container: HTMLDivElement | null = null;
let setOffersExternally: React.Dispatch<React.SetStateAction<RewardOffer[]>> | null = null;
let setEntryRequestExternally: React.Dispatch<React.SetStateAction<RewardsEntryRequest | null>> | null = null;
let entryRequestId = 0;

afterEach(() => {
  if (root) act(() => root?.unmount());
  root = null;
  container?.remove();
  container = null;
  setOffersExternally = null;
  setEntryRequestExternally = null;
});

beforeEach(() => {
  Object.values(mocks).forEach((mock) => mock.mockClear());
  entryRequestId = 0;
});

async function renderPanel({
  initialOffers = [],
  gate = treatment,
  proEnabled = false,
  onChangeSpy = vi.fn(),
  onUpgrade = vi.fn(),
}: {
  initialOffers?: RewardOffer[];
  gate?: FreeRewardOfferStage2Resolution;
  proEnabled?: boolean;
  onChangeSpy?: ReturnType<typeof vi.fn>;
  onUpgrade?: ReturnType<typeof vi.fn>;
} = {}) {
  function Harness() {
    const [offers, setOffers] = useState(initialOffers);
    const [entryRequest, setEntryRequest] = useState<RewardsEntryRequest | null>(null);
    setOffersExternally = setOffers;
    setEntryRequestExternally = setEntryRequest;
    return (
      <RewardOffersPanel
        activeCreditCards={[card]}
        activeOffers={offers}
        transactions={[]}
        isNarrowPhone={false}
        proEnabled={proEnabled}
        stage2Gate={gate}
        entryRequest={entryRequest}
        gateTelemetryContext={{ priorRealAuditCountBucket: "2-3", qualifyingValueProof: true, demo: false }}
        onUpgrade={onUpgrade}
        onChange={(nextOffers) => {
          onChangeSpy(nextOffers);
          setOffers(nextOffers);
          return true;
        }}
      />
    );
  }

  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => root?.render(<Harness />));
  return { onChangeSpy, onUpgrade };
}

function buttonWithText(text: string) {
  return Array.from(document.querySelectorAll("button")).find((button) => button.textContent?.trim() === text) as HTMLButtonElement | undefined;
}

function rowFor(merchant: string) {
  return Array.from(container?.querySelectorAll("[data-rewards-list-row='activated-offer']") || [])
    .find((row) => Array.from(row.querySelectorAll("span")).some((span) => span.textContent?.trim() === merchant)) as HTMLElement | undefined;
}

async function click(button: HTMLButtonElement | undefined) {
  expect(button).toBeTruthy();
  await act(async () => button?.click());
}

function entryPathSelect() {
  const select = document.querySelector<HTMLSelectElement>(
    'select[data-rewards-entry-path-select="true"]',
  );
  expect(select).toBeTruthy();
  return select as HTMLSelectElement;
}

async function chooseEntryPath(value: "browse" | "manual") {
  const select = entryPathSelect();
  await act(async () => {
    select.value = value;
    select.dispatchEvent(new Event("change", { bubbles: true }));
  });
}

async function requestOfferEntry() {
  expect(setEntryRequestExternally).toBeTruthy();
  entryRequestId += 1;
  await act(async () => {
    setEntryRequestExternally?.({ id: entryRequestId, target: "offer" });
  });
}

async function openManualOffer() {
  await requestOfferEntry();
  await chooseEntryPath("manual");
}

async function setInput(input: HTMLInputElement | null | undefined, value: string) {
  expect(input).toBeTruthy();
  await act(async () => {
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
    setter?.call(input, value);
    input?.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

describe("RewardOffersPanel browse and Stage 2 gating", () => {
  it("guides incomplete manual offers instead of silently discarding them", async () => {
    const { onChangeSpy } = await renderPanel({ gate: off });
    await openManualOffer();
    await click(buttonWithText("Continue"));

    expect(mocks.toastWarning).toHaveBeenLastCalledWith("Add a merchant or category so Catalyst knows where the offer applies.");
    expect(document.querySelector("input[aria-label='Offer merchant']")).toBeTruthy();

    await setInput(document.querySelector("input[aria-label='Offer merchant']"), "Target");
    await click(buttonWithText("Continue"));
    const resetPeriod = document.querySelector<HTMLSelectElement>('select[aria-label="Offer reset period"]');
    expect(resetPeriod?.tagName).toBe("SELECT");
    expect(resetPeriod?.dataset.nativeSelect).toBe("true");
    await click(buttonWithText("Save offer"));
    expect(mocks.toastWarning).toHaveBeenLastCalledWith("Add either a percent-back or dollar-back value.");

    await setInput(document.querySelector("input[aria-label='Offer percent back']"), "101");
    await click(buttonWithText("Save offer"));
    expect(mocks.toastWarning).toHaveBeenLastCalledWith("Percent back cannot be more than 100%.");
    expect(onChangeSpy).not.toHaveBeenCalled();

    await setInput(document.querySelector("input[aria-label='Offer percent back']"), "10");
    await click(buttonWithText("Save offer"));
    expect(onChangeSpy).toHaveBeenCalledWith([expect.objectContaining({ merchantName: "Target", percentBack: 10 })]);
  });

  it("shows Free users a locked standalone browser with manual entry in the native Entry path selector", async () => {
    const { onUpgrade } = await renderPanel();

    await requestOfferEntry();

    const dialog = document.querySelector<HTMLElement>('[role="dialog"][aria-label="Browse Offers"]');
    const select = entryPathSelect();
    const manualOption = select.querySelector<HTMLOptionElement>('option[value="manual"]');
    expect(dialog).toBeTruthy();
    expect(document.querySelector('[data-rewards-browse-pro-gate="true"]')).toBeTruthy();
    expect(document.querySelector('[data-rewards-offer-browse="catalog"]')).toBeNull();
    expect(document.querySelector('[data-rewards-add-manually="true"]')).toBeNull();
    expect(select.value).toBe("browse");
    expect(manualOption?.disabled).toBe(false);

    await click(buttonWithText("See Pro"));
    expect(onUpgrade).toHaveBeenCalledTimes(1);
    expect(document.querySelector('[role="dialog"][aria-label="Browse Offers"]')).toBeNull();
  });

  it("shows the Pro catalog only in the standalone browser and preserves catalog tracking", async () => {
    const catalog = await renderPanel({ proEnabled: true });

    await requestOfferEntry();

    expect(container?.querySelector('[data-rewards-offer-browse="catalog"]')).toBeNull();
    expect(document.querySelector('[role="dialog"][aria-label="Browse Offers"]')).toBeTruthy();
    expect(document.querySelector('[data-rewards-offer-browse="catalog"]')).toBeTruthy();
    expect(document.querySelector('[data-rewards-card-filter="true"]')).toBeTruthy();

    await click(document.querySelector<HTMLButtonElement>('[data-rewards-offer-browse="catalog"] button[aria-label^="Track "]') || undefined);
    expect(catalog.onChangeSpy).toHaveBeenCalledWith([
      expect.objectContaining({ id: "pub:catalog-offer", merchantName: "Target" }),
    ]);
    expect(mocks.trackFirstOffer).toHaveBeenCalledWith(expect.objectContaining({
      source: "catalog",
      cohort: "stage2_treatment",
    }));
  });

  it("keeps manual creates free when the Stage 2 offer slot is occupied", async () => {
    const manual = await renderPanel({ initialOffers: [activeOffer("one")] });

    await openManualOffer();
    expect(document.body.textContent).toContain("Add activated offer");
    expect(mocks.trackGate).not.toHaveBeenCalled();

    await setInput(document.querySelector("input[aria-label='Offer merchant']"), "Manual Merchant");
    await click(buttonWithText("Continue"));
    await setInput(document.querySelector("input[aria-label='Offer percent back']"), "10");
    await click(buttonWithText("Save offer"));

    const saved = manual.onChangeSpy.mock.calls.at(-1)?.[0] as RewardOffer[];
    expect(saved).toHaveLength(2);
    expect(saved).toEqual(expect.arrayContaining([
      expect.objectContaining({ merchantName: "Manual Merchant", percentBack: 10 }),
      expect.objectContaining({ id: "one" }),
    ]));
    expect(mocks.trackGate).not.toHaveBeenCalled();
    expect(mocks.trackFirstOffer).toHaveBeenCalledWith(expect.objectContaining({
      source: "manual",
      cohort: "stage2_treatment",
    }));
  });

  it("preserves the universal offer cap for manual entry", async () => {
    const maxedOffers = Array.from({ length: 20 }, (_, index) =>
      activeOffer("offer-" + index, "Merchant " + index)
    );
    await renderPanel({ initialOffers: maxedOffers, proEnabled: true });

    await requestOfferEntry();

    const manualOption = entryPathSelect().querySelector<HTMLOptionElement>('option[value="manual"]');
    expect(manualOption?.disabled).toBe(true);
    expect(manualOption?.textContent).toContain("maximum of 20 offers");
    expect(document.querySelector("input[aria-label='Offer merchant']")).toBeNull();
  });

  it("keeps grandfathered active offers editable", async () => {
    const grandfathered = await renderPanel({ initialOffers: [activeOffer("one", "One"), activeOffer("two", "Two")] });
    const firstRow = rowFor("One");
    await click(firstRow?.querySelector("button[aria-label='Edit offer']") as HTMLButtonElement | undefined);
    await setInput(document.querySelector("input[aria-label='Offer merchant']"), "One edited");
    await click(buttonWithText("Continue"));
    await click(buttonWithText("Save changes"));
    expect(grandfathered.onChangeSpy).toHaveBeenCalledWith(expect.arrayContaining([
      expect.objectContaining({ merchantName: "One edited" }),
      expect.objectContaining({ merchantName: "Two" }),
    ]));
  });

  it("keeps manual offer lifecycle changes available on Free", async () => {
    mocks.toastSuccess.mockClear();
    mocks.trackGate.mockClear();
    const expire = await renderPanel({ initialOffers: [activeOffer("expiring", "Expiring")] });
    await click(Array.from(rowFor("Expiring")?.querySelectorAll("button") || []).find((button) => button.textContent?.trim() === "Expire") as HTMLButtonElement | undefined);
    const expiredOffers = expire.onChangeSpy.mock.calls[0][0] as RewardOffer[];
    const undo = mocks.toastSuccess.mock.calls.find((call) => String(call[0]).startsWith("Moved "))?.[1]?.action?.fn;
    expect(undo).toBeTypeOf("function");
    await act(async () => setOffersExternally?.([...expiredOffers, activeOffer("replacement", "Replacement")]));
    const changeCount = expire.onChangeSpy.mock.calls.length;
    await act(async () => undo());
    expect(expire.onChangeSpy).toHaveBeenCalledTimes(changeCount + 1);
    expect(expire.onChangeSpy).toHaveBeenLastCalledWith(expect.arrayContaining([
      expect.objectContaining({ id: "expiring", expiresAt: "2099-12-31" }),
      expect.objectContaining({ id: "replacement" }),
    ]));
    expect(mocks.trackGate).not.toHaveBeenCalled();
  });

  it("keeps scheduled offers visible while manual entry remains available", async () => {
    const future = activeOffer("future", "Future");
    future.startsAt = "2099-01-01";
    await renderPanel({ initialOffers: [future] });

    expect(rowFor("Future")?.textContent).toContain("Scheduled");
    expect(document.querySelector("[data-rewards-subgroup-toggle='retired-offers']")).toBeNull();

    await openManualOffer();
    expect(document.querySelector("input[aria-label='Offer merchant']")).toBeTruthy();
    expect(mocks.trackGate).not.toHaveBeenCalled();
  });
});
