import { describe, expect, it } from "vitest";

import {
  applyAllocationGuidanceNormalizationToAuditPayload,
  applyRiskStatusCorrectionToAuditPayload,
  applyScoreAnchoringToAuditPayload,
  applyStructuredNextActionGenerationToAuditPayload,
  mirrorClientAuditPolicyDecision,
  mirrorClientDegradedAuditDecision,
} from "./auditDecisionRules.js";

const chatAuditPolicyGoldenFixtures = {
  riskStatusCorrection: {
    rawAudit: {
      headerCard: { status: "GREEN", title: "On track", subtitle: "Provider says stable", confidence: "medium" },
      healthScore: { score: 82, grade: "B-", trend: "up", summary: "Provider says stable." },
      weeklyMoves: ["Review autopay timing."],
      alertsCard: [],
      nextAction: "Act now.",
    },
    options: {
      nativeScore: 82,
      nativeRiskFlags: ["critical-promo-expiry"],
    },
    expected: {
      status: "RED",
      score: 82,
      grade: "B-",
      requiredFlags: ["status-corrected-to-native-risk", "native-risk-flags-backfilled"],
      consistency: {
        statusCorrected: true,
        nativeRiskFlagsBackfilled: true,
      },
      alertIncludes: ["Critical Promo Expiry"],
    },
  },
  scoreAnchoring: {
    rawAudit: {
      headerCard: { status: "GREEN", title: "Excellent", subtitle: "Provider overstates risk posture", confidence: "medium" },
      healthScore: { score: 95, grade: "A", trend: "up", summary: "Excellent." },
      weeklyMoves: ["Move 1"],
      alertsCard: [],
      nextAction: "Act now.",
    },
    options: {
      nativeScore: 68,
      nativeRiskFlags: ["transfer-needed"],
    },
    expected: {
      status: "RED",
      score: 68,
      grade: "D+",
      requiredFlags: ["health-score-reanchored-to-native", "status-corrected-to-native-risk"],
      consistency: {
        nativeScoreAnchor: 68,
        scoreAnchoredToNative: true,
        statusCorrected: true,
      },
    },
  },
  allocationGuidance: {
    rawAudit: {
      headerCard: { status: "YELLOW", title: "Watch cash flow", subtitle: "Protect deadlines", confidence: "medium" },
      healthScore: { score: 82, grade: "B-", trend: "flat", summary: "Watch the next week carefully." },
      weeklyMoves: [
        { title: "Review upcoming bills", detail: "Prepare for the next few obligations.", priority: "required" },
      ],
      alertsCard: [],
      nextAction: { title: "Review upcoming bills", detail: "Prepare for the next few obligations.", amount: null },
    },
    options: {
      nativeScore: 82,
      nativeRiskFlags: [],
      operationalSurplus: 2500,
      formData: { date: "2026-03-31" },
      renewals: [
        { name: "Dad / EZPass", amount: "52.50", nextDue: "2026-04-01", chargedTo: "Checking" },
        { name: "San Francisco Trip", amount: "750", nextDue: "2026-04-02", chargedTo: "Checking" },
        { name: "Acura Payment", amount: "682", nextDue: "2026-04-08", chargedTo: "Checking" },
      ],
      computedStrategy: {
        operationalSurplus: 2500,
        debtStrategy: { target: "Blue Cash Everyday", amount: 1015.5 },
      },
    },
    expected: {
      status: "YELLOW",
      nextAction: {
        title: "Protect near-term obligations",
        amount: "$2,500.00",
        detailIncludes: ["Dad / EZPass", "San Francisco Trip", "Acura Payment"],
      },
      moveTitles: ["Dad / EZPass", "San Francisco Trip", "Acura Payment", "Blue Cash Everyday"],
      requiredFlags: ["next-action-reanchored-to-allocation-plan", "weekly-moves-reanchored-to-allocation-plan"],
      consistency: {
        deterministicPlanReanchored: true,
        expectedOperationalSurplus: 2500,
      },
    },
  },
  structuredNextActionGeneration: {
    rawAudit: {
      headerCard: { status: "YELLOW", title: "Keep cash protected", subtitle: "Provider omitted action", confidence: "medium" },
      healthScore: { score: 82, grade: "B-", trend: "flat", summary: "Cash posture is watchful." },
      weeklyMoves: [
        { title: "Keep cash parked", detail: "Preserve liquidity until the next review.", priority: "required" },
      ],
      alertsCard: [],
      nextAction: { title: "", detail: "", amount: null },
    },
    options: {
      nativeScore: 82,
      nativeRiskFlags: [],
      computedStrategy: {
        requiredTransfer: 120,
        operationalSurplus: 0,
        auditSignals: {
          nativeScore: { score: 82, grade: "B-" },
          riskFlags: [],
        },
      },
    },
    expected: {
      status: "YELLOW",
      score: 82,
      grade: "B-",
      nextAction: {
        title: "No free cash to deploy",
        amount: "$0.00",
        detailIncludes: ["Every current dollar above your floor", "avoid optional outflows"],
      },
      requiredFlags: ["next-action-backfilled"],
      consistency: {
        nextActionBackfilled: true,
      },
    },
  },
  degradedNextAction: {
    input: {
      computedStrategy: {
        operationalSurplus: 0,
        requiredTransfer: 0,
        debtStrategy: { target: "Blue Cash Everyday", amount: 150 },
        auditSignals: {
          nativeScore: { score: 74, grade: "C" },
          debt: { total: 2418.96 },
          riskFlags: ["floor-breach-risk"],
        },
      },
      formData: {
        date: "2026-03-31",
        checking: 300,
        savings: 2155.39,
      },
      renewals: [
        { name: "Dad / EZPass", amount: "52.50", nextDue: "2026-04-01", chargedTo: "Checking" },
        { name: "San Francisco Trip", amount: "750", nextDue: "2026-04-02", chargedTo: "Checking" },
      ],
    },
    expected: {
      mode: "DEGRADED",
      status: "RED",
      score: 74,
      nextAction: {
        title: "Protect near-term obligations",
        detailIncludes: ["Assign the current liquid cash in order", "Dad / EZPass", "San Francisco Trip"],
      },
      moveTitles: ["Dad / EZPass", "San Francisco Trip"],
      requiredFlags: ["degraded-audit-state"],
    },
  },
};

function expectRequiredFlags(decision, requiredFlags = []) {
  for (const flag of requiredFlags) {
    expect(decision.flags).toContain(flag);
  }
}

function expectConsistency(decision, expectedConsistency = {}) {
  for (const [key, value] of Object.entries(expectedConsistency)) {
    expect(decision.consistency[key]).toBe(value);
  }
}

function expectMarkers(text, markers = []) {
  for (const marker of markers) {
    expect(text).toContain(marker);
  }
}

describe("worker audit decision-rule helpers", () => {
  it("applies only the risk/status correction slice without score anchoring", () => {
    const fixture = chatAuditPolicyGoldenFixtures.scoreAnchoring;
    const result = applyRiskStatusCorrectionToAuditPayload(fixture.rawAudit, {
      nativeRiskFlags: fixture.options.nativeRiskFlags,
    });

    expect(result.changed).toBe(true);
    expect(result.audit.status).toBe("RED");
    expect(result.audit.headerCard.status).toBe("RED");
    expect(result.audit.healthScore.score).toBe(95);
    expect(result.audit.healthScore.grade).toBe("A");
    expect(result.audit.auditFlags.map((flag) => flag.code)).toEqual([
      "status-corrected-to-native-risk",
      "native-risk-flags-backfilled",
    ]);
    expect(result.audit.auditFlags.map((flag) => flag.code)).not.toContain("health-score-reanchored-to-native");
    expect(result.audit.consistency).toMatchObject({
      nativeRiskFlags: ["transfer-needed"],
      statusCorrected: true,
      nativeRiskFlagsBackfilled: true,
    });
  });

  it("does not apply allocation guidance normalization in the risk/status correction slice", () => {
    const fixture = chatAuditPolicyGoldenFixtures.allocationGuidance;
    const result = applyRiskStatusCorrectionToAuditPayload(fixture.rawAudit, {
      nativeRiskFlags: fixture.options.nativeRiskFlags,
    });

    expect(result.changed).toBe(false);
    expect(result.audit.nextAction).toEqual(fixture.rawAudit.nextAction);
    expect(result.audit.weeklyMoves).toEqual(fixture.rawAudit.weeklyMoves);
  });

  it("applies only the allocation guidance normalization slice without score anchoring", () => {
    const fixture = chatAuditPolicyGoldenFixtures.allocationGuidance;
    const result = applyAllocationGuidanceNormalizationToAuditPayload(fixture.rawAudit, fixture.options);

    expect(result.changed).toBe(true);
    expect(result.audit.status).toBeUndefined();
    expect(result.audit.headerCard.status).toBe(fixture.expected.status);
    expect(result.audit.healthScore.score).toBe(fixture.rawAudit.healthScore.score);
    expect(result.audit.healthScore.grade).toBe(fixture.rawAudit.healthScore.grade);
    expect(result.audit.nextAction.title).toBe(fixture.expected.nextAction.title);
    expect(result.audit.nextAction.amount).toBe(fixture.expected.nextAction.amount);
    expect(result.audit.nextAction.detail).toContain(fixture.expected.nextAction.detailIncludes[0]);
    for (const title of fixture.expected.moveTitles) {
      expect(result.audit.weeklyMoves.map((move) => move.title)).toContain(title);
      expect(result.audit.moveItems.map((move) => move.title)).toContain(title);
    }
    expect(result.audit.auditFlags.map((flag) => flag.code)).toEqual(fixture.expected.requiredFlags);
    expect(result.audit.auditFlags.map((flag) => flag.code)).not.toContain("health-score-reanchored-to-native");
    expect(result.audit.consistency).toMatchObject({
      ...fixture.expected.consistency,
      nextActionBackfilled: true,
      weeklyMovesBackfilled: true,
    });
  });

  it("generates only a missing structured next action without score anchoring", () => {
    const fixture = chatAuditPolicyGoldenFixtures.structuredNextActionGeneration;
    const result = applyStructuredNextActionGenerationToAuditPayload(fixture.rawAudit, {
      computedStrategy: fixture.options.computedStrategy,
    });

    expect(result.changed).toBe(true);
    expect(result.audit.headerCard.status).toBe(fixture.expected.status);
    expect(result.audit.healthScore.score).toBe(fixture.expected.score);
    expect(result.audit.healthScore.grade).toBe(fixture.expected.grade);
    expect(result.audit.nextAction.title).toBe(fixture.expected.nextAction.title);
    expect(result.audit.nextAction.amount).toBe(fixture.expected.nextAction.amount);
    expectMarkers(result.audit.nextAction.detail, fixture.expected.nextAction.detailIncludes);
    expect(result.audit.weeklyMoves).toEqual(fixture.rawAudit.weeklyMoves);
    expect(result.audit.auditFlags.map((flag) => flag.code)).toEqual(fixture.expected.requiredFlags);
    expect(result.audit.auditFlags.map((flag) => flag.code)).not.toContain("health-score-reanchored-to-native");
    expect(result.audit.consistency).toMatchObject(fixture.expected.consistency);
  });

  it("does not rewrite an existing structured next action", () => {
    const rawAudit = {
      nextAction: { title: "Keep plan", detail: "Maintain existing routing.", amount: null },
    };
    const result = applyStructuredNextActionGenerationToAuditPayload(rawAudit, {
      computedStrategy: { requiredTransfer: 120 },
    });

    expect(result.changed).toBe(false);
    expect(result.audit).toBe(rawAudit);
  });

  it("applies only the score anchoring slice when drift exceeds the mirrored threshold", () => {
    const fixture = chatAuditPolicyGoldenFixtures.scoreAnchoring;
    const result = applyScoreAnchoringToAuditPayload(fixture.rawAudit, {
      nativeScore: fixture.options.nativeScore,
    });

    expect(result.changed).toBe(true);
    expect(result.audit.headerCard.status).toBe("GREEN");
    expect(result.audit.healthScore.score).toBe(fixture.expected.score);
    expect(result.audit.healthScore.grade).toBe(fixture.expected.grade);
    expect(result.audit.nextAction).toBe(fixture.rawAudit.nextAction);
    expect(result.audit.auditFlags.map((flag) => flag.code)).toEqual(["health-score-reanchored-to-native"]);
    expect(result.audit.consistency).toMatchObject({
      nativeScoreAnchor: fixture.expected.score,
      nativeScoreDelta: 27,
      scoreAnchoredToNative: true,
    });
  });

  it("does not anchor score drift within the mirrored threshold", () => {
    const rawAudit = {
      healthScore: { score: 88, grade: "B+", trend: "flat", summary: "Stable." },
      nextAction: { title: "Keep plan", detail: "Maintain current routing.", amount: null },
    };
    const result = applyScoreAnchoringToAuditPayload(rawAudit, { nativeScore: 82 });

    expect(result.changed).toBe(false);
    expect(result.audit).toBe(rawAudit);
  });

  it("mirrors risk/status correction parity fixture decisions", () => {
    const fixture = chatAuditPolicyGoldenFixtures.riskStatusCorrection;
    const decision = mirrorClientAuditPolicyDecision({
      rawAudit: fixture.rawAudit,
      options: fixture.options,
    });

    expect(decision.status).toBe(fixture.expected.status);
    expect(decision.score).toBe(fixture.expected.score);
    expect(decision.grade).toBe(fixture.expected.grade);
    expectRequiredFlags(decision, fixture.expected.requiredFlags);
    expectConsistency(decision, fixture.expected.consistency);
    expectMarkers(decision.alertText, fixture.expected.alertIncludes);
  });

  it("mirrors score anchoring parity fixture decisions", () => {
    const fixture = chatAuditPolicyGoldenFixtures.scoreAnchoring;
    const decision = mirrorClientAuditPolicyDecision({
      rawAudit: fixture.rawAudit,
      options: fixture.options,
    });

    expect(decision.status).toBe(fixture.expected.status);
    expect(decision.score).toBe(fixture.expected.score);
    expect(decision.grade).toBe(fixture.expected.grade);
    expectRequiredFlags(decision, fixture.expected.requiredFlags);
    expectConsistency(decision, fixture.expected.consistency);
  });

  it("mirrors allocation guidance normalization parity fixture decisions", () => {
    const fixture = chatAuditPolicyGoldenFixtures.allocationGuidance;
    const decision = mirrorClientAuditPolicyDecision({
      rawAudit: fixture.rawAudit,
      options: fixture.options,
    });

    expect(decision.status).toBe(fixture.expected.status);
    expect(decision.nextAction.title).toBe(fixture.expected.nextAction.title);
    expect(decision.nextAction.amount).toBe(fixture.expected.nextAction.amount);
    expectMarkers(decision.nextAction.detail, fixture.expected.nextAction.detailIncludes);
    for (const title of fixture.expected.moveTitles) {
      expect(decision.moveTitles).toContain(title);
    }
    expectRequiredFlags(decision, fixture.expected.requiredFlags);
    expectConsistency(decision, fixture.expected.consistency);
  });

  it("mirrors degraded next-action fallback parity fixture decisions", () => {
    const fixture = chatAuditPolicyGoldenFixtures.degradedNextAction;
    const decision = mirrorClientDegradedAuditDecision(fixture.input);

    expect(decision.mode).toBe(fixture.expected.mode);
    expect(decision.status).toBe(fixture.expected.status);
    expect(decision.score).toBe(fixture.expected.score);
    expect(decision.nextAction.title).toBe(fixture.expected.nextAction.title);
    expectMarkers(decision.nextAction.detail, fixture.expected.nextAction.detailIncludes);
    for (const title of fixture.expected.moveTitles) {
      expect(decision.moveTitles).toContain(title);
    }
    expectRequiredFlags(decision, fixture.expected.requiredFlags);
  });
});
