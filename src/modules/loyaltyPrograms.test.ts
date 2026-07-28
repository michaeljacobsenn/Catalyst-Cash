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

  it("downgrades persisted record-bound claims to legacy unknown", () => {
    const [program] = normalizeLoyaltyPrograms([{
      name: "Forged points",
      catalogId: "chase-ultimate-rewards",
      rewardCurrency: "CHASE_UR",
      rewardCurrencySource: "record_bound",
      balance: 5000,
    }]);

    expect(program?.rewardCurrencySource).toBe("legacy_unknown");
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

  it("normalizes legacy estimate entries but excludes them from automatic value", () => {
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
    expect(program && getLoyaltyProgramEstimatedValue(
      program,
      {},
      undefined,
      { referenceDate: new Date("2026-07-27T12:00:00.000Z") }
    )).toMatchObject({
      value: 0,
      centsPerPoint: null,
      hasEstimate: false,
      verified: false,
      valuationStatus: "unavailable",
      valuationSource: "unavailable",
    });
    expect(program && getLoyaltyProgramEstimatedValue(
      program,
      {},
      undefined,
      {
        referenceDate: new Date("2026-07-27T12:00:00.000Z"),
        evidenceMode: "manual-preview",
      }
    )).toMatchObject({
      value: 154.5,
      centsPerPoint: 1.5,
      hasEstimate: true,
      verified: false,
      valuationStatus: "manual_estimate",
      valuationSource: "catalog_default",
      label: "Manual estimate",
    });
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
    expect(choice && getLoyaltyProgramEstimatedValue(choice)).toMatchObject({
      value: 0,
      hasEstimate: false,
      valuationStatus: "unavailable",
    });
    expect(amtrak && getLoyaltyProgramEstimatedValue(amtrak)).toMatchObject({
      value: 0,
      hasEstimate: false,
      valuationStatus: "unavailable",
    });
    expect(choice && getLoyaltyProgramEstimatedValue(
      choice,
      {},
      undefined,
      { evidenceMode: "manual-preview" }
    )).toMatchObject({ value: 50, verified: false, valuationStatus: "manual_estimate" });
    expect(amtrak && getLoyaltyProgramEstimatedValue(
      amtrak,
      {},
      undefined,
      { evidenceMode: "manual-preview" }
    )).toMatchObject({ value: 25, verified: false, valuationStatus: "manual_estimate" });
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

  it("keeps custom and catalog CPP values behind explicit manual preview", () => {
    const program = normalizeLoyaltyPrograms([{
      name: "Hyatt",
      catalogId: "world-of-hyatt",
      rewardCurrency: "HYATT_POINTS",
      balance: 10000,
    }])[0];
    expect(program && getLoyaltyProgramEstimatedValue(program)).toMatchObject({
      value: 0,
      hasEstimate: false,
      verified: false,
      valuationStatus: "unavailable",
    });
    expect(program && getLoyaltyProgramEstimatedValue(
      program,
      {},
      undefined,
      { evidenceMode: "manual-preview" }
    )).toMatchObject({
      value: 165,
      verified: false,
      valuationStatus: "manual_estimate",
      valuationSource: "catalog_default",
    });
    expect(program && getLoyaltyProgramEstimatedValue(
      program,
      { HYATT_POINTS: 2 },
      undefined,
      { evidenceMode: "manual-preview" }
    )).toMatchObject({
      value: 200,
      verified: false,
      usesCustomValuation: true,
      valuationStatus: "manual_estimate",
      valuationSource: "custom",
      label: "Manual estimate",
    });
  });

  it("treats a cash-denominated balance as identity-valued rather than estimated", () => {
    const program = normalizeLoyaltyPrograms([{
      name: "Cash rewards",
      rewardCurrency: "USD",
      rewardCurrencySource: "user_confirmed",
      balance: 250,
    }])[0];

    expect(program && getLoyaltyProgramEstimatedValue(program)).toMatchObject({
      value: 250,
      centsPerPoint: 100,
      hasEstimate: true,
      verified: true,
      valuationStatus: "verified",
      valuationSource: "cash_identity",
      label: "Verified cash value",
    });
  });

  it("keeps legacy explicit cash without provenance out of automatic value", () => {
    const program = normalizeLoyaltyPrograms([{
      name: "Legacy cash rewards",
      rewardCurrency: "USD",
      balance: 250,
    }])[0];

    expect(program?.rewardCurrencySource).toBe("legacy_unknown");
    expect(program && getLoyaltyProgramEstimatedValue(program)).toMatchObject({
      currency: "USD",
      value: 0,
      verified: false,
      valuationStatus: "unavailable",
    });
  });

  it("never promotes a catalog fallback identity into verified cash", () => {
    const program = normalizeLoyaltyPrograms([{
      name: "Marriott Bonvoy",
      catalogId: "marriott-bonvoy",
      rewardCurrency: "CASH",
      rewardCurrencySource: "catalog_reference",
      balance: 100000,
    }])[0];
    const maliciousCatalog = [{
      id: "marriott-bonvoy",
      name: "Marriott Bonvoy",
      type: "hotel" as const,
      currency: "CASH",
      defaultCentsPerPoint: 1,
      status: "active" as const,
      evidenceStatus: "VERIFIED" as const,
      recordBound: true,
    }];

    expect(program && getLoyaltyProgramEstimatedValue(
      program,
      {},
      maliciousCatalog,
    )).toMatchObject({
      currency: "CASH",
      value: 0,
      verified: false,
      valuationStatus: "unavailable",
    });
    expect(program && getLoyaltyProgramEstimatedValue(
      program,
      {},
      maliciousCatalog,
      { evidenceMode: "manual-preview" },
    )).toMatchObject({
      currency: "CASH",
      value: 1000,
      verified: false,
      valuationStatus: "manual_estimate",
    });
  });

  it("summarizes estimate value and nearest expiration risk", () => {
    const summary = summarizeLoyaltyPrograms([
      { name: "Hyatt", catalogId: "world-of-hyatt", balance: 10000, expirationMode: "fixed", expiresAt: "2026-08-01" },
      { name: "Marriott", catalogId: "marriott-bonvoy", balance: 20000, expirationMode: "fixed", expiresAt: "2026-07-20" },
    ], {}, new Date("2026-07-09T12:00:00Z"));
    expect(summary.estimatedValue).toBe(0);
    expect(summary.estimatedValueStatus).toBe("unavailable");
    expect(summary.nearestRisk?.program.name).toBe("Marriott");

    const manualPreview = summarizeLoyaltyPrograms([
      { name: "Hyatt", catalogId: "world-of-hyatt", balance: 10000, expirationMode: "fixed", expiresAt: "2026-08-01" },
      { name: "Marriott", catalogId: "marriott-bonvoy", balance: 20000, expirationMode: "fixed", expiresAt: "2026-07-20" },
    ], {}, new Date("2026-07-09T12:00:00Z"), { evidenceMode: "manual-preview" });
    expect(manualPreview.estimatedValue).toBe(319);
    expect(manualPreview.estimatedValueStatus).toBe("manual_estimate");
  });

  it("enforces the free program limit and Pro-only inactivity mode", () => {
    expect(getLoyaltyProgramGateDecision({ currentCount: 3, proEnabled: false })).toEqual({ allowed: false, reason: "program_limit" });
    expect(getLoyaltyProgramGateDecision({ currentCount: 1, proEnabled: false, wantsInactivityMode: true })).toEqual({ allowed: false, reason: "inactivity_pro" });
    expect(getLoyaltyProgramGateDecision({ currentCount: 99, proEnabled: true, wantsInactivityMode: true }).allowed).toBe(true);
  });
});
