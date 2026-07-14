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
import { SIGNUP_BONUS_ARCHIVE_KEY } from "../signupBonuses.js";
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
});

beforeEach(() => {
  vi.useFakeTimers({ now: new Date(2026, 6, 13, 12, 0, 0), toFake: ["Date"] });
  (window as Window & { __privacyMode?: boolean }).__privacyMode = false;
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
  it("renders the tracker-only Rewards header with an operational summary", async () => {
    const summary = buildRewardsOperationalSummary({
      signupBonuses: [sampleBonus],
      activeOffers: [sampleOffer],
    });

    await render(<RewardsTrackerHeader summary={summary} />);

    const header = container?.querySelector<HTMLElement>("[data-rewards-tracker-header='true']");
    expect(header).toBeTruthy();
    expect(container?.querySelector("[data-rewards-operational-summary='true']")).toBeTruthy();
    expect(container?.textContent).toContain("Bonuses & Offers");
    expect(container?.textContent).toContain("Active bonuses");
    expect(container?.textContent).toContain("Active offers");
    expect(container?.textContent).toContain("Next deadline");
    expect(header?.querySelector("h1")?.textContent).toBe("Bonuses & Offers");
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

  it("renders Welcome bonuses as an open section with an explanation and flat metric cells", async () => {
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
    expect(body?.textContent).toContain("Track welcome-bonus spending progress and deadlines after opening a card.");
    expect(container?.querySelector("[data-rewards-metric-grid='welcome-bonuses']")).toBeTruthy();
    expect(container?.querySelectorAll("[data-rewards-metric-cell='welcome-bonuses']")).toHaveLength(3);
    expect(container?.querySelectorAll("[data-stat-variant='compact']")).toHaveLength(0);
    expect(container?.textContent).toContain("Active value");
    expect(container?.textContent).toContain("Remaining");
    expect(container?.textContent).toContain("Deadline");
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

  it("shows known welcome bonuses only for matching vault cards and can track one", async () => {
    const onChange = vi.fn();
    await render(
      <SignupBonusPanel
        activeCreditCards={[sampleCard, { id: "card-2", type: "credit", institution: "Chase", name: "CARD 1234" }]}
        bonuses={[]}
        transactions={[]}
        isNarrowPhone={false}
        proEnabled
        onChange={onChange}
      />,
    );
    await flushEffects();

    expect(container?.querySelector('[data-rewards-tracker-section-header="welcome-bonuses"] [data-rewards-tracker-body="true"]')?.textContent).toContain("Track welcome-bonus spending progress and deadlines after opening a card");

    const browseButton = Array.from(container?.querySelectorAll("button") || []).find((button) => button.textContent?.includes("Browse")) as HTMLButtonElement | undefined;
    expect(browseButton).toBeTruthy();
    await act(async () => {
      browseButton?.click();
    });

    expect(container?.querySelector("[data-rewards-bonus-browse='catalog']")).toBeTruthy();
    expect(container?.textContent).toContain("Known welcome bonuses");
    expect(container?.textContent).toContain("Freedom Unlimited");
    expect(container?.textContent).not.toContain("Sapphire Reserve welcome bonus");

    const trackButton = container?.querySelector<HTMLButtonElement>('button[aria-label^="Track "]') || undefined;
    expect(trackButton).toBeTruthy();
    await act(async () => {
      trackButton?.click();
    });

    expect(onChange).toHaveBeenCalledWith([
      expect.objectContaining({
        id: "bonus:chase-freedom-unlimited-200-500-90",
        cardId: "card-1",
        rewardAmount: 200,
        rewardCurrency: "CASH",
        spendRequired: 500,
      }),
    ]);
  });

  it("keeps manual welcome-bonus entry free while linked progress and catalog browse stay Pro", async () => {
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
      />,
    );

    const addButton = Array.from(container?.querySelectorAll("button") || []).find((button) => button.textContent?.trim() === "Add") as HTMLButtonElement | undefined;
    expect(addButton).toBeTruthy();
    await act(async () => addButton?.click());
    expect(document.body.textContent).toContain("Add welcome bonus");
    expect(document.body.querySelector('[role="dialog"][aria-modal="true"]')).toBeTruthy();
    expect(container?.textContent).toContain("Manual tracking");

    const browsePro = Array.from(container?.querySelectorAll("button") || []).find((button) => button.textContent?.includes("Browse Pro")) as HTMLButtonElement | undefined;
    expect(browsePro).toBeTruthy();
    await act(async () => browsePro?.click());
    expect(onUpgrade).toHaveBeenCalledTimes(1);
    expect(container?.querySelector("[data-rewards-bonus-browse='catalog']")).toBeNull();
  });

  it("archives completed welcome bonuses into retained local history before removing active tracking", async () => {
    const onChange = vi.fn();
    await render(
      <SignupBonusPanel
        activeCreditCards={[sampleCard]}
        bonuses={[{ ...sampleBonus, manualSpent: 500 }]}
        transactions={[]}
        isNarrowPhone={false}
        proEnabled
        onChange={onChange}
      />,
    );
    await flushEffects();

    const retiredToggle = container?.querySelector("[data-rewards-subgroup-toggle='retired-welcome-bonuses']") as HTMLButtonElement | null;
    expect(retiredToggle?.getAttribute("aria-expanded")).toBe("false");
    expect(container?.querySelector("[data-rewards-bonus-archive-action='true']")).toBeNull();
    await act(async () => retiredToggle?.click());
    expect(retiredToggle?.getAttribute("aria-expanded")).toBe("true");

    const archiveButton = container?.querySelector("[data-rewards-bonus-archive-action='true']") as HTMLButtonElement | null;
    expect(archiveButton).toBeTruthy();
    await act(async () => {
      archiveButton?.click();
      await Promise.resolve();
      await Promise.resolve();
    });

    const archive = dbStore.get(SIGNUP_BONUS_ARCHIVE_KEY) as Array<Record<string, unknown>>;
    expect(archive?.[0]).toMatchObject({
      bonusId: "bonus-1",
      cardId: "card-1",
      cardName: "Freedom",
      rewardAmount: 200,
      status: "completed",
      totalSpend: 500,
      remainingSpend: 0,
    });
    expect(archive?.[0]?.completedAt).toEqual(expect.any(String));
    expect(onChange).toHaveBeenCalledWith([]);
    expect(hapticSuccess).toHaveBeenCalled();
  });

  it("keeps the Activated offers explanation while hiding metrics for a retired offer", async () => {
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
    const body = header?.querySelector('[data-rewards-tracker-body="true"]');
    expect(body?.textContent).toContain("Track activated card offers, eligible purchases, savings, and expiration dates.");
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
          activeOffers={[sampleOffer]}
          isNarrowPhone={false}
          onChange={vi.fn()}
        />
      </div>,
    );
    await flushEffects();

    const retiredOfferToggle = container?.querySelector("[data-rewards-subgroup-toggle='retired-offers']") as HTMLButtonElement | null;
    expect(retiredOfferToggle?.getAttribute("aria-expanded")).toBe("false");
    await act(async () => retiredOfferToggle?.click());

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

  it("renders rewards tracking in points, bonuses, offers, then card-incentive order", async () => {
    const source = await readText("src/modules/tabs/CardWizardTab.tsx");
    const loyaltyIndex = source.indexOf("<LazyLoyaltyProgramsPanel");
    const welcomeIndex = source.indexOf("<LazySignupBonusPanel");
    const offersIndex = source.indexOf("<LazyRewardOffersPanel");
    const incentiveIndex = source.indexOf("<LazyCardIncentivesPanel");

    expect(loyaltyIndex).toBeGreaterThan(-1);
    expect(welcomeIndex).toBeGreaterThan(loyaltyIndex);
    expect(offersIndex).toBeGreaterThan(welcomeIndex);
    expect(incentiveIndex).toBeGreaterThan(offersIndex);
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
    expect(bonusRow?.style.borderTopStyle).toBe("none");
    expect(bonusRow?.style.borderBottom).toContain("1px solid");
    expect(bonusRow?.style.background).toBe("transparent");
    expect(bonusRow?.style.boxShadow).toBe("none");
  });

  it("Activated-offer saved rows render as divider rows", async () => {
    await render(
      <RewardOffersPanel
        activeCreditCards={[sampleCard]}
        activeOffers={[sampleOffer]}
        isNarrowPhone={false}
        onChange={vi.fn()}
      />,
    );

    const retiredOfferToggle = container?.querySelector("[data-rewards-subgroup-toggle='retired-offers']") as HTMLButtonElement | null;
    expect(retiredOfferToggle?.getAttribute("aria-expanded")).toBe("false");
    expect(container?.querySelector("[data-rewards-list-row='activated-offer']")).toBeNull();
    await act(async () => retiredOfferToggle?.click());
    expect(retiredOfferToggle?.getAttribute("aria-expanded")).toBe("true");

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

  it("expanded rewards panels always explain what each category tracks", async () => {
    const [pointsSource, bonusesSource, offersSource, incentivesSource] = await Promise.all([
      readText("src/modules/tabs/LoyaltyProgramsPanel.tsx"),
      readText("src/modules/tabs/SignupBonusPanel.tsx"),
      readText("src/modules/tabs/RewardOffersPanel.tsx"),
      readText("src/modules/tabs/CardIncentivesPanelView.tsx"),
    ]);

    expect(pointsSource).toContain("Track loyalty balances, redemption values, and expiration risk in one place.");
    expect(bonusesSource).toContain("Track welcome-bonus spending progress and deadlines after opening a card.");
    expect(offersSource).toContain("Track activated card offers, eligible purchases, savings, and expiration dates.");
    expect(incentivesSource).toContain("Track issuer programs such as annual credits, spend bonuses, and temporary earning boosts.");
    expect(incentivesSource).toContain("No incentive programs are being tracked yet. Add a confirmed issuer program to begin.");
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
