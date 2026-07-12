import { describe, expect, it } from "vitest";

import {
  getLoyaltyProgramEstimatedValue,
  getLoyaltyProgramGateDecision,
  getLoyaltyProgramRiskDate,
  normalizeLoyaltyPrograms,
  summarizeLoyaltyPrograms,
} from "./loyaltyPrograms.js";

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
