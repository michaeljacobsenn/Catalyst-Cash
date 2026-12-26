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
import { injectOTAPublicWelcomeBonuses, resetPublicWelcomeBonusesToBundled } from "../publicWelcomeBonusCatalog.js";

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
let container: HTMLDivElement | null = null;

afterEach(() => {
  resetPublicWelcomeBonusesToBundled();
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

// Synthetic UI references use the suite's July clock and confer no issuer evidence.
const testIssuerReference = {
  id: "bonus:test-quicksilver-reference",
  issuer: "Capital One",
  cardName: "Quicksilver Cash Rewards",
  title: "Quicksilver welcome bonus",
  rewardAmount: 200,
  rewardCurrency: "CASH",
  spendRequired: 500,
  spendWindowDays: 90,
  verifiedAt: "2026-07-13",
  source: "https://example.com/quicksilver-reference-fixture",
  cardMatchers: [{ issuer: "Capital One", names: ["Quicksilver Cash Rewards"] }],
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

  it("shows recent unverified issuer references only for matching vault cards and requires actual dates before tracking", async () => {
    const onChange = vi.fn();
    const referenceCard = { id: "card-1", type: "credit", institution: "Capital One", name: "Quicksilver Cash Rewards" };
    expect(injectOTAPublicWelcomeBonuses([testIssuerReference, {
      ...testIssuerReference,
      id: "bonus:test-sapphire-reference",
      issuer: "Chase",
      cardName: "Sapphire Reserve",
      title: "Sapphire Reserve welcome bonus",
      source: "https://example.com/sapphire-reference-fixture",
      cardMatchers: [{ issuer: "Chase", names: ["Sapphire Reserve"] }],
    }])).toBe(true);
    await render(
      <SignupBonusPanel
        activeCreditCards={[referenceCard, { id: "card-2", type: "credit", institution: "Chase", name: "CARD 1234" }]}
        referenceDate={new Date("2026-07-13T12:00:00Z")}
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
    expect(bonusBrowser?.textContent).toContain("Issuer Welcome-Bonus References");
    expect(bonusBrowser?.textContent).toContain("Quicksilver");
    expect(bonusBrowser?.textContent).toContain("Reference only");
    expect(bonusBrowser?.textContent).toContain("terms unverified");
    expect(bonusBrowser?.textContent).toContain("Checked 07-13-2026 · Official page");
    expect(bonusBrowser?.querySelector<HTMLAnchorElement>('a[aria-label^="Official page for"]')?.href)
      .toBe(testIssuerReference.source);
    expect(bonusBrowser?.textContent).not.toContain("verified welcome bonus");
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

  it.each(["2026-07-05", "2026-07-14"])("omits a stale or future-dated issuer reference reviewed on %s", async (verifiedAt) => {
    expect(injectOTAPublicWelcomeBonuses([{ ...testIssuerReference, verifiedAt }])).toBe(true);
    const onChange = vi.fn();
    await render(
      <SignupBonusPanel
        activeCreditCards={[{ id: "card-1", type: "credit", institution: "Capital One", name: "Quicksilver Cash Rewards" }]}
        referenceDate={new Date("2026-07-13T12:00:00Z")}
        bonuses={[]}
        transactions={[]}
        isNarrowPhone={false}
        proEnabled
        onChange={onChange}
        entryRequest={{ id: 1, target: "bonus" }}
      />,
    );
    await flushEffects();

    const browser = document.body.querySelector<HTMLElement>("[data-rewards-bonus-browse='catalog']");
    expect(browser).toBeTruthy();
    expect(browser?.textContent).toContain("No Recent Issuer References Yet");
    expect(browser?.textContent).not.toContain("Reference only:");
    expect(browser?.querySelector('button[aria-label^="Track "]')).toBeNull();
    expect(onChange).not.toHaveBeenCalled();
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
});
