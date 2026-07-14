import { describe, expect, it } from "vitest";

import {
  getLoyaltyProgramEstimatedValue,
  getLoyaltyProgramGateDecision,
  getLoyaltyProgramRiskDate,
  normalizeLoyaltyPrograms,
  summarizeLoyaltyPrograms,
} from "./loyaltyPrograms.js";
import { VALUATIONS, VALUATIONS_METADATA } from "./rewardsCatalog.js";

describe("loyalty programs", () => {
  it("normalizes local records and strips invalid expiration fields", () => {
    const programs = normalizeLoyaltyPrograms([
      { name: "  World   of Hyatt ", type: "hotel", balance: "12,500", expirationMode: "fixed", expiresAt: "2027-02-10" },
      { name: "Custom", type: "unknown", balance: -5, expirationMode: "none", expiresAt: "2027-01-01" },
    ]);
    expect(programs[0]).toMatchObject({ name: "World of Hyatt", balance: 12500, expiresAt: "2027-02-10" });
    expect(programs[1]).toMatchObject({ type: "other", balance: 0, expiresAt: null });
  });

  it("preserves a safe optional logo URL through normalization", () => {
    const [program] = normalizeLoyaltyPrograms([{
      name: "World of Hyatt",
      logoUrl: "https://images.example.com/hyatt.png",
    }]);

    expect(program?.logoUrl).toBe("https://images.example.com/hyatt.png");
    expect(normalizeLoyaltyPrograms([program])[0]?.logoUrl).toBe("https://images.example.com/hyatt.png");
    expect(normalizeLoyaltyPrograms([{ name: "Unsafe", logoUrl: "javascript:alert(1)" }])[0]?.logoUrl).toBeNull();
  });

  it("normalizes bank rewards and derives the displayed balance from frozen estimate entries", () => {
    const program = normalizeLoyaltyPrograms([{
      id: "ur",
      name: "Chase Ultimate Rewards",
      type: "bank",
      balance: 10000,
      rewardCurrency: "CHASE_UR",
      cardEstimate: {
        enabled: true,
        anchorId: "anchor-1",
        anchoredAt: "2026-07-12T16:00:00.000Z",
        startsAfterDate: "2026-07-12",
        anchorReason: "initial",
        cardLinks: [{ cardId: "sapphire", activeAfterDate: "2026-07-12", inactiveOnDate: null }],
        entries: [{
          transactionKey: "txn-1",
          sourceFingerprint: "source-1",
          cardId: "sapphire",
          date: "2026-07-13",
          points: 300,
          multiplier: 3,
          currency: "CHASE_UR",
          catalogVersion: "2026-07-12.1",
          category: "dining",
        }],
        estimatedPoints: 999,
        countedTransactionCount: 99,
        excludedTransactionCount: 2,
      },
    }])[0];

    expect(program).toMatchObject({
      type: "bank",
      cardEstimate: {
        estimatedPoints: 300,
        countedTransactionCount: 1,
        excludedTransactionCount: 2,
      },
    });
    expect(program && getLoyaltyProgramEstimatedValue(program).value).toBe(154.5);
  });

  it("migrates saved Alaska Mileage Plan identities to Atmos without dropping balances or currency", () => {
    const programs = normalizeLoyaltyPrograms([
      {
        id: "saved-alaska",
        catalogId: "alaska-mileage-plan",
        name: "Alaska Airlines Mileage Plan",
        type: "airline",
        balance: 42000,
        rewardCurrency: "ALASKA_MILES",
      },
      {
        id: "saved-alaska-currency",
        name: "My Alaska account",
        type: "airline",
        balance: 1500,
        rewardCurrency: "ALASKA_MILES",
      },
    ]);

    expect(programs[0]).toMatchObject({
      id: "saved-alaska",
      catalogId: "atmos-rewards",
      name: "Atmos Rewards",
      balance: 42000,
      rewardCurrency: "ALASKA_MILES",
    });
    expect(programs[1]).toMatchObject({
      id: "saved-alaska-currency",
      catalogId: "atmos-rewards",
      name: "My Alaska account",
      balance: 1500,
      rewardCurrency: "ALASKA_MILES",
    });
  });

  it("uses conservative Choice and Amtrak valuation defaults with reviewed source notes", () => {
    expect(VALUATIONS.CHOICE_POINTS).toBe(0.5);
    expect(VALUATIONS.AMTRAK_POINTS).toBe(1);
    expect(VALUATIONS_METADATA.CHOICE_POINTS).toMatchObject({ reviewedAt: "2026-07-13" });
    expect(VALUATIONS_METADATA.CHOICE_POINTS.source).toContain("choicehotels.com/choice-privileges/redeem-points");
    expect(VALUATIONS_METADATA.AMTRAK_POINTS).toMatchObject({ reviewedAt: "2026-07-13" });
    expect(VALUATIONS_METADATA.AMTRAK_POINTS.source).toContain("amtrak.com/guestrewards/ways-to-redeem");

    const [choice, amtrak] = normalizeLoyaltyPrograms([
      { name: "Choice Privileges", catalogId: "choice-privileges", rewardCurrency: "CHOICE_POINTS", balance: 10000 },
      { name: "Amtrak Guest Rewards", catalogId: "amtrak-guest-rewards", rewardCurrency: "AMTRAK_POINTS", balance: 2500 },
    ]);
    expect(choice && getLoyaltyProgramEstimatedValue(choice).value).toBe(50);
    expect(amtrak && getLoyaltyProgramEstimatedValue(amtrak).value).toBe(25);
  });

  it("computes inactivity risk dates deterministically across month ends", () => {
    const program = normalizeLoyaltyPrograms([{
      name: "Hotel points",
      expirationMode: "inactivity",
      lastActivityDate: "2026-01-31",
      inactivityMonths: 1,
    }])[0];
    expect(program && getLoyaltyProgramRiskDate(program)).toBe("2026-02-28");
  });

  it("uses shared custom valuations before catalog defaults", () => {
    const program = normalizeLoyaltyPrograms([{
      name: "Hyatt",
      catalogId: "world-of-hyatt",
      rewardCurrency: "HYATT_POINTS",
      balance: 10000,
    }])[0];
    expect(program && getLoyaltyProgramEstimatedValue(program).value).toBe(165);
    expect(program && getLoyaltyProgramEstimatedValue(program, { HYATT_POINTS: 2 }).value).toBe(200);
  });

  it("summarizes estimate value and nearest expiration risk", () => {
    const summary = summarizeLoyaltyPrograms([
      { name: "Hyatt", catalogId: "world-of-hyatt", balance: 10000, expirationMode: "fixed", expiresAt: "2026-08-01" },
      { name: "Marriott", catalogId: "marriott-bonvoy", balance: 20000, expirationMode: "fixed", expiresAt: "2026-07-20" },
    ], {}, new Date("2026-07-09T12:00:00Z"));
    expect(summary.estimatedValue).toBe(319);
    expect(summary.nearestRisk?.program.name).toBe("Marriott");
  });

  it("enforces the free program limit and Pro-only inactivity mode", () => {
    expect(getLoyaltyProgramGateDecision({ currentCount: 3, proEnabled: false })).toEqual({ allowed: false, reason: "program_limit" });
    expect(getLoyaltyProgramGateDecision({ currentCount: 1, proEnabled: false, wantsInactivityMode: true })).toEqual({ allowed: false, reason: "inactivity_pro" });
    expect(getLoyaltyProgramGateDecision({ currentCount: 99, proEnabled: true, wantsInactivityMode: true }).allowed).toBe(true);
  });
});
