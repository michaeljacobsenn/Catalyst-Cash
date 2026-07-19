/* @vitest-environment jsdom */

import React from "react";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { StatusPanel } from "./StatusPanel";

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
});

function render(element: React.ReactNode) {
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => {
    root?.render(element);
  });
}

describe("StatusPanel", () => {
  it("renders status, signal stack, and action row", () => {
    const onAction = vi.fn();
    render(
      <StatusPanel
        status="$247/mo across 8 subscriptions"
        signals={[{ severity: "warning", title: "Netflix price increased", description: "$15 -> $19 monthly" }]}
        actions={[{ label: "Add subscription", variant: "primary", onClick: onAction }]}
      />
    );

    expect(container?.textContent).toContain("$247/mo across 8 subscriptions");
    expect(container?.textContent).toContain("Netflix price increased");

    const button = container?.querySelector("button");
    act(() => {
      button?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    expect(onAction).toHaveBeenCalledTimes(1);
  });

  it("renders dashboard summary treatment with metric, pills, progress, stats, and next due", () => {
    Object.defineProperty(window, "innerWidth", { configurable: true, value: 768 });
    render(
      <StatusPanel
        summary={{
          label: "Recurring spend",
          primaryMetric: "$247/mo",
          supportingText: "across 8 subscriptions · 7% of income",
          pills: [{ label: "8 active", variant: "success" }],
          progressPct: 42,
          progressLabel: "7% of income",
          stats: [
            { label: "Weekly", value: "$57.04", descriptor: "per week", tone: "primary" },
            { label: "Annual", value: "$2,964.00", descriptor: "per year", tone: "neutral" },
            { label: "Average", value: "$30.88", descriptor: "per month", tone: "success" },
          ],
          nextDue: { merchantName: "Netflix", date: "06-14-2026", amount: "$19.00", onClick: vi.fn() },
        }}
      />
    );

    expect(container?.textContent).toContain("Recurring spend");
    expect(container?.textContent).toContain("$247/mo");
    expect(container?.textContent).toContain("8 active");
    expect(container?.textContent).toContain("Weekly");
    expect(container?.textContent).toContain("Next due");
    expect(container?.querySelector("[data-progress-pct='42']")).toBeTruthy();
    const grid = container?.querySelector("[data-status-stat-grid='three-column']") as HTMLElement | null;
    expect(grid?.style.gridTemplateColumns).toBe("repeat(3, minmax(0, 1fr))");
    const nextDue = container?.querySelector("[data-next-due-card='true']") as HTMLElement | null;
    expect(nextDue?.style.padding).toBe("6px 12px");
  });

  it("renders summary follow-up content after stats and before next due", () => {
    render(
      <StatusPanel
        summary={{
          primaryMetric: "$247/mo",
          stats: [{ label: "Weekly", value: "$57.04" }],
          nextDue: { merchantName: "Netflix", date: "06-14-2026", amount: "$19.00" },
        }}
        summaryAfterStats={<div data-summary-follow-up="true">Upgrade context</div>}
      />
    );

    const text = container?.textContent || "";
    expect(text.indexOf("Weekly")).toBeLessThan(text.indexOf("Upgrade context"));
    expect(text.indexOf("Upgrade context")).toBeLessThan(text.indexOf("Next due"));
  });

  it("uses a one-column stat stack on narrow mobile", () => {
    Object.defineProperty(window, "innerWidth", { configurable: true, value: 375 });
    render(
      <StatusPanel
        summary={{
          label: "Recurring spend",
          primaryMetric: "$247/mo",
          stats: [
            { label: "Weekly", value: "$57.04" },
            { label: "Annual", value: "$2,964.00" },
            { label: "Average", value: "$30.88" },
          ],
        }}
      />
    );

    const grid = container?.querySelector("[data-status-stat-grid='mobile-stack']") as HTMLElement | null;
    expect(grid?.style.gridTemplateColumns).toBe("1fr");
  });

  it("supports a compact two-column stat grid for flat mobile bill headers", () => {
    Object.defineProperty(window, "innerWidth", { configurable: true, value: 390 });
    render(
      <StatusPanel
        presentation="flat"
        summary={{
          label: "Recurring spend",
          primaryMetric: "$9,876,543.21/mo",
          compactStats: true,
          stats: [
            { label: "Weekly", value: "$2,281,029.61", descriptor: "/wk", tone: "primary" },
            { label: "Annual", value: "$118,518,518.52", descriptor: "/yr", tone: "neutral" },
          ],
        }}
      />
    );

    const grid = container?.querySelector("[data-status-stat-grid='compact-2-column']") as HTMLElement | null;
    const cells = Array.from(container?.querySelectorAll("[data-status-flat-compact-stat-cell='true']") || []) as HTMLElement[];
    expect(grid?.style.gridTemplateColumns).toBe("repeat(2, minmax(0, 1fr))");
    expect(cells.length).toBe(2);
    expect(cells.every((cell) => cell.style.justifyItems === "center")).toBe(true);
    expect(cells.every((cell) => cell.style.textAlign === "center")).toBe(true);
    expect(grid?.textContent).toContain("$118,518,518.52");
    expect(grid?.textContent).not.toContain("Monthly");
    expect(grid?.textContent).not.toContain("/mo");
    expect(grid?.textContent).toContain("/yr");
  });

  it("supports a flat dashboard summary presentation without changing the default elevated treatment", () => {
    Object.defineProperty(window, "innerWidth", { configurable: true, value: 768 });
    render(
      <StatusPanel
        presentation="flat"
        summary={{
          label: "Recurring spend",
          primaryMetric: "$247/mo",
          stats: [
            { label: "Weekly", value: "$57.04", descriptor: "per week", tone: "primary" },
            { label: "Annual", value: "$2,964.00", descriptor: "per year", tone: "neutral" },
            { label: "Average", value: "$30.88", descriptor: "per month", tone: "success" },
          ],
          nextDue: { merchantName: "Netflix", date: "06-14-2026", amount: "$19.00", onClick: vi.fn() },
        }}
      />
    );

    const panel = container?.querySelector("section") as HTMLElement | null;
    expect(panel?.style.background).toBe("transparent");
    expect(panel?.style.boxShadow).toBe("none");
    expect(container?.querySelectorAll("[data-status-flat-stat-cell='true']").length).toBe(3);
    const nextDue = container?.querySelector("[data-next-due-card='true']") as HTMLElement | null;
    expect(nextDue?.style.background).toBe("transparent");
    expect(nextDue?.style.borderLeft).toContain("solid");
  });

  it("renders multiple SignalCards in order", () => {
    render(
      <StatusPanel
        status="Signals"
        signals={[
          { severity: "warning", title: "Netflix price increased" },
          { severity: "critical", title: "Unused subscription" },
          { severity: "info", title: "Trial converted" },
        ]}
      />
    );

    expect(Array.from(container?.querySelectorAll("[data-severity]") || []).map((node) => node.textContent)).toEqual([
      "Netflix price increased",
      "Unused subscription",
      "Trial converted",
    ]);
  });

  it("uses an equal compact grid instead of a horizontal rail when requested", () => {
    render(
      <StatusPanel
        status="Signals"
        signalLayout="compact-grid"
        signals={[
          { severity: "warning", title: "Price increased", description: "One line" },
          { severity: "critical", title: "Trial converted", description: "A longer detail that still shares the row height" },
        ]}
      />
    );

    const layout = container?.querySelector("[data-signal-layout='compact-grid']") as HTMLElement | null;
    expect(layout).toBeTruthy();
    expect(layout?.style.display).toBe("grid");
    expect(layout?.style.overflowX).toBe("");
    expect(container?.querySelectorAll("[data-compact='true']").length).toBe(2);
  });

  it("renders one, two, and three actions", () => {
    for (const count of [1, 2, 3]) {
      render(
        <StatusPanel
          status={`${count} actions`}
          actions={Array.from({ length: count }, (_, index) => ({ label: `Action ${index + 1}`, onClick: vi.fn() }))}
        />
      );
      expect(container?.querySelectorAll("button").length).toBe(count);
      act(() => {
        root?.unmount();
      });
      root = null;
      container?.remove();
      container = null;
      document.body.innerHTML = "";
    }
  });

  it("renders icon-only actions with accessible labels and hidden text", () => {
    const onRefresh = vi.fn();
    render(
      <StatusPanel
        status="Bills"
        actions={[{
          key: "refresh",
          label: "Refresh detected",
          iconOnly: true,
          ariaLabel: "Refresh detected bills",
          icon: <span aria-hidden="true">R</span>,
          onClick: onRefresh,
        }]}
      />
    );

    const button = container?.querySelector('button[aria-label="Refresh detected bills"]');
    expect(button).toBeTruthy();
    expect(container?.textContent).not.toContain("Refresh detected");
    act(() => {
      button?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    expect(onRefresh).toHaveBeenCalledTimes(1);
  });

  it("omits the signal stack when empty", () => {
    render(<StatusPanel status="No urgent subscription signals" signals={[]} actions={[{ label: "Review", onClick: vi.fn() }]} />);

    expect(container?.querySelector("[data-severity]")).toBeNull();
    expect(container?.textContent).toContain("No urgent subscription signals");
  });

  it("renders without an action row", () => {
    render(<StatusPanel status="All renewals accounted for" signals={[{ severity: "success", title: "No price hikes" }]} actions={[]} />);

    expect(container?.querySelectorAll("button").length).toBe(0);
    expect(container?.textContent).toContain("No price hikes");
  });

  it("allows long status lines to wrap instead of truncating", () => {
    render(<StatusPanel status="A very long status line that should stay on one line in constrained layouts" />);

    const status = container?.querySelector("section > div") as HTMLElement | null;
    expect(status?.style.whiteSpace).toBe("normal");
    expect(status?.style.overflowWrap).toBe("anywhere");
    expect(status?.getAttribute("title")).toContain("A very long status line");
  });

  it("renders fallback when status is empty", () => {
    render(<StatusPanel fallbackStatus="No metric available" />);

    expect(container?.textContent).toContain("No metric available");
  });

  it("renders a horizontal signal rail on narrow screens when more than two signals are present", () => {
    Object.defineProperty(window, "innerWidth", { configurable: true, value: 375 });
    render(
      <StatusPanel
        status="Signals"
        signals={[
          { severity: "critical", title: "Trial converted" },
          { severity: "warning", title: "Netflix price increased" },
          { severity: "info", title: "Possible unused subscription" },
        ]}
      />
    );

    const rail = container?.querySelector("[data-signal-layout='rail']") as HTMLElement | null;
    expect(rail).toBeTruthy();
    expect(rail?.style.display).toBe("flex");
    expect(rail?.style.overflowX).toBe("auto");
  });
});
