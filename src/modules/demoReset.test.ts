import { describe, expect, it } from "vitest";

import {
  buildPreDemoFinancialConfigRestoreAction,
  hasDemoRecords,
  isDemoFinancialConfig,
  setDemoPersistenceGuardActive,
  shouldBlockDemoDbSet,
  stripDemoRecords,
  withDemoPersistenceBypass,
} from "./demoReset.js";

describe("buildPreDemoFinancialConfigRestoreAction", () => {
  it("uses a REPLACE action so Reset clears all live demo-only financial config state", () => {
    const action = buildPreDemoFinancialConfigRestoreAction({
      isDemoConfig: true,
      _demoStage: "wealth_builder",
      _demoPlanBaseline: { capturedAt: "2026-07-06T00:00:00.000Z", items: [] },
      _preDemoSnapshot: {
        preferredName: "",
        paycheckStandard: 0,
        isDemoConfig: true,
        _demoStage: "debt_reset",
        _demoPlanBaseline: { capturedAt: "stale", items: [] },
        _preDemoSnapshot: { stale: true },
        _preDemoPortfolioSnapshot: { cards: [] },
      },
      _preDemoPortfolioSnapshot: { cards: [{ id: "demo-card" }] },
      demoOnlyFutureKey: "should not survive replacement",
    });

    expect(action?.type).toBe("REPLACE");
    expect(action?.payload).toMatchObject({ preferredName: "", paycheckStandard: 0 });
    expect(action?.payload).not.toHaveProperty("isDemoConfig");
    expect(action?.payload).not.toHaveProperty("_demoStage");
    expect(action?.payload).not.toHaveProperty("_demoPlanBaseline");
    expect(action?.payload).not.toHaveProperty("_preDemoSnapshot");
    expect(action?.payload).not.toHaveProperty("_preDemoPortfolioSnapshot");
    expect(action?.payload).not.toHaveProperty("demoOnlyFutureKey");
  });

  it("does not change real financial config when demo mode is not active", () => {
    expect(
      buildPreDemoFinancialConfigRestoreAction({
        preferredName: "Maya",
        isDemoConfig: false,
      }),
    ).toBeNull();
  });

  it("identifies and removes demo records by id prefix", () => {
    const records = [{ id: "demo-card-1" }, { id: "live-card-1" }, { id: "demo-ren-1" }];

    expect(isDemoFinancialConfig({ isDemoConfig: true })).toBe(true);
    expect(hasDemoRecords(records)).toBe(true);
    expect(stripDemoRecords(records)).toEqual([{ id: "live-card-1" }]);
  });

  it("blocks demo-shaped writes to source-of-truth storage keys", () => {
    expect(shouldBlockDemoDbSet("financial-config", { isDemoConfig: true })).toBe(true);
    expect(shouldBlockDemoDbSet("current-audit", { isTest: true })).toBe(true);
    expect(shouldBlockDemoDbSet("audit-history", [{ isDemoHistory: true }])).toBe(true);
    expect(shouldBlockDemoDbSet("card-portfolio", [{ id: "demo-card-1" }])).toBe(true);
    expect(shouldBlockDemoDbSet("bank-accounts", [{ id: "bank-1" }])).toBe(false);
  });

  it("locks all protected source-of-truth writes during an active demo session", async () => {
    setDemoPersistenceGuardActive(true);
    try {
      expect(shouldBlockDemoDbSet("financial-config", { preferredName: "Real" })).toBe(true);
      expect(shouldBlockDemoDbSet("unlocked-badges", { first_audit: Date.now() })).toBe(true);
      expect(shouldBlockDemoDbSet("weekly-challenge", { id: "demo" })).toBe(true);
      expect(shouldBlockDemoDbSet("cw-card-incentives", [{ id: "demo-incentive" }])).toBe(true);
      expect(shouldBlockDemoDbSet("loyalty-programs", [{ id: "demo-loyalty" }])).toBe(true);
      expect(shouldBlockDemoDbSet("ai-consent-accepted", true)).toBe(false);
      await withDemoPersistenceBypass(async () => {
        expect(shouldBlockDemoDbSet("financial-config", { preferredName: "Real" })).toBe(false);
      });
    } finally {
      setDemoPersistenceGuardActive(false);
    }
  });
});
