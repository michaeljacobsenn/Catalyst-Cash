/* @vitest-environment jsdom */

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../../privacyDisplay.js", () => ({
  maskCurrencyText: (value: string) => value,
  usePrivacyMode: () => false,
}));

import { DismissibleMissedOpportunityBanner } from "./DismissibleMissedOpportunityBanner.js";
import {
  MISSED_OPPORTUNITY_DISMISSAL_KEY,
  createMissedOpportunityDismissal,
  shouldShowMissedOpportunity,
} from "./missedOpportunityDismissal.js";
import type { MissedOpportunitySummary } from "./types.js";

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const summary: MissedOpportunitySummary = {
  totalMissedValue: 1.36,
  badTxns: 5,
  optimalTxns: 3,
  totalTxns: 8,
};

let root: Root | null = null;
let container: HTMLDivElement | null = null;

function render(nextSummary = summary) {
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => {
    root?.render(<DismissibleMissedOpportunityBanner summary={nextSummary} />);
  });
}

function unmount() {
  if (root) act(() => root?.unmount());
  root = null;
  container?.remove();
  container = null;
}

beforeEach(() => {
  window.localStorage.clear();
});

afterEach(() => {
  unmount();
  window.localStorage.clear();
});

describe("DismissibleMissedOpportunityBanner", () => {
  it("persists dismissal across remounts for the same opportunity summary", () => {
    render();
    const dismiss = container?.querySelector<HTMLButtonElement>(
      'button[aria-label="Dismiss missed opportunity summary"]'
    );
    expect(dismiss).toBeTruthy();

    act(() => dismiss?.click());

    expect(container?.textContent).toBe("");
    expect(window.localStorage.getItem(MISSED_OPPORTUNITY_DISMISSAL_KEY)).toBeTruthy();

    unmount();
    render();
    expect(container?.textContent).toBe("");
  });

  it("returns for one additional transaction or at least one dollar more value", () => {
    const dismissal = createMissedOpportunityDismissal(summary, new Date("2026-07-03T00:00:00.000Z"));

    expect(shouldShowMissedOpportunity({ ...summary, badTxns: 6 }, dismissal)).toBe(true);
    expect(shouldShowMissedOpportunity({ ...summary, totalMissedValue: 2.35 }, dismissal)).toBe(false);
    expect(shouldShowMissedOpportunity({ ...summary, totalMissedValue: 2.36 }, dismissal)).toBe(true);
    expect(shouldShowMissedOpportunity(summary, dismissal)).toBe(false);
  });
});
