import { describe, expect, it } from "vitest";

import { parseAudit, validateParsedAuditConsistency } from "./auditParsing.js";

function buildAuditRaw(evidenceRefs = ["snapshot:cash.checking"]) {
  return JSON.stringify({
    headerCard: { status: "GREEN", details: ["Test"] },
    healthScore: { score: 85, grade: "B", trend: "flat", summary: "Stable" },
    financialStage: "foundation",
    compactState: {
      asOf: "2026-07-25T12:00:00.000Z",
      stage: "foundation",
      income: { stability: "stable", monthlySurplus: 500, trailing3moAvg: 500 },
      floor: { current: 1500, starterTarget: 1000, fullTarget: 6000, status: "starter_met" },
      debt: { totalBalance: 0, highestApr: null, hasRevolving: false, methodRecommended: "none", targetDebt: null },
      investing: { matchCaptured: null, matchAvailable: false, gate: "blocked", blockReason: "Build reserve" },
      surplusTarget: "reserve",
      topRisks: [],
      staleStageAfterDays: 7,
      staleBalancesAfterDays: 14,
    },
    dashboardCard: [{ category: "Checking", amount: "$2,000.00", status: "OK" }],
    weeklyMoves: [{
      title: "Keep cash in reserve",
      detail: "Leave $500 in Checking this week.",
      amount: "$500.00",
      priority: "required",
      semanticKind: "spending-hold",
      decisionEvidence: {
        evidenceRefs,
        confidence: "high",
        expectedImpact: "Keeps the emergency floor intact.",
        keyAssumption: "No new bill arrives.",
        blocker: null,
        alternative: "Move less after checking pending items.",
        confirmationRequired: false,
        expiresAt: "2026-08-01",
      },
    }],
    moveItems: [{
      text: "Leave $500 in Checking this week.",
      title: "Keep cash in reserve",
      detail: "Leave $500 in Checking this week.",
      amount: 500,
      semanticKind: "spending-hold",
    }],
    nextAction: {
      title: "Keep cash in reserve",
      detail: "Leave $500 in Checking this week.",
      amount: "$500.00",
    },
    alertsCard: [],
    radar: [],
    longRangeRadar: [],
    milestones: [],
    investments: { balance: "$0", asOf: "2026-07-25", gateStatus: "Blocked" },
  });
}

describe("audit decision evidence", () => {
  it("preserves weekly-move evidence when a separate moveItems array is present", () => {
    const parsed = parseAudit(buildAuditRaw());

    expect(parsed.moveItems[0].decisionEvidence).toMatchObject({
      evidenceRefs: ["snapshot:cash.checking"],
      confidence: "high",
      expectedImpact: "Keeps the emergency floor intact.",
    });
  });

  it("drops out-of-context refs and reconciles final moves and next action to native evidence", () => {
    const parsed = validateParsedAuditConsistency(
      parseAudit(buildAuditRaw(["snapshot:cash.savings"])),
      {
        decisionSnapshot: {
          schema: "DecisionSnapshot.v1",
          asOf: "2026-07-25T12:00:00.000Z",
          currencyCode: "USD",
          values: [{
            key: "cash.checking",
            value: 2000,
            unit: "USD",
            source: "audit_snapshot",
            observedAt: "2026-06-01T12:00:00.000Z",
            confidence: "low",
            stale: true,
          }],
          staleKeys: ["cash.checking"],
          conflicts: [],
          provenanceComplete: false,
        },
        deterministicScenarios: {
          version: 2,
          asOf: "2026-07-25",
          confidence: "high",
          liquidityGuardrail: { currentAboveFloorPosition: 500, dueWithin14Days: 0, spendCapacity: false },
          cashCheckpoints: [],
          promoCliffs: [],
          debtPayoff: [],
          contributionRooms: [],
        },
      }
    );

    expect(parsed.consistency.invalidDecisionEvidenceRefsDropped).toBe(1);
    expect(parsed.moveItems[0].decisionEvidence).toMatchObject({
      evidenceRefs: ["native:allocationPlan", "scenario:liquidityGuardrail", "snapshot:cash.checking"],
      confidence: "low",
      confirmationRequired: true,
      expiresAt: "2026-08-01",
    });
    expect(parsed.structured.nextAction.decisionEvidence).toEqual(parsed.moveItems[0].decisionEvidence);
  });
});
