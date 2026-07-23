/* @vitest-environment jsdom */

import { act, cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import PotentialOpportunitiesSurface from "./PotentialOpportunitiesSurface";
import type { PotentialOpportunityItem } from "./model";

vi.mock("../funnelAnalytics.js", () => ({
  trackPotentialOpportunitiesViewed: vi.fn(),
  trackPotentialOpportunityCtaTapped: vi.fn(),
}));

function rewardItem(overrides: Partial<PotentialOpportunityItem> = {}): PotentialOpportunityItem {
  return {
    id: "missed-rewards:evidence",
    sourceKey: "missed-rewards:merchant-cohort",
    sourceType: "missed_rewards",
    title: "Better Card Choice: Uber Eats",
    detail: "3 matched card uses produced this modeled gap in the last 90 days. Review the exact Ledger rows.",
    actionLabel: "Review Ledger rows",
    action: "review_best_card",
    amountCents: 4200,
    observedAt: "2026-07-21",
    rankScore: 90,
    ...overrides,
  };
}

afterEach(() => cleanup());

describe("PotentialOpportunitiesSurface accessibility", () => {
  it("encodes a wrap-safe 320px action rail without shrinking touch targets", () => {
    const { container } = render(
      <PotentialOpportunitiesSurface
        items={[rewardItem({ actionLabel: "Review savings account options" })]}
        tier="pro"
        hasRealizedProof={false}
        sourceTypes={["missed_rewards"]}
        sourceCountBucket="1"
        onAction={vi.fn()}
        onDismiss={vi.fn()}
        onNotRelevant={vi.fn()}
      />
    );
    container.style.width = "320px";

    const actionRail = container.querySelector<HTMLElement>("[data-potential-opportunity-actions='true']");
    const primaryAction = container.querySelector<HTMLButtonElement>("[data-potential-opportunity-primary-action='true']");
    const snoozeAction = container.querySelector<HTMLButtonElement>("[data-potential-opportunity-snooze='true']");
    const notRelevantAction = container.querySelector<HTMLButtonElement>("[data-potential-opportunity-not-relevant='true']");

    expect(actionRail?.style.flexWrap).toBe("wrap");
    expect(actionRail?.style.boxSizing).toBe("border-box");
    expect(actionRail?.style.width).toBe("100%");
    expect(actionRail?.style.maxWidth).toBe("100%");
    expect(actionRail?.style.minWidth).toBe("0px");
    expect(actionRail?.style.paddingLeft).toBe("0px");
    expect(primaryAction?.style.flex).toBe("1 0 100%");
    expect(primaryAction?.style.minWidth).toBe("0px");
    expect(primaryAction?.style.maxWidth).toBe("100%");
    expect(primaryAction?.style.whiteSpace).toBe("normal");
    expect(primaryAction?.style.overflowWrap).toBe("anywhere");
    expect(primaryAction?.style.minHeight).toBe("44px");
    expect(snoozeAction?.style.minWidth).toBe("44px");
    expect(snoozeAction?.style.maxWidth).toBe("100%");
    expect(snoozeAction?.style.minHeight).toBe("44px");
    expect(snoozeAction?.style.flex).toBe("1 1 0px");
    expect(notRelevantAction?.style.flex).toBe("1 1 0px");
    expect(notRelevantAction?.style.minWidth).toBe("0px");
    expect(notRelevantAction?.style.minHeight).toBe("44px");
  });

  it("consumes a restored ranking pin only after focus leaves the restored row", () => {
    const onRestoredOpportunityConsumed = vi.fn();
    const { container } = render(
      <PotentialOpportunitiesSurface
        items={[rewardItem()]}
        tier="pro"
        hasRealizedProof={false}
        sourceTypes={["missed_rewards"]}
        sourceCountBucket="1"
        onAction={vi.fn()}
        onDismiss={vi.fn()}
        onRestoredOpportunityConsumed={onRestoredOpportunityConsumed}
      />
    );
    const primaryAction = container.querySelector<HTMLButtonElement>("[data-potential-opportunity-primary-action='true']");
    const snoozeAction = container.querySelector<HTMLButtonElement>("[data-potential-opportunity-snooze='true']");
    const outsideButton = document.createElement("button");
    document.body.appendChild(outsideButton);

    act(() => primaryAction?.focus());
    act(() => snoozeAction?.focus());
    expect(onRestoredOpportunityConsumed).not.toHaveBeenCalled();

    act(() => outsideButton.focus());
    expect(onRestoredOpportunityConsumed).toHaveBeenCalledWith("missed-rewards:merchant-cohort");
    outsideButton.remove();
  });
});
