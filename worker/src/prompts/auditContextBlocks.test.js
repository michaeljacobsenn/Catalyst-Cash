import { describe, expect, it } from "vitest";

import { buildDecisionSnapshotBlock, buildDeterministicScenarioBlock } from "./auditContextBlocks.js";

describe("audit decision context blocks", () => {
  it("formats canonical snapshot refs with correct currency and percent placement", () => {
    const block = buildDecisionSnapshotBlock({
      schema: "DecisionSnapshot.v1",
      asOf: "2026-07-25T12:00:00.000Z",
      currencyCode: "USD",
      provenanceComplete: true,
      values: [
        { key: "cash.checking", value: 4000, unit: "USD", source: "plaid", observedAt: "2026-07-25", confidence: "high", stale: false },
        { key: "credit.overallUtilization", value: 12.5, unit: "percent", source: "derived", observedAt: "2026-07-25", confidence: "high", stale: false },
      ],
      staleKeys: [],
      conflicts: [],
    }, "$");

    expect(block).toContain("[snapshot:cash.checking] $4000");
    expect(block).toContain("[snapshot:credit.overallUtilization] 12.5%");
    expect(block).not.toContain("4000 $");
  });

  it("labels checkpoint math and headroom conservatively and never invents a promo rate", () => {
    const block = buildDeterministicScenarioBlock({
      version: 2,
      confidence: "medium",
      missing: ["monthly spending or recurring outflow"],
      cashCheckpoints: [{
        days: 30,
        projectedAboveFloor: 1000,
        incomeDown25AboveFloor: null,
        incomeDown50AboveFloor: null,
      }],
      estimatedFloorBreachDays: { base: null, incomeDown25: 42, incomeDown50: 20 },
      liquidityGuardrail: { currentAboveFloorPosition: 1500, dueWithin14Days: null, spendCapacity: false },
      promoCliffs: [{
        cardId: "promo-card",
        cardName: "Promo Card",
        promoApr: null,
        expiresAt: "2026-09-25",
        daysRemaining: 62,
        monthlyPayoffNeeded: null,
        status: "near",
      }],
      debtPayoff: [],
      contributionRooms: [{
        account: "ira_shared_limit",
        label: "IRA shared-limit headroom before eligibility adjustments",
        remainingRoom: 6000,
        confirmationRequired: true,
      }],
    }, "$");

    expect(block).toContain("[scenario:cashCheckpoints.30d]");
    expect(block).toContain("monthly-average model");
    expect(block).toContain("above-floor position $1500.00; NOT purchase capacity");
    expect(block).toContain("Promo Card: rate unknown until 2026-09-25");
    expect(block).toContain("[scenario:contributionRooms.ira_shared_limit]");
    expect(block).toContain("| confirm");
    expect(block).not.toContain("Promo Card: 0%");
  });
});
