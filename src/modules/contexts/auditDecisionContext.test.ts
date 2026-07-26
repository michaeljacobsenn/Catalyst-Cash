import { describe, expect, it } from "vitest";

import { buildAuditDecisionContext } from "./auditDecisionContext";

describe("audit decision context", () => {
  it("keeps missing hourly income and contribution values unknown and flags assumed jurisdiction", () => {
    const context = buildAuditDecisionContext({
      formData: { date: "2026-07-25", checking: null, savings: null },
      financialConfig: {
        currencyCode: "USD",
        stateCode: "",
        incomeType: "hourly",
        hourlyRateNet: null,
        typicalHours: null,
        hsaEligible: null,
        k401ContributedYTD: null,
        rothContributedYTD: null,
        hsaContributedYTD: null,
      },
      cards: [],
      bankAccounts: [],
      renewals: [],
      computedStrategy: {
        operationalSurplus: null,
        timeCriticalAmount: null,
        totalCheckingFloor: null,
      },
      generatedAt: "2026-07-25T12:00:00.000Z",
    } as never);

    expect(context.deterministicScenarios.missing).toEqual(expect.arrayContaining([
      "cash above floor",
      "monthly income",
    ]));
    expect(context.deterministicScenarios.cashCheckpoints[0].projectedAboveFloor).toBeNull();
    expect(context.deterministicScenarios.contributionRooms).toEqual([
      expect.objectContaining({ account: "401k", contributedYtd: null, remainingRoom: null }),
      expect.objectContaining({ account: "ira_shared_limit", contributedYtd: null, remainingRoom: null }),
      expect.objectContaining({ account: "hsa", status: "eligibility_unconfirmed", remainingRoom: null }),
    ]);
    expect(context.decisionSnapshot.values).toEqual(expect.arrayContaining([
      expect.objectContaining({ key: "policy.taxYear", confidence: "low" }),
      expect.objectContaining({ key: "policy.jurisdiction", source: "currency_inference", confidence: "low" }),
    ]));
  });

  it("uses Available as the scenario baseline and identifies reconnect balances as manual fallbacks", () => {
    const context = buildAuditDecisionContext({
      formData: { date: "2026-07-25", checking: 5000, savings: 2000 },
      financialConfig: {
        currencyCode: "USD",
        stateCode: "NY",
        paycheckStandard: 2000,
        payFrequency: "bi-weekly",
        incomeType: "salary",
        emergencyFloor: 1000,
      },
      cards: [{
        id: "card-stale",
        name: "Stale Card",
        balance: 40,
        balanceObservedAt: "2026-07-24T09:00:00.000Z",
        _plaidBalance: 310,
        _plaidAccountId: "plaid-card",
        _plaidConnectionId: "connection-stale",
        _plaidBalanceObservedAt: "2026-07-25T10:00:00.000Z",
      }],
      bankAccounts: [{
        id: "bank-stale",
        name: "Stale Bank",
        balance: 800,
        balanceObservedAt: "2026-07-23T09:00:00.000Z",
        _plaidAvailable: 1200,
        _plaidAccountId: "plaid-bank",
        _plaidConnectionId: "connection-stale",
        _plaidBalanceObservedAt: "2026-07-25T10:00:00.000Z",
      }],
      renewals: [],
      computedStrategy: {
        operationalSurplus: -200,
        timeCriticalAmount: 500,
        totalCheckingFloor: 1000,
      },
      reconnectConnectionIds: new Set(["connection-stale"]),
      generatedAt: "2026-07-25T12:00:00.000Z",
    } as never);

    expect(context.deterministicScenarios.liquidityGuardrail.currentAboveFloorPosition).toBe(-200);
    expect(context.decisionSnapshot.values).toEqual(expect.arrayContaining([
      expect.objectContaining({
        key: "card.card-stale.balance",
        value: 40,
        source: "user_reconnect_fallback",
        observedAt: "2026-07-24T09:00:00.000Z",
        confidence: "low",
      }),
      expect.objectContaining({
        key: "bank.bank-stale.balance",
        value: 800,
        source: "user_reconnect_fallback",
        observedAt: "2026-07-23T09:00:00.000Z",
        confidence: "low",
      }),
    ]));
  });
});
