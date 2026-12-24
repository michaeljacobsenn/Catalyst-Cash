import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

import {
  V53_AUTHORIZED_HASH, V53_CHAIN_POLICY, V53_CLASSPASS_OBSERVATION, validateDailyCatalogCensusAuthorization,
} from "./catalog-census-daily-catalog-authorization.mjs";
import { DEFAULT_ARTIFACT_PATH, validateCatalogCensusRoleMigration } from "./catalog-census-role-migration.mjs";
import { sha256Canonical } from "./catalog-maintenance-adapter-contracts.mjs";
import { retainedCensusChain } from "./test-helpers/census-retained-chain.mjs";

const root = path.resolve(import.meta.dirname, "..");
const read = (relative) => {
  const rawBytes = fs.readFileSync(path.join(root, relative));
  return { artifact: JSON.parse(rawBytes), rawBytes };
};
const candidate = read("catalog/census-role-migration-v53.1.json").artifact;
const previous = read(V53_CHAIN_POLICY.artifactPath);
const validate = (artifact, predecessorRawBytes = previous.rawBytes) => validateCatalogCensusRoleMigration({
  artifact, predecessorArtifact: previous.artifact, predecessorRawBytes, resolveChainedArtifact: read,
});
const rehash = ({ artifactCanonicalHash: _ignored, ...base }) => ({ ...base, artifactCanonicalHash: sha256Canonical(base) });

describe("exact daily catalog census successor", () => {
  it("extends the retained chain without removing or reclassifying anything", () => {
    expect(DEFAULT_ARTIFACT_PATH).toBe("catalog/census-role-migration-v53.1.json");
    expect(candidate.artifactCanonicalHash).toBe(V53_AUTHORIZED_HASH);
    expect(validate(candidate)).toEqual([]);
    expect(retainedCensusChain(root)).toMatchObject({ errors: [], paths: expect.arrayContaining([V53_CHAIN_POLICY.artifactPath]) });
    expect(candidate.reconciliation).toMatchObject({ removedUnitCount: 0, collapsedSourceUnitCount: 0, identityMappedUnitCount: 1 });
    expect(candidate.targetSnapshot.factUnitCount).toBe(candidate.sourceSnapshot.factUnitCount);
    expect(candidate.mappingGroups.every(({ sourceRole, targetRole }) => sourceRole === targetRole)).toBe(true);
    expect(candidate.additions.some(({ target }) => target.role === "CANONICAL_FACT")).toBe(false);
  });

  it("ties the one changed link to its observation", () => {
    expect(candidate.identityMappings).toHaveLength(1);
    expect(JSON.stringify(candidate.identityMappings)).toContain('"entityPath":"$/classpass"');
    expect(JSON.stringify(candidate)).toContain(`evidence:classpass-help-article-20261224#${sha256Canonical(V53_CLASSPASS_OBSERVATION)}`);
    const { CANCELLATION_LINKS } = JSON.parse(fs.readFileSync(path.join(root, "site/data/catalog.json")));
    expect(CANCELLATION_LINKS.classpass).toBe(V53_CLASSPASS_OBSERVATION.sourceUrl);
  });

  it.each([
    ["digest", (artifact) => { artifact.mappingGroups[0].units[0].targetValueHash = "0".repeat(64); }],
    ["role", (artifact) => { artifact.additions[0].target.role = "CANONICAL_FACT"; }],
    ["parent", (artifact) => { artifact.predecessorAttestation.rawSha256 = "0".repeat(64); }],
    ["source", (artifact) => { artifact.sourceAttestation.sourceCommit = "0".repeat(40); }],
    ["count", (artifact) => { artifact.reconciliation.removedUnitCount = 1; }],
  ])("refuses self-rehashed %s drift", (_label, change) => {
    const altered = structuredClone(candidate);
    change(altered);
    const substituted = rehash(altered);
    expect(validateDailyCatalogCensusAuthorization(substituted)).toEqual(["DAILY_CATALOG_CENSUS_EXACT_AUTHORIZATION_MISMATCH"]);
    expect(validate(substituted)).toContain("DAILY_CATALOG_CENSUS_EXACT_AUTHORIZATION_MISMATCH");
  });

  it("refuses changed predecessor bytes", () => {
    expect(validate(candidate, Buffer.concat([previous.rawBytes, Buffer.from("\n")]))).toContain("predecessorAttestation:RAW_HASH_MISMATCH");
  });
});
