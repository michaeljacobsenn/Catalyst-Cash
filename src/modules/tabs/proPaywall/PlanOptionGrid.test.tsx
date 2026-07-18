/* @vitest-environment jsdom */

import React from "react";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import PlanOptionGrid, { type ProPlanChoice } from "./PlanOptionGrid.js";

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const plans: ProPlanChoice[] = [
  { plan: "monthly", priceString: "$9.99", periodLabel: "per month", monthlyEquivalent: null, savingsLabel: null, comparisonLabel: null, introLabel: null },
  { plan: "yearly", priceString: "$89.99", periodLabel: "per year", monthlyEquivalent: "≈ $7.50/month", savingsLabel: "Save $29.89/yr vs monthly", comparisonLabel: null, introLabel: null },
  { plan: "lifetime", priceString: "$199.99", periodLabel: "one-time purchase", monthlyEquivalent: null, savingsLabel: null, comparisonLabel: "≈ 20 months of monthly", introLabel: null },
];

let root: Root | null = null;
let container: HTMLDivElement | null = null;

function setReducedMotion(matches: boolean) {
  Object.defineProperty(window, "matchMedia", {
    configurable: true,
    value: vi.fn().mockReturnValue({ matches }),
  });
}

async function renderGrid(
  onSelect = vi.fn(),
  selectedPlan: "monthly" | "yearly" | "lifetime" = "yearly",
  planChoices: ProPlanChoice[] = plans,
) {
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => {
    root?.render(<PlanOptionGrid plans={planChoices} selectedPlan={selectedPlan} onSelect={onSelect} />);
  });
  return onSelect;
}

beforeEach(() => {
  setReducedMotion(false);
});

afterEach(() => {
  if (root) act(() => root?.unmount());
  root = null;
  container?.remove();
  container = null;
  document.body.innerHTML = "";
});

describe("PlanOptionGrid", () => {
  it("renders calm flat rows with violet selection and one quiet value chip", async () => {
    await renderGrid();

    const grid = document.querySelector('[data-plan-option-layout="flat"]');
    const annual = document.querySelector('[data-plan-option="yearly"]') as HTMLButtonElement;
    const price = annual.lastElementChild as HTMLElement;

    expect(grid).not.toBeNull();
    expect(grid?.querySelectorAll("button")).toHaveLength(3);
    expect(annual.getAttribute("data-selected")).toBe("true");
    expect(annual.getAttribute("aria-pressed")).toBe("true");
    expect(price.style.fontVariantNumeric).toBe("tabular-nums");
    expect(document.body.textContent).toContain("Save $29.89/yr vs monthly");
    expect(document.body.textContent).toContain("Billed annually · ≈ $7.50/mo");
    expect(document.body.textContent).toContain("Pay once · ≈ 20 months of monthly");
    expect(document.body.textContent).not.toContain("Best value");
    expect(document.body.textContent).not.toContain("PAY ONCE");
  });

  it("suppresses the annual value badge without a verified comparator", async () => {
    await renderGrid(vi.fn(), "yearly", [
      { ...plans[1], monthlyEquivalent: null, savingsLabel: null },
    ]);

    expect(document.body.textContent).toContain("Billed annually");
    expect(document.body.textContent).not.toContain("Save ");
    expect(document.body.textContent).not.toContain("Best value");
  });

  it("keeps selection as an explicit callback without purchasing", async () => {
    const onSelect = await renderGrid();

    await act(async () => {
      (document.querySelector('[data-plan-option="lifetime"]') as HTMLButtonElement).click();
    });

    expect(onSelect).toHaveBeenCalledWith("lifetime");
    expect(onSelect).toHaveBeenCalledTimes(1);
  });

  it("removes selection animation when reduced motion is requested", async () => {
    setReducedMotion(true);
    await renderGrid();

    const annual = document.querySelector('[data-plan-option="yearly"]') as HTMLButtonElement;
    expect(annual.style.transition).toBe("none");
  });
});
