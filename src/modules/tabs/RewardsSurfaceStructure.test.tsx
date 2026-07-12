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

    expect(container?.querySelector("[data-rewards-tracker-header='true']")).toBeTruthy();
    expect(container?.querySelector("[data-rewards-operational-summary='true']")).toBeTruthy();
    expect(container?.textContent).toContain("Bonuses and activated offers");
    expect(container?.textContent).toContain("Active bonuses");
    expect(container?.textContent).toContain("Active offers");
    expect(container?.textContent).toContain("Next deadline");
    const description = Array.from(container?.querySelectorAll("p") || []).find((node) => node.textContent?.includes("Track welcome bonuses"));
    expect(description?.style.width).toBe("100%");
    expect(description?.style.maxWidth).toBe("760px");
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

  it("renders Welcome bonuses as an open section with flat metric cells", async () => {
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
    expect(body?.textContent).toContain("Track welcome bonuses");
    expect(body?.textContent).toContain("Track issuer welcome offers");
    expect(Array.from(body?.querySelectorAll("button") || []).some((button) => /^(Browse|Add|Close)$/.test(button.textContent || ""))).toBe(false);
    expect(container?.querySelector("[data-rewards-metric-grid='welcome-bonuses']")).toBeTruthy();
    expect(container?.querySelectorAll("[data-rewards-metric-cell='welcome-bonuses']")).toHaveLength(3);
    expect(container?.querySelectorAll("[data-stat-variant='compact']")).toHaveLength(0);
    expect(container?.textContent).toContain("Active value");
    expect(container?.textContent).toContain("Remaining");
    expect(container?.textContent).toContain("Deadline");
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

    const browseButton = Array.from(container?.querySelectorAll("button") || []).find((button) => button.textContent?.includes("Browse")) as HTMLButtonElement | undefined;
    expect(browseButton).toBeTruthy();
    await act(async () => {
      browseButton?.click();
    });

    expect(container?.querySelector("[data-rewards-bonus-browse='catalog']")).toBeTruthy();
    expect(container?.textContent).toContain("Known welcome bonuses");
    expect(container?.textContent).toContain("Freedom Unlimited");
    expect(container?.textContent).not.toContain("Sapphire Reserve welcome bonus");

    const trackButton = Array.from(container?.querySelectorAll("button") || []).find((button) => button.textContent?.includes("Track")) as HTMLButtonElement | undefined;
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
    expect(container?.textContent).toContain("Add sign-up bonus");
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

  it("renders Activated offers as an open empty state when tracked offers are expired", async () => {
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
    expect(body?.textContent).toContain("Track activated offers");
    expect(body?.textContent).toContain("Track activated offers you plan to use");
    expect(body?.textContent).toContain("Activate in your card app first, then add the terms here");
    expect(Array.from(body?.querySelectorAll("button") || []).some((button) => /^(Browse|Add|Close)$/.test(button.textContent || ""))).toBe(false);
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

  it("Welcome bonuses uses the shared cash tone and icon tile", async () => {
    const source = await readText("src/modules/tabs/SignupBonusPanel.tsx");
    const frameSource = await readText("src/modules/sectionFrame.ts");
    const openSectionHelper = sliceHelper(frameSource, "sectionOpenStyle");

    expect(source).toContain("rewardsOpenSectionStyle(SECTION_TONES.cash");
    expect(source).toContain("rewardsIconTileStyle(SECTION_TONES.cash, 34)");
    expect(source).toContain("rewardsEyebrowStyle(SECTION_TONES.cash)");
    expect(openSectionHelper).toContain('const separatorAlpha = tone === T.status.purple || tone === T.accent.primary ? "52" : "32";');
    expect(openSectionHelper).toContain("borderTop: `1px solid ${sectionColorAlpha(tone, separatorAlpha)}`");
    expect(openSectionHelper).toContain('background: "transparent"');
    expect(openSectionHelper).toContain('boxShadow: "none"');
    expect(openSectionHelper).not.toContain("borderBottom: `1px solid ${tone}");
  });

  it("Activated offers uses the shared action tone and icon tile", async () => {
    const source = await readText("src/modules/tabs/RewardOffersPanel.tsx");
    const frameSource = await readText("src/modules/sectionFrame.ts");
    const openSectionHelper = sliceHelper(frameSource, "sectionOpenStyle");

    expect(source).toContain("rewardsOpenSectionStyle(SECTION_TONES.action");
    expect(source).toContain("rewardsIconTileStyle(SECTION_TONES.action, 34)");
    expect(source).toContain("rewardsEyebrowStyle(SECTION_TONES.action)");
    expect(openSectionHelper).toContain('const separatorAlpha = tone === T.status.purple || tone === T.accent.primary ? "52" : "32";');
    expect(openSectionHelper).toContain("borderTop: `1px solid ${sectionColorAlpha(tone, separatorAlpha)}`");
    expect(openSectionHelper).toContain('background: "transparent"');
    expect(openSectionHelper).toContain('boxShadow: "none"');
  });

  it("Welcome metrics use the shared compact three-column strip", async () => {
    const panelSource = await readText("src/modules/tabs/SignupBonusPanel.tsx");
    const stripSource = await readText("src/modules/tabs/RewardsMetricStrip.tsx");

    expect(panelSource).toContain('name="welcome-bonuses"');
    expect(stripSource).toContain("data-rewards-metric-cell={name}");
    expect(stripSource).toContain("gridTemplateColumns: `repeat(${metrics.length}, minmax(0, 1fr))`");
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

  it("orders rewards tracking as welcome bonuses, activated offers, then loyalty balances", async () => {
    const source = await readText("src/modules/tabs/CardWizardTab.tsx");
    const welcomeStart = source.indexOf("<LazySignupBonusPanel");
    const offersStart = source.indexOf("<LazyRewardOffersPanel");
    const loyaltyStart = source.indexOf("<LazyLoyaltyProgramsPanel");

    expect(welcomeStart).toBeGreaterThanOrEqual(0);
    expect(offersStart).toBeGreaterThan(welcomeStart);
    expect(loyaltyStart).toBeGreaterThan(offersStart);
  });

  it("keeps loyalty identity, compact actions, and the switch geometry on shared primitives", async () => {
    const source = await readText("src/modules/tabs/LoyaltyProgramsPanel.tsx");

    expect(source).toContain("rewardsOpenSectionStyle(SECTION_TONES.primary");
    expect(source).toContain("rewardsIconTileStyle(SECTION_TONES.primary, 34)");
    expect(source).toContain("rewardsEyebrowStyle(SECTION_TONES.primary)");
    expect(source).toContain("<AnimatedCollapse collapsed={!isExpanded}");
    expect(source).toContain('data-loyalty-program-summary={program.id}');
    expect(source).toContain('justifyItems: "stretch"');
    expect(source).toContain('data-loyalty-program-action-grid="true"');
    expect(source).toContain('gridTemplateColumns: "minmax(0, 1.35fr) repeat(2, minmax(0, 1fr))"');
    expect(source).toContain('position: "absolute"');
    expect(source).toContain('left: 3');
    expect(source).toContain('top: "50%"');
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
    expect(bonusRow?.style.borderTop).toContain("1px solid");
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

    const offerRow = container?.querySelector("[data-rewards-list-row='activated-offer']") as HTMLElement | null;
    expect(offerRow).toBeTruthy();
    expect(offerRow?.style.borderTop).toContain("1px solid");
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

  it("Rewards panels preserve tone identity through dividers without elevation", async () => {
    const signupSource = await readText("src/modules/tabs/SignupBonusPanel.tsx");
    const offersSource = await readText("src/modules/tabs/RewardOffersPanel.tsx");

    expect(signupSource).toContain("SECTION_TONES.cash");
    expect(offersSource).toContain("SECTION_TONES.action");
    expect(signupSource).not.toContain("boxShadow: T.shadow");
    expect(offersSource).not.toContain("boxShadow: T.shadow");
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
