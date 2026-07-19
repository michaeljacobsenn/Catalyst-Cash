/* @vitest-environment jsdom */

import React, { useState } from "react";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { MoneyFeeling, UserIntentId } from "../../types/index.js";
import { IntentSelector } from "./IntentSelector.js";

function FocusIntentHarness() {
  const [intents, setIntents] = useState<UserIntentId[]>([]);
  const [moneyFeeling, setMoneyFeeling] = useState<MoneyFeeling | null>(null);
  const [allModules, setAllModules] = useState(false);

  return (
    <IntentSelector
      compact
      intents={intents}
      moneyFeeling={moneyFeeling}
      allModules={allModules}
      onIntentsChange={setIntents}
      onMoneyFeelingChange={setMoneyFeeling}
      onAllModulesChange={setAllModules}
    />
  );
}

function MultiIntentHarness() {
  const [intents, setIntents] = useState<UserIntentId[]>(["escape_debt", "build_savings"]);
  return (
    <IntentSelector
      compact
      intents={intents}
      moneyFeeling={null}
      allModules={false}
      onIntentsChange={setIntents}
      onMoneyFeelingChange={vi.fn()}
      onAllModulesChange={vi.fn()}
    />
  );
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("IntentSelector focus", () => {
  it("keeps every goal visible before and after multi-select", () => {
    render(<FocusIntentHarness />);

    const includeAll = screen.getByRole("button", { name: /^Include All Setup Sections/ });
    const firstGoal = screen.getByRole("checkbox", { name: "Stop the Paycheck Cycle" });
    expect(screen.getAllByRole("checkbox")).toHaveLength(7);
    expect(screen.getByRole("checkbox", { name: "Maximize Card Rewards" })).not.toBeNull();
    expect(screen.getByRole("checkbox", { name: "Grow Long-Term Wealth" })).not.toBeNull();
    expect(includeAll.compareDocumentPosition(firstGoal) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(screen.getByRole("button", { name: /Personalize Guidance/i })).not.toBeNull();
    expect(screen.getByText("Optional Personalization")).not.toBeNull();
    expect(screen.getByText("Shapes Tone and Pace")).not.toBeNull();
    expect(document.querySelector('[data-personalize-guidance="collapsed"]')).not.toBeNull();
    expect(screen.queryByText("How Are You Feeling About Money Right Now?")).toBeNull();
    expect(screen.queryByRole("button", { name: /More Goals/ })).toBeNull();
    expect(screen.queryByRole("button", { name: /Add Another Goal/ })).toBeNull();

    fireEvent.click(screen.getByRole("checkbox", { name: "Get Out of Debt" }));
    fireEvent.click(screen.getByRole("checkbox", { name: "Build Savings" }));

    expect(screen.getAllByRole("checkbox")).toHaveLength(7);
    expect(screen.getByRole("checkbox", { name: "Get Out of Debt" }).getAttribute("aria-checked")).toBe("true");
    expect(screen.getByRole("checkbox", { name: "Build Savings" }).getAttribute("aria-checked")).toBe("true");
    expect(screen.getByRole("checkbox", { name: "Get Out of Debt" }).textContent).toContain("PRIMARY");
  });

  it("allows every real goal to be selected", () => {
    render(<FocusIntentHarness />);

    const realGoals = screen.getAllByRole("checkbox").filter((goal) => goal.getAttribute("aria-label") !== "Just Looking Around");
    realGoals.forEach((goal) => fireEvent.click(goal));

    expect(realGoals).toHaveLength(6);
    realGoals.forEach((goal) => {
      expect(goal.getAttribute("aria-checked")).toBe("true");
      expect(goal.getAttribute("aria-disabled")).toBeNull();
    });
  });

  it("keeps Just Looking Around exclusive from goal selections", () => {
    render(<FocusIntentHarness />);

    fireEvent.click(screen.getByRole("checkbox", { name: "Get Out of Debt" }));
    fireEvent.click(screen.getByRole("checkbox", { name: "Just Looking Around" }));

    expect(screen.getByRole("checkbox", { name: "Get Out of Debt" }).getAttribute("aria-checked")).toBe("false");
    expect(screen.getByRole("checkbox", { name: "Just Looking Around" }).getAttribute("aria-checked")).toBe("true");

    fireEvent.click(screen.getByRole("checkbox", { name: "Build Savings" }));
    expect(screen.getByRole("checkbox", { name: "Just Looking Around" }).getAttribute("aria-checked")).toBe("false");
    expect(screen.getByRole("checkbox", { name: "Build Savings" }).getAttribute("aria-checked")).toBe("true");
  });

  it("keeps the primary-goal action outside the checkbox control", () => {
    render(<MultiIntentHarness />);

    const savingsTile = screen.getByRole("checkbox", { name: "Build Savings" });
    const promote = screen.getByRole("button", { name: "Set Build Savings as primary goal" });
    expect(savingsTile.contains(promote)).toBe(false);

    fireEvent.click(promote);
    expect(screen.getByRole("checkbox", { name: "Build Savings" }).textContent).toContain("PRIMARY");
  });

  it("keeps secondary goal and money-feeling actions at least 44 pixels of touch target", () => {
    render(<MultiIntentHarness />);

    const promote = screen.getByRole("button", { name: "Set Build Savings as primary goal" });
    fireEvent.click(screen.getByRole("button", { name: /Personalize Guidance/i }));
    const feeling = screen.getByRole("button", { name: "Stressed" });
    expect(document.querySelector('[data-personalize-guidance="expanded"]')).not.toBeNull();
    expect(screen.getByText("This changes how guidance is framed, not your financial calculations.")).not.toBeNull();

    // The set-primary chip is visually compact so it can sit inline in the goal
    // tile; its ::after overlay (inset -12px vertical) extends the effective
    // touch target to 44px+ without inflating the tile layout.
    expect(promote.className).toContain("intent-set-primary");
    const hitExtensionRule = Array.from(document.querySelectorAll("style")).some((tag) =>
      (tag.textContent || "").includes(".intent-set-primary::after") && (tag.textContent || "").includes("inset: -12px")
    );
    expect(hitExtensionRule).toBe(true);

    expect(Number.parseInt(feeling.style.minHeight, 10)).toBeGreaterThanOrEqual(44);
  });
});
