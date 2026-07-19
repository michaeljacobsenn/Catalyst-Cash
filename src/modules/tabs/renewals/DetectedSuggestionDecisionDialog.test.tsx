/* @vitest-environment jsdom */

import React from "react";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { Renewal } from "../../../types/index.js";
import type { DetectedRenewalSuggestion } from "../../renewalLedgerLinks/types.js";

vi.mock("../../components/BrandMark.js", () => ({
  default: ({ identifier }: { identifier: string }) => <span data-brand-mark={identifier} />,
}));

import DetectedSuggestionDecisionDialog from "./DetectedSuggestionDecisionDialog";

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
let container: HTMLDivElement | null = null;

const suggestion: DetectedRenewalSuggestion = {
  id: "spotify",
  dismissalKey: "spotify-lane",
  name: "Spotify",
  merchantKey: "spotify",
  transactionIds: ["spotify-may", "spotify-jun", "spotify-jul"],
  occurrenceCount: 3,
  evidenceLevel: "confirmed_recurring",
  amountStability: "stable",
  cycleAmountCents: 1299,
  monthlyAmountCents: 1299,
  annualAmountCents: 15588,
  interval: 1,
  intervalUnit: "months",
  cadence: "monthly",
  nextDue: "2026-08-15",
  lastSeenAt: "2026-07-15",
  paymentSource: { id: "card-1", type: "card", label: "Freedom Unlimited" },
  seriesId: "spotify-series",
  laneId: "spotify-lane",
  matchTier: "strong",
  category: "music",
  source: "detected",
  amount: 12.99,
  chargedTo: "Freedom Unlimited",
  chargedToId: "card-1",
  chargedToType: "card",
  txDate: "2026-07-15",
  frequency: "monthly",
};

const renewals = [{ id: "music", name: "Music plan" } as Renewal];

function renderDialog(error: string | null, onAlreadyTracked = vi.fn()) {
  if (!container) {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  }
  act(() => root?.render(
    <DetectedSuggestionDecisionDialog
      suggestion={suggestion}
      renewals={renewals}
      error={error}
      onClose={vi.fn()}
      onOneTime={vi.fn()}
      onDismiss={vi.fn()}
      onAlreadyTracked={onAlreadyTracked}
    />,
  ));
  return onAlreadyTracked;
}

afterEach(() => {
  if (root) act(() => root?.unmount());
  root = null;
  container?.remove();
  container = null;
  vi.clearAllMocks();
});

describe("DetectedSuggestionDecisionDialog", () => {
  it("reveals the existing-expense picker on demand and retains the choice after an error", () => {
    const onAlreadyTracked = renderDialog(null);
    const dialog = document.body.querySelector<HTMLElement>('[role="dialog"]');
    const titleId = dialog?.getAttribute("aria-labelledby") || "";
    const descriptionId = dialog?.getAttribute("aria-describedby") || "";
    const disclosure = Array.from(document.body.querySelectorAll<HTMLButtonElement>("button"))
      .find((button) => button.textContent?.includes("Already tracked"));

    expect(document.getElementById(titleId)?.textContent).toBe("Review Spotify");
    expect(document.getElementById(descriptionId)?.textContent).toBe("Nothing changes until you choose.");
    expect(disclosure?.getAttribute("aria-expanded")).toBe("false");
    expect(disclosure?.getAttribute("aria-controls")).toBeTruthy();
    expect(document.body.querySelector("select")).toBeNull();

    act(() => disclosure?.click());
    expect(disclosure?.getAttribute("aria-expanded")).toBe("true");

    const select = document.body.querySelector<HTMLSelectElement>("select");
    expect(select).not.toBeNull();
    act(() => {
      if (!select) return;
      select.value = "music";
      select.dispatchEvent(new Event("change", { bubbles: true }));
    });

    renderDialog("Could not save.", onAlreadyTracked);
    expect(document.body.querySelector<HTMLSelectElement>("select")?.value).toBe("music");
    expect(document.body.querySelector('[role="alert"]')?.textContent).toContain("Your choice is still here.");

    const linkButton = Array.from(document.body.querySelectorAll<HTMLButtonElement>("button"))
      .find((button) => button.textContent?.includes("Link 3 charges"));
    act(() => linkButton?.click());
    expect(onAlreadyTracked).toHaveBeenCalledWith("music");
  });
});
