/* @vitest-environment jsdom */

import { readFile } from "node:fs/promises";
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
import { ToastProvider } from "../Toast.js";

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
let container: HTMLDivElement | null = null;

afterEach(() => {
  vi.useRealTimers();
  if (root) act(() => root?.unmount());
  root = null;
  container?.remove();
  container = null;
  (window as Window & { __privacyMode?: boolean }).__privacyMode = false;
  vi.unstubAllGlobals();
});

beforeEach(() => {
  vi.useFakeTimers({ now: new Date(2026, 6, 13, 12, 0, 0), toFake: ["Date"] });
  (window as Window & { __privacyMode?: boolean }).__privacyMode = false;
  dbStore.clear();
  hapticSelection.mockClear();
  hapticSuccess.mockClear();
  hapticWarning.mockClear();
  Object.defineProperty(HTMLElement.prototype, "scrollIntoView", {
    configurable: true,
    value: vi.fn(),
  });
});

async function render(element: React.ReactNode) {
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  await rerender(element);
}

async function rerender(element: React.ReactNode) {
  await act(async () => {
    // Mirror production: the rewards panels always render inside a ToastProvider (main.tsx).
    root?.render(<ToastProvider>{element}</ToastProvider>);
  });
}

async function flushEffects() {
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

async function readText(path: string) {
  return readFile(path, "utf8");
}

function sliceHelper(source: string, helperName: string) {
  const helperStart = source.indexOf(`export function ${helperName}`);
  expect(helperStart).toBeGreaterThanOrEqual(0);
  const nextHelper = source.indexOf("\nexport function ", helperStart + 1);
  return source.slice(helperStart, nextHelper === -1 ? source.length : nextHelper);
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
  it("places the populated Free Pro banner after rewards context and before tracker sections", async () => {
    const source = await readText("src/modules/tabs/CardWizardTab.tsx");
    const headerIndex = source.indexOf("<RewardsTrackerHeader");
    const bannerIndex = source.indexOf('data-rewards-populated-pro-banner="compact"');
    const emptyStateIndex = source.indexOf("<LazyRewardsWalletEmptyState");
    const bonusIndex = source.indexOf("<LazySignupBonusPanel");

    expect(headerIndex).toBeGreaterThanOrEqual(0);
    expect(bannerIndex).toBeGreaterThan(headerIndex);
    expect(emptyStateIndex).toBeGreaterThan(bannerIndex);
    expect(bonusIndex).toBeGreaterThan(emptyStateIndex);
    expect(source.slice(bannerIndex, bonusIndex)).toContain("Rewards Wallet Pro");
    expect(source.slice(bannerIndex, bonusIndex)).toContain("!rewardsTrackerHasContent");
    expect(source).toContain("Choose the Right Card");
    expect(source).toContain("Other Strong Options");
    expect(source).not.toContain("Choose the right card");
    expect(source).not.toContain("Other strong options");
  });

  it("renders the tracker-only Rewards header with an operational summary", async () => {
    const summary = buildRewardsOperationalSummary({
      signupBonuses: [sampleBonus],
      activeOffers: [sampleOffer],
    });

    await render(<RewardsTrackerHeader summary={summary} />);

    const header = container?.querySelector<HTMLElement>("[data-rewards-tracker-header='true']");
    expect(header).toBeTruthy();
    expect(container?.querySelector("[data-rewards-operational-summary='true']")).toBeTruthy();
    expect(container?.textContent).toContain("Rewards Wallet");
    expect(container?.textContent).toContain("Active bonuses");
    expect(container?.textContent).toContain("Active offers");
    expect(container?.textContent).toContain("Next deadline");
    expect(header?.querySelector("h1")?.textContent).toBe("Rewards Wallet");
    expect(header?.querySelector("p")).toBeNull();
  });

  it("builds compact operational summary values from bonus and offer state", () => {
    const summary = buildRewardsOperationalSummary({
      signupBonuses: [sampleBonus],
      activeOffers: [sampleOffer],
    });

    expect(summary).toEqual([
      expect.objectContaining({ label: "Active bonuses", value: "1" }),
      expect.objectContaining({ label: "Active offers", value: "0" }),
      expect.objectContaining({ label: "Next deadline", value: "07-15-2026" }),
    ]);
  });

  it("hides the Welcome bonuses explanation when tracked items already provide context", async () => {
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
    expect(container?.querySelector("[data-rewards-open-section='welcome-bonuses']")).toBeTruthy();
    const header = container?.querySelector('[data-rewards-tracker-section-header="welcome-bonuses"]');
    const body = header?.querySelector('[data-rewards-tracker-body="true"]');
    expect(body?.textContent).not.toContain("Track welcome-bonus spending progress and deadlines after opening a card.");
    expect(container?.querySelector("[data-rewards-metric-grid='welcome-bonuses']")).toBeTruthy();
    expect(container?.querySelectorAll("[data-rewards-metric-cell='welcome-bonuses']")).toHaveLength(3);
    expect(container?.querySelectorAll("[data-stat-variant='compact']")).toHaveLength(0);
    expect(container?.textContent).toContain("Estimated tracked value");
    expect(container?.textContent).toContain("Remaining");
    expect(container?.textContent).toContain("Deadline");
  });

  it("waits for persisted bonuses before consuming an exact focus request and honors reduced motion", async () => {
    const onFocusRequestConsumed = vi.fn();
    vi.stubGlobal("matchMedia", vi.fn(() => ({
      matches: true,
      media: "(prefers-reduced-motion: reduce)",
      onchange: null,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      addListener: vi.fn(),
      removeListener: vi.fn(),
      dispatchEvent: vi.fn(),
    })));

    await render(
      <SignupBonusPanel
        activeCreditCards={[sampleCard]}
        bonuses={[]}
        bonusesReady={false}
        transactions={[]}
        isNarrowPhone={false}
        proEnabled
        onChange={vi.fn()}
        focusRequest={{ bonusId: sampleBonus.id, nonce: 1 }}
        onFocusRequestConsumed={onFocusRequestConsumed}
      />,
    );
    await flushEffects();
    expect(onFocusRequestConsumed).not.toHaveBeenCalled();

    await rerender(
      <SignupBonusPanel
        activeCreditCards={[sampleCard]}
        bonuses={[sampleBonus]}
        bonusesReady
        transactions={[]}
        isNarrowPhone={false}
        proEnabled
        onChange={vi.fn()}
        focusRequest={{ bonusId: sampleBonus.id, nonce: 1 }}
        onFocusRequestConsumed={onFocusRequestConsumed}
      />,
    );
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 100));
    });

    const focusedRow = container?.querySelector<HTMLElement>("[data-welcome-bonus-id='bonus-1']");
    expect(focusedRow).toBeTruthy();
    expect(document.activeElement).toBe(focusedRow);
    expect(HTMLElement.prototype.scrollIntoView).toHaveBeenCalledWith({
      behavior: "auto",
      block: "center",
    });
    expect(onFocusRequestConsumed).toHaveBeenCalledTimes(1);
  });

  it("expands and focuses current bonus tracking when a deep-linked bonus is stale", async () => {
    const onFocusRequestConsumed = vi.fn();
    await render(
      <SignupBonusPanel
        activeCreditCards={[sampleCard]}
        bonuses={[sampleBonus]}
        bonusesReady
        transactions={[]}
        isNarrowPhone={false}
        proEnabled
        onChange={vi.fn()}
        focusRequest={{ bonusId: "removed-bonus", nonce: 2 }}
        onFocusRequestConsumed={onFocusRequestConsumed}
      />,
    );
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 100));
    });

    const section = container?.querySelector<HTMLElement>("[data-rewards-open-section='welcome-bonuses']");
    expect(section).toBeTruthy();
    expect(document.activeElement).toBe(section);
    expect(container?.querySelector("[data-rewards-tracker-body='true']")).toBeTruthy();
    expect(onFocusRequestConsumed).toHaveBeenCalledTimes(1);
  });

  it("masks tracked bonus and offer values while Privacy Mode is active", async () => {
    (window as Window & { __privacyMode?: boolean }).__privacyMode = true;
    await render(
      <>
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
          activeOffers={[{ ...sampleOffer, fixedValue: 20, expiresAt: "2099-06-20" }]}
          isNarrowPhone={false}
          proEnabled
          onChange={vi.fn()}
        />
      </>,
    );
    await flushEffects();

    expect(container?.textContent).toContain("$••••••");
    expect(container?.textContent).toContain("••% back");
    expect(container?.textContent).not.toContain("$200");
    expect(container?.textContent).not.toContain("$500");
    expect(container?.textContent).not.toContain("10% back");
  });

  it("shows known welcome bonuses only for matching vault cards and requires actual dates before tracking", async () => {
    const onChange = vi.fn();
    await render(
      <SignupBonusPanel
        activeCreditCards={[sampleCard, { id: "card-2", type: "credit", institution: "Chase", name: "CARD 1234" }]}
        bonuses={[]}
        transactions={[]}
        isNarrowPhone={false}
        proEnabled
        onChange={onChange}
        entryRequest={{ id: 1, target: "bonus" }}
      />,
    );
    await flushEffects();

    const sectionHeader = container?.querySelector('[data-rewards-tracker-section-header="welcome-bonuses"]');
    expect(sectionHeader).toBeNull();

    const bonusBrowser = document.body.querySelector<HTMLElement>("[data-rewards-bonus-browse='catalog']");
    expect(bonusBrowser).toBeTruthy();
    expect(bonusBrowser?.closest('[role="dialog"]')?.getAttribute("aria-label")).toBe("Browse Bonuses");
    expect(container?.querySelector("[data-rewards-bonus-browse='catalog']")).toBeNull();
    expect(bonusBrowser?.textContent).toContain("Known Welcome Bonuses");
    expect(bonusBrowser?.textContent).toContain("Freedom Unlimited");
    expect(bonusBrowser?.textContent).not.toContain("Sapphire Reserve welcome bonus");

    const trackButton = bonusBrowser?.querySelector<HTMLButtonElement>('button[aria-label^="Track "]') || undefined;
    expect(trackButton).toBeTruthy();
    await act(async () => {
      trackButton?.click();
    });

    expect(onChange).not.toHaveBeenCalled();
    const formDialog = document.body.querySelector<HTMLElement>('[role="dialog"][aria-label="Add Welcome Bonus"]');
    expect(formDialog).toBeTruthy();
    expect(formDialog?.textContent).toContain("Public offer windows are never auto-applied");
    expect(formDialog?.textContent).toContain("Offer Terms Confirmation");
    expect(formDialog?.querySelector('[aria-label="Confirm approved welcome bonus terms"]')).toBeTruthy();
    const startDate = formDialog?.querySelector<HTMLButtonElement>('[aria-label="Bonus tracking start date"]');
    const deadline = formDialog?.querySelector<HTMLButtonElement>('[aria-label="Bonus deadline"]');
    expect(startDate).toBeTruthy();
    expect(deadline).toBeTruthy();
    expect(startDate?.textContent).toContain("Select date");
    expect(deadline?.textContent).toContain("Select date");
  });

  it("routes free manual welcome-bonus entry through the native path selector while catalog browse stays Pro", async () => {
    const onUpgrade = vi.fn();
    await render(
      <SignupBonusPanel
        activeCreditCards={[sampleCard]}
        bonuses={[]}
        transactions={[]}
        isNarrowPhone={false}
        proEnabled={false}
        onChange={vi.fn()}
        onUpgrade={onUpgrade}
        entryRequest={{ id: 1, target: "bonus" }}
      />,
    );

    let browseDialog = document.body.querySelector<HTMLElement>('[role="dialog"][aria-label="Browse Bonuses"]');
    expect(browseDialog).toBeTruthy();
    expect(browseDialog?.querySelector('[data-rewards-browse-pro-gate="true"]')).toBeTruthy();
    expect(browseDialog?.querySelector("[data-rewards-bonus-browse='catalog']")).toBeNull();
    expect(onUpgrade).not.toHaveBeenCalled();

    const entryPath = browseDialog?.querySelector<HTMLSelectElement>(
      'select[data-rewards-entry-path-select="true"]',
    );
    const manualOption = entryPath?.querySelector<HTMLOptionElement>('option[value="manual"]');
    expect(browseDialog?.querySelector('[data-rewards-add-manually="true"]')).toBeNull();
    expect(entryPath?.value).toBe("browse");
    expect(manualOption?.disabled).toBe(false);
    await act(async () => {
      if (!entryPath) return;
      entryPath.value = "manual";
      entryPath.dispatchEvent(new Event("change", { bubbles: true }));
    });
    expect(document.body.querySelector('[role="dialog"][aria-label="Add Welcome Bonus"]')).toBeTruthy();
    expect(document.body.querySelectorAll('[role="dialog"][aria-modal="true"]')).toHaveLength(1);

    await rerender(
      <SignupBonusPanel
        activeCreditCards={[sampleCard]}
        bonuses={[]}
        transactions={[]}
        isNarrowPhone={false}
        proEnabled={false}
        onChange={vi.fn()}
        onUpgrade={onUpgrade}
        entryRequest={{ id: 2, target: "bonus" }}
      />,
    );
    await flushEffects();

    browseDialog = document.body.querySelector<HTMLElement>('[role="dialog"][aria-label="Browse Bonuses"]');
    expect(browseDialog?.querySelector('[data-rewards-browse-pro-gate="true"]')).toBeTruthy();
    expect(onUpgrade).not.toHaveBeenCalled();
    const seePro = Array.from(browseDialog?.querySelectorAll("button") || []).find((button) => button.textContent?.trim() === "See Pro");
    await act(async () => {
      seePro?.click();
    });
    expect(onUpgrade).toHaveBeenCalledTimes(1);
    expect(document.body.querySelector('[role="dialog"][aria-label="Browse Bonuses"]')).toBeNull();
  });

  it("hides the Track Offers header when no actionable offers remain", async () => {
    await render(
      <RewardOffersPanel
        activeCreditCards={[sampleCard]}
        activeOffers={[sampleOffer]}
        isNarrowPhone={false}
        onChange={vi.fn()}
      />,
    );

    expect(container?.querySelector("[data-rewards-panel-card='activated-offers']")).toBeTruthy();
    expect(container?.querySelector("[data-rewards-open-section='activated-offers']")).toBeTruthy();
    const header = container?.querySelector('[data-rewards-tracker-section-header="activated-offers"]');
    expect(header).toBeNull();
    expect(container?.querySelector("[data-rewards-metric-grid='activated-offers']")).toBeNull();
    expect(container?.querySelectorAll("[data-rewards-metric-cell='activated-offers']")).toHaveLength(0);
    expect(container?.querySelectorAll("[data-stat-variant='compact']")).toHaveLength(0);
    expect(container?.textContent).not.toContain("Tracked value");
    expect(container?.textContent).not.toContain("Direct matches");
    expect(container?.textContent).not.toContain("Next expiry");
  });

  it("keeps the custom frame helpers out of the rewards panels", async () => {
    const [signupSource, offersSource, frameSource] = await Promise.all([
      readText("src/modules/tabs/SignupBonusPanel.tsx"),
      readText("src/modules/tabs/RewardOffersPanel.tsx"),
      readText("src/modules/tabs/rewardsSectionFrame.ts"),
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
          activeOffers={[{ ...sampleOffer, expiresAt: "2099-06-20" }]}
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
    expect(bonusRow?.style.borderTop).toBe(offerRow?.style.borderTop);
    expect(bonusRow?.style.background).toBe(offerRow?.style.background);
    expect(bonusRow?.style.boxShadow).toBe("none");
    expect(offerRow?.style.boxShadow).toBe("none");
  });

  it("wraps narrow-phone footer metadata and action buttons without horizontal overflow", async () => {
    await render(
      <div>
        <SignupBonusPanel
          activeCreditCards={[sampleCard]}
          bonuses={[sampleBonus]}
          transactions={[]}
          isNarrowPhone
          proEnabled
          onChange={vi.fn()}
        />
        <RewardOffersPanel
          activeCreditCards={[sampleCard]}
          activeOffers={[{
            ...sampleOffer,
            expiresAt: "2099-06-20",
            startsAt: "2026-07-01",
            usedValue: 2,
            notes: "Secondary offer note",
          }]}
          isNarrowPhone
          onChange={vi.fn()}
        />
      </div>,
    );
    await flushEffects();

    const bonusFooter = container?.querySelector<HTMLElement>("[data-rewards-record-footer='welcome-bonus']");
    const offerFooter = container?.querySelector<HTMLElement>("[data-rewards-record-footer='activated-offer']");

    for (const footer of [bonusFooter, offerFooter]) {
      const meta = footer?.firstElementChild as HTMLElement | null;
      expect(meta?.style.fontSize).toBe("10px");
      expect(meta?.style.whiteSpace).toBe("normal");
      expect(meta?.style.overflow).toBe("visible");
      expect(meta?.style.textOverflow).toBe("clip");
    }
    expect((bonusFooter?.lastElementChild as HTMLElement | null)?.style.flexWrap).toBe("wrap");
    expect((offerFooter?.lastElementChild as HTMLElement | null)?.style.flexWrap).toBe("nowrap");
    expect(bonusFooter?.textContent).toContain("days left");
    expect(bonusFooter?.textContent).not.toContain("yield");
    expect(offerFooter?.textContent).toContain("Used $2 of $20");
    expect(offerFooter?.textContent).not.toContain("Secondary offer note");
  });

  it("Welcome bonuses source no longer imports Card or StatCard", async () => {
    const source = await readText("src/modules/tabs/SignupBonusPanel.tsx");

    expect(source).not.toContain('import { Card } from "../ui.js"');
    expect(source).not.toContain('import { StatCard } from "../components/StatCard.js"');
    expect(source).not.toContain("<Card");
    expect(source).not.toContain("<StatCard");
  });

  it("Activated offers source no longer imports Card or StatCard", async () => {
    const source = await readText("src/modules/tabs/RewardOffersPanel.tsx");

    expect(source).not.toContain('import { Card } from "../ui.js"');
    expect(source).not.toContain('import { StatCard } from "../components/StatCard.js"');
    expect(source).not.toContain("<Card");
    expect(source).not.toContain("<StatCard");
  });

  it("renders rewards tracking in bonuses, offers, points, card incentives, then unified history order", async () => {
    const source = await readText("src/modules/tabs/CardWizardTab.tsx");
    const welcomeIndex = source.indexOf("<LazySignupBonusPanel");
    const offersIndex = source.indexOf("<LazyRewardOffersPanel");
    const loyaltyIndex = source.indexOf("<LazyLoyaltyProgramsPanel");
    const incentiveIndex = source.indexOf("<LazyCardIncentivesPanel");
    const historyIndex = source.indexOf("<LazyRewardsHistory");

    expect(welcomeIndex).toBeGreaterThan(-1);
    expect(offersIndex).toBeGreaterThan(welcomeIndex);
    expect(loyaltyIndex).toBeGreaterThan(offersIndex);
    expect(incentiveIndex).toBeGreaterThan(loyaltyIndex);
    expect(historyIndex).toBeGreaterThan(incentiveIndex);
  });

  it("Loyalty balances uses the same open-section and header contract", async () => {
    const source = await readText("src/modules/tabs/LoyaltyProgramsPanel.tsx");

    expect(source).toContain('data-rewards-open-section="loyalty-balances"');
    expect(source).toContain('data-rewards-panel-card="loyalty-balances"');
    expect(source).toContain('data-rewards-tracker-section-header="loyalty-balances"');
    expect(source).toContain("rewardsResponsiveHeaderStyle");
    expect(source).toContain("rewardsResponsivePanelStyle");
  });

  it("uses one top-layer entry sheet for every Rewards add and edit flow", async () => {
    const [bonusSource, offerSource, loyaltySource, loyaltyEditorSource] = await Promise.all([
      readText("src/modules/tabs/SignupBonusPanel.tsx"),
      readText("src/modules/tabs/RewardOffersPanel.tsx"),
      readText("src/modules/tabs/LoyaltyProgramsPanel.tsx"),
      readText("src/modules/tabs/loyalty/LoyaltyProgramEditor.tsx"),
    ]);

    for (const source of [bonusSource, offerSource, loyaltySource]) {
      expect(source).toContain('import RewardsEntrySheet from "./RewardsEntrySheet.js"');
      expect(source).toContain("<RewardsEntrySheet");
    }
    expect(loyaltySource.indexOf("<RewardsEntrySheet")).toBeLessThan(loyaltySource.indexOf("<LoyaltyProgramEditor"));
    expect(loyaltyEditorSource).not.toContain("RewardsEntrySheet");
  });

  it("Rewards categories share one compact header rhythm and alternating accent order", async () => {
    const source = await readText("src/modules/tabs/SignupBonusPanel.tsx");
    const offersSource = await readText("src/modules/tabs/RewardOffersPanel.tsx");
    const loyaltySource = await readText("src/modules/tabs/LoyaltyProgramsPanel.tsx");
    const incentiveSource = await readText("src/modules/tabs/CardIncentivesPanelView.tsx");
    const compactSource = await readText("src/modules/tabs/rewardsCompactRecords.ts");

    expect(source).toContain("rewardsSectionBoundaryStyle(10)");
    expect(source).not.toContain("marginTop: REWARDS_SECTION_SPACING");
    expect(offersSource).toContain("rewardsSectionBoundaryStyle(10)");
    expect(loyaltySource).toContain("rewardsSectionBoundaryStyle(10)");
    expect(incentiveSource).toContain("rewardsSectionBoundaryStyle(10)");
    expect(loyaltySource).toContain("rewardsSectionIconStyle(T.accent.primary)");
    expect(source).toContain("rewardsSectionIconStyle(T.status.green)");
    expect(offersSource).toContain("rewardsSectionIconStyle(T.status.purple)");
    expect(incentiveSource).toContain("rewardsSectionIconStyle(T.status.green)");
    expect(compactSource).toContain('borderTop: "none"');
    expect(compactSource).toContain("padding: `0 0 ${REWARDS_SECTION_SPACING}px`");
    expect(compactSource).toContain("border: `1px solid ${T.border.subtle}`");
    expect(compactSource).toContain("borderRadius: 12");
    expect(compactSource).toContain("rewardsSectionTitleStyle");
    expect(compactSource).toContain("rewardsSectionStatusPillStyle");
    expect(compactSource).toContain('borderRadius: 8');
    expect(compactSource).toContain('background: "transparent"');
  });

  it("Welcome metrics use the shared compact three-column strip", async () => {
    const panelSource = await readText("src/modules/tabs/SignupBonusPanel.tsx");
    const stripSource = await readText("src/modules/tabs/RewardsMetricStrip.tsx");

    expect(panelSource).toContain('name="welcome-bonuses"');
    expect(stripSource).toContain("data-rewards-metric-cell={name}");
    expect(stripSource).toContain("gridTemplateColumns: `repeat(${metrics.length}, minmax(0, 1fr))`");
    expect(stripSource).toContain("marginTop: -REWARDS_SECTION_CONTENT_GAP");
    expect(stripSource).toContain("borderLeft: index > 0");
  });

  it("Activated-offer metrics use the shared compact three-column strip", async () => {
    const panelSource = await readText("src/modules/tabs/RewardOffersPanel.tsx");
    const stripSource = await readText("src/modules/tabs/RewardsMetricStrip.tsx");

    expect(panelSource).toContain('name="activated-offers"');
    expect(stripSource).toContain("data-rewards-metric-cell={name}");
    expect(stripSource).toContain("gridTemplateColumns: `repeat(${metrics.length}, minmax(0, 1fr))`");
    expect(stripSource).toContain("borderLeft: index > 0");
  });

  it("uses sentence-case shared rewards labels with tabular metric values", async () => {
    const frameSource = await readText("src/modules/sectionFrame.ts");
    const stripSource = await readText("src/modules/tabs/RewardsMetricStrip.tsx");
    const eyebrowHelper = sliceHelper(frameSource, "sectionEyebrowStyle");

    expect(eyebrowHelper).not.toContain("textTransform");
    expect(eyebrowHelper).not.toContain("letterSpacing");
    expect(eyebrowHelper).not.toContain("fontFamily");
    expect(stripSource).not.toContain('textTransform: "uppercase"');
    expect(stripSource).not.toContain("letterSpacing");
    expect(stripSource).toContain('fontVariantNumeric: "tabular-nums"');
  });

  it("keeps loyalty identity, compact actions, and disclosure geometry on shared primitives", async () => {
    const source = await readText("src/modules/tabs/LoyaltyProgramsPanel.tsx");
    const rowSource = await readText("src/modules/tabs/loyalty/LoyaltyProgramRows.tsx");

    expect(source).toContain("RewardsSectionDisclosureToggle");
    expect(source).toContain("rewardsSectionBoundaryStyle(10)");
    expect(source).toContain('gridTemplateColumns: "36px minmax(0, 1fr) auto"');
    expect(rowSource).toContain("LoyaltyProgramLogo");
    expect(rowSource).toContain('data-loyalty-row-actions="true"');
    expect(rowSource).toContain('justifyContent: "flex-end"');
  });

  it("Welcome saved rows render as divider rows", async () => {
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

    const bonusRow = container?.querySelector("[data-rewards-list-row='welcome-bonus']") as HTMLElement | null;
    expect(bonusRow).toBeTruthy();
    expect(bonusRow?.querySelector('[data-brand-kind="issuer"][data-brand-identifier="chase"]')).toBeTruthy();
    expect(bonusRow?.style.borderTopStyle).toBe("none");
    expect(bonusRow?.style.borderBottom).toContain("1px solid");
    expect(bonusRow?.style.background).toBe("transparent");
    expect(bonusRow?.style.boxShadow).toBe("none");
  });

  it("Activated-offer saved rows render as divider rows", async () => {
    await render(
      <RewardOffersPanel
        activeCreditCards={[sampleCard]}
        activeOffers={[{ ...sampleOffer, expiresAt: "2099-06-20" }]}
        isNarrowPhone={false}
        onChange={vi.fn()}
      />,
    );

    const offerRow = container?.querySelector("[data-rewards-list-row='activated-offer']") as HTMLElement | null;
    expect(offerRow).toBeTruthy();
    expect(offerRow?.style.borderTopStyle).toBe("none");
    expect(offerRow?.style.borderBottom).toContain("1px solid");
    expect(offerRow?.style.background).toBe("transparent");
    expect(offerRow?.style.boxShadow).toBe("none");
  });

  it("shared rewards row helper no longer encodes gradient mini-card styling", async () => {
    const frameSource = await readText("src/modules/sectionFrame.ts");
    const rowHelper = sliceHelper(frameSource, "sectionListRowStyle");

    expect(rowHelper).not.toContain("linear-gradient");
    expect(rowHelper).not.toContain("inset 0 1px");
    expect(rowHelper).not.toContain("border: `1px solid ${T.border.subtle}`");
    expect(rowHelper).toContain('background: "transparent"');
    expect(rowHelper).toContain('boxShadow: "none"');
  });

  it("Rewards form well uses transparent hairline dividers without a nested-box treatment", async () => {
    const frameSource = await readText("src/modules/sectionFrame.ts");
    const formHelper = sliceHelper(frameSource, "sectionFormWellStyle");

    expect(formHelper).toContain('background: "transparent"');
    expect(formHelper).toContain("borderTop: `1px solid ${T.border.subtle}`");
    expect(formHelper).toContain("borderBottom: `1px solid ${T.border.subtle}`");
    expect(formHelper).toContain("borderRadius: 0");
    expect(formHelper).toContain('boxShadow: "none"');
    expect(formHelper).not.toContain("border: `1px solid ${T.border.subtle}`");
    expect(formHelper).not.toContain("linear-gradient");
    expect(formHelper).not.toContain("inset 0 1px");
  });

  it("Rewards header stays flat with divider-only summary cells", async () => {
    const summary = buildRewardsOperationalSummary({
      signupBonuses: [sampleBonus],
      activeOffers: [sampleOffer],
    });

    await render(<RewardsTrackerHeader summary={summary} />);

    const header = container?.querySelector("[data-rewards-tracker-header='true']") as HTMLElement | null;
    expect(header).toBeTruthy();
    expect(header?.style.background).toBe("");
    expect(header?.style.boxShadow).toBe("");
    expect(header?.style.borderBottom).toContain("1px solid");
  });

  it("Rewards panels preserve tone identity through compact boundaries without elevation", async () => {
    const signupSource = await readText("src/modules/tabs/SignupBonusPanel.tsx");
    const offersSource = await readText("src/modules/tabs/RewardOffersPanel.tsx");

    expect(signupSource).toContain("rewardsSectionBoundaryStyle(10)");
    expect(offersSource).toContain("rewardsSectionBoundaryStyle(10)");
    expect(signupSource).not.toContain("boxShadow: T.shadow");
    expect(offersSource).not.toContain("boxShadow: T.shadow");
  });

  it("moves empty-category guidance into the universal action panel", async () => {
    const [actionSource, pointsSource, bonusesSource, offersSource, incentivesSource] = await Promise.all([
      readText("src/modules/tabs/RewardsActionPanel.tsx"),
      readText("src/modules/tabs/LoyaltyProgramsPanel.tsx"),
      readText("src/modules/tabs/SignupBonusPanel.tsx"),
      readText("src/modules/tabs/RewardOffersPanel.tsx"),
      readText("src/modules/tabs/CardIncentivesPanelView.tsx"),
    ]);

    expect(actionSource).toContain('title="What Do You Want to Track?"');
    expect(actionSource).toContain('label: "Add Bonuses"');
    expect(actionSource).toContain('label: "Add Offers"');
    expect(actionSource).toContain('label: "Add Incentives"');
    expect(actionSource).toContain('label: "Add Points"');
    expect(actionSource).not.toContain("BROWSE_CHOICES");
    expect(pointsSource).not.toContain("Track loyalty balances, redemption values, and expiration risk in one place.");
    expect(bonusesSource).not.toContain("Track welcome-bonus spending progress and deadlines after opening a card.");
    expect(offersSource).not.toContain("Track activated card offers, eligible purchases, savings, and expiration dates.");
    expect(incentivesSource).not.toContain("Track issuer programs such as annual credits, spend bonuses, and temporary earning boosts.");
  });

  it("metric cell helper encodes flat cell treatment only", async () => {
    const frameSource = await readText("src/modules/sectionFrame.ts");
    const metricHelper = sliceHelper(frameSource, "sectionMetricCellStyle");

    expect(metricHelper).toContain("borderTop: `1px solid ${T.border.subtle}`");
    expect(metricHelper).toContain('background: "transparent"');
    expect(metricHelper).toContain('boxShadow: "none"');
    expect(metricHelper).not.toContain("T.shadow.card");
    expect(metricHelper).not.toContain("linear-gradient");
  });
});
