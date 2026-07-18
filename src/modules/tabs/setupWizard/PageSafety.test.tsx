/* @vitest-environment jsdom */

import React from "react";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { PageSafety } from "./PageSafety.js";
import { createInitialIncomeState, createInitialSpendingState } from "./state.js";

afterEach(cleanup);

describe("PageSafety cash safety", () => {
  it("keeps one checking floor and one optional savings goal", () => {
    const onChange = vi.fn();
    const onSavingsGoalChange = vi.fn();

    render(
      <PageSafety
        data={{
          ...createInitialIncomeState(),
          ...createInitialSpendingState(),
          emergencyFloor: "1200",
          checkingBuffer: "500",
          greenStatusTarget: "3000",
          emergencyReserveTarget: "15000",
          taxBracketPercent: "24",
          isContractor: true,
        }}
        savingsGoal={{
          id: "goal-1",
          name: "Rainy Day Fund",
          targetAmount: 6000,
          targetDate: "2027-01-01",
        }}
        onChange={onChange}
        onSavingsGoalChange={onSavingsGoalChange}
        onNext={vi.fn()}
        onBack={vi.fn()}
        onSkip={vi.fn()}
      />
    );

    expect(screen.getByRole("heading", { name: "Checking Floor" })).not.toBeNull();
    expect(screen.getByRole("heading", { name: "Savings Goal" })).not.toBeNull();
    expect((screen.getByRole("textbox", { name: "Protected Amount" }) as HTMLInputElement).value).toBe("1200");
    expect((screen.getByRole("textbox", { name: "Goal Name" }) as HTMLInputElement).value).toBe("Rainy Day Fund");
    expect((screen.getByRole("textbox", { name: "Target Amount" }) as HTMLInputElement).value).toBe("6000");
    expect(screen.getByText(/upcoming checking-funded bills are added automatically/i)).not.toBeNull();

    for (const removedLabel of [
      "Checking Buffer",
      "Healthy Target",
      "Emergency Target",
      "Target Date",
      "Marginal Tax Bracket",
      "Default APR",
      "1099 or Self-Employed",
    ]) {
      expect(screen.queryByText(removedLabel)).toBeNull();
    }

    fireEvent.change(screen.getByRole("textbox", { name: "Protected Amount" }), { target: { value: "1750" } });
    expect(onChange).toHaveBeenCalledWith("emergencyFloor", "1750");

    fireEvent.change(screen.getByRole("textbox", { name: "Goal Name" }), { target: { value: "Home Reserve" } });
    expect(onSavingsGoalChange).toHaveBeenCalledWith(expect.objectContaining({ id: "goal-1", name: "Home Reserve" }));
  });

  it("does not create an empty savings goal", () => {
    const onSavingsGoalChange = vi.fn();
    render(
      <PageSafety
        data={{ ...createInitialIncomeState(), ...createInitialSpendingState() }}
        savingsGoal={null}
        onChange={vi.fn()}
        onSavingsGoalChange={onSavingsGoalChange}
        onNext={vi.fn()}
        onBack={vi.fn()}
        onSkip={vi.fn()}
      />
    );

    fireEvent.change(screen.getByRole("textbox", { name: "Goal Name" }), { target: { value: " " } });
    expect(onSavingsGoalChange).toHaveBeenCalledWith(null);
  });
});
