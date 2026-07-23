/* @vitest-environment jsdom */

import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { dbSetResults, dbStore, hapticSelection, hapticSuccess } = vi.hoisted(() => ({
  dbSetResults: [] as boolean[],
  dbStore: new Map<string, unknown>(),
  hapticSelection: vi.fn(),
  hapticSuccess: vi.fn(),
}));

vi.mock("../utils.js", () => ({
  db: {
    async get(key: string) {
      return dbStore.get(key) ?? null;
    },
    async set(key: string, value: unknown) {
      const saved = dbSetResults.shift() ?? true;
      if (!saved) return false;
      dbStore.set(key, value);
      return true;
    },
  },
}));

vi.mock("../haptics.js", () => ({
  haptic: {
    selection: hapticSelection,
    success: hapticSuccess,
    warning: vi.fn(),
  },
}));

vi.mock("../cardIncentiveNotifications.js", () => ({
  cancelCardIncentiveReminders: vi.fn(async () => undefined),
}));

import type { TrackedCardIncentive } from "../cardIncentives.js";
import type { RewardOffer } from "../rewardOffers.js";
import { SIGNUP_BONUS_ARCHIVE_KEY, type SignupBonus, type SignupBonusProgress } from "../signupBonuses.js";
import { buildSignupBonusPayoutEvidence } from "../signupBonusPayoutEvidence.js";
import { ToastProvider } from "../Toast.js";
import RewardsHistory from "./RewardsHistory.js";

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const card = {
  id: "card-1",
  type: "credit",
  institution: "Chase",
  name: "Freedom Unlimited",
  nickname: "Freedom",
};

const sapphireCard = {
  id: "card-2",
  type: "credit",
  institution: "Chase",
  name: "Sapphire Preferred",
  nickname: "Sapphire",
};

const targetReachedBonus: SignupBonus = {
  id: "bonus-complete",
  cardId: "card-1",
  cardName: "Freedom Unlimited",
  rewardAmount: 200,
  rewardCurrency: "CASH",
  spendRequired: 500,
  endDate: "2026-07-20",
  manualSpent: 500,
};

function bonusProgress(bonus: SignupBonus, status: SignupBonusProgress["status"]): SignupBonusProgress {
  const targetReached = status === "target_reached";
  return {
    bonus,
    card,
    trackedSpend: 0,
    manualSpent: Number(bonus.manualSpent) || 0,
    totalSpend: Number(bonus.manualSpent) || 0,
    remainingSpend: targetReached ? 0 : Math.max(0, bonus.spendRequired - (Number(bonus.manualSpent) || 0)),
    progressPct: targetReached ? 100 : 20,
    effectiveStartDate: null,
    daysLeft: status === "expired" ? -2 : 5,
    requiredDailySpend: 0,
    rewardValue: bonus.rewardCurrency === "CASH" ? bonus.rewardAmount : 0,
    bonusYield: 40,
    matchedTransactionCount: 0,
    dataStatus: "live",
    status,
  };
}

const expiredOffer: RewardOffer = {
  id: "offer-expired",
  cardId: "card-1",
  merchantName: "Target",
  category: "shopping",
  percentBack: 10,
  expiresAt: "2026-07-01",
};

const usedOffer: RewardOffer = {
  id: "offer-used",
  cardId: "card-2",
  cardName: "Sapphire Preferred",
  merchantName: "DoorDash",
  category: "dining",
  percentBack: 10,
  usedValue: 10,
  usedAt: "2026-07-10",
  expiresAt: "2026-08-01",
};

const appleStoreOffer: RewardOffer = {
  id: "offer-apple-store-used",
  cardId: "card-1",
  cardName: "Freedom Unlimited",
  merchantName: "Apple Store",
  category: "shopping",
  percentBack: 10,
  usedValue: 25,
  usedAt: "2026-07-12",
  expiresAt: "2026-08-15",
};

const receivedIncentive: TrackedCardIncentive = {
  id: "incentive:received:card-1",
  definitionId: "incentive:received",
  kind: "manual",
  manualType: "statement_credit",
  title: "Travel credit",
  cardId: "card-1",
  cardName: "Freedom Unlimited",
  issuer: "Chase",
  status: "received",
  createdAt: "2026-07-01T12:00:00.000Z",
  updatedAt: "2026-07-10T12:00:00.000Z",
  confirmedPayout: {
    valueUsd: 50,
    postedAt: "2026-07-10",
    confirmedAt: "2026-07-10T12:00:00.000Z",
    confirmationSource: "user",
  },
};

let root: Root | null = null;
let container: HTMLDivElement | null = null;

afterEach(() => {
  if (root) act(() => root?.unmount());
  root = null;
  container?.remove();
  container = null;
  vi.useRealTimers();
});

beforeEach(() => {
  vi.useFakeTimers({ now: new Date(2026, 6, 15, 12, 0, 0), toFake: ["Date"] });
  dbStore.clear();
  dbSetResults.length = 0;
  window.localStorage.clear();
  hapticSelection.mockClear();
  hapticSuccess.mockClear();
});

async function renderHistory(overrides: Partial<React.ComponentProps<typeof RewardsHistory>> = {}) {
  const onSignupBonusesChange = vi.fn(async () => true);
  const onActiveOffersChange = vi.fn(() => true);
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => {
    root?.render(
      <ToastProvider>
        <RewardsHistory
          activeCreditCards={[card]}
          signupBonuses={[targetReachedBonus]}
          signupBonusProgress={[bonusProgress(targetReachedBonus, "target_reached")]}
          activeOffers={[expiredOffer]}
          cardIncentives={[receivedIncentive]}
          referenceDate={new Date(2026, 6, 15, 12, 0, 0)}
          onSignupBonusesChange={onSignupBonusesChange}
          onActiveOffersChange={onActiveOffersChange}
          {...overrides}
        />
      </ToastProvider>
    );
    await Promise.resolve();
  });
  return { onSignupBonusesChange, onActiveOffersChange };
}

function button(text: string) {
  return Array.from(container?.querySelectorAll("button") || []).find((candidate) => candidate.textContent?.trim() === text) as HTMLButtonElement | undefined;
}

async function click(target: HTMLButtonElement | undefined) {
  expect(target).toBeTruthy();
  await act(async () => {
    target?.click();
    await Promise.resolve();
    await Promise.resolve();
  });
}

describe("RewardsHistory", () => {
  it("does not render its header until a history record exists", async () => {
    await renderHistory({
      signupBonuses: [],
      signupBonusProgress: [],
      activeOffers: [],
      cardIncentives: [],
    });

    expect(container?.querySelector('[data-rewards-tracker-section-header="rewards-history"]')).toBeNull();
    expect(container?.querySelector('[data-rewards-panel-card="rewards-history"]')).toBeNull();
  });

  it("is collapsed by default and becomes the one filtered destination for terminal rewards", async () => {
    await renderHistory();

    const disclosure = container?.querySelector<HTMLButtonElement>('[data-rewards-section-disclosure="rewards-history"]');
    expect(disclosure?.getAttribute("aria-expanded")).toBe("false");
    expect(container?.querySelectorAll("[data-rewards-history-row]")).toHaveLength(0);

    await click(disclosure || undefined);

    expect(container?.querySelectorAll("[data-rewards-history-row]")).toHaveLength(3);
    expect(container?.querySelector('[aria-label="Filter rewards history by category"]')).toBeTruthy();
    expect(container?.querySelector('[aria-label="Filter rewards history by card"]')).toBeTruthy();
    expect(container?.querySelector('[aria-label="Filter rewards history by status"]')).toBeTruthy();
    expect(container?.textContent).toContain("Completed, expired, used, and archived rewards stay here");
    await click(button("Offers"));
    expect(container?.querySelectorAll('[data-rewards-history-row="offers"]')).toHaveLength(1);
    expect(container?.querySelectorAll('[data-rewards-history-row="bonuses"]')).toHaveLength(0);
    expect(container?.querySelectorAll('[data-rewards-history-row="incentives"]')).toHaveLength(0);
  });

  it("combines category, card, and status filters for terminal rewards", async () => {
    await renderHistory({
      activeCreditCards: [card, sapphireCard],
      activeOffers: [expiredOffer, usedOffer],
    });

    await click(container?.querySelector<HTMLButtonElement>('[data-rewards-section-disclosure="rewards-history"]') || undefined);
    await click(button("Offers"));
    await click(button("Sapphire"));
    await click(button("Used"));

    const visibleRows = container?.querySelectorAll("[data-rewards-history-row]") || [];
    expect(visibleRows).toHaveLength(1);
    expect(visibleRows[0]?.textContent).toContain("DoorDash");
    expect(Array.from(visibleRows).some((row) => row.textContent?.includes("Target"))).toBe(false);
  });

  it("keeps bundled and official merchant images visible in Rewards History", async () => {
    await renderHistory({
      signupBonuses: [],
      signupBonusProgress: [],
      activeOffers: [appleStoreOffer, expiredOffer],
      cardIncentives: [],
    });

    await click(container?.querySelector<HTMLButtonElement>('[data-rewards-section-disclosure="rewards-history"]') || undefined);

    const appleMark = container?.querySelector<HTMLElement>('[data-rewards-history-row="offers"] [data-brand-identifier="apple"]');
    const applePlate = appleMark?.querySelector<HTMLElement>("[data-brand-official-plate='true']");
    expect(appleMark?.getAttribute("data-brand-source")).toBe("official-icon");
    expect(appleMark?.querySelector("svg")).toBeTruthy();
    expect(appleMark?.style.backgroundColor).toBe("rgb(255, 255, 255)");
    expect(applePlate?.style.backgroundColor).toBe("rgb(255, 255, 255)");

    const targetMark = container?.querySelector<HTMLElement>('[data-rewards-history-row="offers"] [data-brand-identifier="target"]');
    expect(targetMark?.getAttribute("data-brand-source")).toBe("bundled");
    expect(targetMark?.querySelector("img")?.getAttribute("src")).toMatch(/^data:image\/svg\+xml/);
  });

  it("archives target-reached spend progress without claiming issuer payout", async () => {
    const { onSignupBonusesChange } = await renderHistory();
    await click(container?.querySelector<HTMLButtonElement>('[data-rewards-section-disclosure="rewards-history"]') || undefined);
    await click(button("Archive and Stop Reminder"));

    expect(dbStore.get(SIGNUP_BONUS_ARCHIVE_KEY)).toEqual([
      expect.objectContaining({
        bonusId: "bonus-complete",
        cardId: "card-1",
        cardName: "Freedom",
        rewardAmount: 200,
        status: "target_reached",
        totalSpend: 500,
        remainingSpend: 0,
        completedAt: null,
      }),
    ]);
    expect(container?.textContent).toContain("Home payout reminder stopped");
    expect(onSignupBonusesChange).toHaveBeenCalledWith([]);
    expect(hapticSuccess).toHaveBeenCalled();
  });

  it("rolls History back when removing the active tracker fails", async () => {
    const onSignupBonusesChange = vi.fn(async () => false);
    await renderHistory({ onSignupBonusesChange });
    await click(container?.querySelector<HTMLButtonElement>('[data-rewards-section-disclosure="rewards-history"]') || undefined);
    await click(button("Archive and Stop Reminder"));

    expect(onSignupBonusesChange).toHaveBeenCalledWith([]);
    expect(dbStore.get(SIGNUP_BONUS_ARCHIVE_KEY)).toEqual([]);
    expect(container?.textContent).toContain("History copy was rolled back");
    expect(hapticSuccess).not.toHaveBeenCalled();
  });

  it("warns honestly when both active removal and History rollback fail", async () => {
    dbSetResults.push(true, false);
    const onSignupBonusesChange = vi.fn(async () => false);
    await renderHistory({ onSignupBonusesChange });
    await click(container?.querySelector<HTMLButtonElement>('[data-rewards-section-disclosure="rewards-history"]') || undefined);
    await click(button("Archive and Stop Reminder"));

    expect(dbStore.get(SIGNUP_BONUS_ARCHIVE_KEY)).toEqual([
      expect.objectContaining({ bonusId: "bonus-complete" }),
    ]);
    expect(container?.textContent).toContain("active tracker remains");
    expect(container?.textContent).toContain("History copy may also remain");
  });

  it("discloses that deleting a received bonus also removes its Value Proof record", async () => {
    const confirmedAt = "2026-07-14T12:00:00.000Z";
    const payoutEvidence = buildSignupBonusPayoutEvidence({
      bonusId: targetReachedBonus.id,
      cardId: targetReachedBonus.cardId,
      rewardCurrency: targetReachedBonus.rewardCurrency,
      postedRewardAmount: targetReachedBonus.rewardAmount,
      postedAt: "2026-07-14",
      confirmedAt,
      referenceTime: confirmedAt,
      valuation: { valueUsd: 200, centsPerPoint: 100, source: "cash", valuedAt: confirmedAt },
    });
    const receivedBonus = { ...targetReachedBonus, payoutEvidence };
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
    await renderHistory({
      signupBonuses: [receivedBonus],
      signupBonusProgress: [bonusProgress(receivedBonus, "target_reached")],
    });
    await click(container?.querySelector<HTMLButtonElement>('[data-rewards-section-disclosure="rewards-history"]') || undefined);
    await click(container?.querySelector<HTMLButtonElement>('[aria-label="Permanently delete Freedom"]') || undefined);

    expect(confirm).toHaveBeenCalledWith(expect.stringContaining(
      "This also removes its user-confirmed Value Proof record."
    ));
  });

  it("restores only reversible records without fabricating completion data", async () => {
    const expiredBonus = { ...targetReachedBonus, id: "bonus-expired", manualSpent: 100, endDate: "2026-07-01" };
    const archivedTracking: TrackedCardIncentive = {
      ...receivedIncentive,
      id: "incentive:tracking:card-1",
      definitionId: "incentive:tracking",
      status: "tracking",
      confirmedPayout: undefined,
      archivedAt: "2026-07-12T12:00:00.000Z",
    };
    const { onSignupBonusesChange, onActiveOffersChange } = await renderHistory({
      signupBonuses: [expiredBonus],
      signupBonusProgress: [bonusProgress(expiredBonus, "expired")],
      cardIncentives: [archivedTracking],
    });
    await click(container?.querySelector<HTMLButtonElement>('[data-rewards-section-disclosure="rewards-history"]') || undefined);

    const restoreButtons = Array.from(container?.querySelectorAll("button") || []).filter((candidate) => candidate.textContent?.trim() === "Restore") as HTMLButtonElement[];
    expect(restoreButtons).toHaveLength(3);
    for (const restoreButton of restoreButtons) await click(restoreButton);

    expect(onSignupBonusesChange).toHaveBeenCalledWith([
      expect.objectContaining({ id: "bonus-expired", endDate: null }),
    ]);
    expect(onActiveOffersChange).toHaveBeenCalledWith([
      expect.objectContaining({ id: "offer-expired", expiresAt: null }),
    ]);
    expect(dbStore.get("cw-card-incentives")).toEqual([
      expect.objectContaining({ id: "incentive:tracking:card-1", status: "tracking" }),
    ]);
    expect((dbStore.get("cw-card-incentives") as Array<Record<string, unknown>>)[0]).not.toHaveProperty("archivedAt");
  });
});
