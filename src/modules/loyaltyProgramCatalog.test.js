import { afterEach, describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import {
  grantDecisionSectionRuntimeAuthorization,
  revokeAllDecisionSectionRuntimeAuthorizations,
  revokeDecisionSectionRuntimeAuthorization,
} from "../../shared/recordCurrentnessRuntime.js";

import {
  getActiveLoyaltyProgramCatalog,
  getBundledLoyaltyProgramCatalog,
  injectOTALoyaltyProgramCatalog,
  resetLoyaltyProgramCatalogToBundled,
} from "./loyaltyProgramCatalog.js";

afterEach(() => {
  revokeAllDecisionSectionRuntimeAuthorizations();
  resetLoyaltyProgramCatalogToBundled();
});

describe("loyalty program catalog", () => {
  it("ships transferable bank, hotel, airline, and rental programs", () => {
    const programs = getBundledLoyaltyProgramCatalog();
    expect(programs.every((program) => program.recordBound !== true)).toBe(true);
    expect(programs.map((program) => program.name)).toEqual(expect.arrayContaining([
      "Chase Ultimate Rewards",
      "American Express Membership Rewards",
      "Capital One Miles",
      "Citi ThankYou Points",
      "Bilt Points",
      "Wells Fargo Rewards",
      "Marriott Bonvoy",
      "World of Hyatt",
      "American Airlines AAdvantage",
      "National Emerald Club",
    ]));
    expect(programs.filter((program) => program.type === "bank").map((program) => program.currency)).toEqual([
      "CHASE_UR",
      "AMEX_MR",
      "CAPITAL_ONE",
      "CITI_TYP",
      "BILT",
      "WELLS_FARGO",
    ]);

    const expanded = new Map(programs.map((program) => [program.id, program]));
    const expectedPrograms = {
      "wyndham-rewards": { name: "Wyndham Rewards", type: "hotel", currency: "WYNDHAM", defaultCentsPerPoint: 0.67 },
      "choice-privileges": { name: "Choice Privileges", type: "hotel", currency: "CHOICE_POINTS", defaultCentsPerPoint: 0.5 },
      aeroplan: { name: "Aeroplan", type: "airline", currency: "AEROPLAN", defaultCentsPerPoint: 1.4 },
      "british-airways-club-avios": { name: "British Airways Club (Avios)", type: "airline", currency: "AVIOS", defaultCentsPerPoint: 1.3 },
      "amtrak-guest-rewards": { name: "Amtrak Guest Rewards", type: "other", currency: "AMTRAK_POINTS", defaultCentsPerPoint: 1 },
      "enterprise-plus": { name: "Enterprise Plus", type: "rental", currency: null, defaultCentsPerPoint: null },
      "avis-preferred": { name: "Avis Preferred", type: "rental", currency: null, defaultCentsPerPoint: null },
    };
    expect(programs).toHaveLength(25);
    expect(programs.filter((program) => program.evidenceStatus === "VERIFIED")).toHaveLength(18);
    expect(programs.filter((program) => program.evidenceStatus === "EVIDENCE_DEBT")).toHaveLength(7);
    expect(programs.every((program) => program.source?.startsWith("https://") && program.secondarySource?.startsWith("https://"))).toBe(true);
    expect(programs.filter((program) => program.evidenceStatus === "VERIFIED")
      .every((program) => program.lastReviewed === "2026-07-26" && !program.evidenceDebtReason)).toBe(true);
    expect(programs.filter((program) => program.evidenceStatus === "EVIDENCE_DEBT")
      .every((program) => !program.lastReviewed && Boolean(program.evidenceDebtReason))).toBe(true);
    expect(expanded.get("world-of-hyatt")).toMatchObject({ evidenceStatus: "EVIDENCE_DEBT" });
    expect(expanded.get("marriott-bonvoy")).toMatchObject({
      evidenceStatus: "VERIFIED",
      lastReviewed: "2026-07-26",
    });
    for (const [id, expected] of Object.entries(expectedPrograms)) {
      const program = expanded.get(id);
      expect(program).toMatchObject(expected);
      expect(program?.logoUrl).toMatch(/^\/img\/loyalty-logos\/[a-z0-9-]+\.webp$/);
      expect(fs.existsSync(path.resolve(process.cwd(), "site", `.${program?.logoUrl}`))).toBe(true);
    }

    expect(expanded.has("alaska-mileage-plan")).toBe(false);
    expect(expanded.get("atmos-rewards")).toMatchObject({
      name: "Atmos Rewards",
      currency: "ALASKA_MILES",
      aliases: ["Alaska Mileage Plan", "Alaska Airlines Mileage Plan"],
      logoUrl: "/img/loyalty-logos/atmos-rewards.webp",
    });
  });

  it("hot-swaps a valid OTA payload and rejects malformed replacements", () => {
    expect(injectOTALoyaltyProgramCatalog([
      {
        id: "test-program",
        name: "Test Program",
        type: "other",
        currency: "TEST_POINTS",
        defaultCentsPerPoint: 1.2,
        aliases: ["Legacy Test"],
        logoUrl: "https://catalystcash.app/img/loyalty-logos/test-program.0123456789ab.webp",
        source: "https://program.example.test/overview",
        secondarySource: "https://program.example.test/terms",
        lastReviewed: "2026-07-26",
        status: "active",
        evidenceScope: "official-program-identity-currency-and-rules",
        evidenceStatus: "VERIFIED",
      },
    ])).toBe(true);
    expect(getActiveLoyaltyProgramCatalog()).toHaveLength(1);
    expect(getActiveLoyaltyProgramCatalog()[0]).toMatchObject({
      aliases: ["Legacy Test"],
      logoUrl: "https://catalystcash.app/img/loyalty-logos/test-program.0123456789ab.webp",
    });
    expect(getActiveLoyaltyProgramCatalog()[0].recordBound).toBeUndefined();

    expect(grantDecisionSectionRuntimeAuthorization({
      payloadKey: "LOYALTY_PROGRAMS",
      releaseId: "loyalty-runtime-test",
      payloadValueHash: "a".repeat(64),
      expiresAt: new Date(Date.now() + 60_000).toISOString(),
    })).toBe(true);
    expect(getActiveLoyaltyProgramCatalog()[0].recordBound).toBe(true);
    revokeDecisionSectionRuntimeAuthorization("LOYALTY_PROGRAMS");
    expect(getActiveLoyaltyProgramCatalog()[0].recordBound).toBeUndefined();

    expect(injectOTALoyaltyProgramCatalog([{ id: "bad", name: "Bad", type: "unknown" }])).toBe(false);
    expect(getActiveLoyaltyProgramCatalog()[0]?.id).toBe("test-program");
  });

  it("accepts explicit source-access debt without presenting it as freshly reviewed", () => {
    expect(injectOTALoyaltyProgramCatalog([
      {
        id: "blocked-program",
        name: "Blocked Program",
        type: "other",
        currency: "BLOCKED_POINTS",
        defaultCentsPerPoint: 1,
        source: "https://program.example.test/overview",
        secondarySource: "https://program.example.test/terms",
        status: "active",
        evidenceScope: "official-program-identity-currency-and-rules",
        evidenceStatus: "EVIDENCE_DEBT",
        evidenceDebtReason: "official sources blocked deterministic retrieval",
      },
    ])).toBe(true);
    expect(getActiveLoyaltyProgramCatalog()[0]).toMatchObject({
      evidenceStatus: "EVIDENCE_DEBT",
      evidenceDebtReason: "official sources blocked deterministic retrieval",
    });
    expect(getActiveLoyaltyProgramCatalog()[0].lastReviewed).toBeUndefined();
  });
});
