// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it } from "vitest";

import {
  isRealMoneyJourneyAudit,
  MoneySnapshotTrendChart,
  type MoneySnapshotTrendPoint,
} from "./DashboardTab.js";

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement | null = null;
let root: Root | null = null;

afterEach(() => {
  if (root) {
    act(() => root?.unmount());
  }
  container?.remove();
  root = null;
  container = null;
});

function makePoint(score: number, index: number, overrides: Partial<MoneySnapshotTrendPoint> = {}): MoneySnapshotTrendPoint {
  return {
    time: index,
    capital: 10000 + index * 1000,
    debt: 3000 - index * 200,
    reserves: 2000 + index * 250,
    investments: 5000 + index * 500,
    score,
    label: `M${index + 1}`,
    ...overrides,
  };
}

function renderJourney(points: MoneySnapshotTrendPoint[]) {
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => {
    root?.render(<MoneySnapshotTrendChart points={points} journeyColor="#4ade80" privacyMode={false} />);
  });
  return container;
}

describe("MoneySnapshotTrendChart", () => {
  it("counts only genuine audits toward the chart threshold", () => {
    expect(isRealMoneyJourneyAudit({ isTest: false })).toBe(true);
    expect(isRealMoneyJourneyAudit({ isTest: true })).toBe(false);
    expect(isRealMoneyJourneyAudit({ isTest: false, isDemoHistory: true })).toBe(false);
    expect(isRealMoneyJourneyAudit({ isTest: false, demoScenarioId: "sample" })).toBe(false);
  });

  it("does not let future projections unlock the chart after one observed audit", () => {
    const node = renderJourney([
      makePoint(42, 0, { isCurrent: true }),
      makePoint(47, 1, { isFuture: true }),
      makePoint(52, 2, { isFuture: true }),
    ]);

    expect(node.querySelector('[data-money-journey-state="building"]')).not.toBeNull();
    expect(node.querySelector("svg")).toBeNull();
    expect(node.textContent).toContain("Your first audit set the baseline");
    expect(node.textContent).toContain("Complete 2 more audits to unlock your trend");
  });

  it("shows a compact score comparison after two observed audits", () => {
    const node = renderJourney([
      makePoint(42, 0),
      makePoint(48, 1, { isCurrent: true }),
      makePoint(53, 2, { isFuture: true }),
    ]);

    expect(node.querySelector("svg")).toBeNull();
    expect(node.textContent).toContain("Since last audit +6 points");
    expect(node.textContent).toContain("Complete 1 more audit to unlock your trend");
  });

  it("reveals the chart after three observed audits", () => {
    const node = renderJourney([
      makePoint(42, 0),
      makePoint(48, 1),
      makePoint(55, 2, { isCurrent: true }),
      makePoint(60, 3, { isFuture: true }),
    ]);

    expect(node.querySelector('[data-money-journey-state="ready"]')).not.toBeNull();
    expect(node.querySelector("svg")).not.toBeNull();
    expect(node.textContent).not.toContain("unlock your trend");
  });
});
