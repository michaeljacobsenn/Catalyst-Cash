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

function opportunity(overrides: Partial<PotentialOpportunityItem>): PotentialOpportunityItem {
  return {
    id: "missed-rewards:evidence",
    sourceKey: "missed-rewards:merchant-cohort",
    sourceType: "missed_rewards",
    title: "Review Better Card Choices",
    detail: "Review the supporting evidence.",
    actionLabel: "Review Evidence",
    action: "review_best_card",
    amountCents: 4200,
    observedAt: "2026-07-21",
    rankScore: 90,
    ...overrides,
  };
}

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
  vi.useRealTimers();
});

describe("PotentialOpportunitiesSurface snooze disclosure", () => {
  it("renders source-aware timing and a shorter welcome-bonus deadline bound upfront", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-07-21T12:00:00.000Z"));
    const welcomeBonus = opportunity({
      id: "welcome-bonus:deadline",
      sourceKey: "welcome-bonus:deadline",
      sourceType: "welcome_bonus",
      title: "Review the Welcome Bonus Deadline",
      expiresAt: "2026-07-25",
    });
    const renewal = opportunity({
      id: "renewal-savings:streaming",
      sourceKey: "renewal-savings:streaming",
      sourceType: "renewal_savings",
      title: "Review the Streaming Renewal",
    });
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    act(() => {
      root?.render(
        <PotentialOpportunitiesSurface
          items={[welcomeBonus, renewal]}
          tier="pro"
          hasRealizedProof={false}
          sourceTypes={["welcome_bonus", "renewal_savings"]}
          sourceCountBucket="2"
          onAction={vi.fn()}
          onDismiss={vi.fn()}
        />
      );
    });

    const welcomeSnooze = container.querySelector<HTMLButtonElement>(
      'button[data-potential-opportunity-snooze="true"][aria-label$=": Review the Welcome Bonus Deadline"]'
    );
    const renewalSnooze = container.querySelector<HTMLButtonElement>(
      'button[aria-label="Remind Me in 14 Days: Review the Streaming Renewal"]'
    );
    expect(welcomeSnooze?.textContent).toMatch(/^Remind Me on /);
    expect(welcomeSnooze?.textContent).not.toBe("Remind Me in 7 Days");
    expect(renewalSnooze?.textContent).toBe("Remind Me in 14 Days");
  });
});
