/* @vitest-environment jsdom */

import React from "react";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { CatalystCashConfig, OnboardingProfile } from "../../../types/index.js";

const trackInteractionMock = vi.fn();

vi.mock("../../funnelAnalytics.js", () => ({
  trackInteraction: (...args: unknown[]) => trackInteractionMock(...args),
}));

const { PagePlanPreview } = await import("./PagePlanPreview.js");

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const profile: OnboardingProfile = {
  version: 1,
  intents: ["escape_debt"],
  moneyFeeling: "stable",
  capturedAt: "2026-07-17T00:00:00.000Z",
  completedModules: ["debts"],
};

const financialConfig = {
  currencyCode: "USD",
  paycheckStandard: 2400,
  nonCardDebts: [{ id: "debt-1", type: "Personal loan", balance: 4200 }],
} as unknown as Partial<CatalystCashConfig>;

let container: HTMLDivElement | null = null;
let root: ReturnType<typeof createRoot> | null = null;

afterEach(() => {
  if (root) act(() => root?.unmount());
  root = null;
  container?.remove();
  container = null;
  trackInteractionMock.mockReset();
});

describe("PagePlanPreview value exposure", () => {
  it("shows personal value immediately and emits its exposure once", () => {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);

    const render = (preferredName: string) => (
      <PagePlanPreview
        profile={profile}
        financialConfig={financialConfig}
        cards={[]}
        renewals={[]}
        preferredName={preferredName}
        reducedMotion
        exposureId="exp_onboarding123"
        onNext={vi.fn()}
        onBack={vi.fn()}
      />
    );

    act(() => root?.render(render("Sam")));

    expect(container.textContent).toContain("Sam's Setup Summary");
    expect(container.textContent).toContain("Starting Priority");
    expect(container.textContent).toContain("Compare APRs Before Extra Payoff");
    expect(container.textContent).toContain("Balance alone does not identify the best first payoff target");
    expect(container.textContent).toContain("No audit has run");
    expect(container.textContent).toContain("Get Out of Debt");
    expect(container.textContent).toContain("Paycheck Amount");
    expect(container.textContent).toContain("1 Debt Balance");
    expect(container.textContent).toContain("Run Your First Audit");
    expect(trackInteractionMock).toHaveBeenCalledWith("setup_personal_value_shown", {
      source: "onboarding",
      exposureId: "exp_onboarding123",
      intentCount: 1,
      numericCards: 1,
      primaryIntent: "escape_debt",
    });

    act(() => root?.render(render("Alex")));

    expect(trackInteractionMock.mock.calls.filter(([event]) => event === "setup_personal_value_shown")).toHaveLength(1);
  });

  it("does not treat card inventory as personal value", () => {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);

    act(() => root?.render(
      <PagePlanPreview
        profile={{ ...profile, intents: ["maximize_rewards"], completedModules: ["cards"] }}
        financialConfig={{}}
        cards={[{ id: "card-one", name: "Primary Card" }]}
        renewals={[]}
        exposureId="exp_inventory"
        onNext={vi.fn()}
        onBack={vi.fn()}
      />
    ));

    expect(container.textContent).not.toContain("Personal Snapshot");
    expect(trackInteractionMock.mock.calls.filter(([event]) => event === "setup_personal_value_shown")).toHaveLength(0);
    expect(trackInteractionMock).toHaveBeenCalledWith("setup_plan_preview_shown", {
      source: "onboarding",
      exposureId: "exp_inventory",
      intentCount: 1,
      numericCards: 1,
    });
  });
});
