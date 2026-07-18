/* @vitest-environment jsdom */

import React from "react";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createInitialIncomeState, createInitialSpendingState } from "./state.js";
import { PagePass1 } from "./PagePass1.js";

afterEach(cleanup);

describe("PagePass1 essentials", () => {
  it("keeps core fields compact and optional disclosures explicit", () => {
    const onChange = vi.fn();
    render(
      <PagePass1
        data={{ ...createInitialIncomeState(), ...createInitialSpendingState() }}
        onChange={onChange}
        onNext={vi.fn()}
        onBack={vi.fn()}
      />
    );

    expect(screen.getByText("Income and Spending")).not.toBeNull();
    expect(screen.getByText("Currency")).not.toBeNull();
    expect(screen.getByText("Pay Frequency")).not.toBeNull();
    expect(screen.getByText("Payday")).not.toBeNull();
    expect(screen.getByText("Typical Paycheck")).not.toBeNull();
    expect(screen.getByText("Weekly Spending")).not.toBeNull();
    expect(screen.getByText("Weekly Spend Allowance")).not.toBeNull();
    expect(screen.getByText(/Recommended Starting Point: steady paycheck to checking/i)).not.toBeNull();
    expect(screen.getByText(/Suggested from your device locale/i)).not.toBeNull();
    expect(screen.queryByText("Preferred Name")).toBeNull();
    expect(screen.queryByText("Income Type")).toBeNull();
    expect(screen.queryByText("Deposit Into")).toBeNull();
    expect(screen.queryByText("Standard Paycheck")).toBeNull();

    const advancedIncomeAction = screen.getByRole("button", { name: /Customize Income Details/i });
    const householdAction = screen.getByRole("button", { name: /Household and Tax Details/i });
    expect(advancedIncomeAction.getAttribute("aria-expanded")).toBe("false");
    expect(householdAction.getAttribute("aria-expanded")).toBe("false");

    fireEvent.click(householdAction);
    expect(householdAction.getAttribute("aria-expanded")).toBe("true");
    expect(screen.getByText("Preferred Name")).not.toBeNull();
    expect((screen.getByRole("combobox", { name: "Filing Status" }) as HTMLSelectElement).value).toBe("");
    expect(screen.getByRole("textbox", { name: "Marginal Tax Bracket" })).not.toBeNull();
    expect(screen.getByRole("switch", { name: "1099 or Self-Employed" }).getAttribute("aria-checked")).toBe("false");

    onChange.mockClear();
    fireEvent.click(advancedIncomeAction);
    expect(onChange).not.toHaveBeenCalled();
    expect(advancedIncomeAction.getAttribute("aria-expanded")).toBe("true");
    expect(screen.getByText("Income Type")).not.toBeNull();
    expect(screen.getByText("Deposit Into")).not.toBeNull();
    expect(screen.getByText("Standard Paycheck")).not.toBeNull();
  });

  it("makes restored and user-chosen assumptions legible", () => {
    const data = { ...createInitialIncomeState(), ...createInitialSpendingState() };
    const { rerender } = render(
      <PagePass1
        data={data}
        valueOrigins={{ incomeType: "restored", paycheckDepositAccount: "restored", currencyCode: "restored", payFrequency: "restored" }}
        onChange={vi.fn()}
        onNext={vi.fn()}
        onBack={vi.fn()}
      />
    );

    expect(screen.getByText(/Restored From This Device: steady paycheck to checking/i)).not.toBeNull();
    expect(screen.getAllByText("Restored from this device")).toHaveLength(2);

    rerender(
      <PagePass1
        data={data}
        valueOrigins={{ incomeType: "user", paycheckDepositAccount: "user", currencyCode: "user", payFrequency: "user" }}
        onChange={vi.fn()}
        onNext={vi.fn()}
        onBack={vi.fn()}
      />
    );
    expect(screen.getByText(/Your Income Setup: steady paycheck to checking/i)).not.toBeNull();
    expect(screen.getByText("Selected by you")).not.toBeNull();
    expect(screen.getByText("Your selected pay cadence")).not.toBeNull();
  });

  it("keeps a customized income setup truthful when its details are collapsed", () => {
    render(
      <PagePass1
        data={{
          ...createInitialIncomeState(),
          ...createInitialSpendingState(),
          incomeType: "hourly",
          hourlyRateNet: "28",
          typicalHours: "72",
          paycheckDepositAccount: "savings",
        }}
        onChange={vi.fn()}
        onNext={vi.fn()}
        onBack={vi.fn()}
      />
    );

    const advancedIncomeAction = screen.getByRole("button", { name: /Customize Income Details/i });
    expect(advancedIncomeAction.getAttribute("aria-expanded")).toBe("true");
    expect(screen.getByText("Net Hourly Rate")).not.toBeNull();
    expect(screen.getByText("Deposit Into")).not.toBeNull();

    fireEvent.click(advancedIncomeAction);
    expect(advancedIncomeAction.getAttribute("aria-expanded")).toBe("false");
    expect(screen.getByText(/Hourly Pay → Savings\. Saved and editable\./i)).not.toBeNull();
    expect(screen.queryByText("Typical Paycheck")).toBeNull();
    expect(screen.queryByText("Net Hourly Rate")).toBeNull();
    expect(screen.getByText("Deposit Into")).not.toBeNull();

    fireEvent.click(advancedIncomeAction);
    expect(screen.getByText("Net Hourly Rate")).not.toBeNull();
  });

  it("recognizes a saved single filing status as household context", () => {
    render(
      <PagePass1
        data={{
          ...createInitialIncomeState(),
          ...createInitialSpendingState(),
          filingStatus: "single",
        }}
        onChange={vi.fn()}
        onNext={vi.fn()}
        onBack={vi.fn()}
      />
    );

    const householdAction = screen.getByRole("button", { name: /Household and Tax Details/i });
    expect(householdAction.getAttribute("aria-expanded")).toBe("true");
    expect(householdAction.textContent).toContain("Single");
    expect((screen.getByRole("combobox", { name: "Filing Status" }) as HTMLSelectElement).value).toBe("single");
  });

  it("treats tax details as saved household context", () => {
    render(
      <PagePass1
        data={{
          ...createInitialIncomeState(),
          ...createInitialSpendingState(),
          taxBracketPercent: "28",
          isContractor: true,
        }}
        onChange={vi.fn()}
        onNext={vi.fn()}
        onBack={vi.fn()}
      />
    );

    const householdAction = screen.getByRole("button", { name: /Household and Tax Details/i });
    expect(householdAction.getAttribute("aria-expanded")).toBe("true");
    expect(householdAction.textContent).toContain("28% Tax Bracket");
    expect(householdAction.textContent).toContain("1099 Income");
    expect((screen.getByRole("textbox", { name: "Marginal Tax Bracket" }) as HTMLInputElement).value).toBe("28");
    expect(screen.getByRole("switch", { name: "1099 or Self-Employed" }).getAttribute("aria-checked")).toBe("true");
  });
});
