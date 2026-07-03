/* @vitest-environment jsdom */

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";

import PotentialOpportunitiesSurface from "./PotentialOpportunitiesSurface";

const telemetry = vi.hoisted(() => ({
  viewed: vi.fn(),
  tapped: vi.fn(),
}));

vi.mock("../funnelAnalytics.js", () => ({
  trackPotentialOpportunitiesViewed: telemetry.viewed,
  trackPotentialOpportunityCtaTapped: telemetry.tapped,
}));

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
let container: HTMLDivElement | null = null;

afterEach(() => {
  if (root) {
    act(() => {
      root?.unmount();
    });
  }
  root = null;
  container?.remove();
  container = null;
  document.body.innerHTML = "";
  telemetry.viewed.mockClear();
  telemetry.tapped.mockClear();
});

function render(element: React.ReactNode) {
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => {
    root?.render(element);
  });
}

describe("PotentialOpportunitiesSurface", () => {
  it("renders separated potential rows without a summed headline and wires CTA telemetry", () => {
    const onAction = vi.fn();
    render(
      <PotentialOpportunitiesSurface
        items={[
          {
            id: "missed-rewards",
            sourceType: "missed_rewards",
            title: "2 rewards decisions to review",
            detail: "Potential only from the last 90 days; not counted yet.",
            actionLabel: "Review best card",
            action: "review_best_card",
            amountCents: 4200,
          },
        ]}
        tier="free"
        hasRealizedProof={false}
        sourceTypes={["missed_rewards"]}
        sourceCountBucket="1"
        onAction={onAction}
      />
    );

    expect(container?.textContent).toContain("Potential opportunities");
    expect(container?.textContent).toContain("not counted yet");
    expect(container?.textContent).toContain("Potential $42");
    expect(container?.textContent).not.toContain("Potential value");
    expect(container?.textContent).not.toContain("Tracked value identified");
    expect(telemetry.viewed).toHaveBeenCalledWith({
      surface: "dashboard",
      sourceCountBucket: "1",
      sourceTypes: ["missed_rewards"],
      hasRealizedProof: false,
      tier: "free",
    });

    const button = Array.from(container?.querySelectorAll("button") || []).find((candidate) => candidate.textContent?.includes("Review best card"));
    act(() => {
      button?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });

    expect(onAction).toHaveBeenCalledWith(expect.objectContaining({ action: "review_best_card" }));
    expect(telemetry.tapped).toHaveBeenCalledWith({
      surface: "dashboard",
      sourceType: "missed_rewards",
      action: "review_best_card",
      tier: "free",
    });
    expect(JSON.stringify(telemetry.tapped.mock.calls)).not.toContain("42");
  });

  it("keeps dismiss, restore, and delete-forever paths telemetry-free", () => {
    const onAction = vi.fn();
    const onDismiss = vi.fn();
    const onRestoreDismissedItem = vi.fn();
    const onDeleteDismissedItem = vi.fn();
    const dismissedItem = {
      id: "welcome-bonus",
      sourceType: "welcome_bonus" as const,
      title: "Welcome bonus path to review",
      detail: "A tracked card has an active deadline; potential only, not counted yet.",
      actionLabel: "Review bonus plan",
      action: "review_bonus_plan" as const,
      amountCents: 30000,
    };
    render(
      <PotentialOpportunitiesSurface
        items={[
          {
            id: "missed-rewards",
            sourceType: "missed_rewards",
            title: "2 rewards decisions to review",
            detail: "Potential only from the last 90 days; not counted yet.",
            actionLabel: "Review best card",
            action: "review_best_card",
            amountCents: 4200,
          },
        ]}
        dismissedItems={[dismissedItem]}
        tier="pro"
        hasRealizedProof={false}
        sourceTypes={["missed_rewards"]}
        sourceCountBucket="1"
        onAction={onAction}
        onDismiss={onDismiss}
        onRestoreDismissedItem={onRestoreDismissedItem}
        onDeleteDismissedItem={onDeleteDismissedItem}
        dismissedCount={1}
      />
    );

    const dismiss = container?.querySelector('button[aria-label="Dismiss: 2 rewards decisions to review"]');
    expect(dismiss).toBeTruthy();
    act(() => {
      dismiss?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });

    expect(onDismiss).toHaveBeenCalledWith(expect.objectContaining({ id: "missed-rewards" }));

    const view = Array.from(container?.querySelectorAll("button") || []).find((candidate) =>
      candidate.textContent?.includes("View")
    );
    expect(container?.textContent).toContain("1 dismissed opportunity");
    act(() => {
      view?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    expect(container?.textContent).toContain("Welcome bonus path to review");

    const restore = Array.from(container?.querySelectorAll("button") || []).find((candidate) =>
      candidate.textContent?.trim() === "Restore"
    );
    act(() => {
      restore?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    expect(onRestoreDismissedItem).toHaveBeenCalledWith(dismissedItem);

    const confirmSpy = vi.spyOn(window, "confirm").mockReturnValue(true);
    const deleteForever = Array.from(container?.querySelectorAll("button") || []).find((candidate) =>
      candidate.textContent?.trim() === "Delete forever"
    );
    act(() => {
      deleteForever?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    expect(confirmSpy).toHaveBeenCalledWith(expect.stringContaining("unless its source identity changes"));
    expect(onDeleteDismissedItem).toHaveBeenCalledWith(dismissedItem);

    const close = container?.querySelector('button[aria-label="Close dismissed opportunities review"]');
    act(() => {
      close?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    expect(container?.querySelector("[data-dismissed-opportunities-review='true']")).toBeNull();

    // All preference controls are intentionally outside the CTA telemetry path.
    expect(onAction).not.toHaveBeenCalled();
    expect(telemetry.tapped).not.toHaveBeenCalled();
  });

  it("renders the all-dismissed state as one minimal row with an inline review", () => {
    const dismissedItems = [
      {
        id: "missed-rewards",
        sourceType: "missed_rewards" as const,
        title: "Rewards decisions to review",
        detail: "Potential only; not counted yet.",
        actionLabel: "Review in Ledger",
        action: "review_best_card" as const,
      },
      {
        id: "welcome-bonus",
        sourceType: "welcome_bonus" as const,
        title: "Welcome bonus path to review",
        detail: "Potential only; not counted yet.",
        actionLabel: "Review bonus plan",
        action: "review_bonus_plan" as const,
      },
    ];
    render(
      <PotentialOpportunitiesSurface
        items={[]}
        dismissedItems={dismissedItems}
        tier="pro"
        hasRealizedProof={false}
        sourceTypes={[]}
        sourceCountBucket="0"
        onAction={vi.fn()}
        onRestoreDismissedItem={vi.fn()}
        onDeleteDismissedItem={vi.fn()}
        dismissedCount={2}
      />
    );

    expect(container?.querySelector("[data-potential-opportunities='true']")).toBeNull();
    expect(container?.querySelector("[data-potential-opportunities-dismissed='true']")).toBeTruthy();
    expect(container?.textContent?.trim()).toContain("2 dismissed opportunities");
    expect(container?.textContent).not.toContain("Rewards decisions to review");

    const view = Array.from(container?.querySelectorAll("button") || []).find((candidate) =>
      candidate.textContent?.includes("View")
    );
    act(() => {
      view?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    expect(container?.textContent).toContain("Rewards decisions to review");
    expect(container?.textContent).toContain("Welcome bonus path to review");
    expect(telemetry.viewed).not.toHaveBeenCalled();
    expect(telemetry.tapped).not.toHaveBeenCalled();
  });

  it("renders nothing when there are no visible or dismissed items", () => {
    render(
      <PotentialOpportunitiesSurface
        items={[]}
        dismissedItems={[]}
        tier="pro"
        hasRealizedProof={false}
        sourceTypes={[]}
        sourceCountBucket="0"
        onAction={vi.fn()}
        dismissedCount={0}
      />
    );

    expect(container?.textContent).toBe("");
    expect(telemetry.viewed).not.toHaveBeenCalled();
  });

  it("hides the surface when demo data is excluded", () => {
    render(
      <PotentialOpportunitiesSurface
        items={[
          {
            id: "demo",
            sourceType: "renewal_savings",
            title: "Renewal option to review",
            detail: "Sample potential only; not counted yet.",
            actionLabel: "Review option",
            action: "review_renewal_savings",
            amountCents: 9000,
          },
        ]}
        excludedDemo
        tier="pro"
        hasRealizedProof={false}
        sourceTypes={["renewal_savings"]}
        sourceCountBucket="1"
        onAction={vi.fn()}
      />
    );

    expect(container?.textContent).toBe("");
    expect(telemetry.viewed).not.toHaveBeenCalled();
  });
});
