import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { deriveRewardsAvailabilityRecords } from "./rewardsRecordIdentity.js";
import { legacyRewardsRecordSubset, resolveRewardsRecordInventory } from "./rewardsRecordInventory.js";
import { resolveTrustedRewardsBaseline, rewardsBaselineReleaseDigest } from "./recordAvailability.js";

const records = deriveRewardsAvailabilityRecords(JSON.parse(
  readFileSync(new URL("../public/data/catalog.json", import.meta.url), "utf8")).REWARDS_CATALOG);
const clone = () => structuredClone(records);
const trusted = (rows) => resolveTrustedRewardsBaseline({ kind: "BUILT_IN", records: rows,
  releaseDigest: rewardsBaselineReleaseDigest({ kind: "BUILT_IN", records: rows }) });

describe("exact adopted rewards inventory", () => {
  it("accepts the intact legacy339 and only its adopted two-row341 extension", () => {
    const legacy = legacyRewardsRecordSubset(records);
    expect(resolveRewardsRecordInventory(legacy)).toMatchObject({ recordDenominator: 339,
      identitySetHash: "ee2047a74f42395fc808b5850c4301eaf4e6a11815b42d227c3720b7832567f4" });
    expect(resolveRewardsRecordInventory(records)).toMatchObject({ recordDenominator: 341,
      identitySetHash: "cf0bf341fe634e67401a7889a0cda90bc9ca16dddd20c4c4e109f21b25e9cb25" });
    expect(trusted(records).records).toHaveLength(341);
    expect(trusted(legacy)).toMatchObject({
      releaseDigest: "adf2ce299545c45a7c7ab939adb9ba4d6cb6977f4489e16d1008839d72aacb2a",
      recordSetHash: "b787f6aa97df6e0a8965d8ee2bd4d3b78d7af97c817c1946074999c3f7bc881e",
    });
    expect(trusted(legacy).records).toHaveLength(339);
  });
  it.each([
    ["same-count substitute", (rows) => { rows[0].recordId = "rewards-card:unapproved"; }],
    ["missing old member", (rows) => { rows.shift(); }],
    ["missing Freedom Q4", (rows) => { rows.splice(rows.findIndex((row) => row.recordId === "rotating:chase-freedom:2026-Q4"), 1); }],
    ["missing Flex Q4", (rows) => { rows.splice(rows.findIndex((row) => row.recordId === "rotating:chase-freedom-flex:2026-Q4"), 1); }],
    ["duplicate", (rows) => { rows[0] = structuredClone(rows[1]); }],
    ["third addition", (rows) => { rows.push({ ...rows[0], recordId: "rewards-card:extra" }); }],
    ["wrong surface", (rows) => { rows[0].surfaceId = "ROTATING_CATEGORIES"; }],
    ["substituted adopted value", (rows) => { rows.find((row) => row.recordId === "rotating:chase-freedom:2026-Q4").recordValueHash = "0".repeat(64); }],
  ])("refuses %s before baseline authority is issued", (_name, mutate) => {
    const rows = clone(); mutate(rows);
    expect(() => resolveRewardsRecordInventory(rows)).toThrow();
    expect(() => trusted(rows)).toThrow("trusted rewards baseline record closure is invalid");
  });
  it("refuses a forged legacy roster and a substituted baseline digest", () => {
    const legacy = legacyRewardsRecordSubset(records);
    legacy[0] = { ...legacy[0], recordId: "rewards-card:count-only" };
    expect(() => trusted(legacy)).toThrow("record closure is invalid");
    expect(() => resolveTrustedRewardsBaseline({ kind: "BUILT_IN", records,
      releaseDigest: "0".repeat(64) })).toThrow("trusted rewards baseline digest mismatch");
  });
});
