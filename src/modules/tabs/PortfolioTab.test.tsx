/* @vitest-environment jsdom */

import React from "react";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  navState: null as Record<string, unknown> | null,
  clearNavState: vi.fn(),
}));

vi.mock("../contexts/NavigationContext.js", () => ({
  useNavigation: () => ({
    tab: "portfolio",
    navState: mocks.navState,
    clearNavState: mocks.clearNavState,
  }),
}));

vi.mock("../ui.js", () => ({
  ViewToggle: () => <div data-view-toggle="true" />,
}));

vi.mock("./CardPortfolioTab.js", () => ({
  default: () => <div data-card-portfolio-tab="true" />,
}));

vi.mock("./CardWizardTab.js", () => ({
  default: () => <div data-card-wizard-tab="true" />,
}));

vi.mock("./TransactionFeed.js", () => ({
  default: () => <div data-transaction-feed="true" />,
}));

import PortfolioTab from "./PortfolioTab.js";

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
let container: HTMLDivElement | null = null;

async function renderPortfolio() {
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => {
    root?.render(<PortfolioTab />);
    await Promise.resolve();
    await Promise.resolve();
  });
}

beforeEach(() => {
  mocks.navState = null;
  mocks.clearNavState.mockReset();
});

afterEach(() => {
  if (root) {
    act(() => {
      root?.unmount();
    });
  }
  root = null;
  container?.remove();
  container = null;
  document.body.innerHTML = "";
});

describe("PortfolioTab navigation ownership", () => {
  it("keeps a Vault account-focus request until CardPortfolioTab can consume it", async () => {
    mocks.navState = {
      portfolioView: "vault",
      setupHighlight: "portfolio-vault",
      savingsAccountIds: ["savings-1"],
    };

    await renderPortfolio();

    expect(container?.querySelector("[data-card-portfolio-tab='true']")).toBeTruthy();
    expect(mocks.clearNavState).not.toHaveBeenCalled();
  });

  it("still clears a generic Vault switch that has no child-owned target", async () => {
    mocks.navState = {
      portfolioView: "vault",
    };

    await renderPortfolio();

    expect(mocks.clearNavState).toHaveBeenCalledTimes(1);
  });
});
