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

const renewals = [{
  id: "music",
  name: "Music plan",
  interval: 1,
  intervalUnit: "months",
} as Renewal];

function renderDialog(
  error: string | null,
  onAlreadyTracked = vi.fn(),
  intent: "review" | "not_recurring" = "review",
  nextRenewals: Renewal[] = renewals,
) {
  if (!container) {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  }
  act(() => root?.render(
    <DetectedSuggestionDecisionDialog
      suggestion={suggestion}
      renewals={nextRenewals}
      intent={intent}
      error={error}
      onClose={vi.fn()}
      onCreateNew={vi.fn()}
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
  it("puts new, existing, and not-recurring resolutions in the main review flow", () => {
    const onAlreadyTracked = renderDialog(null);
    const dialog = document.body.querySelector<HTMLElement>('[role="dialog"]');
    const titleId = dialog?.getAttribute("aria-labelledby") || "";
    const descriptionId = dialog?.getAttribute("aria-describedby") || "";
    const disclosure = Array.from(document.body.querySelectorAll<HTMLButtonElement>("button"))
      .find((button) => button.textContent?.includes("Already tracked"));

    expect(document.getElementById(titleId)?.textContent).toBe("Review Spotify");
    expect(document.getElementById(descriptionId)?.textContent).toBe("Nothing changes until you choose.");
    expect(document.body.textContent).toContain("Track as new expense");
    expect(document.body.textContent).toContain("Not recurring");
    expect(Array.from(document.body.querySelectorAll(".detected-decision__option strong")).map((node) => node.textContent)).toEqual([
      "Track as new expense",
      "Already tracked",
      "Not recurring",
      "Dismiss for now",
    ]);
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

  it("resets the selected expense when a different suggestion opens", () => {
    const firstSuggestion = {
      ...suggestion,
      relationshipReview: {
        renewalId: "music",
        renewalName: "Music plan",
        state: "review" as const,
        reasons: ["relationship_conflict"],
      },
    };
    const secondSuggestion = {
      ...suggestion,
      id: "video",
      name: "Video service",
      relationshipReview: {
        renewalId: "video",
        renewalName: "Video service",
        state: "review" as const,
        reasons: ["relationship_conflict"],
      },
    };
    const trackedRenewals = [
      { id: "music", name: "Music plan", interval: 1, intervalUnit: "months" },
      { id: "video", name: "Video service", interval: 1, intervalUnit: "months" },
    ] as Renewal[];

    if (!container) {
      container = document.createElement("div");
      document.body.appendChild(container);
      root = createRoot(container);
    }
    const renderSuggestion = (nextSuggestion: DetectedRenewalSuggestion) => {
      act(() => root?.render(
        <DetectedSuggestionDecisionDialog
          suggestion={nextSuggestion}
          renewals={trackedRenewals}
          error={null}
          onClose={vi.fn()}
          onCreateNew={vi.fn()}
          onOneTime={vi.fn()}
          onDismiss={vi.fn()}
          onAlreadyTracked={vi.fn()}
        />,
      ));
    };

    renderSuggestion(firstSuggestion);
    expect(document.body.querySelector<HTMLSelectElement>("select")?.value).toBe("music");

    renderSuggestion(secondSuggestion);
    expect(document.body.querySelector<HTMLSelectElement>("select")?.value).toBe("video");
  });

  it("keeps the focused not-recurring flow concise while retaining Already tracked", () => {
    renderDialog(null, vi.fn(), "not_recurring");

    expect(document.body.textContent).not.toContain("Track as new expense");
    expect(Array.from(document.body.querySelectorAll(".detected-decision__option strong")).map((node) => node.textContent)).toEqual([
      "One-time charge",
      "Already tracked",
      "Dismiss for now",
    ]);
  });

  it("removes inactive expenses and clears a selection that becomes unavailable", () => {
    const onAlreadyTracked = vi.fn();
    const inactive = [
      { id: "cancelled", name: "Cancelled", status: "cancelled" },
      { id: "paused", name: "Paused", status: "paused" },
      { id: "skipped", name: "Skipped", status: "skipped" },
      { id: "expired", name: "Expired", isExpired: true },
      { id: "archived", name: "Archived", archivedAt: "2026-07-01" },
      { id: "one-time", name: "One time", interval: 1, intervalUnit: "one_time" },
    ] as Renewal[];
    renderDialog(null, onAlreadyTracked, "review", [...renewals, ...inactive]);

    const disclosure = Array.from(document.body.querySelectorAll<HTMLButtonElement>("button"))
      .find((button) => button.textContent?.includes("Already tracked"));
    act(() => disclosure?.click());

    const select = document.body.querySelector<HTMLSelectElement>("select");
    expect(Array.from(select?.options || []).map((option) => option.textContent)).toEqual([
      "Choose an expense",
      "Music plan",
    ]);
    act(() => {
      if (!select) return;
      select.value = "music";
      select.dispatchEvent(new Event("change", { bubbles: true }));
    });

    renderDialog(null, onAlreadyTracked, "review", [
      { ...renewals[0], status: "paused" } as Renewal,
    ]);

    const linkButton = Array.from(document.body.querySelectorAll<HTMLButtonElement>("button"))
      .find((button) => button.textContent?.includes("Link 3 charges"));
    expect(document.body.querySelector<HTMLSelectElement>("select")?.value).toBe("");
    expect(linkButton?.disabled).toBe(true);
    act(() => linkButton?.click());
    expect(onAlreadyTracked).not.toHaveBeenCalled();
  });
});
