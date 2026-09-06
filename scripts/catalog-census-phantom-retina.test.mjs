import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { beforeAll, describe, expect, it } from "vitest";

import {
  catalogCensusRoleMigrationValueHash,
  runCatalogCensusRoleMigrationCheck,
  validateCatalogCensusRoleMigration,
} from "./catalog-census-role-migration.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const readArtifact = (version) => {
  const rawBytes = fs.readFileSync(path.join(ROOT, `catalog/census-role-migration-v${version}.json`));
  return { artifact: JSON.parse(rawBytes), rawBytes };
};
const V20 = readArtifact("20.1");
const V21 = readArtifact("21.1");
const V22 = readArtifact("22.1");
const resolveChainedArtifact = (relative) => {
  try {
    const rawBytes = fs.readFileSync(path.join(ROOT, relative));
    return { artifact: JSON.parse(rawBytes), rawBytes };
  } catch {
    return null;
  }
};
let currentResult;
beforeAll(() => {
  currentResult = runCatalogCensusRoleMigrationCheck({ root: ROOT });
}, 180_000);

const rehash = (artifact) => {
  const body = { ...artifact };
  delete body.artifactCanonicalHash;
  artifact.artifactCanonicalHash = catalogCensusRoleMigrationValueHash(body);
  return artifact;
};

describe("immutable v22.1 phantom-retina census transition", () => {
  it("still validates as a chained transition with exact zero-loss metadata mappings", () => {
    // v22.1 is no longer the default current target — v23.1 succeeds it — but
    // its own transition must remain valid and byte-identical. This asserts the
    // artifact itself rather than whichever migration happens to be current, so
    // a later successor cannot quietly rewrite this one.
    expect(currentResult.ok).toBe(true);
    expect(currentResult.errors).toEqual([]);
    expect(validateCatalogCensusRoleMigration({
      artifact: V22.artifact,
      predecessorArtifact: V21.artifact,
      predecessorRawBytes: V21.rawBytes,
      resolveChainedArtifact,
    })).toEqual([]);
    expect(V22.artifact.migrationId).toBe("catalog-census-role-migration-v22.1");
    expect(V22.artifact.reconciliation).toEqual({
      sourceUnitCount: 15430,
      targetUnitCount: 15430,
      unchangedUnitCount: 15330,
      mappedUnitCount: 100,
      identityMappedUnitCount: 0,
      collapsedSourceUnitCount: 0,
      addedUnitCount: 0,
      removedUnitCount: 0,
      mappingGroupCount: 4,
    });
    expect(V22.artifact.mappingGroups.map((group) => [group.signal, group.origin, group.units.length]))
      .toEqual([
        ["payload:CARD_ART", "public/data/catalog.json", 44],
        ["payload:CARD_ART", "site/data/catalog.json", 44],
        ["collection:src/modules/cardArt/manifest.js#CARD_ART_MANIFEST", "src/modules/cardArt/manifest.js", 6],
        ["table:src/modules/cardArt/manifest.js#CARD_ART_MANIFEST", "src/modules/cardArt/manifest.js", 6],
      ]);
    for (const group of V22.artifact.mappingGroups) {
      expect(group.sourceSurfaceId).toBe("CARD_ART");
      expect(group.targetSurfaceId).toBe("CARD_ART");
      expect(group.changeKinds).toEqual(["VALUE_HASH_CHANGED"]);
      for (const unit of group.units) {
        expect(unit.sourceCanonicalUnitId).toBe(unit.targetCanonicalUnitId);
        expect(unit.sourceSemanticIdentityHash).toBe(unit.targetSemanticIdentityHash);
        expect(unit.sourceValueHash).not.toBe(unit.targetValueHash);
      }
    }
    // v22.1's target is no longer today's census; it is the state v23.1 starts
    // from. Asserting the chain is continuous keeps the same guarantee without
    // pinning this artifact as the current one forever.
    // v22.1's target is the state v23.1 starts from. Walking the chain keeps
    // that guarantee as successors accumulate, instead of pinning whichever
    // migration happens to be current.
    const v23 = readArtifact("23.1").artifact;
    expect(v23.sourceSnapshot.roleCounts).toEqual(V22.artifact.targetSnapshot.roleCounts);
    expect(v23.sourceSnapshot.coverageUnitHash).toBe(V22.artifact.targetSnapshot.coverageUnitHash);
    expect(v23.sourceSnapshot.roleBindingHash).toBe(V22.artifact.targetSnapshot.roleBindingHash);
    expect(v23.predecessorAttestation.artifactCanonicalHash).toBe(V22.artifact.artifactCanonicalHash);
  }, 180_000);

  it("pins the byte-identical v21.1 predecessor and its reproduced target", () => {
    expect(crypto.createHash("sha256").update(V21.rawBytes).digest("hex"))
      .toBe("d337b0ada4e321a3303c5dcadd71e9822693293fe4366f4b0dc943ce3dc5b92d");
    expect(V22.artifact.predecessorAttestation).toEqual({
      artifactPath: "catalog/census-role-migration-v21.1.json",
      rawSha256: "d337b0ada4e321a3303c5dcadd71e9822693293fe4366f4b0dc943ce3dc5b92d",
      artifactCanonicalHash: "98be05b65225503fcb20998f6b92664c91e7f5b11ec3630572d5d5b53d5f6c60",
      reproducedAtCommit: "b05c19fdd03454eac7401f2e716bd42526800d0d",
      reproducedTargetSnapshotHash: "1450b0f4b752ce40e3389fe4addc830243a30e9a7842857c6d490bce0bc6defc",
    });
  });

  it("rejects source or target snapshot tampering after hashes are recomputed", () => {
    const sourceTamper = rehash(structuredClone(V22.artifact));
    sourceTamper.sourceSnapshot.inventoryHash = "0".repeat(64);
    rehash(sourceTamper);
    expect(validateCatalogCensusRoleMigration({
      artifact: sourceTamper,
      predecessorArtifact: V21.artifact,
      predecessorRawBytes: V21.rawBytes,
      resolveChainedArtifact,
    })).toContain("sourceSnapshot:inventoryHash:PREDECESSOR_TARGET_MISMATCH");

    const result = currentResult;
    const targetTamper = structuredClone(V22.artifact);
    targetTamper.targetSnapshot.inventoryHash = "0".repeat(64);
    rehash(targetTamper);
    expect(validateCatalogCensusRoleMigration({
      artifact: targetTamper,
      summary: result.summary,
      predecessorArtifact: V21.artifact,
      predecessorRawBytes: V21.rawBytes,
      resolveChainedArtifact,
    })).toContain("TARGET_SNAPSHOT_MISMATCH inventoryHash");
  }, 180_000);

  it("rejects predecessor substitution and an omitted mapping after internal rehashing", () => {
    expect(validateCatalogCensusRoleMigration({
      artifact: V22.artifact,
      predecessorArtifact: V20.artifact,
      predecessorRawBytes: V20.rawBytes,
      resolveChainedArtifact,
    })).toEqual(expect.arrayContaining([
      "predecessorAttestation:RAW_HASH_MISMATCH",
      "predecessorAttestation:CANONICAL_HASH_MISMATCH",
    ]));

    const omitted = structuredClone(V22.artifact);
    omitted.mappingGroups[0].units.splice(0, 1);
    omitted.mappingCanonicalHash = catalogCensusRoleMigrationValueHash(omitted.mappingGroups);
    omitted.reconciliation.mappedUnitCount -= 1;
    rehash(omitted);
    const result = currentResult;
    expect(validateCatalogCensusRoleMigration({
      artifact: omitted,
      summary: result.summary,
      predecessorArtifact: V21.artifact,
      predecessorRawBytes: V21.rawBytes,
      resolveChainedArtifact,
    })).toEqual(expect.arrayContaining([
      "SOURCE_UNIT_SET_HASH_MISMATCH",
      "reconciliation:SOURCE_CLOSURE_MISMATCH",
      "reconciliation:TARGET_CLOSURE_MISMATCH",
    ]));
  }, 180_000);
});
