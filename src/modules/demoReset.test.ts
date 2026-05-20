import { describe, expect, it } from "vitest";

import { buildPreDemoFinancialConfigRestoreAction } from "./demoReset.js";

describe("buildPreDemoFinancialConfigRestoreAction", () => {
  it("uses a REPLACE action so Reset clears all live demo-only financial config state", () => {
    const action = buildPreDemoFinancialConfigRestoreAction({
      isDemoConfig: true,
      _demoStage: "wealth_builder",
      _preDemoSnapshot: {
        preferredName: "",
        paycheckStandard: 0,
        isDemoConfig: true,
        _demoStage: "debt_reset",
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
});
