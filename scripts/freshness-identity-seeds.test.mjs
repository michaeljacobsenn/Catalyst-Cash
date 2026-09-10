import path from "node:path";
import { describe, expect, it } from "vitest";

import {
  PICKER_ROSTER_PATH,
  buildLocalIdentitySeeds,
  normalizeIdentity,
  readPickerRoster,
  recordIdForCatalogKey,
} from "./freshness-identity-seeds.mjs";

const ROOT = path.resolve(".");
const AS_OF = new Date("2026-09-08T12:00:00.000Z");
const COHORT_RECORD_IDS = [
  "rewards-card:american-express-business-green-rewards-card",
  "rewards-card:american-express-green-card",
  "rewards-card:amazon-visa",
  "rewards-card:brex-card",
  "rewards-card:cash-magnet-card",
  "rewards-card:choice-privileges-mastercard",
];

async function seedsFor(recordIds) {
  const report = await buildLocalIdentitySeeds({ root: ROOT, recordIds, asOf: AS_OF });
  return new Map(report.seeds.map((seed) => [seed.recordId, seed]));
}

describe("local identity seeds come from structured catalog data", () => {
  it("binds every seed to the exact roster bytes it came from", async () => {
    const { source } = readPickerRoster(ROOT);
    expect(source.path).toBe(PICKER_ROSTER_PATH);
    expect(source.sha256).toMatch(/^[a-f0-9]{64}$/);
    expect(source.trustClass).toBe("CURATED_EDITORIAL_ROSTER");
    const report = await buildLocalIdentitySeeds({
      root: ROOT, recordIds: ["rewards-card:cash-magnet-card"], asOf: AS_OF,
    });
    expect(report.source).toEqual(source);
    expect(report.seeds[0].source).toEqual(source);
    // A curated roster is neither evidence nor approval, whatever it resolves.
    expect(report.verifiedEvidence).toBe(false);
    expect(report.officialApproval).toBe(false);
    expect(report.limitations).toContain("CURATED_ROSTER_IS_NOT_OFFICIAL_EVIDENCE");
    expect(report.limitations).toContain("SEED_IS_NOT_SOURCE_DEBT_REDUCTION");
    expect(report.rosterAgeDays).toBeGreaterThan(0);
  });

  it("resolves the issuers the roster actually states", async () => {
    const seeds = await seedsFor([
      "rewards-card:cash-magnet-card",
      "rewards-card:amazon-visa",
    ]);
    // Both are products whose record id carries no issuer at all.
    expect(seeds.get("rewards-card:cash-magnet-card").issuerLabel).toBe("American Express");
    expect(seeds.get("rewards-card:amazon-visa").issuerLabel).toBe("Chase");
    for (const seed of seeds.values()) {
      expect(seed.status).toBe("ISSUER_IDENTITY_SEEDED");
      expect(seed.basis).toBe("LOCAL_IDENTITY_SEED");
      expect(seed.matches).toHaveLength(1);
      expect(seed.matches[0].rosterName).toBeTruthy();
      expect(seed.matches[0].canonicalCardKey).toBeTruthy();
    }
  });

  it("keeps personal and business variants distinct", async () => {
    const seeds = await seedsFor([
      "rewards-card:american-express-green-card",
      "rewards-card:american-express-business-green-rewards-card",
    ]);
    expect(seeds.get("rewards-card:american-express-green-card").variant).toBe("PERSONAL");
    expect(seeds.get("rewards-card:american-express-business-green-rewards-card").variant)
      .toBe("BUSINESS");
    expect(seeds.get("rewards-card:american-express-green-card").canonicalCardKey)
      .not.toBe(seeds.get("rewards-card:american-express-business-green-rewards-card").canonicalCardKey);
  });

  it("preserves an issuer transition instead of choosing a side", async () => {
    const seeds = await seedsFor(["rewards-card:choice-privileges-mastercard"]);
    const seed = seeds.get("rewards-card:choice-privileges-mastercard");
    expect(seed.status).toBe("ISSUER_IDENTITY_AMBIGUOUS");
    expect(seed.reasonCodes).toEqual(["MULTIPLE_ROSTER_ISSUERS"]);
    expect(seed.issuerLabel).toBeNull();
    expect(seed.candidateIssuerLabels).toEqual(["Barclays", "Wells Fargo"]);
    expect(seed.matches.length).toBeGreaterThan(1);
  });

  it("treats the roster's catch-all bucket as no issuer identity", async () => {
    const seeds = await seedsFor(["rewards-card:brex-card"]);
    const seed = seeds.get("rewards-card:brex-card");
    expect(seed.status).toBe("ISSUER_IDENTITY_NOT_ESTABLISHED");
    expect(seed.reasonCodes).toEqual(["ROSTER_ISSUER_UNNAMED"]);
    expect(seed.issuerLabel).toBeNull();
    // The roster entry is still retained, so the limitation is inspectable.
    expect(seed.matches[0].issuerLabel).toBe("Other");
  });

  it("reports a record the roster does not list at all", async () => {
    const seeds = await seedsFor(["rewards-card:not-a-real-product-fixture"]);
    const seed = seeds.get("rewards-card:not-a-real-product-fixture");
    expect(seed.status).toBe("ISSUER_IDENTITY_NOT_ESTABLISHED");
    expect(seed.reasonCodes).toEqual(["NO_ROSTER_ENTRY"]);
    expect(seed.matches).toEqual([]);
  });

  it("uses the census identity rule, so a seed names the same record", () => {
    expect(recordIdForCatalogKey("Cash Magnet Card")).toBe("rewards-card:cash-magnet-card");
    expect(normalizeIdentity("Lowe's Business Credit Card")).toBe("lowe-s-business-credit-card");
    expect(normalizeIdentity("Citi Rewards+ Card")).toBe("citi-rewards-plus-card");
  });

  it("accounts for every requested record exactly once", async () => {
    const recordIds = COHORT_RECORD_IDS;
    const report = await buildLocalIdentitySeeds({ root: ROOT, recordIds, asOf: AS_OF });
    expect(report.seeds).toHaveLength(recordIds.length);
    expect(new Set(report.seeds.map((seed) => seed.recordId)).size).toBe(recordIds.length);
    const counted = Object.values(report.counts).reduce((sum, value) => sum + value, 0);
    expect(counted).toBe(recordIds.length);
    expect(report.seedReportCanonicalHash).toMatch(/^[a-f0-9]{64}$/);
    await expect(buildLocalIdentitySeeds({ root: ROOT, recordIds: [...recordIds, recordIds[0]] }))
      .rejects.toThrow(/unique/);
  });
});
