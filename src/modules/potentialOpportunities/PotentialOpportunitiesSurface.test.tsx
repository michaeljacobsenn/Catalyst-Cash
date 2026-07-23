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
    detail: "3 matched card uses produced this modeled gap in the last 90 days. Review the exact Ledger rows.",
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

function render(element: React.ReactNode) {
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => {
    root?.render(element);
  });
}

describe("PotentialOpportunitiesSurface", () => {
  it("renders source-specific value semantics and wires privacy-safe CTA telemetry", () => {
    const onAction = vi.fn();
    const onRestoredOpportunityConsumed = vi.fn();
    render(
      <PotentialOpportunitiesSurface
        items={[rewardItem()]}
        tier="pro"
        hasRealizedProof={false}
        sourceTypes={["missed_rewards"]}
        sourceCountBucket="1"
        onAction={onAction}
        onRestoredOpportunityConsumed={onRestoredOpportunityConsumed}
      />
    );

    expect(container?.textContent).toContain("Potential Opportunities");
    expect(container?.textContent).toContain("Only timely, material signals from your data");
    expect(container?.textContent).toContain("Estimated gap $42/90d");
    expect(container?.textContent).not.toContain("Potential $42");
    expect(container?.querySelector("[role='list']")).toBeTruthy();
    expect(container?.querySelector("[role='listitem']")).toBeTruthy();
    const itemHeading = container?.querySelector<HTMLHeadingElement>("h3");
    expect(itemHeading?.textContent).toBe("Better Card Choice: Uber Eats");
    expect(itemHeading?.style.overflowWrap).toBe("anywhere");
    expect(itemHeading?.style.color).not.toBe("rgb(182, 126, 59)");
    expect(telemetry.viewed).toHaveBeenCalledWith({
      surface: "dashboard",
      sourceCountBucket: "1",
      sourceTypes: ["missed_rewards"],
      hasRealizedProof: false,
      tier: "pro",
    });

    const button = Array.from(container?.querySelectorAll("button") || []).find((candidate) =>
      candidate.textContent?.includes("Review Ledger rows")
    );
    expect(button?.style.minHeight).toBe("44px");
    expect(button?.getAttribute("aria-label")).toBe(
      "Review Ledger rows: Better Card Choice: Uber Eats"
    );
    act(() => {
      button?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });

    expect(onAction).toHaveBeenCalledWith(expect.objectContaining({ action: "review_best_card" }));
    expect(onRestoredOpportunityConsumed).toHaveBeenCalledWith("missed-rewards:merchant-cohort");
    expect(telemetry.tapped).toHaveBeenCalledWith({
      surface: "dashboard",
      sourceType: "missed_rewards",
      action: "review_best_card",
      tier: "pro",
    });
    expect(JSON.stringify(telemetry.tapped.mock.calls)).not.toContain("42");
    expect(JSON.stringify(telemetry.tapped.mock.calls)).not.toContain("Uber");
  });

  it("discloses a free-tier reward gate before navigation", () => {
    render(
      <PotentialOpportunitiesSurface
        items={[rewardItem({ restricted: true, actionLabel: "See Pro details" })]}
        tier="free"
        hasRealizedProof={false}
        sourceTypes={["missed_rewards"]}
        sourceCountBucket="1"
        onAction={vi.fn()}
      />
    );

    expect(container?.querySelector('[aria-label="Pro details"]')).toBeTruthy();
    expect(container?.textContent).toContain("See Pro details");
    expect(container?.textContent).not.toContain("Missed $42");
  });

  it("uses clear source-aware snooze labels and an exact-date Undo status", () => {
    const onDismiss = vi.fn();
    const onUndoSnooze = vi.fn();
    const snoozedItem = rewardItem({
      id: "welcome-bonus:bonus-1",
      sourceKey: "welcome-bonus:bonus-1",
      sourceType: "welcome_bonus",
      title: "Review the Travel Card Bonus Deadline",
      actionLabel: "Review this bonus",
      action: "review_bonus_plan",
      amountCents: 30000,
      amountLabel: "Estimated bonus value",
      expiresAt: "2026-08-02",
      snoozedUntil: "2026-07-28",
    });
    render(
      <PotentialOpportunitiesSurface
        items={[rewardItem()]}
        recentlySnoozedItem={snoozedItem}
        tier="pro"
        hasRealizedProof={false}
        sourceTypes={["missed_rewards"]}
        sourceCountBucket="1"
        onAction={vi.fn()}
        onDismiss={onDismiss}
        onUndoSnooze={onUndoSnooze}
      />
    );

    const snooze = container?.querySelector(
      'button[aria-label="Remind Me in 30 Days: Better Card Choice: Uber Eats"]'
    );
    expect(snooze?.textContent).toContain("Remind Me in 30 Days");
    expect((snooze as HTMLButtonElement | null)?.style.minHeight).toBe("44px");
    act(() => {
      snooze?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    expect(onDismiss).toHaveBeenCalledWith(expect.objectContaining({ id: "missed-rewards:evidence" }));
    expect(telemetry.tapped).toHaveBeenNthCalledWith(1, {
      surface: "dashboard",
      sourceType: "missed_rewards",
      action: "snooze",
      tier: "pro",
    });

    expect(container?.textContent).toContain("Snoozed until Jul 28, 2026.");
    expect(container?.textContent).not.toContain("snoozed opportunity");
    expect(container?.textContent).not.toContain("Delete forever");
    const undo = Array.from(container?.querySelectorAll("button") || []).find((candidate) =>
      candidate.textContent?.trim() === "Undo"
    );
    expect(undo?.style.minHeight).toBe("44px");
    expect(document.activeElement).toBe(undo);
    act(() => {
      undo?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    expect(onUndoSnooze).toHaveBeenCalledWith(snoozedItem);
    expect(telemetry.tapped).toHaveBeenNthCalledWith(2, {
      surface: "dashboard",
      sourceType: "welcome_bonus",
      action: "undo_snooze",
      tier: "pro",
    });
    expect(telemetry.tapped).toHaveBeenCalledTimes(2);
    expect(JSON.stringify(telemetry.tapped.mock.calls)).not.toContain("Uber");
    expect(JSON.stringify(telemetry.tapped.mock.calls)).not.toContain("Travel Card");
  });

  it("keeps all snoozed opportunities discoverable and restorable after Undo expires", () => {
    const onRestoreSnoozed = vi.fn().mockResolvedValue(true);
    const onRestoreAllSnoozed = vi.fn().mockResolvedValue(true);
    const first = rewardItem({ snoozedUntil: "2026-08-20T12:00:00.000Z" });
    const second = rewardItem({
      id: "renewal-savings:one",
      sourceKey: "renewal-savings:one",
      sourceType: "renewal_savings",
      title: "Review the iCloud+ Price Increase",
      action: "review_renewal_savings",
      actionLabel: "Review in Bills",
      snoozedUntil: "2026-08-21T12:00:00.000Z",
    });
    render(
      <PotentialOpportunitiesSurface
        items={[]}
        dismissedItems={[first, second]}
        tier="pro"
        hasRealizedProof={false}
        sourceTypes={[]}
        sourceCountBucket="0"
        onAction={vi.fn()}
        onRestoreSnoozed={onRestoreSnoozed}
        onRestoreAllSnoozed={onRestoreAllSnoozed}
      />
    );

    expect(container?.querySelector("[data-potential-opportunities='true']")).toBeTruthy();
    expect(container?.querySelector("[data-snoozed-opportunities-manager='true']")).toBeTruthy();
    expect(container?.textContent).toContain("Manage Snoozed Opportunities (2)");
    expect(container?.textContent).toContain("No active opportunities right now");
    const restore = Array.from(container?.querySelectorAll("button") || []).find((button) => button.textContent === "Restore");
    expect(restore?.getAttribute("aria-label")).toBe("Restore: Better Card Choice: Uber Eats");
    act(() => {
      restore?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    expect(onRestoreSnoozed).toHaveBeenCalledWith(first);
  });

  it("supports an exact-evidence Not Relevant disposition with focused Undo and a discoverable restore path", async () => {
    const onNotRelevant = vi.fn();
    const onUndoNotRelevant = vi.fn().mockResolvedValue(true);
    const onRestoreNotRelevant = vi.fn().mockResolvedValue(true);
    const item = rewardItem();
    render(
      <PotentialOpportunitiesSurface
        items={[item]}
        tier="pro"
        hasRealizedProof={false}
        sourceTypes={["missed_rewards"]}
        sourceCountBucket="1"
        onAction={vi.fn()}
        onNotRelevant={onNotRelevant}
      />
    );
    const dispositionButton = container?.querySelector<HTMLButtonElement>("[data-potential-opportunity-not-relevant='true']");
    expect(dispositionButton?.style.minHeight).toBe("44px");
    act(() => dispositionButton?.click());
    expect(onNotRelevant).toHaveBeenCalledWith(item);
    expect(telemetry.tapped).toHaveBeenCalledWith({
      surface: "dashboard",
      sourceType: "missed_rewards",
      action: "not_relevant",
      tier: "pro",
    });

    act(() => {
      root?.render(
        <PotentialOpportunitiesSurface
          items={[]}
          notRelevantItems={[item]}
          recentlyNotRelevantItem={item}
          tier="pro"
          hasRealizedProof={false}
          sourceTypes={[]}
          sourceCountBucket="0"
          onAction={vi.fn()}
          onRestoreNotRelevant={onRestoreNotRelevant}
          onUndoNotRelevant={onUndoNotRelevant}
        />
      );
    });
    const undo = Array.from(container?.querySelectorAll("button") || []).find((button) => button.textContent === "Undo");
    expect(document.activeElement).toBe(undo);
    await act(async () => {
      undo?.click();
      await Promise.resolve();
    });
    expect(onUndoNotRelevant).toHaveBeenCalledWith(item);
    expect(telemetry.tapped).toHaveBeenCalledWith({
      surface: "dashboard",
      sourceType: "missed_rewards",
      action: "undo_not_relevant",
      tier: "pro",
    });
    expect(container?.textContent).toContain("Manage Not Relevant Opportunities (1)");
    expect(container?.textContent).toContain(
      "No active opportunities right now. Not Relevant opportunities remain available below."
    );
    expect(container?.textContent).not.toContain("Snoozed opportunities remain available below.");
    const restore = Array.from(container?.querySelectorAll("button") || []).find((button) => button.textContent === "Restore");
    expect(restore?.getAttribute("aria-label")).toBe("Restore: Better Card Choice: Uber Eats");
    act(() => restore?.click());
    expect(onRestoreNotRelevant).toHaveBeenCalledWith(item);
  });

  it("moves focus to the panel heading when a focused Undo expires", () => {
    const snoozed = rewardItem({ snoozedUntil: "2026-08-20T12:00:00.000Z" });
    render(
      <PotentialOpportunitiesSurface
        items={[]}
        dismissedItems={[snoozed]}
        recentlySnoozedItem={snoozed}
        tier="pro"
        hasRealizedProof={false}
        sourceTypes={[]}
        sourceCountBucket="0"
        onAction={vi.fn()}
        onUndoSnooze={vi.fn()}
      />
    );
    expect(document.activeElement?.textContent).toBe("Undo");

    act(() => {
      root?.render(
        <PotentialOpportunitiesSurface
          items={[]}
          dismissedItems={[snoozed]}
          recentlySnoozedItem={null}
          tier="pro"
          hasRealizedProof={false}
          sourceTypes={[]}
          sourceCountBucket="0"
          onAction={vi.fn()}
          onUndoSnooze={vi.fn()}
        />
      );
    });

    expect(document.activeElement).toBe(container?.querySelector("#potential-opportunities-heading"));
  });

  it("renders a transient all-snoozed state without retaining Home clutter", () => {
    render(
      <PotentialOpportunitiesSurface
        items={[]}
        recentlySnoozedItem={rewardItem()}
        tier="pro"
        hasRealizedProof={false}
        sourceTypes={[]}
        sourceCountBucket="0"
        onAction={vi.fn()}
        onUndoSnooze={vi.fn()}
      />
    );

    expect(container?.querySelector("[data-potential-opportunities='true']")).toBeNull();
    expect(container?.querySelector("[data-potential-opportunity-undo='true']")).toBeTruthy();
    expect(container?.textContent).not.toContain("Better Card Choice: Uber Eats");
    expect(container?.textContent).not.toContain("View");
    expect(telemetry.viewed).not.toHaveBeenCalled();
  });

  it("keeps live items visible after a preference write error and exposes retry on initial failure", () => {
    const onRetryPreferences = vi.fn();
    render(
      <PotentialOpportunitiesSurface
        items={[rewardItem()]}
        preferenceError="That opportunity could not be snoozed. Please try again."
        tier="pro"
        hasRealizedProof={false}
        sourceTypes={["missed_rewards"]}
        sourceCountBucket="1"
        onAction={vi.fn()}
        onRetryPreferences={onRetryPreferences}
      />
    );

    expect(container?.textContent).toContain("Better Card Choice: Uber Eats");
    expect(container?.textContent).toContain("could not be snoozed");
    expect(Array.from(container?.querySelectorAll("button") || []).some((candidate) =>
      candidate.textContent?.trim() === "Retry"
    )).toBe(false);

    act(() => {
      root?.render(
        <PotentialOpportunitiesSurface
          items={[]}
          unavailable
          tier="pro"
          hasRealizedProof={false}
          sourceTypes={[]}
          sourceCountBucket="0"
          onAction={vi.fn()}
          onRetryPreferences={onRetryPreferences}
        />
      );
    });
    expect(container?.textContent).toContain("Opportunities are unavailable");
    expect(container?.querySelector("[data-potential-opportunities='true']")).toBeNull();
    const retry = Array.from(container?.querySelectorAll("button") || []).find((candidate) =>
      candidate.textContent?.trim() === "Retry"
    );
    act(() => {
      retry?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    expect(onRetryPreferences).toHaveBeenCalledTimes(1);
  });

  it("requires explicit confirmation before resetting unreadable opportunity preferences", () => {
    const onResetPreferences = vi.fn();
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
    render(
      <PotentialOpportunitiesSurface
        items={[]}
        unavailable
        tier="pro"
        hasRealizedProof={false}
        sourceTypes={[]}
        sourceCountBucket="0"
        onAction={vi.fn()}
        onResetPreferences={onResetPreferences}
      />
    );

    const reset = Array.from(container?.querySelectorAll("button") || []).find((candidate) =>
      candidate.textContent?.trim() === "Reset Opportunity Preferences"
    );
    expect(reset).toBeTruthy();
    act(() => {
      reset?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    expect(confirm).toHaveBeenCalledTimes(1);
    expect(onResetPreferences).not.toHaveBeenCalled();

    confirm.mockReturnValue(true);
    act(() => {
      reset?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    expect(onResetPreferences).toHaveBeenCalledTimes(1);
    expect(confirm.mock.calls.at(-1)?.[0]).toContain("financial data will not be changed");
    confirm.mockRestore();
  });

  it("keeps last-good items visible and retries a failed source refresh", () => {
    const onRetrySources = vi.fn();
    render(
      <PotentialOpportunitiesSurface
        items={[rewardItem()]}
        sourceError="Some opportunity sources could not be refreshed."
        tier="pro"
        hasRealizedProof={false}
        sourceTypes={["missed_rewards"]}
        sourceCountBucket="1"
        onAction={vi.fn()}
        onRetrySources={onRetrySources}
      />
    );

    expect(container?.textContent).toContain("Better Card Choice: Uber Eats");
    expect(container?.textContent).toContain("could not be refreshed");
    const retry = Array.from(container?.querySelectorAll("button") || []).find((candidate) =>
      candidate.textContent?.trim() === "Retry sources"
    );
    act(() => {
      retry?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    expect(onRetrySources).toHaveBeenCalledTimes(1);
  });

});
