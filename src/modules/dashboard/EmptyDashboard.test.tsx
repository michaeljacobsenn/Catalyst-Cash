/* @vitest-environment jsdom */

import React from "react";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getEmptyValueProof, type ValueProofComponent } from "../valueProof/model";

const navigationMock = vi.hoisted(() => ({
  navTo: vi.fn(),
  setSetupReturnTab: vi.fn(),
}));

const portfolioMock = vi.hoisted(() => ({
  cards: [] as unknown[],
  bankAccounts: [] as unknown[],
  renewals: [] as unknown[],
}));
const accuracyPreferencesMock = vi.hoisted(() => ({
  get: vi.fn(async () => "visible" as const),
}));

vi.mock("../appConfig.js", () => ({
  getPaywallConfig: () => ({ proofThresholds: { minRewardsCents: 1000, minSavingsCents: 2500 } }),
}));
vi.mock("../contexts/SettingsContext.js", () => ({
  useSettings: () => ({ financialConfig: {} }),
}));
vi.mock("../contexts/PortfolioContext.js", () => ({
  usePortfolio: () => portfolioMock,
}));
vi.mock("../contexts/NavigationContext.js", () => ({
  useNavigation: () => navigationMock,
}));
vi.mock("../privacyDisplay.js", () => ({
  usePrivacyMode: () => false,
  maskCurrencyText: (value: string) => value,
}));
vi.mock("./YourPlanCard.js", () => ({
  default: () => <section aria-label="Your Plan">Your Plan</section>,
}));
vi.mock("./auditAccuracyPreferences.js", () => ({
  getAuditAccuracyVisibility: accuracyPreferencesMock.get,
  remindAboutAuditAccuracyLater: vi.fn(async () => undefined),
  neverShowAuditAccuracyAgain: vi.fn(async () => undefined),
}));

import EmptyDashboard from "./EmptyDashboard";

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
let container: HTMLDivElement | null = null;

afterEach(() => {
  if (root) act(() => root?.unmount());
  root = null;
  container?.remove();
  container = null;
  document.body.innerHTML = "";
});

beforeEach(() => {
  navigationMock.navTo.mockClear();
  navigationMock.setSetupReturnTab.mockClear();
  accuracyPreferencesMock.get.mockReset();
  accuracyPreferencesMock.get.mockResolvedValue("visible");
  portfolioMock.cards = [];
  portfolioMock.bankAccounts = [{ id: "checking", name: "Checking", balance: 1200, bank: "Demo Bank" }];
  portfolioMock.renewals = [{
    id: "netflix",
    name: "Netflix",
    amount: 16,
    interval: 1,
    intervalUnit: "months",
    nextDue: "2026-08-01",
  }];
});

function makeValueProof(component: ValueProofComponent, cents: number, excludedDemo = false) {
  const display = getEmptyValueProof("ytd", excludedDemo);
  const entry = display.components.find((item) => item.component === component);
  if (entry) entry.foundCents = cents;
  display.totalFoundCents = cents;
  return {
    config: { copyTemplates: { dashboard: "Tracked value identified: {amount}." } },
    enabled: true,
    minDisplayCents: 500,
    display,
    ytd: display,
    allTime: display,
    shouldDisplay: true,
    loading: false,
  };
}

async function render(valueProof: ReturnType<typeof makeValueProof>, overrides: Partial<React.ComponentProps<typeof EmptyDashboard>> = {}) {
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => {
    root?.render(
      <EmptyDashboard
        onDemoAudit={vi.fn()}
        valueProof={valueProof}
        {...overrides}
      />
    );
    await Promise.resolve();
    await Promise.resolve();
  });
}

describe("EmptyDashboard value proof", () => {
  it("orders the pre-audit surfaces by urgency while keeping one dominant audit action", async () => {
    await render(makeValueProof("realized_rewards", 700), {
      backupReminder: <section aria-label="Backup Reminder">Backup Reminder</section>,
    });

    const hero = container?.querySelector('[data-empty-dashboard-hero="flat"]');
    const auditButton = hero?.querySelector('[data-dashboard-primary-cta="true"]');
    const backup = container?.querySelector('[aria-label="Backup Reminder"]');
    const finances = container?.querySelector('[data-empty-dashboard-finance-glance="true"]');
    const plan = container?.querySelector('[aria-label="Your Plan"]');
    const enrichment = container?.querySelector('[data-audit-accuracy-card="true"]');

    expect(hero?.textContent).toContain("Your plan is ready");
    expect(hero?.textContent).toContain("Setup Complete");
    expect(hero?.textContent).not.toContain("Optional accuracy boost");
    expect(auditButton).toBeTruthy();
    expect(container?.querySelectorAll('[data-dashboard-primary-cta="true"]')).toHaveLength(1);
    expect(plan).toBeTruthy();
    expect(enrichment).toBeTruthy();
    expect(Boolean(hero?.compareDocumentPosition(backup as Node) & Node.DOCUMENT_POSITION_FOLLOWING)).toBe(true);
    expect(Boolean(backup?.compareDocumentPosition(finances as Node) & Node.DOCUMENT_POSITION_FOLLOWING)).toBe(true);
    expect(Boolean(finances?.compareDocumentPosition(enrichment as Node) & Node.DOCUMENT_POSITION_FOLLOWING)).toBe(true);
    expect(Boolean(enrichment?.compareDocumentPosition(plan as Node) & Node.DOCUMENT_POSITION_FOLLOWING)).toBe(true);
  });

  it("shows finances before qualifying value proof and keeps the audit CTA explicit", async () => {
    await render(makeValueProof("realized_rewards", 1500));

    const proof = container?.querySelector('[data-empty-dashboard-value-proof="qualified"]');
    expect(proof).toBeTruthy();
    expect(container?.querySelector('[data-dashboard-primary-cta="true"]')).toBeTruthy();
    const text = container?.textContent || "";
    expect(text.indexOf("Your Finances at a Glance")).toBeGreaterThanOrEqual(0);
    expect(text.indexOf("Your Finances at a Glance")).toBeLessThan(text.indexOf("Tracked value identified"));
  });

  it("labels manually saved accounts as tracked profile details, not connected accounts", async () => {
    portfolioMock.cards = [{ id: "manual-card", name: "Manual Card", balance: 0 }];
    portfolioMock.bankAccounts = [{ id: "manual-bank", name: "Manual Checking", balance: 0 }];
    portfolioMock.renewals = [];

    await render(makeValueProof("realized_rewards", 700));

    const finances = container?.querySelector('[data-empty-dashboard-finance-glance="true"]');
    expect(finances?.textContent).toContain("Saved profile details");
    expect(finances?.textContent).not.toContain("2 tracked accounts");
    const trackedAccountLabel = Array.from(finances?.querySelectorAll("div") || [])
      .find((node) => node.textContent === "Tracked accounts");
    expect(trackedAccountLabel?.parentElement?.textContent).toBe("Tracked accounts2");
    expect((finances?.textContent?.match(/Tracked accounts/g) || [])).toHaveLength(1);
    expect(finances?.textContent).not.toContain("Connected profile signals");
  });

  it("opens proof without routing and keeps a recent snooze undo available", async () => {
    const restoreDismissedOpportunity = vi.fn();
    const recentlySnoozedItem = {
      id: "missed-rewards:evidence",
      sourceKey: "missed-rewards",
      sourceType: "missed_rewards" as const,
      title: "Rewards Decisions to Review",
      detail: "Potential only; not counted yet.",
      actionLabel: "Review in Ledger",
      action: "review_best_card" as const,
      observedAt: "2026-07-21",
      rankScore: 90,
      snoozedUntil: "2026-08-20",
    };
    await render(makeValueProof("realized_rewards", 1500), {
      potentialOpportunities: {
        items: [],
        dismissedItems: [recentlySnoozedItem],
        recentlySnoozedItem,
        loading: false,
        excludedDemo: false,
        sourceTypes: [],
        sourceCountBucket: "0",
        dismissedCount: 1,
        dismissOpportunity: vi.fn(),
        restoreDismissedOpportunity,
      } as never,
      onPotentialOpportunityAction: vi.fn(),
    });

    const proofButton = container?.querySelector('[data-empty-dashboard-value-proof="qualified"] button');
    act(() => {
      proofButton?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    expect(document.body.textContent).toContain("Value Proof Breakdown");
    expect(navigationMock.navTo).not.toHaveBeenCalled();

    expect(container?.querySelector("[data-potential-opportunities='true']")).toBeTruthy();
    expect(container?.querySelector("[data-snoozed-opportunities-manager='true']")).toBeTruthy();
    expect(container?.textContent).toContain("Manage Snoozed Opportunities (1)");
    expect(container?.querySelector("[data-potential-opportunity-undo='true']")).toBeTruthy();
    const undo = Array.from(container?.querySelectorAll("button") || []).find((candidate) => candidate.textContent?.trim() === "Undo");
    act(() => {
      undo?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    expect(restoreDismissedOpportunity).toHaveBeenCalledWith(recentlySnoozedItem);

    const auditButton = container?.querySelector('[data-dashboard-primary-cta="true"]');
    act(() => {
      auditButton?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    expect(navigationMock.navTo).toHaveBeenCalledWith("input");
  });

  it("gives the hidden restore chooser an accessible name without placing it in sequential focus", async () => {
    await render(makeValueProof("realized_rewards", 700), { onRestore: vi.fn() });

    const restoreInput = container?.querySelector('input[type="file"]');
    expect(restoreInput?.getAttribute("aria-label")).toBe("Restore Catalyst Cash backup");
    expect(restoreInput?.tabIndex).toBe(-1);
    const sequentiallyFocusable = Array.from(container?.querySelectorAll("button, input, select, textarea, a[href]") || [])
      .filter((element) => element instanceof HTMLElement && element.tabIndex >= 0);
    expect(sequentiallyFocusable).not.toContain(restoreInput);
  });

  it.each([
    ["demo", makeValueProof("realized_rewards", 1500, true)],
    ["weak", makeValueProof("realized_rewards", 700)],
    ["missed rewards", makeValueProof("missed_rewards", 5000)],
  ])("hides %s proof", async (_label, valueProof) => {
    await render(valueProof);
    expect(container?.querySelector('[data-empty-dashboard-value-proof="qualified"]')).toBeNull();
  });
});
