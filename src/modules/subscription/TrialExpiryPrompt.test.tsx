/* @vitest-environment jsdom */

import React from "react";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { refreshMock, syncMock, markMock, pricingMock } = vi.hoisted(() => ({
  refreshMock: vi.fn(),
  syncMock: vi.fn(),
  markMock: vi.fn(),
  pricingMock: vi.fn(),
}));

vi.mock("./revenueCatCustomerInfo.js", () => ({ refreshRevenueCatCustomerInfo: refreshMock }));
vi.mock("./trial.js", () => ({
  syncTrialLifecycle: syncMock,
  markTrialExpiryPromptShown: markMock,
}));
vi.mock("../revenuecat.js", () => ({ getProPurchaseOptions: pricingMock }));
vi.mock("../tabs/ProPaywall.js", () => ({
  default: ({ initialPlan }: { initialPlan?: string }) => <div data-testid="expiry-paywall">Paywall {initialPlan}</div>,
}));

import TrialExpiryPrompt from "./TrialExpiryPrompt.js";

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
let container: HTMLDivElement | null = null;

async function renderPrompt() {
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => {
    root?.render(<TrialExpiryPrompt />);
  });
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });
}

beforeEach(() => {
  refreshMock.mockReset();
  refreshMock.mockResolvedValue({ entitlements: { active: {}, all: {} } });
  syncMock.mockReset();
  markMock.mockReset();
  markMock.mockResolvedValue(true);
  pricingMock.mockReset();
  pricingMock.mockResolvedValue({ status: "unavailable", options: [] });
});
afterEach(() => {
  if (root) act(() => root?.unmount());
  root = null;
  container?.remove();
  container = null;
  document.body.innerHTML = "";
});

describe("TrialExpiryPrompt", () => {
  it("renders once with a visible close and all three plan choices", async () => {
    syncMock.mockResolvedValue({
      state: { status: "expired" },
      lifecycle: { expiredAt: "2026-07-11T00:00:00.000Z" },
    });

    await renderPrompt();

    expect(document.querySelector('[role="dialog"]')).not.toBeNull();
    expect(document.querySelector('[aria-label="Close trial expiry offer"]')).not.toBeNull();
    expect(document.querySelector('[aria-label^="Monthly plan"]')).not.toBeNull();
    expect(document.querySelector('[aria-label^="Annual plan"]')).not.toBeNull();
    expect(document.querySelector('[aria-label^="Lifetime plan"]')).not.toBeNull();
    const flatList = document.querySelector('[data-trial-expiry-plan-list="flat"]');
    expect(flatList).not.toBeNull();
    expect(flatList?.querySelectorAll("button")).toHaveLength(3);
    expect(document.body.textContent).toContain("Selecting a plan opens the Pro screen — nothing is purchased here.");
    expect(document.body.textContent).not.toContain("Trial complete");
    expect(document.body.textContent).not.toContain("Choose a plan to review");
    expect(markMock).toHaveBeenCalledTimes(1);
    expect(document.body.textContent).toContain("ended without a charge");
  });

  it("honors the persisted one-time guard", async () => {
    syncMock.mockResolvedValue({
      state: { status: "expired" },
      lifecycle: {
        expiredAt: "2026-07-11T00:00:00.000Z",
        expiryPromptShownAt: "2026-07-11T00:01:00.000Z",
      },
    });

    await renderPrompt();

    expect(document.querySelector('[role="dialog"]')).toBeNull();
    expect(markMock).not.toHaveBeenCalled();
  });

  it("closes in one tap and hands a selected plan to the existing paywall", async () => {
    syncMock.mockResolvedValue({
      state: { status: "expired" },
      lifecycle: { expiredAt: "2026-07-11T00:00:00.000Z" },
    });
    await renderPrompt();

    const monthly = document.querySelector('[aria-label^="Monthly plan"]') as HTMLButtonElement;
    await act(async () => monthly.click());
    await act(async () => Promise.resolve());

    expect(document.querySelector('[role="dialog"]')).toBeNull();
    expect(document.querySelector('[data-testid="expiry-paywall"]')?.textContent).toContain("monthly");
  });
});
