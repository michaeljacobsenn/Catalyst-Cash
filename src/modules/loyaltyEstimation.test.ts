import { describe, expect, it } from "vitest";

import {
  configureLoyaltyCardEstimate,
  getCurrentLoyaltyEstimateCardId,
  getEligibleLoyaltyEstimateCards,
  rebaselineLoyaltyProgramEstimate,
  updateLoyaltyCardEstimate as updateVerifiedLoyaltyCardEstimate,
} from "./loyaltyEstimation.js";
import {
  getLoyaltyProgramDisplayBalance,
  normalizeLoyaltyPrograms,
} from "./loyaltyPrograms.js";

function updateLoyaltyCardEstimate(
  ...args: Parameters<typeof updateVerifiedLoyaltyCardEstimate>
) {
  const [trackedProgram, cards, transactions, now] = args;
  return updateVerifiedLoyaltyCardEstimate(trackedProgram, cards, transactions, now, {
    evidenceMode: "manual-preview",
  });
}

function program(overrides: Record<string, unknown> = {}) {
  const normalized = normalizeLoyaltyPrograms([{
    id: "ur-balance",
    catalogId: "chase-ultimate-rewards",
    name: "Chase Ultimate Rewards",
    type: "bank",
    balance: 10000,
    rewardCurrency: "CHASE_UR",
    rewardCurrencySource: "record_bound",
    expirationMode: "none",
    status: "active",
    ...overrides,
  }])[0];
  if (!normalized) throw new Error("Expected a normalized loyalty program.");
  return normalized;
}

function requireCardEstimate(value: ReturnType<typeof program>) {
  if (!value.cardEstimate) throw new Error("Expected card estimate tracking.");
  return value.cardEstimate;
}

const chaseCard = {
  id: "sapphire",
  institution: "Chase",
  name: "Chase Sapphire Preferred",
  _plaidAccountId: "plaid-sapphire",
};

describe("loyalty card estimation", () => {
  it("does not manufacture loyalty points without rule and valuation receipts", () => {
    const tracked = configureLoyaltyCardEstimate(program(), {
      enabled: true,
      cardId: "sapphire",
      now: new Date("2026-07-26T08:00:00.000Z"),
    });
    const result = updateVerifiedLoyaltyCardEstimate(tracked, [chaseCard], [{
      id: "unproved-points",
      date: "2026-07-27",
      amount: 100,
      category: "dining",
      linkedCardId: "sapphire",
    }], new Date("2026-07-27T12:00:00.000Z"));

    expect(result).toMatchObject({ counted: 0, excluded: 1, updated: false });
    expect(result.program.cardEstimate?.estimatedPoints).toBe(0);
    expect(result.program.cardEstimate?.entries).toEqual([]);
  });

  it("withholds and clears card-earned estimates when loyalty identity is not record-bound", () => {
    const tracked = configureLoyaltyCardEstimate(program({
      rewardCurrencySource: "catalog_reference",
    }), {
      enabled: true,
      cardId: "sapphire",
      now: new Date("2026-07-26T08:00:00.000Z"),
    });
    const seeded = {
      ...tracked,
      cardEstimate: {
        ...requireCardEstimate(tracked),
        entries: [{
          transactionKey: "txn-unbound",
          sourceFingerprint: "source-unbound",
          cardId: "sapphire",
          date: "2026-07-27",
          points: 300,
          multiplier: 3,
          currency: "CHASE_UR",
          catalogVersion: "legacy",
          category: "dining",
        }],
        estimatedPoints: 300,
        countedTransactionCount: 1,
      },
    };

    const result = updateVerifiedLoyaltyCardEstimate(
      seeded,
      [chaseCard],
      [{ id: "unbound", date: "2026-07-27", amount: 100, category: "dining", linkedCardId: "sapphire" }],
      new Date("2026-07-27T12:00:00.000Z")
    );

    expect(result).toMatchObject({ counted: 0, excluded: 1, updated: true });
    expect(result.program.cardEstimate?.entries).toEqual([]);
    expect(result.program.cardEstimate?.estimatedPoints).toBe(0);
    expect(getLoyaltyProgramDisplayBalance(result.program)).toBe(10000);
  });

  it("revokes a frozen estimate when its evidence is missing or stale", () => {
    const tracked = configureLoyaltyCardEstimate(program(), {
      enabled: true,
      cardId: "sapphire",
      now: new Date("2026-07-26T08:00:00.000Z"),
    });
    const transaction = {
      id: "same-fingerprint",
      date: "2026-07-27",
      amount: 100,
      category: "dining",
      linkedCardId: "sapphire",
    };
    const legacy = updateLoyaltyCardEstimate(
      tracked,
      [chaseCard],
      [transaction],
      new Date("2026-07-27T12:00:00.000Z")
    );
    expect(legacy.program.cardEstimate?.estimatedPoints).toBe(300);

    const revoked = updateVerifiedLoyaltyCardEstimate(
      legacy.program,
      [chaseCard],
      [transaction],
      new Date("2026-07-27T12:05:00.000Z")
    );
    expect(revoked).toMatchObject({ counted: 0, excluded: 1, updated: true });
    expect(revoked.program.cardEstimate?.entries).toEqual([]);
    expect(getLoyaltyProgramDisplayBalance(revoked.program)).toBe(10000);
  });

  it("offers only linked cards that directly earn the balance currency", () => {
    const cards = [
      chaseCard,
      {
        id: "gold",
        institution: "American Express",
        name: "American Express Gold Card",
        _plaidAccountId: "plaid-gold",
      },
      {
        id: "manual-chase",
        institution: "Chase",
        name: "Chase Freedom Unlimited",
      },
    ];

    expect(getEligibleLoyaltyEstimateCards(cards, "CHASE_UR").map((card) => card.id)).toEqual(["sapphire"]);
    expect(getEligibleLoyaltyEstimateCards(cards, "HYATT_POINTS")).toEqual([]);
  });

  it("anchors on setup, effective-dates card changes, and resets on an official balance", () => {
    const started = configureLoyaltyCardEstimate(program(), {
      enabled: true,
      cardId: "sapphire",
      now: new Date("2026-07-12T16:00:00.000Z"),
    });

    expect(started.cardEstimate).toMatchObject({
      enabled: true,
      startsAfterDate: "2026-07-12",
      anchorReason: "initial",
      estimatedPoints: 0,
    });
    expect(getCurrentLoyaltyEstimateCardId(started)).toBe("sapphire");

    const switched = configureLoyaltyCardEstimate(started, {
      enabled: true,
      cardId: "freedom",
      now: new Date("2026-07-15T16:00:00.000Z"),
    });
    expect(switched.cardEstimate?.cardLinks).toEqual([
      { cardId: "sapphire", activeAfterDate: "2026-07-12", inactiveOnDate: "2026-07-15" },
      { cardId: "freedom", activeAfterDate: "2026-07-15", inactiveOnDate: null },
    ]);

    const switchedEstimate = requireCardEstimate(switched);
    const rebaselined = rebaselineLoyaltyProgramEstimate({
      ...switched,
      cardEstimate: {
        ...switchedEstimate,
        entries: [{
          transactionKey: "txn-old",
          sourceFingerprint: "source-old",
          cardId: "sapphire",
          date: "2026-07-14",
          points: 300,
          multiplier: 3,
          currency: "CHASE_UR",
          catalogVersion: "2026-07-10.1",
          category: "dining",
        }],
        estimatedPoints: 300,
        countedTransactionCount: 1,
      },
    }, 12500, new Date("2026-07-20T16:00:00.000Z"));

    expect(rebaselined.balance).toBe(12500);
    expect(rebaselined.cardEstimate).toMatchObject({
      anchorReason: "official_update",
      startsAfterDate: "2026-07-20",
      entries: [],
      estimatedPoints: 0,
      countedTransactionCount: 0,
    });
    expect(rebaselined.cardEstimate?.cardLinks).toEqual([
      { cardId: "freedom", activeAfterDate: "2026-07-20", inactiveOnDate: null },
    ]);
  });

  it("counts only later posted purchases on the exact card and reports silent exclusions", () => {
    const tracked = configureLoyaltyCardEstimate(program(), {
      enabled: true,
      cardId: "sapphire",
      now: new Date("2026-07-12T16:00:00.000Z"),
    });
    const result = updateLoyaltyCardEstimate(tracked, [chaseCard], [
      { id: "same-day", date: "2026-07-12", amount: 50, category: "dining", linkedCardId: "sapphire" },
      { id: "dining", date: "2026-07-13", amount: 100, category: "dining", merchantName: "Local Cafe", linkedCardId: "sapphire" },
      { id: "wrong-card", date: "2026-07-13", amount: 100, category: "dining", linkedCardId: "other-card" },
      { id: "pending", date: "2026-07-14", amount: 20, category: "dining", pending: true, linkedCardId: "sapphire" },
      { id: "payment", date: "2026-07-15", amount: 200, category: "payments", isCredit: true, linkedCardId: "sapphire" },
    ], new Date("2026-07-20T16:00:00.000Z"));

    expect(result).toMatchObject({ counted: 1, excluded: 2, updated: true });
    expect(result.program.cardEstimate?.estimatedPoints).toBe(300);
    expect(result.program.cardEstimate?.entries[0]).toMatchObject({
      date: "2026-07-13",
      points: 300,
      multiplier: 3,
      currency: "CHASE_UR",
    });
    expect(getLoyaltyProgramDisplayBalance(
      result.program,
      new Date("2026-07-20T16:00:00.000Z"),
      { evidenceMode: "manual-preview" }
    )).toBe(10300);
  });

  it("freezes unchanged rate snapshots but recomputes a user category correction", () => {
    const tracked = configureLoyaltyCardEstimate(program(), {
      enabled: true,
      cardId: "sapphire",
      now: new Date("2026-07-12T16:00:00.000Z"),
    });
    const transaction = {
      id: "purchase",
      date: "2026-07-13",
      amount: 100,
      category: "dining",
      merchantName: "Local Cafe",
      linkedCardId: "sapphire",
    };
    const first = updateLoyaltyCardEstimate(tracked, [chaseCard], [transaction], new Date("2026-07-20T16:00:00.000Z"));
    const firstEstimate = requireCardEstimate(first.program);
    const frozen = {
      ...first.program,
      cardEstimate: {
        ...firstEstimate,
        entries: firstEstimate.entries.map((entry) => ({ ...entry, points: 777 })),
        estimatedPoints: 777,
      },
    };

    const unchanged = updateLoyaltyCardEstimate(frozen, [chaseCard], [transaction], new Date("2026-07-21T16:00:00.000Z"));
    expect(unchanged.program.cardEstimate?.estimatedPoints).toBe(777);

    const corrected = updateLoyaltyCardEstimate(unchanged.program, [chaseCard], [{
      ...transaction,
      category: "travel",
    }], new Date("2026-07-22T16:00:00.000Z"));
    expect(corrected.program.cardEstimate?.estimatedPoints).toBe(200);
    expect(corrected.program.cardEstimate?.entries[0]?.multiplier).toBe(2);
  });

  it("falls back to base earn when category-cap availability is unknown", () => {
    const freedom = {
      id: "freedom",
      institution: "Chase",
      name: "Chase Freedom Flex",
      _plaidAccountId: "plaid-freedom",
      activeRotatingCategories: ["gas"],
    };
    const tracked = configureLoyaltyCardEstimate(program(), {
      enabled: true,
      cardId: "freedom",
      now: new Date("2026-07-01T16:00:00.000Z"),
    });
    const result = updateLoyaltyCardEstimate(tracked, [freedom], [{
      id: "gas",
      date: "2026-07-13",
      amount: 100,
      category: "gas",
      merchantName: "Fuel Stop",
      linkedCardId: "freedom",
    }], new Date("2026-07-20T16:00:00.000Z"));

    expect(result.program.cardEstimate?.estimatedPoints).toBe(100);
    expect(result.program.cardEstimate?.entries[0]?.multiplier).toBe(1);
  });
});
