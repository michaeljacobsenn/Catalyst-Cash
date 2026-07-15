/* @vitest-environment jsdom */

import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";

import ScenarioSandbox from "./ScenarioSandbox.js";

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
let host: HTMLDivElement | null = null;

async function renderSandbox(
  onClose = vi.fn(),
  financialConfig: React.ComponentProps<typeof ScenarioSandbox>["financialConfig"] = {
    incomeSources: [{
      id: "income-1",
      name: "Salary",
      amount: 10000,
      frequency: "monthly",
      type: "salary",
      nextDate: "2026-08-01",
    }],
    budgetCategories: [{ name: "Core", monthlyTarget: 5000 }],
    fireExpectedReturnPct: 7,
    fireInflationPct: 2.5,
    fireSafeWithdrawalPct: 4,
  }
) {
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => {
    root?.render(
      <ScenarioSandbox
        financialConfig={financialConfig}
        portfolioMarketValue={100000}
        onClose={onClose}
      />
    );
  });
  return onClose;
}

function dispatchPointer(target: Element, type: "pointerdown" | "pointerup", pointerId: number) {
  const event = new Event(type, { bubbles: true, cancelable: true });
  Object.defineProperty(event, "pointerId", { value: pointerId });
  target.dispatchEvent(event);
}

afterEach(() => {
  if (root) act(() => root?.unmount());
  root = null;
  host?.remove();
  host = null;
  document.body.innerHTML = "";
  document.body.style.overflow = "";
});

describe("ScenarioSandbox", () => {
  it("renders a flat comparison and resets quick adjustments", async () => {
    await renderSandbox();

    const dialog = document.body.querySelector<HTMLElement>('[role="dialog"]');
    const incomeRange = document.body.querySelector<HTMLInputElement>("#scenario-income");
    const increaseIncome = document.body.querySelector<HTMLButtonElement>(
      'button[aria-label="Set monthly income change to +$500"]'
    );
    const reset = Array.from(document.body.querySelectorAll<HTMLButtonElement>("button")).find(
      button => button.textContent === "Reset"
    );

    expect(dialog?.getAttribute("aria-modal")).toBe("true");
    expect(dialog?.textContent).toContain("financial-independence timeline");
    expect(dialog?.querySelector('[aria-label="Projection comparison"]')).toBeTruthy();
    expect(incomeRange?.value).toBe("0");
    expect(reset?.disabled).toBe(true);

    act(() => increaseIncome?.click());
    expect(incomeRange?.value).toBe("500");
    expect(dialog?.textContent).toMatch(/(\d+(\.\d+)?y|\d+ mo) sooner/);
    expect(dialog?.textContent).toContain("$10k/mo take-home");
    expect(dialog?.textContent).toContain("$5k/mo planned outflow");
    expect(reset?.disabled).toBe(false);

    act(() => increaseIncome?.click());
    expect(incomeRange?.value).toBe("500");

    act(() => reset?.click());
    expect(incomeRange?.value).toBe("0");
    expect(reset?.disabled).toBe(true);
  });

  it("ignores slider drags that end on the backdrop but allows an intentional backdrop dismissal", async () => {
    const onClose = await renderSandbox();
    const dialog = document.body.querySelector<HTMLElement>('[role="dialog"]');
    const overlay = dialog?.parentElement;
    const slider = dialog?.querySelector<HTMLElement>(".scenario-sandbox-range");

    expect(dialog).toBeTruthy();
    expect(overlay).toBeTruthy();
    expect(slider).toBeTruthy();

    act(() => {
      dispatchPointer(slider as HTMLElement, "pointerdown", 11);
      dispatchPointer(overlay as HTMLElement, "pointerup", 11);
    });
    expect(onClose).not.toHaveBeenCalled();

    act(() => {
      dispatchPointer(overlay as HTMLElement, "pointerdown", 12);
      dispatchPointer(overlay as HTMLElement, "pointerup", 12);
    });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("explains when a change turns an unreachable baseline into a projected path", async () => {
    await renderSandbox(vi.fn(), {
      incomeSources: [{
        id: "income-1",
        name: "Salary",
        amount: 3000,
        frequency: "monthly",
        type: "salary",
        nextDate: "2026-08-01",
      }],
      budgetCategories: [{ name: "Core", monthlyTarget: 3500 }],
      fireExpectedReturnPct: 7,
      fireInflationPct: 2.5,
      fireSafeWithdrawalPct: 4,
    });

    const createPath = document.body.querySelector<HTMLButtonElement>(
      'button[aria-label="Set monthly income change to +$2,500"]'
    );
    act(() => createPath?.click());

    expect(document.body.textContent).toContain("Creates a projected path");
    expect(document.body.textContent).toMatch(/reaches the target in \d+(\.\d+)?y/);
  });
});
