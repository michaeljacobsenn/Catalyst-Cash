// @vitest-environment jsdom
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { ManualEntrySection, ManualEntrySteps, ManualField, ManualFieldGrid } from "./manualEntry.js";

describe("manual entry presentation system", () => {
  it("exposes guided steps as accessible tabs", () => {
    const onStepChange = vi.fn();
    render(
      <ManualEntrySteps
        steps={[
          { label: "Card", description: "identity", filled: true },
          { label: "Rewards", description: "rates & fees" },
          { label: "Billing", description: "dates & notes" },
        ]}
        currentStep={1}
        onStepChange={onStepChange}
        variant="line"
      />,
    );

    const rewardsTab = screen.getByRole("tab", { name: /Rewards/i });
    expect(rewardsTab.getAttribute("aria-selected")).toBe("true");
    expect(rewardsTab.closest('[data-manual-entry-steps="true"]')?.getAttribute("data-variant")).toBe("line");
    fireEvent.click(screen.getByRole("tab", { name: /Billing/i }));
    expect(onStepChange).toHaveBeenCalledWith(2);
  });

  it("keeps persistent labels associated with manual inputs", () => {
    render(
      <ManualFieldGrid>
        <ManualField label="Current balance" hint="What you owe now">
          <input aria-label="Current balance" />
        </ManualField>
      </ManualFieldGrid>,
    );

    expect(screen.getByText("Current balance")).toBeTruthy();
    expect(screen.getByText("What you owe now")).toBeTruthy();
    expect(screen.getByRole("textbox", { name: "Current balance" })).toBeTruthy();
  });

  it("supports unboxed sections for a single-surface editor", () => {
    const { container } = render(
      <ManualEntrySection label="The essentials" variant="plain">
        <div>Fields</div>
      </ManualEntrySection>,
    );

    expect(container.querySelector('[data-manual-entry-section="true"]')?.getAttribute("data-variant")).toBe("plain");
  });
});
