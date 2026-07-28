import { describe, expect, it } from "vitest";

import {
  CONFIRMED_RECEIVED_LABEL,
  EARNED_NOW_LABEL,
  ISSUER_REPORTED_LABEL,
  PROJECTED_MATCH_LABEL,
  buildCardIncentivePurchaseProjection,
  rankCardsWithProjectedIncentives,
} from "./cardIncentiveRecommendation.js";

const bareDefinition = {
  id: "incentive:discover-match",
  kind: "earnings_match",
  reward: { type: "match", rate: 1, capAmount: null },
};

const definition = {
  ...bareDefinition,
  termsEvidenceStatus: "verified" as const,
  decisionEligible: true,
};

function tracked(overrides: Record<string, unknown> = {}) {
  return {
    id: "tracked-discover",
    definitionId: definition.id,
    kind: "earnings_match",
    cardId: "discover",
    cardName: "Discover it Cash Back",
    issuer: "Discover",
    status: "tracking",
    createdAt: "2026-07-13T20:00:00.000Z",
    updatedAt: "2026-07-13T20:00:00.000Z",
    accountOpenedAt: "2026-07-01",
    matchEndsAt: "2027-07-01",
    eligibilityConfirmedAt: "2026-07-13T20:00:00.000Z",
    ...overrides,
  };
}

describe("cross-surface card incentive guidance", () => {
  it("keeps earned and projected match values separate after base reward math", () => {
    const projection = buildCardIncentivePurchaseProjection({
      card: { id: "discover", name: "Discover it Cash Back" },
      earnedRewardValueUsd: 11,
      spendAmountUsd: 100,
      transactionDate: "2026-07-20",
      cardIncentives: [tracked()],
      definitions: [definition],
    });

    expect(projection).toMatchObject({
      earnedRewardValueUsd: 11,
      projectedMatchValueUsd: 11,
      projectedTotalValueUsd: 22,
      earnedYield: 11,
      projectedMatchYield: 11,
      guidanceYield: 22,
      earnedLabel: EARNED_NOW_LABEL,
      projectedLabel: PROJECTED_MATCH_LABEL,
      issuerReportedLabel: ISSUER_REPORTED_LABEL,
    });
    expect(CONFIRMED_RECEIVED_LABEL).toBe("Confirmed received");
  });

  it("rejects URL-and-date-only catalog definitions and fails closed by default", () => {
    const options = {
      card: { id: "discover", name: "Discover it Cash Back" },
      earnedRewardValueUsd: 2,
      spendAmountUsd: 100,
      transactionDate: "2026-07-20",
      cardIncentives: [tracked()],
    };

    expect(buildCardIncentivePurchaseProjection(options)).toBeNull();
    expect(buildCardIncentivePurchaseProjection({
      ...options,
      definitions: [bareDefinition],
    })).toBeNull();
    expect(rankCardsWithProjectedIncentives({
      cards: [
        { id: "flat", name: "Flat Card", institution: "Issuer", effectiveYield: 1.5 },
        { id: "discover", name: "Discover it Cash Back", institution: "Discover", effectiveYield: 1 },
      ],
      cardIncentives: [tracked()],
      spendAmountUsd: 100,
      transactionDate: "2026-07-20",
    }).map((card) => card.id)).toEqual(["flat", "discover"]);
  });

  it("requires manually confirmed eligibility and exact account dates", () => {
    const base = {
      card: { id: "discover", name: "Discover it Cash Back" },
      earnedRewardValueUsd: 2,
      spendAmountUsd: 100,
      transactionDate: "2026-07-20",
      definitions: [definition],
    };
    expect(buildCardIncentivePurchaseProjection({
      ...base,
      cardIncentives: [tracked({ eligibilityConfirmedAt: undefined })],
    })).toBeNull();
    expect(buildCardIncentivePurchaseProjection({
      ...base,
      cardIncentives: [tracked({ matchEndsAt: undefined })],
    })).toBeNull();
    expect(buildCardIncentivePurchaseProjection({
      ...base,
      transactionDate: "2027-07-02",
      cardIncentives: [tracked()],
    })).toBeNull();
  });

  it("never turns a fixed checklist credit into per-purchase yield", () => {
    const freedomChecklist = tracked({
      id: "tracked-rise",
      definitionId: "incentive:freedom-rise",
      kind: "task_chain",
      cardId: "rise",
      cardName: "Chase Freedom Rise",
      issuer: "Chase",
      status: "holding",
      projection: {
        estimatedValueUsd: 25,
        calculatedAt: "2026-07-13T20:00:00.000Z",
        label: "estimate",
      },
    });
    const ranked = rankCardsWithProjectedIncentives({
      cards: [
        { id: "rise", name: "Chase Freedom Rise", institution: "Chase", effectiveYield: 1.5 },
      ],
      cardIncentives: [freedomChecklist],
      spendAmountUsd: 100,
      transactionDate: "2026-07-20",
      definitions: [{
        id: "incentive:freedom-rise",
        kind: "task_chain",
        reward: { type: "fixed", rate: 25, capAmount: 25 },
      }],
    });

    expect(ranked[0]?.effectiveYield).toBe(1.5);
    expect(ranked[0]?.guidanceYield).toBe(1.5);
    expect(ranked[0]?.cardIncentiveProjection).toBeNull();
  });

  it("can rank a confirmed in-window match on projected guidance without changing earned yield", () => {
    const ranked = rankCardsWithProjectedIncentives({
      cards: [
        { id: "flat", name: "Flat Card", institution: "Issuer", effectiveYield: 1.5 },
        { id: "discover", name: "Discover it Cash Back", institution: "Discover", effectiveYield: 1 },
      ],
      cardIncentives: [tracked()],
      spendAmountUsd: 100,
      transactionDate: "2026-07-20",
      definitions: [definition],
    });

    expect(ranked[0]?.id).toBe("discover");
    expect(ranked[0]?.effectiveYield).toBe(1);
    expect(ranked[0]?.guidanceYield).toBe(2);
    expect(ranked[0]?.cardIncentiveProjection?.projectedMatchValueUsd).toBe(1);
  });

  it("rejects transfers, fees, returns, cash equivalents, and pending purchases", () => {
    const base = {
      card: { id: "discover", name: "Discover it Cash Back" },
      earnedRewardValueUsd: 5,
      spendAmountUsd: 100,
      transactionDate: "2026-07-20",
      cardIncentives: [tracked()],
      definitions: [definition],
    };
    for (const transaction of [
      { id: "fee", date: "2026-07-20", amount: 100, category: "fees and interest", description: "Annual fee" },
      { id: "transfer", date: "2026-07-20", amount: 100, category: "transfer", description: "Balance transfer" },
      { id: "return", date: "2026-07-20", amount: 100, category: "shopping", description: "Refund", isCredit: true },
      { id: "cash", date: "2026-07-20", amount: 100, category: "shopping", description: "Cash advance" },
      { id: "pending", date: "2026-07-20", amount: 100, category: "shopping", description: "Pending", pending: true },
    ]) {
      expect(buildCardIncentivePurchaseProjection({ ...base, transaction })).toBeNull();
    }
  });
});
