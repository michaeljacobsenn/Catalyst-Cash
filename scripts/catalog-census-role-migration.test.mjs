import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

import {
  buildCatalogCensusRoleMigrationArtifact,
  catalogCensusRoleMigrationValueHash,
  runCatalogCensusRoleMigrationCheck,
  validateCatalogCensusRoleMigration,
} from "./catalog-census-role-migration.mjs";
import {
  buildCatalogFloorMigrationAuthorization,
  buildSurfaceInventoryFloorBaseline,
  catalogFloorAcceptanceHash,
  evaluateSurfaceInventoryFloors,
} from "./catalog-surface-floors.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const V19_RAW_BYTES = fs.readFileSync(
  path.join(ROOT, "catalog/census-role-migration-v19.1.json"),
);
const ARTIFACT = JSON.parse(V19_RAW_BYTES.toString("utf8"));
const V20_RAW_BYTES = fs.readFileSync(
  path.join(ROOT, "catalog/census-role-migration-v20.1.json"),
);
const V20_ARTIFACT = JSON.parse(V20_RAW_BYTES.toString("utf8"));
const V21_ARTIFACT = JSON.parse(
  fs.readFileSync(path.join(ROOT, "catalog/census-role-migration-v21.1.json"), "utf8"),
);

function groupedTargets(artifact = ARTIFACT) {
  return artifact.mappingGroups.flatMap((group) => group.units.map((unit) => ({
    coverageUnitId: unit.coverageUnitId,
    canonicalUnitId: unit.targetCanonicalUnitId,
    role: group.targetRole,
    reasons: group.reasons,
    valueHash: unit.targetValueHash,
  })));
}

function countedTargetUnits(artifact = ARTIFACT) {
  return [
    ...groupedTargets(artifact),
    ...artifact.identityMappings.map((mapping) => ({
      coverageUnitId: mapping.target.coverageUnitId,
      canonicalUnitId: mapping.target.canonicalUnitId,
      role: mapping.target.role,
      reasons: mapping.reasons,
      valueHash: mapping.target.valueHash,
    })),
    ...artifact.additions.map((addition) => ({
      coverageUnitId: addition.target.coverageUnitId,
      canonicalUnitId: addition.target.canonicalUnitId,
      role: addition.target.role,
      reasons: [addition.reason],
      valueHash: addition.target.valueHash,
    })),
  ];
}

function fixtureHash(value) {
  return crypto.createHash("sha256").update(String(value)).digest("hex");
}

function fixtureSummary(units, label) {
  const roleNames = ["ASSET", "CANONICAL_DETERMINISTIC", "CANONICAL_FACT", "DERIVED", "REPLICA"];
  const roleCounts = Object.fromEntries(roleNames.map((role) => [
    role,
    units.filter((unit) => unit.role === role).length,
  ]));
  return {
    censusSchemaVersion: 11,
    contractVersion: label,
    inventoryMetricVersion: "catalog-semantic-entities-v9",
    inventoryHash: fixtureHash(label + ":inventory"),
    coverageUnitCount: units.length,
    coverageUnitHash: fixtureHash(label + ":coverage"),
    factUnitCount: roleCounts.CANONICAL_FACT,
    factUnitHash: fixtureHash(label + ":fact"),
    deterministicUnitCount: roleCounts.CANONICAL_DETERMINISTIC,
    deterministicUnitHash: fixtureHash(label + ":deterministic"),
    derivedUnitCount: roleCounts.DERIVED,
    derivedUnitHash: fixtureHash(label + ":derived"),
    replicaUnitCount: roleCounts.REPLICA,
    replicaUnitHash: fixtureHash(label + ":replica"),
    assetUnitCount: roleCounts.ASSET,
    assetUnitHash: fixtureHash(label + ":asset"),
    roleCounts,
    roleBindingHash: fixtureHash(label + ":role-binding"),
    surfaces: [{
      id: "APP_RUNTIME_CONFIG",
      inventoryMetric: { coverageUnits: units },
    }],
  };
}

function fixtureUnit({
  signal,
  entityPath,
  role,
  canonicalSignal = null,
  canonicalUnitId = null,
  valueLabel = entityPath,
}) {
  const id = "cu:" + fixtureHash([signal, entityPath, role].join("|"));
  return {
    id,
    signal,
    origin: "worker/src/lib/runtimeConfig.js",
    entityPath,
    role,
    canonicalSignal,
    canonicalUnitId:
      ["CANONICAL_FACT", "CANONICAL_DETERMINISTIC"].includes(role)
        ? id
        : canonicalUnitId,
    semanticIdentityHash: fixtureHash([signal, entityPath].join("|")),
    valueHash: fixtureHash(valueLabel),
  };
}

function buildChainedFixture() {
  const coreNames = [
    "IDENTITY_SESSION_SECRET",
    "OPENAI_API_KEY",
    "REVENUECAT_SECRET_KEY",
    "RC_API_KEY",
    "REVENUECAT_WEBHOOK_AUTH_TOKEN",
    "PLAID_CLIENT_ID",
    "PLAID_SECRET",
  ];
  const catalogNames = [
    "CATALOG_CONTROL_HEARTBEAT_TOKEN",
    "CATALOG_SIGNING_P256_PRIVATE_KEY_PKCS8_B64URL",
    "CATALOG_PUBLIC_SOURCE_CANONICAL_HASH",
    "CATALOG_SIGNING_KEY_ID",
    "CATALOG_CONTROL_STATUS_TOKEN",
    "DISCORD_CATALOG_CONTROL_WEBHOOK_URL",
  ];
  const sourceSignal = "table:worker/src/lib/runtimeConfig.js#REQUIRED_WORKER_SECRETS";
  const coreSignal = "table:worker/src/lib/runtimeConfig.js#CORE_LIVENESS_WORKER_SECRET_NAMES";
  const catalogSignal =
    "collection:worker/src/lib/runtimeConfig.js#CATALOG_READINESS_WORKER_BINDING_NAMES";
  const replicaSignal =
    "table:worker/src/lib/runtimeConfig.js#CATALOG_READINESS_WORKER_BINDING_NAMES";
  const sourceUnits = [...coreNames, ...catalogNames].map((name) => fixtureUnit({
    signal: sourceSignal,
    entityPath: "$/@value=" + name,
    role: "CANONICAL_DETERMINISTIC",
    valueLabel: name,
  }));
  const canonicalTargets = [...coreNames, ...catalogNames].map((name) => fixtureUnit({
    signal: coreNames.includes(name) ? coreSignal : catalogSignal,
    entityPath: "$/@value=" + name,
    role: "CANONICAL_DETERMINISTIC",
    valueLabel: name,
  }));
  const canonicalByName = new Map(canonicalTargets.map((unit) => [
    unit.entityPath.replace(/^\$\/@value=/, ""),
    unit,
  ]));
  const replicaTargets = catalogNames.map((name) => fixtureUnit({
    signal: replicaSignal,
    entityPath: "$/@value=" + name,
    role: "REPLICA",
    canonicalSignal: catalogSignal,
    canonicalUnitId: canonicalByName.get(name).id,
    valueLabel: name,
  }));
  const derivedTargets = ["$/@spread=0", "$/@spread=1"].map((entityPath) => fixtureUnit({
    signal: sourceSignal,
    entityPath,
    role: "DERIVED",
  }));
  const sourceSummary = fixtureSummary(sourceUnits, "fixture-source");
  const targetSummary = fixtureSummary(
    [...canonicalTargets, ...replicaTargets, ...derivedTargets],
    "fixture-target",
  );
  const predecessorArtifact = buildCatalogCensusRoleMigrationArtifact({
    sourceSummary,
    targetSummary: sourceSummary,
    sourceCommit: "62009a37ee3b47b6c906e6198b5f8daa75976031",
    targetBaseCommit: "62009a37ee3b47b6c906e6198b5f8daa75976031",
    baselineCanonicalHash: fixtureHash("predecessor-baseline"),
    migrationId: "fixture-predecessor",
  });
  const predecessorRawBytes = Buffer.from(JSON.stringify(predecessorArtifact, null, 2) + "\n");
  const chainPolicy = {
    artifactPath: "catalog/census-role-migration-v19.1.json",
    rawSha256: crypto.createHash("sha256").update(predecessorRawBytes).digest("hex"),
    artifactCanonicalHash: predecessorArtifact.artifactCanonicalHash,
    reproducedAtCommit: "82ea5b8fbd5b97649ffb2edde81f47573d61324d",
  };
  const predecessorAttestation = {
    ...chainPolicy,
    reproducedTargetSnapshotHash:
      catalogCensusRoleMigrationValueHash(predecessorArtifact.targetSnapshot),
  };
  const identityRemaps = [...coreNames, ...catalogNames].map((name) => ({
    source: { signal: sourceSignal, entityPath: "$/@value=" + name },
    target: {
      signal: coreNames.includes(name) ? coreSignal : catalogSignal,
      entityPath: "$/@value=" + name,
    },
    reasons: ["CONTENT_PRESERVED_IDENTITY_CHANGE"],
    rationale: "Preserves the exact governed runtime binding leaf under its explicit cohort.",
  }));
  const artifact = buildCatalogCensusRoleMigrationArtifact({
    sourceSummary,
    targetSummary,
    sourceCommit: chainPolicy.reproducedAtCommit,
    targetBaseCommit: "071b77b265aeebeaffb2a99e20319321075f8064",
    baselineCanonicalHash: predecessorArtifact.artifactCanonicalHash,
    migrationId: "catalog-census-role-migration-v20.1",
    predecessorAttestation,
    identityRemaps,
  });
  return {
    artifact,
    chainPolicy,
    predecessorArtifact,
    predecessorRawBytes,
  };
}

describe("v19.1 catalog census role migration provenance", () => {
  it("reconciles current origin/main to the live v19.1 tree with zero unexplained loss", () => {
    expect(crypto.createHash("sha256").update(V19_RAW_BYTES).digest("hex"))
      .toBe("6b0b3b5572e55030d9e54b95990fcc9fb26cc113f5e8fb7ed575b8c2d37eb066");
    expect(validateCatalogCensusRoleMigration({ artifact: ARTIFACT })).toEqual([]);
    expect(ARTIFACT).toMatchObject({
      schemaVersion: 3,
      sourceSnapshot: {
        sourceCommit: "62009a37ee3b47b6c906e6198b5f8daa75976031",
        coverageUnitCount: 15324,
        inventoryHash: "48eab57dd04d2ddd476265b0aa2927edaeaf2f28f4bff66fe75092265c23f6ea",
        baselineCanonicalHash: "faea44313e5b275e6b4324cbe68c2b5be9795d41296328090b3c370a0657058d",
      },
      targetSnapshot: {
        targetBaseCommit: "62009a37ee3b47b6c906e6198b5f8daa75976031",
        coverageUnitCount: 15407,
      },
      reconciliation: {
        sourceUnitCount: 15324,
        targetUnitCount: 15407,
        mappedUnitCount: 5800,
        identityMappedUnitCount: 49,
        collapsedSourceUnitCount: 27,
        addedUnitCount: 110,
        removedUnitCount: 0,
      },
    });
    const regularMappedCount = ARTIFACT.reconciliation.mappedUnitCount
      - ARTIFACT.reconciliation.collapsedSourceUnitCount;
    expect(ARTIFACT.reconciliation.unchangedUnitCount + ARTIFACT.reconciliation.mappedUnitCount)
      .toBe(ARTIFACT.reconciliation.sourceUnitCount);
    expect(ARTIFACT.reconciliation.unchangedUnitCount + regularMappedCount + ARTIFACT.reconciliation.addedUnitCount)
      .toBe(ARTIFACT.reconciliation.targetUnitCount);
  });

  it("keeps the v20.1 predecessor immutable and exactly pinned", () => {
    expect(crypto.createHash("sha256").update(V20_RAW_BYTES).digest("hex"))
      .toBe("66c4f0f175f6d8b5f765a41c9764a9f8c170b14c856dbb715652a578a38ff726");
    expect(V20_ARTIFACT.artifactCanonicalHash)
      .toBe("d3fd407d509679c8afa340159e424cebfa7c1905a6fee23851edd9ddd47a5c93");
    expect(V20_ARTIFACT.targetSnapshot.targetBaseCommit)
      .toBe("17dc92e9f9e972deab3a6acc64378f0f1d00ebd8");
    expect(V20_ARTIFACT.targetSnapshot.coverageUnitCount).toBe(15415);
    expect(V20_ARTIFACT.identityMappings).toHaveLength(13);
    expect(V20_ARTIFACT.additions.filter((row) => row.target.role === "REPLICA"))
      .toHaveLength(6);
    expect(V20_ARTIFACT.additions.filter((row) => row.target.role === "DERIVED"))
      .toHaveLength(2);
    expect(V20_ARTIFACT.reconciliation.removedUnitCount).toBe(0);
  });

  it("defaults to the chained v21.1 artifact and matches the integrated worktree", () => {
    const result = runCatalogCensusRoleMigrationCheck({ root: ROOT });
    expect(result.errors).toEqual([]);
    expect(result.ok).toBe(true);
    expect(result.artifact).toEqual(V21_ARTIFACT);
    expect(result.artifact.migrationId).toBe("catalog-census-role-migration-v21.1");
    expect(result.artifact.predecessorAttestation.artifactPath)
      .toBe("catalog/census-role-migration-v20.1.json");
    expect(result.artifact.predecessorAttestation.rawSha256)
      .toBe("66c4f0f175f6d8b5f765a41c9764a9f8c170b14c856dbb715652a578a38ff726");
    expect(result.artifact.predecessorAttestation.artifactCanonicalHash)
      .toBe("d3fd407d509679c8afa340159e424cebfa7c1905a6fee23851edd9ddd47a5c93");
    expect(result.artifact.sourceSnapshot.coverageUnitCount).toBe(15415);
    expect(result.summary.coverageUnitCount).toBe(15430);
    expect(result.summary.inventoryHash).toBe(V21_ARTIFACT.targetSnapshot.inventoryHash);
    expect(result.summary.roleBindingHash)
      .toBe(V21_ARTIFACT.targetSnapshot.inventoryRoleBindingHash);
    expect(result.artifact.targetSnapshot.roleCounts).toEqual({
      ASSET: 786,
      CANONICAL_DETERMINISTIC: 3500,
      CANONICAL_FACT: 2519,
      DERIVED: 6533,
      REPLICA: 2092,
    });
    expect(result.artifact.additions).toHaveLength(15);
    expect(result.artifact.additions.filter((row) => row.target.role === "CANONICAL_DETERMINISTIC"))
      .toHaveLength(12);
    expect(result.artifact.additions.filter((row) => row.target.role === "DERIVED"))
      .toHaveLength(3);
    expect(result.artifact.identityMappings).toEqual([]);
    expect(result.artifact.collapseMappings).toEqual([]);
    expect(result.artifact.reconciliation.removedUnitCount).toBe(0);
    expect(result.artifact.reconciliation.unchangedUnitCount
      + result.artifact.reconciliation.mappedUnitCount)
      .toBe(result.artifact.reconciliation.sourceUnitCount);
  }, 180_000);

  // Every chain control lives behind schemaVersion 4. A downgrade to 3 would
  // otherwise skip predecessor pinning, chain verification and the migrationId
  // policy lookup while still reporting a green gate.
  it("rejects a schemaVersion 3 downgrade of the pinned artifact", () => {
    const downgraded = structuredClone(V21_ARTIFACT);
    delete downgraded.predecessorAttestation;
    downgraded.schemaVersion = 3;
    const v3SourceKeys = Object.keys(ARTIFACT.sourceSnapshot);
    downgraded.sourceSnapshot = Object.fromEntries(
      v3SourceKeys
        .filter((key) => key in downgraded.sourceSnapshot)
        .map((key) => [key, downgraded.sourceSnapshot[key]]),
    );
    delete downgraded.artifactCanonicalHash;
    downgraded.artifactCanonicalHash = catalogCensusRoleMigrationValueHash(downgraded);

    const artifactPath = path.join(
      fs.mkdtempSync(path.join(os.tmpdir(), "catalog-census-role-migration-")),
      "downgraded.json",
    );
    fs.writeFileSync(artifactPath, JSON.stringify(downgraded, null, 2) + "\n");
    try {
      const result = runCatalogCensusRoleMigrationCheck({ root: ROOT, artifactPath });
      expect(result.ok).toBe(false);
      expect(result.errors).toEqual(["CHAINED_ARTIFACT_REQUIRED"]);
    } finally {
      fs.rmSync(path.dirname(artifactPath), { recursive: true, force: true });
    }
  }, 180_000);

  it("fails closed when a chained artifact has no pinned chain policy", () => {
    const unknown = structuredClone(V21_ARTIFACT);
    unknown.migrationId = "catalog-census-role-migration-v99.9";
    unknown.artifactCanonicalHash = catalogCensusRoleMigrationValueHash(
      Object.fromEntries(Object.entries(unknown).filter(([key]) => key !== "artifactCanonicalHash")),
    );
    expect(validateCatalogCensusRoleMigration({
      artifact: unknown,
      predecessorArtifact: V20_ARTIFACT,
      predecessorRawBytes: V20_RAW_BYTES,
    })).toEqual(["artifact.migrationId:UNKNOWN_CHAIN_POLICY"]);
  });

  it("verifies the whole chain, rejecting a tampered v20.1 predecessor", () => {
    const tampered = structuredClone(V20_ARTIFACT);
    tampered.reconciliation.removedUnitCount = 1;
    expect(validateCatalogCensusRoleMigration({
      artifact: V21_ARTIFACT,
      predecessorArtifact: tampered,
      predecessorRawBytes: Buffer.from(JSON.stringify(tampered)),
      resolveChainedArtifact: () => ({ artifact: ARTIFACT, rawBytes: V19_RAW_BYTES }),
    })).toEqual(expect.arrayContaining(["predecessorAttestation:PREDECESSOR_INVALID"]));
  });

  it("keeps replicas outside the canonical-fact denominator", () => {
    const replicas = countedTargetUnits().filter((unit) => unit.role === "REPLICA");
    expect(replicas).toHaveLength(ARTIFACT.targetSnapshot.replicaUnitCount);
    for (const replica of replicas) {
      expect(replica.canonicalUnitId).toMatch(/^cu:[a-f0-9]{64}$/);
      expect(replica.canonicalUnitId).not.toBe(replica.coverageUnitId);
    }
    expect(ARTIFACT.targetSnapshot.roleCounts.CANONICAL_FACT)
      .toBe(ARTIFACT.targetSnapshot.factUnitCount);
    expect(ARTIFACT.targetSnapshot.factUnitCount + ARTIFACT.targetSnapshot.replicaUnitCount)
      .not.toBe(ARTIFACT.targetSnapshot.factUnitCount);
  });

  it("detects removal from the immutable old-to-new mapping", () => {
    const attacked = structuredClone(ARTIFACT);
    attacked.mappingGroups[0].units.splice(0, 1);

    const errors = validateCatalogCensusRoleMigration({ artifact: attacked });
    expect(errors).toEqual(expect.arrayContaining([
      "artifactCanonicalHash:MISMATCH",
      "mappingCanonicalHash:MISMATCH",
      "reconciliation:MAPPED_UNIT_COUNT_MISMATCH",
      "reconciliation:SOURCE_CLOSURE_MISMATCH",
    ]));
  });

  it("detects deletion of a proven many-to-one collapse", () => {
    const attacked = structuredClone(ARTIFACT);
    attacked.collapseMappings.splice(0, 1);

    const errors = validateCatalogCensusRoleMigration({ artifact: attacked });
    expect(errors).toEqual(expect.arrayContaining([
      "artifactCanonicalHash:MISMATCH",
      "collapseMappingCanonicalHash:MISMATCH",
      "reconciliation:COLLAPSED_SOURCE_UNIT_COUNT_MISMATCH",
      "reconciliation:MAPPED_UNIT_COUNT_MISMATCH",
      "reconciliation:SOURCE_CLOSURE_MISMATCH",
    ]));
  });

  it("rejects a canonical-fact value change without an explicit safe disposition", () => {
    const attacked = structuredClone(ARTIFACT);
    const index = attacked.identityMappings.findIndex((mapping) =>
      mapping.source.role === "CANONICAL_FACT" && mapping.source.valueHash !== mapping.target.valueHash);
    expect(index).toBeGreaterThanOrEqual(0);
    attacked.identityMappings[index].reasons = ["CONTENT_PRESERVED_IDENTITY_CHANGE"];

    const errors = validateCatalogCensusRoleMigration({ artifact: attacked });
    expect(errors).toContain(`identityMappings[${index}]:CANONICAL_FACT_VALUE_CHANGE_DISPOSITION_REQUIRED`);
  });
});

describe("schema-v4 chained catalog census migration", () => {
  it("accepts only the exact zero-loss 13-leaf transition and eight noncanonical additions", () => {
    const fixture = buildChainedFixture();
    expect(validateCatalogCensusRoleMigration(fixture)).toEqual([]);
    expect(fixture.artifact).toMatchObject({
      schemaVersion: 4,
      reconciliation: {
        identityMappedUnitCount: 13,
        collapsedSourceUnitCount: 0,
        addedUnitCount: 8,
        removedUnitCount: 0,
      },
      sourceSnapshot: {
        sourceCommit: "82ea5b8fbd5b97649ffb2edde81f47573d61324d",
        baselineCanonicalHash: fixture.predecessorArtifact.artifactCanonicalHash,
      },
      targetSnapshot: {
        targetBaseCommit: "071b77b265aeebeaffb2a99e20319321075f8064",
      },
    });
    expect(fixture.artifact.additions.filter((row) => row.target.role === "REPLICA"))
      .toHaveLength(6);
    expect(fixture.artifact.additions.filter((row) => row.target.role === "DERIVED"))
      .toHaveLength(2);
  });

  it("authorizes all 13 exact opaque floor identities and rejects clones or mutation", () => {
    const fixture = buildChainedFixture();
    const authorization = buildCatalogFloorMigrationAuthorization(fixture);
    expect(authorization).toMatchObject({
      ok: true,
      errors: [],
      approvedCoverageRemovalCount: 13,
      approvedEntityRemovalCount: 13,
    });
    expect(Object.isFrozen(authorization)).toBe(true);
    expect(Object.getOwnPropertySymbols(authorization)).toEqual([]);
    expect(() => {
      authorization.ok = false;
    }).toThrow(TypeError);

    const digest = (value) => crypto.createHash("sha256").update(value).digest()
      .subarray(0, 12).toString("base64url");
    const mappings = fixture.artifact.identityMappings;
    const source = mappings[0].source;
    const currentCoverageUnitIds = mappings.map((_, index) =>
      "cu:" + fixtureHash("current-floor-unit:" + index));
    const currentEntityIds = mappings.map((_, index) =>
      source.origin + "::$/@value=CURRENT_" + index);
    const roleCounts = {
      ASSET: 0,
      CANONICAL_DETERMINISTIC: 0,
      CANONICAL_FACT: 0,
      DERIVED: 13,
      REPLICA: 0,
    };
    const metric = {
      entityCount: 13,
      signalCount: 1,
      coverageUnitCount: 13,
      coverageUnitIds: currentCoverageUnitIds,
      coverageUnitHash: fixtureHash("current-floor-coverage"),
      factUnitCount: 0,
      factUnitIds: [],
      factUnitHash: fixtureHash("current-floor-facts"),
      roleCounts,
      roleBindingHash: fixtureHash("current-floor-role-binding"),
      identityCollisionCount: 0,
      identityCollisionHash: fixtureHash("current-floor-collisions"),
      signals: [{
        signal: source.signal,
        entityCount: 13,
        identityCollisionCount: 0,
        identityCollisionHash: fixtureHash("current-signal-collisions"),
        origins: [{
          origin: source.origin,
          path: source.origin,
          entityCount: 13,
          identityCollisionCount: 0,
          identityCollisionHash: fixtureHash("current-origin-collisions"),
          entityIds: currentEntityIds,
          valueHash: fixtureHash("current-origin-value"),
        }],
      }],
    };
    const summary = {
      contractVersion: "fixture-floor.1",
      inventoryMetricVersion: "catalog-semantic-entities-v9",
      inventoryHash: fixtureHash("current-floor-inventory"),
      coverageUnitCount: 13,
      coverageUnitHash: metric.coverageUnitHash,
      factUnitCount: 0,
      factUnitHash: metric.factUnitHash,
      roleCounts,
      roleBindingHash: metric.roleBindingHash,
      identityCollisionCount: 0,
      identityCollisionHash: fixtureHash("current-catalog-collisions"),
      reachabilityHash: fixtureHash("current-floor-reachability"),
      surfaces: [{
        id: source.surfaceId,
        inventoryCount: 13,
        inventoryMetric: metric,
      }],
      inventoryComponents: [{ path: source.origin }],
    };
    const baseline = buildSurfaceInventoryFloorBaseline(summary);
    baseline.surfaces[0].requiredCoverageUnitIds = mappings
      .map((mapping) => digest(mapping.source.coverageUnitId))
      .sort((left, right) => left.localeCompare(right));
    baseline.surfaces[0].signals[0].origins[0].requiredEntityIds = mappings
      .map((mapping) => digest(mapping.source.entityPath))
      .sort((left, right) => left.localeCompare(right));

    const accepted = evaluateSurfaceInventoryFloors(summary, baseline, {
      migrationAuthorization: authorization,
    });
    expect(accepted.blockingErrors).toEqual([]);
    const ratcheted = buildSurfaceInventoryFloorBaseline(summary, baseline, {
      acceptanceHash: catalogFloorAcceptanceHash(accepted.acceptanceChanges),
      migrationAuthorization: authorization,
    });
    expect(evaluateSurfaceInventoryFloors(summary, ratcheted)).toMatchObject({
      ok: true,
      blockingErrors: [],
    });

    const clonedAuthorization = { ...authorization };
    const rejectedClone = evaluateSurfaceInventoryFloors(summary, baseline, {
      migrationAuthorization: clonedAuthorization,
    });
    expect(rejectedClone.blockingErrors).toEqual(["MIGRATION_AUTHORIZATION_UNVERIFIED"]);

    const wrongPathBaseline = structuredClone(baseline);
    wrongPathBaseline.surfaces[0].signals[0].origins[0].requiredEntityIds = mappings
      .map((mapping) => digest(mapping.source.entityPath + ":wrong"))
      .sort((left, right) => left.localeCompare(right));
    expect(evaluateSurfaceInventoryFloors(summary, wrongPathBaseline, {
      migrationAuthorization: authorization,
    }).blockingErrors.filter((error) => error.startsWith("ENTITY_REMOVED "))).toHaveLength(13);

    const crossOriginSummary = structuredClone(summary);
    const crossOrigin = "worker/src/lib/otherRuntimeConfig.js";
    crossOriginSummary.surfaces[0].inventoryMetric.signals[0].origins[0].origin = crossOrigin;
    crossOriginSummary.surfaces[0].inventoryMetric.signals[0].origins[0].path = crossOrigin;
    const crossOriginBaseline = buildSurfaceInventoryFloorBaseline(crossOriginSummary);
    crossOriginBaseline.surfaces[0].requiredCoverageUnitIds = mappings
      .map((mapping) => digest(mapping.source.coverageUnitId))
      .sort((left, right) => left.localeCompare(right));
    crossOriginBaseline.surfaces[0].signals[0].origins[0].requiredEntityIds = mappings
      .map((mapping) => digest(mapping.source.entityPath))
      .sort((left, right) => left.localeCompare(right));
    expect(evaluateSurfaceInventoryFloors(crossOriginSummary, crossOriginBaseline, {
      migrationAuthorization: authorization,
    }).blockingErrors.filter((error) => error.startsWith("ENTITY_REMOVED "))).toHaveLength(13);
  });

  it("rejects attestation drift, missing leaf mappings, role changes, and raw credit", () => {
    const fixture = buildChainedFixture();

    const attestationDrift = structuredClone(fixture.artifact);
    attestationDrift.predecessorAttestation.migrationId = "forbidden-extra-key";
    expect(validateCatalogCensusRoleMigration({
      ...fixture,
      artifact: attestationDrift,
    })).toContain("predecessorAttestation:EXACT_KEYS_REQUIRED");

    const missingLeaf = structuredClone(fixture.artifact);
    missingLeaf.identityMappings.splice(0, 1);
    expect(validateCatalogCensusRoleMigration({
      ...fixture,
      artifact: missingLeaf,
    })).toEqual(expect.arrayContaining([
      "chainedRuntimeBindings:EXACTLY_13_IDENTITY_MAPPINGS_REQUIRED",
      "chainedRuntimeBindings:LEGACY_LEAF_SET_MISMATCH",
    ]));

    const roleChange = structuredClone(fixture.artifact);
    roleChange.identityMappings[0].target.role = "DERIVED";
    expect(validateCatalogCensusRoleMigration({
      ...fixture,
      artifact: roleChange,
    })).toEqual(expect.arrayContaining([
      "chainedRuntimeBindings.identityMappings[0]:ROLE_OR_VALUE_CHANGE_FORBIDDEN",
      "chainedRuntimeBindings:ROLE_RECLASSIFICATION_FORBIDDEN",
    ]));

    const rawCredit = structuredClone(fixture.artifact);
    rawCredit.identityMappings[0].target.signal = "raw:runtime-binding-credit";
    expect(validateCatalogCensusRoleMigration({
      ...fixture,
      artifact: rawCredit,
    })).toContain("chainedRuntimeBindings:RAW_OR_CURRENTNESS_CREDIT_FORBIDDEN");
  });
});
