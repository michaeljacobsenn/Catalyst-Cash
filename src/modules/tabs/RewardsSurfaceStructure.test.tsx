/* @vitest-environment jsdom */

import React from "react";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { dbStore, hapticSelection, hapticSuccess, hapticWarning } = vi.hoisted(() => ({
  dbStore: new Map<string, unknown>(),
  hapticSelection: vi.fn(),
  hapticSuccess: vi.fn(),
  hapticWarning: vi.fn(),
}));

vi.mock("../utils.js", () => ({
  db: {
    async get(key: string) {
      return dbStore.get(key) ?? null;
    },
    async set(key: string, value: unknown) {
      dbStore.set(key, value);
    },
  },
}));

vi.mock("../haptics.js", () => ({
  haptic: {
    selection: hapticSelection,
    success: hapticSuccess,
    warning: hapticWarning,
    medium: vi.fn(),
  },
}));

import { buildRewardsOperationalSummary, RewardsTrackerHeader } from "./CardWizardTab.js";
import SignupBonusPanel from "./SignupBonusPanel.js";
import RewardOffersPanel from "./RewardOffersPanel.js";

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
let container: HTMLDivElement | null = null;

afterEach(() => {
  if (root) act(() => root?.unmount());
  root = null;
  container?.remove();
  container = null;
});

beforeEach(() => {
  dbStore.clear();
  hapticSelection.mockClear();
  hapticSuccess.mockClear();
  hapticWarning.mockClear();
});

async function render(element: React.ReactNode) {
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => {
    root?.render(element);
  });
}

async function flushEffects() {
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

const sampleCard = {
  id: "card-1",
  type: "credit",
  institution: "Chase",
  name: "Freedom Unlimited",
  nickname: "Freedom",
};

const sampleBonus = {
  id: "bonus-1",
  cardId: "card-1",
  cardName: "Freedom Unlimited",
  rewardAmount: 200,
  rewardCurrency: "CASH",
  spendRequired: 500,
  endDate: "2026-07-15",
  manualSpent: 100,
};

const sampleOffer = {
  id: "offer-1",
  cardId: "card-1",
  merchantName: "Target",
  category: "shopping",
  percentBack: 10,
  minSpend: 75,
  maxReward: 20,
  expiresAt: "2026-06-20",
};

describe("Rewards surface structure", () => {
  it("renders the tracker-only Rewards header with an operational summary", async () => {
    const summary = buildRewardsOperationalSummary({
      signupBonuses: [sampleBonus],
      activeOffers: [sampleOffer],
    });

    await render(<RewardsTrackerHeader summary={summary} />);

    expect(container?.querySelector("[data-rewards-tracker-header='true']")).toBeTruthy();
    expect(container?.querySelector("[data-rewards-operational-summary='true']")).toBeTruthy();
    expect(container?.textContent).toContain("Bonuses and activated offers");
    expect(container?.textContent).toContain("Active bonuses");
    expect(container?.textContent).toContain("Active offers");
    expect(container?.textContent).toContain("Next deadline");
  });

  it("builds compact operational summary values from bonus and offer state", () => {
    const summary = buildRewardsOperationalSummary({
      signupBonuses: [sampleBonus],
      activeOffers: [sampleOffer],
    });

    expect(summary).toEqual([
      expect.objectContaining({ label: "Active bonuses", value: "1" }),
      expect.objectContaining({ label: "Active offers", value: "1" }),
      expect.objectContaining({ label: "Next deadline", value: "07-15-2026" }),
    ]);
  });

  it("renders Welcome bonuses with canonical Card shell and StatCard metrics", async () => {
    await render(
      <SignupBonusPanel
        activeCreditCards={[sampleCard]}
        bonuses={[sampleBonus]}
        transactions={[]}
        isNarrowPhone={false}
        proEnabled
        onChange={vi.fn()}
      />,
    );
    await flushEffects();

    expect(container?.querySelector("[data-rewards-panel-card='welcome-bonuses']")).toBeTruthy();
    expect(container?.querySelector("[data-rewards-metric-grid='welcome-bonuses']")).toBeTruthy();
    expect(container?.querySelectorAll("[data-stat-variant='compact']")).toHaveLength(3);
    expect(container?.textContent).toContain("Active value");
    expect(container?.textContent).toContain("Remaining spend");
    expect(container?.textContent).toContain("Next deadline");
  });

  it("renders Activated offers with canonical Card shell and StatCard metrics", async () => {
    await render(
      <RewardOffersPanel
        activeCreditCards={[sampleCard]}
        activeOffers={[sampleOffer]}
        isNarrowPhone={false}
        onChange={vi.fn()}
      />,
    );

    expect(container?.querySelector("[data-rewards-panel-card='activated-offers']")).toBeTruthy();
    expect(container?.querySelector("[data-rewards-metric-grid='activated-offers']")).toBeTruthy();
    expect(container?.querySelectorAll("[data-stat-variant='compact']")).toHaveLength(3);
    expect(container?.textContent).toContain("Tracked value");
    expect(container?.textContent).toContain("Direct matches");
    expect(container?.textContent).toContain("Next expiry");
  });

  it("keeps the custom frame helpers out of the rewards panels", async () => {
    const fs = await import("node:fs/promises");
    const [signupSource, offersSource, frameSource] = await Promise.all([
      fs.readFile("src/modules/tabs/SignupBonusPanel.tsx", "utf8"),
      fs.readFile("src/modules/tabs/RewardOffersPanel.tsx", "utf8"),
      fs.readFile("src/modules/tabs/rewardsSectionFrame.ts", "utf8"),
    ]);

    expect(signupSource).not.toContain("rewardsSectionFrameStyle");
    expect(signupSource).not.toContain("rewardsInsetStyle");
    expect(offersSource).not.toContain("rewardsSectionFrameStyle");
    expect(offersSource).not.toContain("rewardsInsetStyle");
    expect(frameSource).not.toContain("export function rewardsSectionFrameStyle");
    expect(frameSource).not.toContain("export function rewardsInsetStyle");
  });

  it("uses the same list-row treatment for saved bonus and offer rows", async () => {
    await render(
      <div>
        <SignupBonusPanel
          activeCreditCards={[sampleCard]}
          bonuses={[sampleBonus]}
          transactions={[]}
          isNarrowPhone={false}
          proEnabled
          onChange={vi.fn()}
        />
        <RewardOffersPanel
          activeCreditCards={[sampleCard]}
          activeOffers={[sampleOffer]}
          isNarrowPhone={false}
          onChange={vi.fn()}
        />
      </div>,
    );
    await flushEffects();

    const bonusRow = container?.querySelector("[data-rewards-list-row='welcome-bonus']") as HTMLElement | null;
    const offerRow = container?.querySelector("[data-rewards-list-row='activated-offer']") as HTMLElement | null;

    expect(bonusRow).toBeTruthy();
    expect(offerRow).toBeTruthy();
    expect(bonusRow?.style.borderRadius).toBe(offerRow?.style.borderRadius);
    expect(bonusRow?.style.border).toBe(offerRow?.style.border);
    expect(bonusRow?.style.background).toBe(offerRow?.style.background);
  });
});
