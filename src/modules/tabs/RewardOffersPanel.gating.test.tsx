/* @vitest-environment jsdom */

import React, { useState } from "react";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { RewardOffer } from "../rewardOffers.js";
import type { FreeRewardOfferStage2Resolution } from "../rewardOfferGate.js";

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
const usedOffer = (id: string, merchantName = id): RewardOffer => ({
  ...activeOffer(id, merchantName),
  usedValue: 10,
  usedAt: "2026-06-29",
});

let root: Root | null = null;
let container: HTMLDivElement | null = null;
let setOffersExternally: React.Dispatch<React.SetStateAction<RewardOffer[]>> | null = null;

afterEach(() => {
  if (root) act(() => root?.unmount());
  root = null;
  container?.remove();
  container = null;
  setOffersExternally = null;
});

beforeEach(() => {
  Object.values(mocks).forEach((mock) => mock.mockClear());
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
    setOffersExternally = setOffers;
    return (
      <RewardOffersPanel
        activeCreditCards={[card]}
        activeOffers={offers}
        transactions={[]}
        isNarrowPhone={false}
        proEnabled={proEnabled}
        stage2Gate={gate}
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

async function expandRetiredOffers() {
  const toggle = document.querySelector<HTMLButtonElement>("[data-rewards-subgroup-toggle='retired-offers']");
  if (toggle?.getAttribute("aria-expanded") === "false") await click(toggle);
}

async function setInput(input: HTMLInputElement | null | undefined, value: string) {
  expect(input).toBeTruthy();
  await act(async () => {
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
    setter?.call(input, value);
    input?.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

describe("RewardOffersPanel Stage 2 gating", () => {
  it("guides incomplete manual offers instead of silently discarding them", async () => {
    const { onChangeSpy } = await renderPanel({ gate: off });
    await click(buttonWithText("Add"));
    await click(buttonWithText("Continue"));

    expect(mocks.toastWarning).toHaveBeenLastCalledWith("Add a merchant or category so Catalyst knows where the offer applies.");
    expect(document.querySelector("input[aria-label='Offer merchant']")).toBeTruthy();

    await setInput(document.querySelector("input[aria-label='Offer merchant']"), "Target");
    await click(buttonWithText("Continue"));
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

  it("keeps the default-off and Pro paths ungated", async () => {
    await renderPanel({ initialOffers: [activeOffer("one")], gate: off });
    await click(buttonWithText("Add"));
    expect(document.body.textContent).toContain("Add activated offer");
    expect(mocks.trackGate).not.toHaveBeenCalled();

    act(() => root?.unmount());
    root = null;
    container?.remove();
    container = null;
    await renderPanel({ initialOffers: [activeOffer("one")], proEnabled: true });
    await click(buttonWithText("Add"));
    expect(document.body.textContent).toContain("Add activated offer");
    expect(mocks.trackGate).not.toHaveBeenCalled();
  });

  it("blocks Add intent at one slot, attributes the gate safely, and offers the Rewards paywall CTA", async () => {
    const { onChangeSpy, onUpgrade } = await renderPanel({ initialOffers: [activeOffer("one")] });
    await click(buttonWithText("Add"));

    expect(onChangeSpy).not.toHaveBeenCalled();
    expect(document.body.textContent).not.toContain("Add activated offer");
    expect(mocks.toastWarning).toHaveBeenCalledWith(
      "Free tracks one active offer. Pro unlocks the full offer wallet.",
      expect.objectContaining({ action: expect.objectContaining({ label: "See Pro" }) }),
    );
    expect(mocks.trackGate).toHaveBeenCalledWith(expect.objectContaining({
      tier: "free",
      cohort: "stage2_treatment",
      experimentArm: "treatment",
      surface: "rewards",
      priorRealAuditCountBucket: "2-3",
      qualifyingValueProof: true,
    }));
    mocks.toastWarning.mock.calls[0][1].action.fn();
    expect(onUpgrade).toHaveBeenCalledTimes(1);
  });

  it("allows the first manual and catalog offers and records the one-time milestone source", async () => {
    const manual = await renderPanel();
    await click(buttonWithText("Add"));
    await setInput(document.querySelector("input[aria-label='Offer merchant']"), "Manual Merchant");
    await click(buttonWithText("Continue"));
    await setInput(document.querySelector("input[aria-label='Offer percent back']"), "10");
    await click(buttonWithText("Save offer"));

    expect(manual.onChangeSpy).toHaveBeenCalledWith([expect.objectContaining({ merchantName: "Manual Merchant", percentBack: 10 })]);
    expect(mocks.trackFirstOffer).toHaveBeenCalledWith(expect.objectContaining({ source: "manual", cohort: "stage2_treatment" }));

    act(() => root?.unmount());
    root = null;
    container?.remove();
    container = null;
    mocks.trackFirstOffer.mockClear();
    const catalog = await renderPanel();
    await click(buttonWithText("Browse"));
    await click(container?.querySelector<HTMLButtonElement>('button[aria-label^="Track "]') || undefined);
    expect(catalog.onChangeSpy).toHaveBeenCalledWith([expect.objectContaining({ id: "pub:catalog-offer", merchantName: "Target" })]);
    expect(mocks.trackFirstOffer).toHaveBeenCalledWith(expect.objectContaining({ source: "catalog", cohort: "stage2_treatment" }));
  });

  it("keeps grandfathered offers editable but blocks retired reactivation", async () => {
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

    act(() => root?.unmount());
    root = null;
    container?.remove();
    container = null;
    mocks.trackGate.mockClear();
    const blocked = await renderPanel({ initialOffers: [activeOffer("one", "One"), usedOffer("used", "Used")] });
    await expandRetiredOffers();
    await click(rowFor("Used")?.querySelector("button") as HTMLButtonElement | undefined);
    expect(blocked.onChangeSpy).not.toHaveBeenCalled();
    expect(mocks.trackGate).toHaveBeenCalledTimes(1);
  });

  it("blocks retired-to-active edits and expire undo when another slot is occupied", async () => {
    const edit = await renderPanel({ initialOffers: [activeOffer("one", "One"), usedOffer("used", "Used")] });
    await expandRetiredOffers();
    await click(rowFor("Used")?.querySelector("button[aria-label='Edit offer']") as HTMLButtonElement | undefined);
    await click(buttonWithText("Continue"));
    await setInput(document.querySelector("input[aria-label='Offer reward already used']"), "");
    await click(buttonWithText("Save changes"));
    expect(edit.onChangeSpy).not.toHaveBeenCalled();
    expect(mocks.trackGate).toHaveBeenCalled();

    act(() => root?.unmount());
    root = null;
    container?.remove();
    container = null;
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
    expect(expire.onChangeSpy).toHaveBeenCalledTimes(changeCount);
    expect(mocks.trackGate).toHaveBeenCalled();
  });

  it("counts future offers and blocks archive undo after another offer takes the slot", async () => {
    const future = activeOffer("future", "Future");
    future.startsAt = "2099-01-01";
    const archived = await renderPanel({ initialOffers: [future] });
    await expandRetiredOffers();
    await click(rowFor("Future")?.querySelector("button") as HTMLButtonElement | undefined);
    const undo = mocks.toastSuccess.mock.calls.find((call) => String(call[0]).startsWith("Archived "))?.[1]?.action?.fn;
    expect(undo).toBeTypeOf("function");
    await act(async () => setOffersExternally?.([activeOffer("replacement", "Replacement")]));
    const changeCount = archived.onChangeSpy.mock.calls.length;
    await act(async () => undo());
    expect(archived.onChangeSpy).toHaveBeenCalledTimes(changeCount);
    expect(mocks.trackGate).toHaveBeenCalled();
    expect(mocks.toastWarning.mock.calls.at(-1)?.[0]).toContain("Free tracks one active offer");
  });
});
