import { describe, expect, it } from "vitest";
import {
  appendNetWorthSnapshot,
  buildNetWorthSnapshot,
  shouldCaptureNetWorthSnapshot,
  type NetWorthSnapshot,
} from "./networthSnapshots.js";

describe("net worth snapshots", () => {
  it("builds a deterministic audit snapshot from audit anchors", () => {
    const snapshot = buildNetWorthSnapshot({
      ts: "2026-06-15T10:00:00.000Z",
      date: "2026-06-15",
      parsedNetWorth: "$42,500.25",
      checking: "1200",
      vault: 800,
      investments: "50000",
      debts: "9500",
    });

    expect(snapshot).toEqual({
      ts: "2026-06-15T10:00:00.000Z",
      date: "2026-06-15",
      netWorth: 42500.25,
      assets: 52000,
      debts: 9500,
      cash: 2000,
      investments: 50000,
      loyaltyPointsEstimate: 0,
      source: "audit",
    });
  });

  it("adds an explicitly enabled loyalty estimate to assets and net worth as a separate line", () => {
    const snapshot = buildNetWorthSnapshot({
      ts: "2026-06-15T10:00:00.000Z",
      date: "2026-06-15",
      parsedNetWorth: 10000,
      checking: 2000,
      investments: 8000,
      loyaltyPointsEstimate: 275.5,
    });

    expect(snapshot).toMatchObject({
      netWorth: 10275.5,
      assets: 10275.5,
      loyaltyPointsEstimate: 275.5,
    });
  });

  it("falls back to assets minus debts when parsed net worth is absent", () => {
    const snapshot = buildNetWorthSnapshot({
      ts: "2026-06-15T10:00:00.000Z",
      date: "2026-06-15",
      checking: 1250,
      vault: 750,
      investments: 9000,
      debts: 3000,
    });

    expect(snapshot.assets).toBe(11000);
    expect(snapshot.netWorth).toBe(8000);
  });

  it("dedupes unchanged same-day snapshots and caps history", () => {
    const first: NetWorthSnapshot = {
      ts: "2026-06-14T10:00:00.000Z",
      date: "2026-06-14",
      netWorth: 10000,
      assets: 12000,
      debts: 2000,
      cash: 2000,
      investments: 10000,
      loyaltyPointsEstimate: 0,
      source: "audit",
    };
    const duplicate: NetWorthSnapshot = { ...first, ts: "2026-06-14T20:00:00.000Z" };
    const changed: NetWorthSnapshot = { ...first, ts: "2026-06-14T21:00:00.000Z", netWorth: 10100 };
    const next: NetWorthSnapshot = { ...first, ts: "2026-06-15T10:00:00.000Z", date: "2026-06-15", netWorth: 10400 };

    expect(appendNetWorthSnapshot([first], duplicate, { maxPoints: 3 })).toEqual([first]);
    expect(appendNetWorthSnapshot([first], changed, { maxPoints: 3 })).toEqual([first, changed]);
    expect(appendNetWorthSnapshot([first, changed], next, { maxPoints: 2 })).toEqual([changed, next]);
  });

  it("does not capture test audits", () => {
    expect(shouldCaptureNetWorthSnapshot(true)).toBe(false);
    expect(shouldCaptureNetWorthSnapshot(false)).toBe(true);
  });
});
