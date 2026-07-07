/* @vitest-environment jsdom */

import React from "react";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { CatalystCashConfig } from "../../types/index.js";

const preference = vi.hoisted(() => ({ visible: true, set: vi.fn(async (visible: boolean) => visible) }));
vi.mock("../dashboard/yourPlanPreferences.js", () => ({
  getYourPlanCardVisible: vi.fn(async () => preference.visible),
  setYourPlanCardVisible: preference.set,
}));

import { FinanceProfileSection } from "./FinanceProfileSection.js";

globalThis.IS_REACT_ACT_ENVIRONMENT = true;
let root: Root | null = null;
let container: HTMLDivElement | null = null;

afterEach(() => {
  if (root) act(() => root?.unmount());
  root = null;
  container?.remove();
  container = null;
  preference.visible = true;
  preference.set.mockClear();
});

describe("FinanceProfileSection plan card setting", () => {
  it("loads the persisted value and saves toggle changes", async () => {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    await act(async () => {
      root?.render(
        <FinanceProfileSection
          activeMenu="finance"
          financialConfig={{ onboardingProfile: { version: 1, intents: ["build_savings"], moneyFeeling: null, capturedAt: "2026-07-06T00:00:00.000Z", completedModules: [] } } as CatalystCashConfig}
          financeSummaryItems={[]}
          proEnabled={false}
          setFinancialConfig={vi.fn()}
          setShowPaywall={vi.fn()}
        />
      );
    });

    const toggle = container.querySelector('button[aria-label="Show plan card on dashboard"]') as HTMLButtonElement;
    expect(toggle).toBeTruthy();
    expect(toggle.getAttribute("aria-checked")).toBe("true");
    await act(async () => toggle.click());
    expect(preference.set).toHaveBeenCalledWith(false);
  });
});
