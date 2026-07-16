// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it } from "vitest";

import {
  MoneySnapshotTrendChart,
} from "./DashboardTab.js";
import {
  buildDemoJourneyTrend,
  buildMoneySnapshotTrend,
  getAdaptiveScoreScale,
  isRealMoneyJourneyAudit,
  type MoneySnapshotTrendPoint,
} from "../dashboard/moneySnapshotTrend.js";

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
  it("uses an honest adaptive scale so meaningful small changes remain visible", () => {
    const scale = getAdaptiveScoreScale([59, 60, 63, 68]);
    expect(scale.max - scale.min).toBeGreaterThanOrEqual(12);
    expect(scale.max - scale.min).toBeLessThan(20);
    expect(scale.min).toBeLessThanOrEqual(59);
    expect(scale.max).toBeGreaterThanOrEqual(68);
  });

  it("keeps a three-milestone fallback when cumulative demo history is unavailable", () => {
    const points = buildDemoJourneyTrend("steady_builder", 84);
    expect(points).toHaveLength(3);
    expect(points.map((point) => point.label)).toEqual(["A1", "A2", "A3"]);
    expect(points.at(-1)).toEqual(expect.objectContaining({ score: 84, isCurrent: true, isFuture: false }));
  });

  it("retains the latest 20 audits in chronological order, including multiple runs per day", () => {
    const baseTime = Date.parse("2026-07-15T08:00:00.000Z");
    const points = buildMoneySnapshotTrend(Array.from({ length: 24 }, (_, index) => ({
      date: "2026-07-15",
      ts: new Date(baseTime + index * 60 * 60 * 1000).toISOString(),
      freedomScore: 50 + index,
      form: {
        ally: String(1000 + index * 100),
        debts: [{ balance: String(5000 - index * 100) }],
      },
      parsed: { netWorth: 10000 + index * 500 },
    })));

    expect(points).toHaveLength(20);
    expect(points[0]).toEqual(expect.objectContaining({ label: "A5", score: 54 }));
    expect(points.at(-1)).toEqual(expect.objectContaining({ label: "A24", score: 73 }));
    expect(points.every((point, index) => index === 0 || point.time > (points[index - 1]?.time || 0))).toBe(true);
  });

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
    expect(node.querySelector("svg")?.getAttribute("data-score-scale")).not.toBe("0.0-100.0");
    expect(node.textContent).toContain("Start 42 · Now 55 · +13 total");
    expect(node.textContent).toContain("Freedom Score History");
    expect(node.textContent).not.toContain("unlock your trend");
  });

  it("plots all 20 retained audits while sampling labels and supports keyboard inspection", () => {
    const node = renderJourney(Array.from({ length: 20 }, (_, index) => makePoint(48 + index, index)));
    const chart = node.querySelector<SVGSVGElement>('[role="slider"]');

    expect(node.querySelectorAll("[data-audit-point]")).toHaveLength(20);
    expect(node.querySelectorAll("svg text").length).toBeLessThan(10);
    expect(chart?.getAttribute("aria-valuenow")).toBe("20");
    expect(node.textContent).toContain("Last 20 of 20 Audits");
    expect(node.textContent).toContain("Audit 20 of 20");

    act(() => {
      chart?.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowLeft", bubbles: true }));
    });

    expect(chart?.getAttribute("aria-valuenow")).toBe("19");
    expect(node.textContent).toContain("Audit 19 of 20");
  });
});
