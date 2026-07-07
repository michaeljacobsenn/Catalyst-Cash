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
vi.mock("./YourPlanCard.js", () => ({ default: () => null }));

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

function render(valueProof: ReturnType<typeof makeValueProof>, overrides: Partial<React.ComponentProps<typeof EmptyDashboard>> = {}) {
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => {
    root?.render(
      <EmptyDashboard
        onDemoAudit={vi.fn()}
        valueProof={valueProof}
        {...overrides}
      />
    );
  });
}

describe("EmptyDashboard value proof", () => {
  it("shows finances before qualifying value proof and keeps the audit CTA explicit", () => {
    render(makeValueProof("realized_rewards", 1500));

    const proof = container?.querySelector('[data-empty-dashboard-value-proof="qualified"]');
    expect(proof).toBeTruthy();
    expect(container?.querySelector('[data-dashboard-primary-cta="true"]')).toBeTruthy();
    const text = container?.textContent || "";
    expect(text.indexOf("Your Finances at a Glance")).toBeGreaterThanOrEqual(0);
    expect(text.indexOf("Your Finances at a Glance")).toBeLessThan(text.indexOf("Tracked value identified"));
  });

  it("opens proof without routing and keeps fully dismissed opportunities reviewable", () => {
    const restoreDismissedOpportunity = vi.fn();
    render(makeValueProof("realized_rewards", 1500), {
      potentialOpportunities: {
        items: [],
        dismissedItems: [{
          id: "missed-rewards",
          sourceType: "missed_rewards",
          title: "Rewards decisions to review",
          detail: "Potential only; not counted yet.",
          actionLabel: "Review in Ledger",
          action: "review_best_card",
        }],
        loading: false,
        excludedDemo: false,
        sourceTypes: [],
        sourceCountBucket: "0",
        dismissedCount: 1,
        dismissOpportunity: vi.fn(),
        restoreDismissedOpportunity,
        deleteDismissedOpportunityForever: vi.fn(),
      } as never,
      onPotentialOpportunityAction: vi.fn(),
    });

    const proofButton = container?.querySelector('[data-empty-dashboard-value-proof="qualified"] button');
    act(() => {
      proofButton?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    expect(document.body.textContent).toContain("Value proof breakdown");
    expect(navigationMock.navTo).not.toHaveBeenCalled();

    expect(container?.querySelector("[data-potential-opportunities='true']")).toBeNull();
    expect(container?.querySelector("[data-potential-opportunities-dismissed='true']")).toBeTruthy();
    const view = Array.from(container?.querySelectorAll("button") || []).find((candidate) => candidate.textContent?.includes("View"));
    act(() => {
      view?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    const restore = Array.from(container?.querySelectorAll("button") || []).find((candidate) => candidate.textContent?.trim() === "Restore");
    act(() => {
      restore?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    expect(restoreDismissedOpportunity).toHaveBeenCalledWith("missed-rewards");

    const auditButton = container?.querySelector('[data-dashboard-primary-cta="true"]');
    act(() => {
      auditButton?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    expect(navigationMock.navTo).toHaveBeenCalledWith("input");
  });

  it.each([
    ["demo", makeValueProof("realized_rewards", 1500, true)],
    ["weak", makeValueProof("realized_rewards", 700)],
    ["missed rewards", makeValueProof("missed_rewards", 5000)],
  ])("hides %s proof", (_label, valueProof) => {
    render(valueProof);
    expect(container?.querySelector('[data-empty-dashboard-value-proof="qualified"]')).toBeNull();
  });
});
