/* @vitest-environment jsdom */

import React from "react";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const auditState = vi.hoisted(() => ({
  current: { parsed: { healthScore: { score: 72 } } } as unknown,
}));
const navigationMock = vi.hoisted(() => ({
  navTo: vi.fn(),
  setResultsBackTarget: vi.fn(),
  setSetupReturnTab: vi.fn(),
}));
const portfolioState = vi.hoisted(() => ({
  cards: [{ id: "card-1", name: "Everyday Card" }] as unknown[],
  renewals: [] as unknown[],
}));
const settingsState = vi.hoisted(() => ({
  financialConfig: {
    onboardingProfile: { version: 1, intents: ["maximize_rewards"], moneyFeeling: null, capturedAt: "2026-07-06T00:00:00.000Z", completedModules: [] },
  } as unknown,
}));
const analyticsMock = vi.hoisted(() => ({ trackInteraction: vi.fn(async () => true) }));
const demoResetMock = vi.hoisted(() => ({
  isDemoAuditRecord: vi.fn((audit: { isTest?: boolean; isDemoHistory?: boolean } | null | undefined) => Boolean(audit?.isTest || audit?.isDemoHistory)),
  isDemoFinancialConfig: vi.fn((config: { isDemoConfig?: boolean } | null | undefined) => Boolean(config?.isDemoConfig)),
}));
const dbMock = vi.hoisted(() => ({
  get: vi.fn(async () => null),
  set: vi.fn(async () => undefined),
}));

vi.mock("../contexts/AuditContext.js", () => ({
  useAudit: () => ({ current: auditState.current }),
}));
vi.mock("../contexts/NavigationContext.js", () => ({
  useNavigation: () => navigationMock,
}));
vi.mock("../contexts/PortfolioContext.js", () => ({
  usePortfolio: () => portfolioState,
}));
vi.mock("../contexts/SettingsContext.js", () => ({
  useSettings: () => settingsState,
}));
vi.mock("../demoReset.js", () => ({
  isDemoAuditRecord: demoResetMock.isDemoAuditRecord,
  isDemoFinancialConfig: demoResetMock.isDemoFinancialConfig,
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
  db: dbMock,
}));
vi.mock("./yourPlanPreferences.js", () => ({
  getYourPlanCardVisible: vi.fn(async () => true),
  YOUR_PLAN_CARD_VISIBILITY_EVENT: "catalyst:your-plan-card-visibility",
}));

import YourPlanCard from "./YourPlanCard.js";
import { PLAN_BASELINE_KEY } from "./yourPlanModel.js";

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
let container: HTMLDivElement | null = null;

async function renderCard() {
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);

  await act(async () => {
    root?.render(<YourPlanCard />);
    await Promise.resolve();
    await Promise.resolve();
  });
}

beforeEach(() => {
  auditState.current = { parsed: { healthScore: { score: 72 } } };
  portfolioState.cards = [{ id: "card-1", name: "Everyday Card" }];
  portfolioState.renewals = [];
  settingsState.financialConfig = {
    onboardingProfile: { version: 1, intents: ["maximize_rewards"], moneyFeeling: null, capturedAt: "2026-07-06T00:00:00.000Z", completedModules: [] },
  };
  navigationMock.navTo.mockClear();
  navigationMock.setResultsBackTarget.mockClear();
  navigationMock.setSetupReturnTab.mockClear();
  analyticsMock.trackInteraction.mockClear();
  demoResetMock.isDemoAuditRecord.mockClear();
  demoResetMock.isDemoFinancialConfig.mockClear();
  dbMock.get.mockReset();
  dbMock.get.mockResolvedValue(null);
  dbMock.set.mockClear();
});

afterEach(() => {
  if (root) act(() => root?.unmount());
  root = null;
  container?.remove();
  container = null;
  document.body.innerHTML = "";
});

describe("YourPlanCard goal affordances", () => {
  it("uses the persisted real baseline and keeps the main CTA navigation unchanged", async () => {
    portfolioState.cards = [
      { id: "card-1", name: "Everyday Card" },
      { id: "card-2", name: "Travel Card" },
    ];
    dbMock.get.mockResolvedValue({
      capturedAt: "2026-07-06T00:00:00.000Z",
      items: [{ id: "maximize_rewards", title: "Rewards plan", metric: "1 card", numeric: true }],
    });

    await renderCard();

    expect(dbMock.get).toHaveBeenCalledWith(PLAN_BASELINE_KEY);
    expect(container?.textContent).toContain("At setup: 1 card");
    const cta = Array.from(container?.querySelectorAll("button") || []).find((button) => button.textContent?.includes("Continue Your Plan"));
    expect(cta).toBeTruthy();

    await act(async () => cta?.dispatchEvent(new MouseEvent("click", { bubbles: true })));

    expect(navigationMock.setSetupReturnTab).toHaveBeenCalledWith("dashboard");
    expect(navigationMock.navTo).toHaveBeenCalledWith("portfolio", { portfolioView: "vault", setupHighlight: "portfolio-vault" });
    expect(analyticsMock.trackInteraction).toHaveBeenCalledWith("plan_card_cta_tapped", {
      primaryIntent: "maximize_rewards",
      action: "cards",
    });
  });

  it("routes Adjust focus to the finance goals deep link with dashboard source", async () => {
    await renderCard();

    const adjust = Array.from(container?.querySelectorAll("button") || []).find((button) => button.textContent?.trim() === "Adjust Focus");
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

  it("renders demo progress from the in-memory baseline without reading or writing the real baseline key", async () => {
    auditState.current = { parsed: { healthScore: { score: 84 } }, isTest: true };
    portfolioState.cards = [
      { id: "demo-card-1", name: "Everyday Card" },
      { id: "demo-card-2", name: "Travel Card" },
    ];
    settingsState.financialConfig = {
      isDemoConfig: true,
      _demoStage: "steady_builder",
      _demoPlanBaseline: {
        capturedAt: "2026-07-06T00:00:00.000Z",
        items: [{ id: "maximize_rewards", title: "Rewards plan", metric: "1 card", numeric: true }],
      },
      onboardingProfile: { version: 1, intents: ["maximize_rewards"], moneyFeeling: "treading_water", capturedAt: "2026-07-06T00:00:00.000Z", completedModules: ["cards"] },
    };

    await renderCard();

    expect(dbMock.get).not.toHaveBeenCalledWith(PLAN_BASELINE_KEY);
    expect(dbMock.set).not.toHaveBeenCalled();
    expect(container?.querySelector('[data-your-plan-card="true"]')).toBeTruthy();
    expect(container?.textContent).toContain("2 cards");
    expect(container?.textContent).toContain("At setup: 1 card");
    expect(container?.textContent).toContain("Continue Your Plan");
    expect(container?.textContent).not.toContain("Run Your First Audit");
    const cta = Array.from(container?.querySelectorAll("button") || []).find((button) => button.textContent?.includes("Continue Your Plan"));
    expect(cta).toBeTruthy();

    await act(async () => cta?.dispatchEvent(new MouseEvent("click", { bubbles: true })));

    expect(navigationMock.setResultsBackTarget).toHaveBeenCalledWith("dashboard");
    expect(navigationMock.navTo).toHaveBeenCalledWith("results", auditState.current);
    expect(analyticsMock.trackInteraction).toHaveBeenCalledWith("plan_card_cta_tapped", {
      primaryIntent: "maximize_rewards",
      action: "review_demo_plan",
      demo: true,
    });
    expect(analyticsMock.trackInteraction).toHaveBeenCalledWith("plan_card_viewed", {
      primaryIntent: "maximize_rewards",
      numericCards: 1,
      demo: true,
    });
  });
});
