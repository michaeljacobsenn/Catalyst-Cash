import { describe, expect, it } from "vitest";

import type { AuditRecord, Card } from "../../types/index.js";
import { deriveCardSpendSuitability } from "./financialSuitability.js";

const REFERENCE_TIME = "2026-07-21T12:00:00.000Z";

function card(overrides: Partial<Card> = {}): Card {
  return {
    id: "card-1",
    institution: "Issuer",
    name: "Card",
    balance: 0,
    balanceObservedAt: "2026-07-21T11:00:00.000Z",
    apr: 24.99,
    ...overrides,
  };
}

function audit(riskFlags: string[] | undefined = []): AuditRecord {
  return {
    date: "2026-07-20",
    ts: "2026-07-20T12:00:00.000Z",
    form: { date: "2026-07-20" },
    parsed: {
      raw: "",
      status: "GREEN",
      mode: "FULL",
      liquidNetWorth: 0,
      netWorth: 0,
      netWorthDelta: null,
      healthScore: null,
      alertsCard: [],
      dashboardCard: [],
      weeklyMoves: [],
      structured: {} as AuditRecord["parsed"]["structured"],
      sections: {},
      moveItems: [],
      paceData: [],
      negotiationTargets: [],
      dashboardData: { checkingBalance: 0, savingsVaultTotal: 0 },
      consistency: riskFlags === undefined ? {} : { nativeRiskFlags: riskFlags },
    },
    isTest: false,
    moveChecks: {},
  };
}

describe("deriveCardSpendSuitability", () => {
  it("is safe only with a fresh full audit, explicit risk output, and zero known card balances", () => {
    expect(deriveCardSpendSuitability({
      cards: [card()],
      currentAudit: audit([]),
      referenceTime: REFERENCE_TIME,
    })).toBe("safe");
  });

  it.each([
    "toxic-apr",
    "floor-breach-risk",
    "thin-emergency-fund",
    "transfer-needed",
    "elevated-utilization",
    "high-utilization",
    "critical-promo-expiry",
    "promo-expiry",
    "negative-savings-rate",
    "future-native-risk",
  ])(
    "fails unsafe for %s",
    (flag) => {
      expect(deriveCardSpendSuitability({
        cards: [card()],
        currentAudit: audit([flag]),
        referenceTime: REFERENCE_TIME,
      })).toBe("unsafe");
    }
  );

  it("fails unsafe for a positive interest-bearing balance", () => {
    expect(deriveCardSpendSuitability({
      cards: [card({ balance: 200 })],
      currentAudit: audit([]),
      referenceTime: REFERENCE_TIME,
    })).toBe("unsafe");
  });

  it("uses manual debt while a stale Plaid card is in manual fallback", () => {
    expect(deriveCardSpendSuitability({
      cards: [card({
        balance: 500,
        _plaidBalance: 0,
        _plaidManualFallback: true,
      })],
      currentAudit: audit([]),
      referenceTime: REFERENCE_TIME,
    })).toBe("unsafe");
  });

  it("fails closed for stale or missing manual and fallback balance evidence", () => {
    expect(deriveCardSpendSuitability({
      cards: [card({ balance: 0, balanceObservedAt: "2026-07-01T12:00:00.000Z" })],
      currentAudit: audit([]),
      referenceTime: REFERENCE_TIME,
    })).toBe("unknown");
    expect(deriveCardSpendSuitability({
      cards: [card({ balance: 0, balanceObservedAt: null })],
      currentAudit: audit([]),
      referenceTime: REFERENCE_TIME,
    })).toBe("unknown");
    expect(deriveCardSpendSuitability({
      cards: [card({
        balance: 0,
        balanceObservedAt: "2026-07-01T12:00:00.000Z",
        _plaidAccountId: "fallback-card",
        _plaidManualFallback: true,
        _plaidBalance: 500,
        _plaidLastSync: "2026-07-21T11:00:00.000Z",
      })],
      currentAudit: audit([]),
      referenceTime: REFERENCE_TIME,
    })).toBe("unknown");
  });

  it("accepts freshly confirmed manual and fallback zero balances", () => {
    expect(deriveCardSpendSuitability({
      cards: [card({ balance: 0, balanceObservedAt: "2026-07-21T11:00:00.000Z" })],
      currentAudit: audit([]),
      referenceTime: REFERENCE_TIME,
    })).toBe("safe");
    expect(deriveCardSpendSuitability({
      cards: [card({
        balance: 0,
        balanceObservedAt: "2026-07-21T11:00:00.000Z",
        _plaidAccountId: "fallback-card",
        _plaidManualFallback: true,
        _plaidBalance: 500,
        _plaidLastSync: "2026-07-01T12:00:00.000Z",
      })],
      currentAudit: audit([]),
      referenceTime: REFERENCE_TIME,
    })).toBe("safe");
  });

  it("never substitutes a stale Plaid mirror for fresh manual balance evidence", () => {
    expect(deriveCardSpendSuitability({
      cards: [card({
        balance: 500,
        balanceObservedAt: "2026-07-21T11:00:00.000Z",
        _plaidBalance: 0,
      })],
      currentAudit: audit([]),
      referenceTime: REFERENCE_TIME,
    })).toBe("unsafe");
  });

  it("fails closed for stale or missing linked-card balance evidence", () => {
    expect(deriveCardSpendSuitability({
      cards: [card({
        _plaidAccountId: "linked-card",
        _plaidBalance: 0,
        _plaidLastSync: "2026-07-01T12:00:00.000Z",
      })],
      currentAudit: audit([]),
      referenceTime: REFERENCE_TIME,
    })).toBe("unknown");
    expect(deriveCardSpendSuitability({
      cards: [card({
        _plaidAccountId: "linked-card",
        _plaidBalance: 0,
        _plaidLastSync: null,
      })],
      currentAudit: audit([]),
      referenceTime: REFERENCE_TIME,
    })).toBe("unknown");
  });

  it("accepts a fresh authoritative zero balance from a linked card", () => {
    expect(deriveCardSpendSuitability({
      cards: [card({
        _plaidAccountId: "linked-card",
        _plaidBalance: 0,
        _plaidLastSync: "2026-07-21T11:00:00.000Z",
      })],
      currentAudit: audit([]),
      referenceTime: REFERENCE_TIME,
    })).toBe("safe");
  });

  it("fails closed when balance, risk output, audit freshness, or audit state is unknown", () => {
    const missingRiskOutput = audit([]);
    missingRiskOutput.parsed.consistency = {};
    expect(deriveCardSpendSuitability({
      cards: [card({ balance: null })],
      currentAudit: audit([]),
      referenceTime: REFERENCE_TIME,
    })).toBe("unknown");
    expect(deriveCardSpendSuitability({
      cards: [card()],
      currentAudit: missingRiskOutput,
      referenceTime: REFERENCE_TIME,
    })).toBe("unknown");
    expect(deriveCardSpendSuitability({
      cards: [card()],
      currentAudit: { ...audit([]), ts: "2026-06-01T12:00:00.000Z" },
      referenceTime: REFERENCE_TIME,
    })).toBe("unknown");
    expect(deriveCardSpendSuitability({
      cards: [card()],
      currentAudit: null,
      referenceTime: REFERENCE_TIME,
    })).toBe("unknown");
  });
});
