/* @vitest-environment jsdom */

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";

import PotentialOpportunitiesSurface from "./PotentialOpportunitiesSurface";
import type { PotentialOpportunityItem } from "./model";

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

function rewardItem(overrides: Partial<PotentialOpportunityItem> = {}): PotentialOpportunityItem {
  return {
    id: "missed-rewards:evidence",
    sourceKey: "missed-rewards:merchant-cohort",
    sourceType: "missed_rewards",
    title: "Better Card Choice: Uber Eats",
    detail: "3 matched card uses produced this modeled gap in the last 90 days.",
    actionLabel: "Review Ledger rows",
    action: "review_best_card",
    amountCents: 4200,
    amountLabel: "Estimated gap",
    amountSuffix: "/90d",
    observedAt: "2026-07-21",
    rankScore: 90,
    ...overrides,
  };
}

function render(element: React.ReactNode) {
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => root?.render(element));
}

afterEach(() => {
  if (root) act(() => root?.unmount());
  root = null;
  container?.remove();
  container = null;
  document.body.innerHTML = "";
  telemetry.viewed.mockClear();
  telemetry.tapped.mockClear();
});

describe("PotentialOpportunitiesSurface data safety", () => {
  it("masks currency embedded in both the value label and explanatory copy", () => {
    render(
      <PotentialOpportunitiesSurface
        items={[rewardItem({ detail: "12 days left and $900 remaining. Review planned spending." })]}
        privacyMode
        tier="pro"
        hasRealizedProof={false}
        sourceTypes={["missed_rewards"]}
        sourceCountBucket="1"
        onAction={vi.fn()}
      />
    );

    expect(container?.textContent).toContain("Estimated gap $••••••/90d");
    expect(container?.textContent).toContain("$•••••• remaining");
    expect(container?.textContent).not.toContain("$900");
    expect(container?.textContent).not.toContain("$42");
  });

  it("links a validated official rate source without accepting unsafe protocols", () => {
    render(
      <PotentialOpportunitiesSurface
        items={[rewardItem({
          sourceType: "idle_cash",
          sourceUrl: "https://www.marcus.com/us/en/savings/high-yield-savings",
          evidenceLinks: [
            { label: "Official Rate Source", url: "https://www.marcus.com/us/en/savings/high-yield-savings" },
            { label: "Official Account Terms", url: "https://www.marcus.com/content/dam/marcus/us/en/pdfs/Marcus_Deposit_Account_Agreement1.pdf" },
          ],
        })]}
        tier="pro"
        hasRealizedProof={false}
        sourceTypes={["idle_cash"]}
        sourceCountBucket="1"
        onAction={vi.fn()}
      />
    );
    const [sourceLink, termsLink] = [...(container?.querySelectorAll<HTMLAnchorElement>("a") || [])];
    expect(sourceLink?.textContent).toBe("Official Rate Source");
    expect(sourceLink?.protocol).toBe("https:");
    expect(sourceLink?.rel).toContain("noopener");
    expect(termsLink?.textContent).toBe("Official Account Terms");
    expect(termsLink?.protocol).toBe("https:");

    act(() => {
      root?.render(
        <PotentialOpportunitiesSurface
          items={[rewardItem({ sourceType: "idle_cash", sourceUrl: "javascript:alert(1)" })]}
          tier="pro"
          hasRealizedProof={false}
          sourceTypes={["idle_cash"]}
          sourceCountBucket="1"
          onAction={vi.fn()}
        />
      );
    });
    expect(container?.querySelector("a")).toBeNull();
  });

  it("renders nothing for empty, loading, or demo-excluded evidence", () => {
    const { items, ...baseProps } = {
      items: [] as PotentialOpportunityItem[],
      tier: "pro" as const,
      hasRealizedProof: false,
      sourceTypes: [] as const,
      sourceCountBucket: "0",
      onAction: vi.fn(),
    };
    render(<PotentialOpportunitiesSurface items={items} {...baseProps} />);
    expect(container?.textContent).toBe("");

    act(() => {
      root?.render(
        <PotentialOpportunitiesSurface
          items={[rewardItem()]}
          {...baseProps}
          loading
          sourceTypes={["missed_rewards"]}
          sourceCountBucket="1"
        />
      );
    });
    expect(container?.textContent).toBe("");

    act(() => {
      root?.render(
        <PotentialOpportunitiesSurface
          items={[rewardItem()]}
          {...baseProps}
          excludedDemo
          sourceTypes={["missed_rewards"]}
          sourceCountBucket="1"
        />
      );
    });
    expect(container?.textContent).toBe("");
    expect(telemetry.viewed).not.toHaveBeenCalled();
  });
});
