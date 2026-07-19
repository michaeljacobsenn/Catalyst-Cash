/* @vitest-environment jsdom */

import React, { useState } from "react";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import type { NonCardDebt } from "../../../types/index.js";
import { PageDebts } from "./PageDebts.js";

function DebtHarness() {
  const [debts, setDebts] = useState<NonCardDebt[]>([]);
  const [creditScore, setCreditScore] = useState("");

  return (
    <PageDebts
      debts={debts}
      onDebtsChange={setDebts}
      creditScore={creditScore}
      currencyCode="USD"
      onCreditScoreChange={setCreditScore}
      onNext={() => undefined}
      onBack={() => undefined}
      onSkip={() => undefined}
    />
  );
}

afterEach(cleanup);

describe("PageDebts progressive disclosure", () => {
  it("adds multiple debts as collapsible saved rows with Name first", () => {
    render(<DebtHarness />);

    expect(document.querySelectorAll("input, select, textarea")).toHaveLength(1);
    expect(screen.getByText(/Start with a debt type and balance/i)).not.toBeNull();
    const blankAddDebt = screen.getByRole("button", { name: /Add Debt/i });
    expect(blankAddDebt.classList.contains("wizard-choice-tile--action")).toBe(true);
    expect(screen.queryByRole("button", { name: /Add Credit Context/i })).toBeNull();

    fireEvent.click(blankAddDebt);

    expect(screen.getAllByRole("combobox")).toHaveLength(1);
    expect(document.querySelectorAll("input")).toHaveLength(3);
    expect(screen.queryByRole("button", { name: /Add Another Debt/i })).toBeNull();
    expect((screen.getByRole("button", { name: "Next" }) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.queryByText("Debt 1")).toBeNull();
    const nameLabel = screen.getByText("Name");
    const typeLabel = screen.getByText("Type");
    expect(nameLabel.compareDocumentPosition(typeLabel) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    fireEvent.change(screen.getByPlaceholderText("Student loan"), { target: { value: "Student Loan" } });
    fireEvent.change(screen.getByPlaceholderText("4200"), { target: { value: "4200" } });
    expect((screen.getByRole("button", { name: "Next" }) as HTMLButtonElement).disabled).toBe(false);

    fireEvent.click(screen.getByRole("button", { name: /Improve Payoff Estimate/ }));

    expect(document.querySelectorAll("input")).toHaveLength(5);
    fireEvent.click(screen.getByRole("button", { name: "Save Debt" }));

    expect(document.querySelectorAll("input, select, textarea")).toHaveLength(1);
    const savedDebtEdit = screen.getByRole("button", { name: /Edit Student Loan.*Balance/i });
    const savedDebtRow = savedDebtEdit.closest('[data-saved-debt-row="true"]');
    expect(savedDebtRow).not.toBeNull();
    expect(savedDebtRow?.getAttribute("role")).toBe("group");
    expect(savedDebtRow?.getAttribute("aria-label")).toBe("Student Loan debt");
    expect(savedDebtRow?.getAttribute("style")).toContain("grid-template-columns: minmax(0, 1fr) 48px");
    expect(savedDebtRow?.getAttribute("style")).toContain("overflow: hidden");
    expect(within(savedDebtRow as HTMLElement).getByRole("button", { name: "Remove Student Loan" })).not.toBeNull();

    const addAnotherDebt = screen.getByRole("button", { name: /Add Another Debt/i });
    expect(addAnotherDebt.classList.contains("wizard-choice-tile--action")).toBe(true);
    expect(addAnotherDebt.closest('[data-debt-add-action="true"]')).not.toBeNull();
    expect(addAnotherDebt.closest('[data-saved-debt-row="true"]')).toBeNull();
    fireEvent.click(addAnotherDebt);

    expect(screen.getByRole("button", { name: /Student Loan.*Balance/i })).not.toBeNull();
    expect(screen.getByPlaceholderText("Student loan")).not.toBeNull();
    expect((screen.getByRole("button", { name: "Save Debt" }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(screen.getByPlaceholderText("4200"), { target: { value: "12000" } });
    fireEvent.click(screen.getByRole("button", { name: "Save Debt" }));
    expect(screen.getAllByText("Edit")).toHaveLength(2);

    fireEvent.click(screen.getByRole("button", { name: "Remove Student Loan" }));

    expect(document.querySelectorAll("input, select, textarea")).toHaveLength(1);
    expect(screen.queryByRole("button", { name: /Edit Student Loan/ })).toBeNull();
    const undo = screen.getByRole("button", { name: "Undo Remove Student Loan" });
    expect(undo).not.toBeNull();
    fireEvent.click(undo);
    const restoredDebt = screen.getByRole("button", { name: /Edit Student Loan.*Balance/i });
    expect(document.activeElement).toBe(restoredDebt);
  });

  it("collects only an optional score and explains that utilization is automatic", () => {
    render(<DebtHarness />);

    expect(screen.getByPlaceholderText("720")).not.toBeNull();
    expect(screen.queryByPlaceholderText("18")).toBeNull();
    expect(screen.queryByText("Utilization")).toBeNull();
    expect(screen.getByText(/calculates utilization from card balances and limits/i)).not.toBeNull();
    expect(screen.queryByRole("button", { name: /Add Credit Context/ })).toBeNull();
  });

  it("accepts blank and 300 through 850 while blocking invalid scores", () => {
    render(<DebtHarness />);

    const score = screen.getByPlaceholderText("720") as HTMLInputElement;
    const next = screen.getByRole("button", { name: "Next" }) as HTMLButtonElement;
    expect(next.disabled).toBe(false);
    expect(score.getAttribute("aria-invalid")).toBeNull();

    fireEvent.change(score, { target: { value: "299" } });
    expect(next.disabled).toBe(true);
    expect(score.getAttribute("aria-invalid")).toBe("true");
    expect(screen.getByRole("alert").textContent).toMatch(/300 to 850/i);

    fireEvent.change(score, { target: { value: "300" } });
    expect(next.disabled).toBe(false);
    expect(score.getAttribute("aria-invalid")).toBeNull();

    fireEvent.change(score, { target: { value: "851" } });
    expect(next.disabled).toBe(true);

    fireEvent.change(score, { target: { value: "850" } });
    expect(next.disabled).toBe(false);
  });

  it("keeps recovery separated and moves focus to Undo after removing the only debt", () => {
    render(<DebtHarness />);

    fireEvent.click(screen.getByRole("button", { name: /Add Debt/i }));
    fireEvent.change(screen.getByPlaceholderText("4200"), { target: { value: "750" } });
    fireEvent.click(screen.getByRole("button", { name: "Save Debt" }));
    fireEvent.click(screen.getByRole("button", { name: "Remove Other" }));

    const undo = screen.getByRole("button", { name: "Undo Remove Debt" });
    const addDebt = screen.getByRole("button", { name: /Add Debt/i });
    expect(document.activeElement).toBe(undo);
    expect(addDebt.closest('[data-debt-action-group="true"]')?.getAttribute("style")).toContain("margin-top: 18px");
  });

  it("discards an unfinished debt when the optional section is skipped", () => {
    render(<DebtHarness />);

    fireEvent.click(screen.getByRole("button", { name: /Add Debt/i }));
    fireEvent.click(screen.getByRole("button", { name: "Skip" }));

    expect(document.querySelectorAll("input, select, textarea")).toHaveLength(1);
    expect(screen.getByRole("button", { name: /Add Debt/i })).not.toBeNull();
  });
});
