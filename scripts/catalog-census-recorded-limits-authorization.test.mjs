import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

import {
  V54_AUTHORIZED_HASH, V54_CHAIN_POLICY, validateRecordedLimitsCensusAuthorization,
} from "./catalog-census-recorded-limits-authorization.mjs";
import { DEFAULT_ARTIFACT_PATH, validateCatalogCensusRoleMigration } from "./catalog-census-role-migration.mjs";
import { sha256Canonical } from "./catalog-maintenance-adapter-contracts.mjs";
import { retainedCensusChain } from "./test-helpers/census-retained-chain.mjs";

const root = path.resolve(import.meta.dirname, "..");
const read = (relative) => {
  const rawBytes = fs.readFileSync(path.join(root, relative));
  return { artifact: JSON.parse(rawBytes), rawBytes };
};
const candidate = read("catalog/census-role-migration-v54.1.json").artifact;
const previous = read(V54_CHAIN_POLICY.artifactPath);
const validate = (artifact, predecessorRawBytes = previous.rawBytes) => validateCatalogCensusRoleMigration({
  artifact, predecessorArtifact: previous.artifact, predecessorRawBytes, resolveChainedArtifact: read,
});
const rehash = ({ artifactCanonicalHash: _ignored, ...base }) => ({ ...base, artifactCanonicalHash: sha256Canonical(base) });

describe("exact census successor for the recorded limits", () => {
  it("extends the retained chain without adding, removing or reclassifying anything", () => {
    expect(DEFAULT_ARTIFACT_PATH).toBe("catalog/census-role-migration-v54.1.json");
    expect(candidate.artifactCanonicalHash).toBe(V54_AUTHORIZED_HASH);
    expect(validate(candidate)).toEqual([]);
    expect(retainedCensusChain(root)).toMatchObject({ errors: [], paths: expect.arrayContaining([V54_CHAIN_POLICY.artifactPath]) });
    expect(candidate.reconciliation).toMatchObject({ removedUnitCount: 0, collapsedSourceUnitCount: 0, identityMappedUnitCount: 0 });
    expect(candidate.targetSnapshot.factUnitCount).toBe(candidate.sourceSnapshot.factUnitCount);
    expect(candidate.additions).toEqual([]);
    expect(candidate.mappingGroups.every(({ sourceRole, targetRole }) => sourceRole === targetRole)).toBe(true);
  });

  it("changes only the pinned starting catalog and the merchant name rules", () => {
    const changed = candidate.mappingGroups.flatMap(({ signal, units }) => units.map((unit) => [signal, unit]))
      .filter(([, unit]) => unit.sourceValueHash !== unit.targetValueHash);
    expect(changed.map(([signal, { entityPath }]) => `${signal} ${entityPath}`).sort()).toEqual([
      "config:worker/wrangler.toml#[vars].CATALOG_PIPELINE_RELEASE_HASH $config/[vars].CATALOG_PIPELINE_RELEASE_HASH",
      "payload:MERCHANT_IDENTITY_RULES $/brandAliases",
      "payload:MERCHANT_IDENTITY_RULES $/dataVersion",
      "table:shared/merchantIdentityRulesBundled.js#snapshot $/brandAliases",
      "table:shared/merchantIdentityRulesBundled.js#snapshot $/dataVersion",
    ]);
  });

  it.each([
    ["digest", (artifact) => { artifact.mappingGroups[0].units[0].targetValueHash = "0".repeat(64); }],
    ["parent", (artifact) => { artifact.predecessorAttestation.rawSha256 = "0".repeat(64); }],
    ["source", (artifact) => { artifact.sourceAttestation.sourceCommit = "0".repeat(40); }],
    ["count", (artifact) => { artifact.reconciliation.removedUnitCount = 1; }],
  ])("refuses self-rehashed %s drift", (_label, change) => {
    const altered = structuredClone(candidate);
    change(altered);
    const substituted = rehash(altered);
    expect(validateRecordedLimitsCensusAuthorization(substituted)).toEqual(["RECORDED_LIMITS_CENSUS_EXACT_AUTHORIZATION_MISMATCH"]);
    expect(validate(substituted)).toContain("RECORDED_LIMITS_CENSUS_EXACT_AUTHORIZATION_MISMATCH");
  });

  it("refuses changed predecessor bytes", () => {
    expect(validate(candidate, Buffer.concat([previous.rawBytes, Buffer.from("\n")]))).toContain("predecessorAttestation:RAW_HASH_MISMATCH");
  });
});
