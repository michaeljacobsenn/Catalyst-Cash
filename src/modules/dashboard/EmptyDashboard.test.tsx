/* @vitest-environment jsdom */

import React from "react";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { getEmptyValueProof, type ValueProofComponent } from "../valueProof/model";

vi.mock("../appConfig.js", () => ({
  getPaywallConfig: () => ({ proofThresholds: { minRewardsCents: 1000, minSavingsCents: 2500 } }),
}));
vi.mock("../contexts/SettingsContext.js", () => ({
  useSettings: () => ({ financialConfig: {} }),
}));
vi.mock("../contexts/PortfolioContext.js", () => ({
  usePortfolio: () => ({ cards: [], bankAccounts: [], renewals: [] }),
}));
vi.mock("../contexts/NavigationContext.js", () => ({
  useNavigation: () => ({ navTo: vi.fn(), setSetupReturnTab: vi.fn() }),
}));
vi.mock("../privacyDisplay.js", () => ({
  usePrivacyMode: () => false,
  maskCurrencyText: (value: string) => value,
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

function render(valueProof: ReturnType<typeof makeValueProof>) {
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => {
    root?.render(
      <EmptyDashboard
        onDemoAudit={vi.fn()}
        valueProof={valueProof}
      />
    );
  });
}

describe("EmptyDashboard value proof", () => {
  it("shows qualifying non-demo proof immediately beside the first-audit CTA", () => {
    render(makeValueProof("realized_rewards", 1500));

    const proof = container?.querySelector('[data-empty-dashboard-value-proof="qualified"]');
    expect(proof).toBeTruthy();
    expect(proof?.nextElementSibling?.getAttribute("data-dashboard-primary-cta")).toBe("true");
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
