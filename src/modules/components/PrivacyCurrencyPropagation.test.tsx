/* @vitest-environment jsdom */

import React from "react";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import FinancialRow from "./FinancialRow.js";
import { HeroMetric } from "./HeroMetric.js";
import { SignalCard } from "./SignalCard.js";
import { StatCard } from "./StatCard.js";
import { StatusPanel } from "./StatusPanel.js";
import { SubscriptionRow } from "./SubscriptionRow.js";

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
let container: HTMLDivElement | null = null;

afterEach(() => {
  if (root) act(() => root?.unmount());
  root = null;
  container?.remove();
  container = null;
  document.body.innerHTML = "";
  (window as Window & { __privacyMode?: boolean }).__privacyMode = false;
});

function render(element: React.ReactNode) {
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => root?.render(element));
}

function Fixture() {
  return (
    <div>
      <HeroMetric label="Recurring spend" value="$247/mo" support="$2,964 annualized" />
      <StatCard label="Weekly" value="$57.04" descriptor="$2,964.00 per year" />
      <StatusPanel
        status="$247/mo across 8 subscriptions"
        summary={{
          label: "Recurring spend",
          primaryMetric: "$247/mo",
          supportingText: "$2,964 annualized",
          stats: [{ label: "Average", value: "$30.88", descriptor: "per month" }],
          nextDue: { merchantName: "Netflix", date: "06-14-2026", amount: "$19.00" },
        }}
        signals={[{ severity: "warning", title: "$15 missed rewards", description: "$10.00 -> $15.00 monthly" }]}
      />
      <FinancialRow visual={<span />} title="Checking" value="$2,103.91" />
      <SubscriptionRow merchantName="Spotify" amount={5.99} cadence="monthly" nextRenewalDate="June 1, 2026" onEdit={vi.fn()} />
      <SignalCard title="$45.00 finding" description="Was $20.00, now $45.00" />
    </div>
  );
}

describe("privacy currency propagation", () => {
  it("masks every shared amount-rendering primitive from the global privacy source", () => {
    (window as Window & { __privacyMode?: boolean }).__privacyMode = true;
    render(<Fixture />);

    const text = container?.textContent || "";
    expect(text).toContain("$••••••/mo");
    expect((text.match(/\$••••••/g) || []).length).toBeGreaterThanOrEqual(9);
    for (const visibleAmount of ["$247", "$57.04", "$30.88", "$19.00", "$2,103.91", "$5.99", "$45.00"]) {
      expect(text).not.toContain(visibleAmount);
    }
  });

  it("shows every shared amount-rendering primitive when privacy is revealed", () => {
    (window as Window & { __privacyMode?: boolean }).__privacyMode = false;
    render(<Fixture />);

    const text = container?.textContent || "";
    for (const visibleAmount of ["$247/mo", "$57.04", "$30.88", "$19.00", "$2,103.91", "$5.99", "$45.00"]) {
      expect(text).toContain(visibleAmount);
    }
    expect(text).not.toContain("$••••••");
  });
});
