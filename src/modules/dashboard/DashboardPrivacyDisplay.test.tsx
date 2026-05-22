/* @vitest-environment jsdom */

import React from "react";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import DailyBriefCard from "./DailyBriefCard.js";
import SafetySnapshotCard from "./SafetySnapshotCard.js";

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

describe("dashboard privacy display", () => {
  it("masks dashboard amounts without replacing narrative, labels, or structure", () => {
    (window as Window & { __privacyMode?: boolean }).__privacyMode = true;
    const askAI = vi.fn();

    render(
      <div>
        <DailyBriefCard
          visible
          dailyBrief={{
            action: "Pending charges are already counted in this payday plan.",
            safeToSpend: 2046,
            protectedNeed: 1354,
            runwayWeeks: 4.2,
            todayRoom: 292,
            paycheckSpend: 2046,
            dailyAverageSpend: 292,
            daysToPayday: 7,
            level: "safe",
            nextBill: { name: "Internet", amount: 68, daysUntilDue: 26 },
            spendPace: { percent: 0, label: "On track", level: "safe" },
            quickPrompts: ["Can I spend this?"],
          }}
          safetyColor="#23b26d"
          isSmallPhone={false}
          isCompactWidth
          privacyMode
          onAskAI={askAI}
        />
        <SafetySnapshotCard
          visible
          safetyColor="#23b26d"
          safetyLabel="SAFE"
          safetyIcon={<span>shield</span>}
          headline="You are inside the paycheck plan."
          summary="Bills and pending charges are covered by current cash."
          safeToSpend={2046}
          protectedNeed={1354}
          runwayWeeks={4.2}
          pendingCharges={100}
          upcomingBills30d={68}
          primaryRiskLabel="No major near-term issue detected"
          grade="A"
          score={92}
          scoreColor="#23b26d"
          isSmallPhone={false}
          isCompactWidth={false}
          privacyMode
        />
      </div>
    );

    const text = container?.textContent || "";
    expect(text).toContain("PAYCHECK PLAN");
    expect(text).toContain("You have about $•••••• until payday.");
    expect(text).toContain("Internet");
    expect(text).toContain("26d away");
    expect(text).toContain("SPEND PACE");
    expect(text).toContain("Cash Check");
    expect(text).toContain("Available after bills");
    expect(text).toContain("Kept safe for bills and floor");
    expect(text).toContain("No major near-term issue detected");
    expect(text).toContain("A · 92/100");
    expect(container?.querySelector("button")?.textContent).not.toBe("Ask AI with this result");
    const askButton = Array.from(container?.querySelectorAll("button") || []).find((button) => button.textContent?.includes("Ask AI with this result"));
    expect(askButton).toBeUndefined();
    expect(text).not.toContain("Summary hidden");
    expect(text).not.toContain("Privacy Mode is hiding");
    expect(text).not.toContain("Hidden in Privacy Mode");
    expect(text).not.toContain("$2,046");
    expect(text).not.toContain("$1,354");
    expect(text).not.toContain("$68");
  });
});
