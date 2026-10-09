import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { beforeAll, describe, expect, it } from "vitest";
import {
  runCatalogCensusRoleMigrationCheck,
  validateCatalogCensusRoleMigration,
} from "./catalog-census-role-migration.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (p) => fs.readFileSync(path.join(ROOT, p));
const hash = (bytes) => crypto.createHash("sha256").update(bytes).digest("hex");
const artifact = JSON.parse(read("catalog/census-role-migration-v25.1.json"));
const predecessorRawBytes = read("catalog/census-role-migration-v24.1.json");
const predecessorArtifact = JSON.parse(predecessorRawBytes);
const resolveChainedArtifact = (relative) => {
  try {
    const rawBytes = read(relative);
    return { artifact: JSON.parse(rawBytes), rawBytes };
  } catch {
    return null;
  }
};
let current;
beforeAll(() => { current = runCatalogCensusRoleMigrationCheck({ root: ROOT }); }, 180_000);

describe("v25.1 picker classification preserves inventory", () => {
  it("validates the immutable successor without any unit changes", () => {
    expect(validateCatalogCensusRoleMigration({
      artifact,
      predecessorArtifact,
      predecessorRawBytes,
      resolveChainedArtifact,
    })).toEqual([]);
    expect(artifact.reconciliation).toEqual({
      sourceUnitCount: 15432, targetUnitCount: 15432, unchangedUnitCount: 15432,
      mappedUnitCount: 0, identityMappedUnitCount: 0, collapsedSourceUnitCount: 0,
      addedUnitCount: 0, removedUnitCount: 0, mappingGroupCount: 0,
    });
    expect(artifact.sourceSnapshot.contractVersion).toBe("2026-08-20.1");
    expect(artifact.targetSnapshot.contractVersion).toBe("2026-09-07.1");
    expect(hash(read("catalog/census-role-migration-v24.1.json"))).toBe("56b52f04a92ca0b618dd30bc966a92b49a7ecfd44272a4b3072a5195b8bde1fb");
    expect(hash(read("catalog/sections/issuer-card-picker.json")))
      .toBe("9c5b091a8b32a3f4f193c303aa6759399bc2018f9c3b415fdbb5818355bf1e29");
  });

  it("keeps every picker identity and derived role", () => {
    const picker = current.summary.surfaces.find((row) => row.id === "ISSUER_CARD_PICKER");
    expect(picker.coverageUnitCount).toBe(19);
    expect(picker.coverageUnitHash).toBe("71f228fd463623ae4db9e79098874612af5731d15ecaf607066b6353e8332027");
    expect(picker.roleCounts).toEqual({ ASSET: 0, CANONICAL_DETERMINISTIC: 0,
      CANONICAL_FACT: 0, DERIVED: 19, REPLICA: 0 });
    expect(picker.classification).toBe("editorial");
  });
  it("limits the baseline successor to two metadata values with no identity loss", () => {
    const successor = JSON.parse(read("catalog/census-role-migration-v26.1.json"));
    expect(successor.reconciliation).toEqual({
      sourceUnitCount: 15432, targetUnitCount: 15432, unchangedUnitCount: 15430,
      mappedUnitCount: 2, identityMappedUnitCount: 0, collapsedSourceUnitCount: 0,
      addedUnitCount: 0, removedUnitCount: 0, mappingGroupCount: 1,
    });
    expect(hash(read("catalog/census-role-migration-v25.1.json")))
      .toBe("3d1dd8668415f08b8f9c8323c520ef785b3933b0a1c6e5c196889a8dd17a1328");
  });

});
