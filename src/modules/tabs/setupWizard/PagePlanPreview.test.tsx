/* @vitest-environment jsdom */

import { readFileSync } from "node:fs";
import React from "react";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Card, CatalystCashConfig, OnboardingProfile } from "../../../types/index.js";
import { PagePlanPreview } from "./PagePlanPreview.js";

vi.mock("../../funnelAnalytics.js", () => ({
  trackInteraction: vi.fn(async () => true),
}));

const multiGoalProfile: OnboardingProfile = {
  version: 1,
  intents: ["escape_debt", "maximize_rewards"],
  moneyFeeling: "stable",
  capturedAt: "2026-07-17T00:00:00.000Z",
  completedModules: ["debts", "cards"],
};

afterEach(cleanup);

describe("PagePlanPreview setup receipt", () => {
  it("shows one actionable starting priority, every selected goal, and concrete included details", () => {
    render(
      <PagePlanPreview
        profile={multiGoalProfile}
        financialConfig={{
          paycheckStandard: 2400,
          weeklySpendAllowance: 300,
          nonCardDebts: [{ name: "Loan", balance: 4200 }],
        } as Partial<CatalystCashConfig>}
        cards={[
          { id: "card-one", name: "Primary Card" },
          { id: "card-two", name: "Backup Card" },
        ] as Card[]}
        renewals={[]}
        preferredName="Sam"
        exposureId="exp_receipt"
        selectedActionId="escape_debt"
        onSelectAction={vi.fn()}
        onNext={vi.fn()}
        onBack={vi.fn()}
      />
    );

    expect(screen.getByRole("heading", { name: "Sam's Setup Summary" })).not.toBeNull();
    expect(screen.getByText("Saved on This Device")).not.toBeNull();
    expect(screen.getByText("Starting Priority")).not.toBeNull();
    expect(screen.getByRole("heading", { name: "Compare APRs Before Extra Payoff" })).not.toBeNull();
    expect(screen.getByText("$4,200 Tracked")).not.toBeNull();
    expect(screen.getByText("Keep every required minimum current. Balance alone does not identify the best first payoff target.")).not.toBeNull();
    expect(screen.getByText("Starting priority based only on the details you entered. No audit has run.")).not.toBeNull();
    expect(screen.queryByText("Personal Snapshot")).toBeNull();
    expect(screen.getAllByText("Get Out of Debt").length).toBeGreaterThan(0);
    expect(screen.getAllByText("Maximize Card Rewards").length).toBeGreaterThan(0);
    expect(screen.getByText("Selected Goals")).not.toBeNull();
    expect(screen.getByText("2 Goals Selected")).not.toBeNull();
    expect(screen.getByText("Included Details")).not.toBeNull();
    expect(screen.getByText("Paycheck Amount")).not.toBeNull();
    expect(screen.getByText("Weekly Spending Limit")).not.toBeNull();
    expect(screen.getByText("1 Debt Balance")).not.toBeNull();
    expect(screen.getByText("2 Cards")).not.toBeNull();
    expect(screen.getByText("Run Your First Audit")).not.toBeNull();
    expect(screen.queryByText("Choose as First Move")).toBeNull();
    expect(screen.queryByText("You Built This Starting Point")).toBeNull();
  });

  it("lets users prioritize one goal without hiding the others", () => {
    const onSelectAction = vi.fn();
    render(
      <PagePlanPreview
        profile={multiGoalProfile}
        financialConfig={{ nonCardDebts: [{ name: "Loan", balance: 4200 }] } as Partial<CatalystCashConfig>}
        cards={[]}
        renewals={[]}
        exposureId="exp_focus"
        selectedActionId="escape_debt"
        onSelectAction={onSelectAction}
        onNext={vi.fn()}
        onBack={vi.fn()}
      />
    );

    expect(screen.getByRole("radiogroup", { name: "Choose Your First Audit Focus" })).not.toBeNull();
    const selectedFocus = screen.getByRole("radio", { name: "Get Out of Debt" });
    expect(selectedFocus.getAttribute("aria-checked")).toBe("true");
    expect(selectedFocus.getAttribute("tabindex")).toBe("0");
    expect(selectedFocus.querySelector("input")).toBeNull();
    fireEvent.click(screen.getByRole("radio", { name: "Maximize Card Rewards" }));
    expect(onSelectAction).toHaveBeenCalledWith("maximize_rewards");
    expect(screen.getByText("All selected goals stay in your plan.")).not.toBeNull();
  });

  it("supports standard arrow, Home, and End navigation across focus choices", () => {
    const onSelectAction = vi.fn();
    render(
      <PagePlanPreview
        profile={multiGoalProfile}
        financialConfig={{ nonCardDebts: [{ name: "Loan", balance: 4200 }] } as Partial<CatalystCashConfig>}
        cards={[]}
        renewals={[]}
        exposureId="exp_keyboard_focus"
        selectedActionId="escape_debt"
        onSelectAction={onSelectAction}
        onNext={vi.fn()}
        onBack={vi.fn()}
      />
    );

    const debt = screen.getByRole("radio", { name: "Get Out of Debt" });
    const rewards = screen.getByRole("radio", { name: "Maximize Card Rewards" });
    debt.focus();
    fireEvent.keyDown(debt, { key: "ArrowRight" });
    expect(document.activeElement).toBe(rewards);
    expect(onSelectAction).toHaveBeenLastCalledWith("maximize_rewards");

    fireEvent.keyDown(rewards, { key: "Home" });
    expect(document.activeElement).toBe(debt);
    expect(onSelectAction).toHaveBeenLastCalledWith("escape_debt");

    fireEvent.keyDown(debt, { key: "End" });
    expect(document.activeElement).toBe(rewards);
    expect(onSelectAction).toHaveBeenLastCalledWith("maximize_rewards");
  });

  it("stays truthful when no personal amount is available", () => {
    render(
      <PagePlanPreview
        profile={{ ...multiGoalProfile, intents: ["escape_debt"] }}
        financialConfig={{}}
        cards={[]}
        renewals={[]}
        exposureId="exp_generic"
        onNext={vi.fn()}
        onBack={vi.fn()}
      />
    );

    expect(screen.queryByText("Personal Snapshot")).toBeNull();
    expect(screen.queryByText("Starting Priority")).toBeNull();
    expect(screen.getByText("No Amounts Added Yet")).not.toBeNull();
    expect(screen.queryByRole("radio")).toBeNull();
    expect(screen.queryByText("Choose Your First Audit Focus")).toBeNull();
    expect(screen.getByText("Run Your First Audit")).not.toBeNull();
  });

  it("uses a professional fallback name when an other debt has no name", () => {
    render(
      <PagePlanPreview
        profile={{ ...multiGoalProfile, intents: ["escape_debt"] }}
        financialConfig={{ nonCardDebts: [{ type: "other", balance: 4200, apr: 18.9 }] } as Partial<CatalystCashConfig>}
        cards={[]}
        renewals={[]}
        exposureId="exp_other_debt"
        onNext={vi.fn()}
        onBack={vi.fn()}
      />
    );

    expect(screen.getByRole("heading", { name: "Review Debt First" })).not.toBeNull();
    expect(screen.getByText(/^Debt has the highest rate you entered.*\. Keep every required minimum current/)).not.toBeNull();
    expect(screen.queryByText(/Review Other First/i)).toBeNull();
  });

  it("contains no em dash characters", () => {
    const source = readFileSync("src/modules/tabs/setupWizard/PagePlanPreview.tsx", "utf8");
    expect(source).not.toContain(String.fromCodePoint(0x2014));
  });
});
