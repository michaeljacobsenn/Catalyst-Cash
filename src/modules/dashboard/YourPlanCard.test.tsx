/* @vitest-environment jsdom */

import React from "react";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const navigationMock = vi.hoisted(() => ({
  navTo: vi.fn(),
  setSetupReturnTab: vi.fn(),
}));
const analyticsMock = vi.hoisted(() => ({ trackInteraction: vi.fn(async () => true) }));

vi.mock("../contexts/AuditContext.js", () => ({
  useAudit: () => ({ current: { parsed: { healthScore: { score: 72 } } } }),
}));
vi.mock("../contexts/NavigationContext.js", () => ({
  useNavigation: () => navigationMock,
}));
vi.mock("../contexts/PortfolioContext.js", () => ({
  usePortfolio: () => ({ cards: [{ id: "card-1", name: "Everyday Card" }], renewals: [] }),
}));
vi.mock("../contexts/SettingsContext.js", () => ({
  useSettings: () => ({
    financialConfig: {
      onboardingProfile: { version: 1, intents: ["maximize_rewards"], moneyFeeling: null, capturedAt: "2026-07-06T00:00:00.000Z", completedModules: [] },
    },
  }),
}));
vi.mock("../demoReset.js", () => ({
  isDemoAuditRecord: () => false,
  isDemoFinancialConfig: () => false,
}));
vi.mock("../funnelAnalytics.js", () => ({
  trackInteraction: analyticsMock.trackInteraction,
}));
vi.mock("../haptics.js", () => ({
  haptic: { light: vi.fn() },
}));
vi.mock("../privacyDisplay.js", () => ({
  maskCurrencyText: (value: string) => value,
  usePrivacyMode: () => false,
}));
vi.mock("../utils.js", () => ({
  db: { get: vi.fn(async () => null) },
}));
vi.mock("./yourPlanPreferences.js", () => ({
  getYourPlanCardVisible: vi.fn(async () => true),
  YOUR_PLAN_CARD_VISIBILITY_EVENT: "catalyst:your-plan-card-visibility",
}));

import YourPlanCard from "./YourPlanCard.js";

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
let container: HTMLDivElement | null = null;

beforeEach(() => {
  navigationMock.navTo.mockClear();
  navigationMock.setSetupReturnTab.mockClear();
  analyticsMock.trackInteraction.mockClear();
});

afterEach(() => {
  if (root) act(() => root?.unmount());
  root = null;
  container?.remove();
  container = null;
  document.body.innerHTML = "";
});

describe("YourPlanCard goal affordances", () => {
  it("routes Adjust focus to the finance goals deep link with dashboard source", async () => {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);

    await act(async () => {
      root?.render(<YourPlanCard />);
      await Promise.resolve();
    });

    const adjust = Array.from(container.querySelectorAll("button")).find((button) => button.textContent?.trim() === "Adjust focus");
    expect(adjust).toBeTruthy();

    await act(async () => adjust?.dispatchEvent(new MouseEvent("click", { bubbles: true })));

    expect(navigationMock.setSetupReturnTab).toHaveBeenCalledWith("dashboard");
    expect(navigationMock.navTo).toHaveBeenCalledWith("settings", {
      settingsMenu: "finance",
      settingsHighlight: "finance-goals",
      settingsGoalSource: "dashboard_plan_card",
    });
    expect(analyticsMock.trackInteraction).toHaveBeenCalledWith("plan_card_cta_tapped", {
      primaryIntent: "maximize_rewards",
      action: "adjust_focus",
    });
  });
});
