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
    const cta = container?.querySelector<HTMLButtonElement>('[data-your-plan-primary-action="true"]');
    expect(cta).toBeTruthy();

    await act(async () => cta?.dispatchEvent(new MouseEvent("click", { bubbles: true })));

    expect(navigationMock.setSetupReturnTab).toHaveBeenCalledWith("dashboard");
    expect(navigationMock.navTo).toHaveBeenCalledWith("portfolio", { portfolioView: "vault", setupHighlight: "portfolio-vault" });
    expect(analyticsMock.trackInteraction).toHaveBeenCalledWith("plan_card_cta_tapped", {
      primaryIntent: "maximize_rewards",
      action: "cards",
    });
  });

  it("uses the first move chosen during setup instead of silently reverting to the first listed goal", async () => {
    settingsState.financialConfig = {
      onboardingProfile: {
        version: 1,
        intents: ["cut_subscriptions", "maximize_rewards"],
        moneyFeeling: null,
        capturedAt: "2026-07-06T00:00:00.000Z",
        completedModules: [],
      },
    };
    portfolioState.renewals = [{ id: "renewal-1", name: "Streaming", amount: 20 }];
    dbMock.get.mockResolvedValue({
      capturedAt: "2026-07-06T00:00:00.000Z",
      items: [
        { id: "cut_subscriptions", title: "Subscription plan", metric: "$20", numeric: true },
        { id: "maximize_rewards", title: "Rewards plan", metric: "1 card", numeric: true },
      ],
      nextActionId: "maximize_rewards",
    });

    await renderCard();

    expect(container?.textContent).toContain("Focused on Maximize Card Rewards");
    const prioritized = container?.querySelector('[data-your-plan-primary="true"]');
    expect(prioritized?.textContent).toContain("Review Card Fit and Fees");
    expect(prioritized?.textContent).toContain("Compare 1 card for reward gaps and annual-fee risk.");
    expect(prioritized?.textContent).not.toContain("Recurring Costs Captured");
    expect(container?.querySelector('[data-your-plan-supporting-goals="true"]')?.textContent).toContain("1 more goal saved");
    const cta = container?.querySelector<HTMLButtonElement>('[data-your-plan-primary-action="true"]');
    await act(async () => cta?.dispatchEvent(new MouseEvent("click", { bubbles: true })));

    expect(navigationMock.navTo).toHaveBeenCalledWith("portfolio", { portfolioView: "vault", setupHighlight: "portfolio-vault" });
    expect(analyticsMock.trackInteraction).toHaveBeenCalledWith("plan_card_cta_tapped", {
      primaryIntent: "maximize_rewards",
      action: "cards",
    });
  });

  it("ignores a stored first move after that goal is removed", async () => {
    settingsState.financialConfig = {
      onboardingProfile: {
        version: 1,
        intents: ["cut_subscriptions"],
        moneyFeeling: null,
        capturedAt: "2026-07-06T00:00:00.000Z",
        completedModules: [],
      },
    };
    portfolioState.renewals = [{ id: "renewal-1", name: "Streaming", amount: 20 }];
    dbMock.get.mockResolvedValue({
      capturedAt: "2026-07-06T00:00:00.000Z",
      items: [
        { id: "cut_subscriptions", title: "Subscription plan", metric: "$20", numeric: true },
        { id: "maximize_rewards", title: "Rewards plan", metric: "1 card", numeric: true },
      ],
      nextActionId: "maximize_rewards",
    });

    await renderCard();

    expect(container?.textContent).toContain("Focused on Cut Subscriptions and Bills");
    expect(container?.textContent).toContain("Find the Best Cost to Cut");
    expect(container?.textContent).not.toContain("Review Card Fit and Fees");
    const cta = container?.querySelector<HTMLButtonElement>('[data-your-plan-primary-action="true"]');
    await act(async () => cta?.dispatchEvent(new MouseEvent("click", { bubbles: true })));

    expect(navigationMock.navTo).toHaveBeenCalledWith("cashflow", { cashflowView: "renewals", setupHighlight: "cashflow-renewals" });
    expect(analyticsMock.trackInteraction).toHaveBeenCalledWith("plan_card_cta_tapped", {
      primaryIntent: "cut_subscriptions",
      action: "renewals",
    });
  });

  it("routes Adjust focus to the finance goals deep link with dashboard source", async () => {
    await renderCard();

    const continuePlan = container?.querySelector<HTMLButtonElement>('[data-your-plan-primary-action="true"]');
    const adjust = Array.from(container?.querySelectorAll("button") || []).find((button) => button.textContent?.trim() === "Adjust Focus");
    const header = container?.querySelector('[data-your-plan-header="true"]');
    expect(Number.parseInt(continuePlan?.style.minHeight || "0", 10)).toBeGreaterThanOrEqual(44);
    expect(Number.parseInt(adjust?.style.minHeight || "0", 10)).toBeGreaterThanOrEqual(44);
    expect(adjust).toBeTruthy();
    expect(header?.contains(adjust || null)).toBe(true);
    expect(adjust?.style.width).not.toBe("100%");
    expect(adjust?.style.background).not.toBe("transparent");
    expect(adjust?.style.border).not.toBe("none");
    expect(adjust?.querySelector("svg")).toBeTruthy();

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
    const cta = container?.querySelector<HTMLButtonElement>('[data-your-plan-primary-action="true"]');
    expect(cta).toBeTruthy();
    expect(cta?.getAttribute("aria-label")).toContain("Continue Your Plan");
    expect(Number.parseInt(cta?.style.minHeight || "0", 10)).toBeGreaterThanOrEqual(44);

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
