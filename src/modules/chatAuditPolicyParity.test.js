import { describe, expect, it, vi } from "vitest";

vi.mock("@capacitor/preferences", () => ({
  Preferences: {
    get: vi.fn(() => Promise.resolve({ value: null })),
    set: vi.fn(() => Promise.resolve()),
    remove: vi.fn(() => Promise.resolve()),
    keys: vi.fn(() => Promise.resolve({ keys: [] })),
    clear: vi.fn(() => Promise.resolve()),
  },
}));
vi.mock("@capacitor/core", () => ({
  Capacitor: { isNativePlatform: () => false },
  registerPlugin: () => ({}),
}));

globalThis.window = globalThis.window || { __privacyMode: false };

import { buildDegradedParsedAudit, parseAudit, validateParsedAuditConsistency } from "./utils.js";
import { chatAuditPolicyGoldenFixtures } from "./fixtures/chatAuditPolicyGolden.js";

function parseAndValidateFixture(fixture) {
  return validateParsedAuditConsistency(parseAudit(JSON.stringify(fixture.rawAudit)), fixture.options);
}

function normalizePolicyDecision(parsed) {
  return {
    mode: parsed?.mode || "FULL",
    status: parsed?.status,
    score: parsed?.healthScore?.score,
    grade: parsed?.healthScore?.grade,
    nextAction: {
      title: parsed?.structured?.nextAction?.title || "",
      amount: parsed?.structured?.nextAction?.amount ?? null,
      detail: parsed?.structured?.nextAction?.detail || "",
    },
    moveTitles: (parsed?.moveItems || []).map((item) => item?.title || item?.targetLabel || item?.text).filter(Boolean),
    flags: (parsed?.auditFlags || []).map((flag) => flag?.code).filter(Boolean).sort(),
    consistency: parsed?.consistency || {},
    alertText: [
      ...(Array.isArray(parsed?.alertsCard) ? parsed.alertsCard : []),
      parsed?.sections?.alerts || "",
    ].join("\n"),
  };
}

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

describe("chat/audit policy parity golden fixtures", () => {
  it("captures current risk/status correction decisions", () => {
    const fixture = chatAuditPolicyGoldenFixtures.riskStatusCorrection;
    const decision = normalizePolicyDecision(parseAndValidateFixture(fixture));

    expect(decision.status).toBe(fixture.expected.status);
    expect(decision.score).toBe(fixture.expected.score);
    expect(decision.grade).toBe(fixture.expected.grade);
    expectRequiredFlags(decision, fixture.expected.requiredFlags);
    expectConsistency(decision, fixture.expected.consistency);
    expectMarkers(decision.alertText, fixture.expected.alertIncludes);
  });

  it("captures current score anchoring decisions", () => {
    const fixture = chatAuditPolicyGoldenFixtures.scoreAnchoring;
    const decision = normalizePolicyDecision(parseAndValidateFixture(fixture));

    expect(decision.status).toBe(fixture.expected.status);
    expect(decision.score).toBe(fixture.expected.score);
    expect(decision.grade).toBe(fixture.expected.grade);
    expectRequiredFlags(decision, fixture.expected.requiredFlags);
    expectConsistency(decision, fixture.expected.consistency);
  });

  it("captures current allocation guidance normalization", () => {
    const fixture = chatAuditPolicyGoldenFixtures.allocationGuidance;
    const decision = normalizePolicyDecision(parseAndValidateFixture(fixture));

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

  it("captures current structured next-action generation", () => {
    const fixture = chatAuditPolicyGoldenFixtures.structuredNextActionGeneration;
    const decision = normalizePolicyDecision(parseAndValidateFixture(fixture));

    expect(decision.status).toBe(fixture.expected.status);
    expect(decision.score).toBe(fixture.expected.score);
    expect(decision.grade).toBe(fixture.expected.grade);
    expect(decision.nextAction.title).toBe(fixture.expected.nextAction.title);
    expect(decision.nextAction.amount).toBe(fixture.expected.nextAction.amount);
    expectMarkers(decision.nextAction.detail, fixture.expected.nextAction.detailIncludes);
    expectRequiredFlags(decision, fixture.expected.requiredFlags);
    expectConsistency(decision, fixture.expected.consistency);
  });

  it("captures current deterministic next-action generation during degraded audit fallback", () => {
    const fixture = chatAuditPolicyGoldenFixtures.degradedNextAction;
    const decision = normalizePolicyDecision(buildDegradedParsedAudit(fixture.input));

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
