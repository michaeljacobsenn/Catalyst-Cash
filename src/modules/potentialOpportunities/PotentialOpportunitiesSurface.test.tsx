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

  it("dismisses items without firing action callbacks or CTA telemetry, and restores them", () => {
    const onAction = vi.fn();
    const onDismiss = vi.fn();
    const onRestoreDismissed = vi.fn();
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
        tier="pro"
        hasRealizedProof={false}
        sourceTypes={["missed_rewards"]}
        sourceCountBucket="1"
        onAction={onAction}
        onDismiss={onDismiss}
        onRestoreDismissed={onRestoreDismissed}
        dismissedCount={1}
      />
    );

    const dismiss = container?.querySelector('button[aria-label="Dismiss: 2 rewards decisions to review"]');
    expect(dismiss).toBeTruthy();
    act(() => {
      dismiss?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });

    // Dismissal is a display preference: no action, no CTA telemetry.
    expect(onDismiss).toHaveBeenCalledWith(expect.objectContaining({ id: "missed-rewards" }));
    expect(onAction).not.toHaveBeenCalled();
    expect(telemetry.tapped).not.toHaveBeenCalled();

    const restore = Array.from(container?.querySelectorAll("button") || []).find((candidate) =>
      candidate.textContent?.includes("dismissed opportunit")
    );
    expect(restore?.textContent).toContain("Show 1 dismissed opportunity");
    act(() => {
      restore?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    expect(onRestoreDismissed).toHaveBeenCalledTimes(1);
  });

  it("keeps the restore affordance reachable when every item is dismissed", () => {
    render(
      <PotentialOpportunitiesSurface
        items={[]}
        tier="pro"
        hasRealizedProof={false}
        sourceTypes={[]}
        sourceCountBucket="0"
        onAction={vi.fn()}
        onDismiss={vi.fn()}
        onRestoreDismissed={vi.fn()}
        dismissedCount={2}
      />
    );

    expect(container?.textContent).toContain("Show 2 dismissed opportunities");
    // No visible items → no "viewed" telemetry for an effectively empty list.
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
