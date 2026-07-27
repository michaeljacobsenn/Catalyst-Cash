import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { describe, expect, it } from "vitest";

import {
  canonicalJson,
  sha256Bytes,
  sha256Canonical,
} from "./catalog-maintenance-adapter-contracts.mjs";
import {
  bindCatalogCoverageExportBytes,
  buildCatalogCoverageRecordsFromRepository,
  validateCatalogCoverageRecord,
  validateCatalogCoverageExport,
} from "./catalog-coverage-export.mjs";
import {
  assertCatalogControlReleaseLineage,
  buildCatalogControlReleaseArtifacts,
  buildCatalogControlReleaseBindingReceipt,
  readCatalogControlReleaseDirectory,
  validateCatalogControlReleaseBindingReceipt,
  verifyCatalogControlReleaseArtifacts,
  writeCatalogControlReleaseAtomically,
  writeCatalogControlReleaseBindingAtomically,
} from "./catalog-control-release.mjs";

const NOW = "2026-07-25T12:00:00.000Z";
const COMMIT = "a".repeat(40);
const COVERAGE_UNIT_ID = "cu:" + "b".repeat(64);

function releaseFixture() {
  const coverageUnitHash = sha256Canonical([COVERAGE_UNIT_ID]);
  const emptyUnitHash = sha256Canonical([]);
  const semanticIdentityHash = sha256Canonical(["input:fixture", "$/fixture"]);
  const valueHash = sha256Canonical({ fixture: true });
  const surface = {
    id: "BANK_CATALOG",
    name: "Bank catalog",
    classification: "external",
    risk: "high",
    owner: "catalog-control",
    maintenanceAdapter: "official-bank-product-inventory",
    evidenceClass: "official-primary",
    execution: {
      upkeepExecutor: "deterministic-watcher",
      expansionExecutor: "ai-research",
      aiResearchPolicy: "delta-only",
      closurePolicy: "review-gated",
      activationPolicy: "active",
    },
    sources: {
      minimumPrimarySources: 1,
      officialOnly: true,
    },
    freshness: {
      tightDays: 7,
    },
    expansion: {
      frontier: ["official issuer product directory"],
      cadenceDays: 7,
    },
    factSchema: null,
    lifecycleSchema: [],
  };
  const contract = {
    contractVersion: "fixture-v1",
    surfaces: [surface],
  };
  const inventoryMetric = {
    metricVersion: "fixture-metric-v1",
    entityCount: 1,
    entityHash: sha256Canonical(["entity"]),
    identityCollisionCount: 0,
    identityCollisionHash: sha256Canonical([]),
    coverageUnitCount: 1,
    coverageUnitHash,
    coverageUnitIds: [COVERAGE_UNIT_ID],
    factUnitCount: 1,
    factUnitHash: coverageUnitHash,
    factUnitIds: [COVERAGE_UNIT_ID],
    assetUnitCount: 0,
    assetUnitHash: emptyUnitHash,
    assetUnitIds: [],
    coverageUnits: [{
      id: COVERAGE_UNIT_ID,
      signal: "input:fixture",
      origin: "fixture.json",
      entityPath: "$/fixture",
      role: "CANONICAL_FACT",
      canonicalUnitId: COVERAGE_UNIT_ID,
      semanticIdentityHash,
      valueHash,
    }],
    valueHash,
    signalCount: 1,
    componentCount: 1,
    componentPaths: ["fixture.json"],
    signals: [{ signal: "input:fixture" }],
  };
  const census = {
    censusSchemaVersion: 9,
    inventoryMetricVersion: inventoryMetric.metricVersion,
    inventoryFormula: "fixture",
    inventoryHash: sha256Canonical({ inventory: "fixture" }),
    coverageUnitCount: 1,
    coverageUnitHash,
    factUnitCount: 1,
    factUnitHash: coverageUnitHash,
    assetUnitCount: 0,
    assetUnitHash: emptyUnitHash,
    identityCollisionCount: 0,
    identityCollisionHash: inventoryMetric.identityCollisionHash,
    reachabilityHash: sha256Canonical({ graph: "fixture" }),
    contractVersion: contract.contractVersion,
    surfaceCount: 1,
    discoveredSignalCount: 1,
    semanticTableCount: 1,
    semanticClaimCount: 0,
    ownedSemanticTableCount: 1,
    exemptSemanticTableCount: 0,
    exemptionDebtCount: 0,
    currentnessBlockingExemptionCount: 0,
    exemptionDebts: [],
    componentCount: 1,
    importEdgeCount: 0,
    classifications: { external: 1 },
    surfaces: [{
      id: surface.id,
      classification: surface.classification,
      risk: surface.risk,
      owner: surface.owner,
      execution: surface.execution,
      lifecycleFields: [],
      lifecycleSchema: [],
      signals: ["input:fixture"],
      signalCount: 1,
      inventoryCount: 1,
      coverageUnitCount: 1,
      coverageUnitHash,
      coverageUnitIds: [COVERAGE_UNIT_ID],
      factUnitCount: 1,
      factUnitHash: coverageUnitHash,
      factUnitIds: [COVERAGE_UNIT_ID],
      assetUnitCount: 0,
      assetUnitHash: emptyUnitHash,
      assetUnitIds: [],
      inventoryMetric,
    }],
    inventoryComponents: [],
    semanticTables: [],
    signals: [],
    components: [],
    imports: [],
  };
  return {
    contract,
    contractBytes: Buffer.from(JSON.stringify(contract, null, 2) + "\n"),
    census,
    fullCensusBytes: Buffer.from(JSON.stringify(census, null, 2) + "\n"),
  };
}

function releaseFixtureWithReplica() {
  const fixture = releaseFixture();
  const replicaId = "cu:" + "c".repeat(64);
  const surface = fixture.census.surfaces[0];
  const canonical = surface.inventoryMetric.coverageUnits[0];
  const replica = {
    ...canonical,
    id: replicaId,
    origin: "public/data/catalog.json#BANK_CATALOG",
    role: "REPLICA",
    canonicalUnitId: canonical.id,
  };
  const coverageUnitIds = [canonical.id, replica.id];
  const nextCoverageHash = sha256Canonical(coverageUnitIds);
  surface.inventoryMetric.coverageUnits = [canonical, replica];
  surface.inventoryMetric.coverageUnitCount = 2;
  surface.inventoryMetric.coverageUnitHash = nextCoverageHash;
  surface.inventoryMetric.coverageUnitIds = coverageUnitIds;
  surface.coverageUnitCount = 2;
  surface.coverageUnitHash = nextCoverageHash;
  surface.coverageUnitIds = coverageUnitIds;
  fixture.census.coverageUnitCount = 2;
  fixture.census.coverageUnitHash = nextCoverageHash;
  fixture.fullCensusBytes = Buffer.from(JSON.stringify(fixture.census, null, 2) + "\n");
  return fixture;
}

async function builtFixture() {
  return buildCatalogControlReleaseArtifacts({
    ...releaseFixture(),
    releaseId: "fixture-release-v1",
    appSnapshotCommit: COMMIT,
    generatedAt: NOW,
  });
}

function cloneFiles(files) {
  return new Map([...files].map(([name, bytes]) => [name, Buffer.from(bytes)]));
}

function canonicalBytes(value) {
  return Buffer.from(canonicalJson(value) + "\n");
}

function compareCodePoints(left, right) {
  return left < right ? -1 : left > right ? 1 : 0;
}

function renameArtifactFiles(files, renames) {
  const next = cloneFiles(files);
  const manifest = JSON.parse(next.get("manifest.json").toString("utf8"));
  for (const [from, to] of renames) {
    const bytes = next.get(from);
    const entry = manifest.artifacts.find((artifact) => artifact.name === from);
    if (!bytes || !entry || next.has(to)) throw new Error("artifact rename fixture is invalid");
    next.delete(from);
    next.set(to, bytes);
    entry.name = to;
  }
  manifest.artifacts.sort((left, right) => compareCodePoints(left.name, right.name));
  manifest.bundleCanonicalHash = "";
  const withoutHash = { ...manifest };
  delete withoutHash.bundleCanonicalHash;
  manifest.bundleCanonicalHash = sha256Canonical(withoutHash);
  next.set("manifest.json", canonicalBytes(manifest));
  return next;
}

function reindexFile(files, name, bytes, manifestChanges = {}) {
  const next = cloneFiles(files);
  next.set(name, Buffer.from(bytes));
  const manifest = JSON.parse(next.get("manifest.json").toString("utf8"));
  const entry = manifest.artifacts.find((artifact) => artifact.name === name);
  const document = JSON.parse(Buffer.from(bytes).toString("utf8"));
  entry.canonicalHash = sha256Canonical(document);
  entry.bytesHash = sha256Bytes(bytes);
  entry.byteLength = bytes.length;
  Object.assign(manifest, manifestChanges);
  manifest.bundleCanonicalHash = "";
  const withoutHash = { ...manifest };
  delete withoutHash.bundleCanonicalHash;
  manifest.bundleCanonicalHash = sha256Canonical(withoutHash);
  next.set("manifest.json", canonicalBytes(manifest));
  return next;
}

function writeJson(filePath, value) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, JSON.stringify(value, null, 2) + "\n");
}

describe("governed catalog release artifact pipeline", () => {
  it("requires the release snapshot to contain the fetched origin/main commit", () => {
    const calls = [];
    const currentMainCommit = "b".repeat(40);
    const runGit = (_root, args) => {
      calls.push(args);
      if (args[0] === "rev-parse") return currentMainCommit;
      return "";
    };

    expect(assertCatalogControlReleaseLineage({
      root: "/fixture",
      appSnapshotCommit: COMMIT,
      runGit,
    })).toBe(currentMainCommit);
    expect(calls).toEqual([
      ["rev-parse", "--verify", "origin/main^{commit}"],
      ["merge-base", "--is-ancestor", currentMainCommit, COMMIT],
    ]);

    expect(() => assertCatalogControlReleaseLineage({
      root: "/fixture",
      appSnapshotCommit: COMMIT,
      runGit: () => {
        throw new Error("missing");
      },
    })).toThrow(/resolvable origin\/main/);

    expect(() => assertCatalogControlReleaseLineage({
      root: "/fixture",
      appSnapshotCommit: COMMIT,
      runGit: (_root, args) => {
        if (args[0] === "rev-parse") return currentMainCommit;
        throw new Error("not an ancestor");
      },
    })).toThrow(/does not contain current origin\/main/);
  });

  it("builds, replays, atomically writes, and re-reads one fail-closed bundle", async () => {
    const built = await builtFixture();
    const verified = await verifyCatalogControlReleaseArtifacts(built.files);
    expect(verified).toMatchObject({
      ok: true,
      releaseId: "fixture-release-v1",
      current: false,
      surfaceCount: 1,
    });
    expect(built.manifest.statusCounts.MIGRATION_REQUIRED).toBe(1);
    expect(built.manifest.artifacts.some((artifact) => artifact.name === "census.full.json")).toBe(true);
    expect(built.manifest.artifacts.filter((artifact) => artifact.ledgerRef !== null)).toHaveLength(2);
    const artifactNames = built.manifest.artifacts.map((artifact) => artifact.name);
    expect(artifactNames).toEqual([...artifactNames].sort(compareCodePoints));
    const binding = await buildCatalogControlReleaseBindingReceipt(built.files, { verifiedAt: NOW });
    expect(validateCatalogControlReleaseBindingReceipt(binding.receipt)).toEqual([]);
    expect(binding.receipt).toMatchObject({
      type: "catalog-control-release-binding",
      releaseId: "fixture-release-v1",
      artifactCount: built.manifest.artifacts.length,
      surfaceCount: 1,
      componentCount: 1,
      current: false,
    });

    const temporaryRoot = fs.mkdtempSync(path.join(os.tmpdir(), "catalog-release-test-"));
    const output = path.join(temporaryRoot, "release");
    writeCatalogControlReleaseAtomically(output, built.files);
    const bindingPath = path.join(temporaryRoot, "catalog-control-release-binding.json");
    writeCatalogControlReleaseBindingAtomically(bindingPath, binding.receipt);
    expect(JSON.parse(fs.readFileSync(bindingPath, "utf8"))).toEqual(binding.receipt);
    await expect(verifyCatalogControlReleaseArtifacts(
      readCatalogControlReleaseDirectory(output),
    )).resolves.toMatchObject({ ok: true, releaseId: "fixture-release-v1" });
    expect(() => writeCatalogControlReleaseAtomically(output, built.files)).toThrow(/already exists/);
  });

  it("verifies code-point-sorted artifact indexes regardless of host locale", async () => {
    const built = await builtFixture();
    const expansionEntries = built.manifest.artifacts
      .filter((artifact) => artifact.ledgerRef !== null);
    expect(expansionEntries).toHaveLength(2);
    const renamed = renameArtifactFiles(built.files, expansionEntries.map((entry, index) => [
      entry.name,
      "ledger/expansion/" + (index === 0 ? "A.B" : "A_B")
        + (entry.kind === "expansion-frontier-seed" ? ".seed.json" : ".receipt.json"),
    ]));
    const manifest = JSON.parse(renamed.get("manifest.json").toString("utf8"));
    const names = manifest.artifacts.map((artifact) => artifact.name);
    expect(names).not.toEqual([...names].sort((left, right) => left.localeCompare(right)));
    await expect(verifyCatalogControlReleaseArtifacts(renamed))
      .resolves.toMatchObject({ ok: true, releaseId: "fixture-release-v1" });
  });

  it("accepts an immutable exact evidence bundle instead of forcing generated expansion debt", async () => {
    const fixture = releaseFixture();
    const first = await builtFixture();
    const manifest = JSON.parse(first.files.get("manifest.json").toString("utf8"));
    const resolution = JSON.parse(first.files.get("maintenance.resolution.json").toString("utf8"));
    const artifactsByRef = new Map(resolution.artifacts.map((artifact) => [
      artifact.ref,
      {
        kind: artifact.kind,
        ref: artifact.ref,
        subject: artifact.subject,
        sha256: artifact.sha256,
        observedAt: artifact.observedAt,
      },
    ]));
    const ledgerFiles = manifest.artifacts
      .filter((artifact) => artifact.ledgerRef !== null)
      .map((artifact) => {
        const bytes = first.files.get(artifact.name);
        return {
          name: artifact.name,
          kind: artifact.kind,
          ledgerRef: artifact.ledgerRef,
          document: JSON.parse(bytes.toString("utf8")),
          bytes,
        };
      });
    const receipt = ledgerFiles.find((file) => file.kind === "expansion-frontier-receipt");
    const supplied = await buildCatalogControlReleaseArtifacts({
      ...fixture,
      ledgerEvidence: {
        files: ledgerFiles,
        artifactRefsBySurface: {
          BANK_CATALOG: { expansionSnapshot: artifactsByRef.get(receipt.ledgerRef) },
        },
        currentnessRefsBySurface: {},
      },
      releaseId: "fixture-release-v1",
      appSnapshotCommit: COMMIT,
      generatedAt: NOW,
    });
    await expect(verifyCatalogControlReleaseArtifacts(supplied.files))
      .resolves.toMatchObject({ ok: true, status: "MIGRATION_REQUIRED" });
  });

  it("rejects tampered export bytes before semantic resolution", async () => {
    const built = await builtFixture();
    const tampered = cloneFiles(built.files);
    tampered.set("coverage.export.json", Buffer.concat([
      tampered.get("coverage.export.json"),
      Buffer.from(" "),
    ]));
    await expect(verifyCatalogControlReleaseArtifacts(tampered)).rejects.toThrow(/manifest hash binding mismatch/);
    await expect(buildCatalogControlReleaseBindingReceipt(tampered, { verifiedAt: NOW }))
      .rejects.toThrow(/manifest hash binding mismatch/);
  });

  it("rejects an export whose internal content hash was not recomputed", async () => {
    const built = await builtFixture();
    const document = JSON.parse(built.files.get("coverage.export.json").toString("utf8"));
    document.surfaces[0].units[0].debt[0].reason = "tampered debt reason";
    const bytes = canonicalBytes(document);
    const tampered = reindexFile(built.files, "coverage.export.json", bytes, {
      coverageExportBytesHash: sha256Bytes(bytes),
    });
    await expect(verifyCatalogControlReleaseArtifacts(tampered)).rejects.toThrow(/CONTENT_HASH_MISMATCH/);
  });

  it("rejects a self-consistent export rebound to a different release", async () => {
    const built = await builtFixture();
    const document = JSON.parse(built.files.get("coverage.export.json").toString("utf8"));
    document.releaseId = "other-release-v1";
    document.exportCanonicalHash = "";
    const withoutHash = { ...document };
    delete withoutHash.exportCanonicalHash;
    document.exportCanonicalHash = sha256Canonical(withoutHash);
    const bytes = canonicalBytes(document);
    const tampered = reindexFile(built.files, "coverage.export.json", bytes, {
      coverageExportCanonicalHash: document.exportCanonicalHash,
      coverageExportBytesHash: sha256Bytes(bytes),
    });
    await expect(verifyCatalogControlReleaseArtifacts(tampered)).rejects.toThrow(/replay mismatch|binding mismatch/i);
  });

  it("keeps canonical and exact-byte hash domains distinct for formatting-only changes", async () => {
    const built = await builtFixture();
    const fixture = releaseFixture();
    const original = built.files.get("coverage.export.json");
    const pretty = Buffer.from(JSON.stringify(JSON.parse(original.toString("utf8")), null, 2) + "\n");
    const originalBinding = bindCatalogCoverageExportBytes({
      contract: fixture.contract,
      contractBytes: fixture.contractBytes,
      census: fixture.census,
      censusBytes: fixture.fullCensusBytes,
      bytes: original,
      trustedNow: NOW,
    });
    const prettyBinding = bindCatalogCoverageExportBytes({
      contract: fixture.contract,
      contractBytes: fixture.contractBytes,
      census: fixture.census,
      censusBytes: fixture.fullCensusBytes,
      bytes: pretty,
      trustedNow: NOW,
    });
    expect(prettyBinding.canonicalHash).toBe(originalBinding.canonicalHash);
    expect(prettyBinding.bytesHash).not.toBe(originalBinding.bytesHash);
    const rebound = reindexFile(built.files, "coverage.export.json", pretty, {
      coverageExportBytesHash: prettyBinding.bytesHash,
    });
    await expect(verifyCatalogControlReleaseArtifacts(rebound)).rejects.toThrow(/replay mismatch|binding mismatch/i);
  });

  it("rejects exact-host domain policy suffix and cross-host bypasses", () => {
    const fixture = releaseFixture();
    const surface = fixture.contract.surfaces[0];
    const record = {
      coverageUnitId: COVERAGE_UNIT_ID,
      role: "CANONICAL_FACT",
      canonicalUnitId: COVERAGE_UNIT_ID,
      semanticIdentityHash: fixture.census.surfaces[0].inventoryMetric
        .coverageUnits[0].semanticIdentityHash,
      valueHash: fixture.census.surfaces[0].inventoryMetric.coverageUnits[0].valueHash,
      state: "migration-debt",
      facts: null,
      factValueHash: null,
      lifecycle: null,
      lifecycleValueHash: null,
      sources: [{
        sourceId: "source-1",
        role: "secondary",
        registryId: "registry-1",
        url: "https://issuer.com/product",
        watcher: {
          domainPolicy: "exact-host:issuer.com",
          fetchMode: "http",
          urls: ["https://issuer.com.evil.org/product", "https://issuer.com/product"],
          recipe: { minChars: 32, dropPatterns: [] },
          boundFacts: [{
            factId: "migration-source." + COVERAGE_UNIT_ID,
            surface: surface.id,
            tokens: ["issuer.com"],
            verifiedAt: null,
          }],
        },
      }],
      assertions: [],
      adapterProofRefs: [],
      debt: [{
        code: "MISSING_TYPED_COVERAGE_RECORD",
        path: null,
        reason: "migration",
        owner: "catalog-control",
        openedAt: NOW,
      }],
    };
    expect(validateCatalogCoverageRecord({ surface, record, asOf: NOW })).toContain(
      "BANK_CATALOG.unit.sources[0].watcher.urls:DOMAIN_POLICY_HOST_BYPASS",
    );
  });

  it("rejects a replica whose per-entity value hash diverges from its canonical unit", async () => {
    const fixture = releaseFixtureWithReplica();
    const built = await buildCatalogControlReleaseArtifacts({
      ...fixture,
      releaseId: "fixture-release-with-replica",
      appSnapshotCommit: COMMIT,
      generatedAt: NOW,
    });
    const artifact = JSON.parse(built.files.get("coverage.export.json").toString("utf8"));
    const replica = artifact.surfaces[0].units.find((unit) => unit.role === "REPLICA");
    replica.valueHash = sha256Canonical({ changed: true });
    artifact.exportCanonicalHash = "";
    const withoutHash = { ...artifact };
    delete withoutHash.exportCanonicalHash;
    artifact.exportCanonicalHash = sha256Canonical(withoutHash);
    expect(validateCatalogCoverageExport({
      contract: fixture.contract,
      contractBytes: fixture.contractBytes,
      census: fixture.census,
      censusBytes: fixture.fullCensusBytes,
      artifact,
      trustedNow: NOW,
    })).toContain(
      "export.surfaces[0].units[1]:REPLICA_VALUE_MISMATCH",
    );
  });

  it("preserves audited safe watcher descriptors as untrusted migration debt", () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "catalog-coverage-records-"));
    const url = "https://www.examplebank.com/cards/one";
    const payload = {
      BANK_CATALOG: [{ id: "bank-1", source: url, verifiedAt: "2026-07-24" }],
    };
    writeJson(path.join(root, "public/data/catalog.json"), payload);
    writeJson(path.join(root, "site/data/catalog.json"), payload);
    const surface = {
      id: "BANK_CATALOG",
      classification: "external",
      sources: { minimumPrimarySources: 1 },
      signals: ["payload:BANK_CATALOG"],
    };
    const contract = { contractVersion: "fixture-v1", surfaces: [surface] };
    const baseline = {
      schemaVersion: 3,
      contractVersion: contract.contractVersion,
      establishedAt: "2026-07-25",
      policy: "fixture policy",
      migrationDebt: { mode: "none", forceRuntimeCurrentnessFalse: false },
      surfaces: {
        BANK_CATALOG: {
          maintenanceClass: "external-source",
          publishedSections: ["BANK_CATALOG"],
          compatibilityGatedSections: [],
        },
      },
      sections: {
        BANK_CATALOG: {
          surfaceId: "BANK_CATALOG",
          publication: "published",
          payloadFile: "catalog.json",
          rowAdapter: "array-field",
          rowIdField: "id",
          evidence: {
            source: { mode: "row-field", field: "source" },
            verificationDate: { mode: "row-field", field: "verifiedAt" },
          },
          evidenceExemptRowIds: [],
          rowIds: ["bank-1"],
          debt: {
            missingSourceRowIds: [],
            invalidSourceRowIds: [],
            missingVerificationDateRowIds: [],
            invalidVerificationDateRowIds: [],
          },
        },
      },
    };
    writeJson(path.join(root, "catalog/evidence/source-coverage-baseline.json"), baseline);
    const census = {
      surfaces: [{
        id: "BANK_CATALOG",
        inventoryMetric: {
          coverageUnits: [{
            id: COVERAGE_UNIT_ID,
            signal: "payload:BANK_CATALOG",
            origin: "public/data/catalog.json#BANK_CATALOG",
            entityPath: "$/@id=bank-1",
            role: "CANONICAL_FACT",
            canonicalUnitId: COVERAGE_UNIT_ID,
            semanticIdentityHash: sha256Canonical(["payload:BANK_CATALOG", "$/@id=bank-1"]),
            valueHash: sha256Canonical(payload.BANK_CATALOG[0]),
          }],
        },
      }],
    };
    const generated = buildCatalogCoverageRecordsFromRepository({ root, contract, census, generatedAt: NOW });
    expect(generated).toMatchObject({
      candidateDescriptorCount: 1,
      mappedDescriptorCount: 1,
      coverageUnitWithDescriptorCount: 1,
    });
    const record = generated.recordsBySurface.BANK_CATALOG[0];
    expect(record.state).toBe("migration-debt");
    expect(record.sources[0]).toMatchObject({
      role: "secondary",
      url,
      watcher: {
        domainPolicy: "exact-host:www.examplebank.com",
        urls: [url],
      },
    });
    expect(record.sources[0].watcher.boundFacts[0].verifiedAt).toBe("2026-07-24");
  });

  it("maps nested rewards evidence rows to their canonical reward catalog units", () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "catalog-rewards-evidence-bridge-"));
    const url = "https://www.examplebank.com/cards/proof";
    const payload = {
      REWARDS_CATALOG: {
        "Proof Card": { currency: "CASH" },
      },
      REWARDS_EVIDENCE: {
        rows: {
          "Proof Card": { sourceUrl: url, observedAt: "2026-07-24" },
        },
      },
    };
    writeJson(path.join(root, "public/data/catalog.json"), payload);
    writeJson(path.join(root, "site/data/catalog.json"), payload);
    const surface = {
      id: "REWARDS_CATALOG",
      classification: "external",
      sources: { minimumPrimarySources: 1 },
      signals: [
        "collection:src/modules/rewardsCatalog.js#REWARDS_CATALOG",
        "payload:REWARDS_CATALOG",
        "payload:REWARDS_EVIDENCE",
      ],
    };
    const contract = { contractVersion: "fixture-v1", surfaces: [surface] };
    writeJson(path.join(root, "catalog/evidence/source-coverage-baseline.json"), {
      schemaVersion: 3,
      contractVersion: contract.contractVersion,
      establishedAt: "2026-07-25",
      policy: "fixture policy",
      migrationDebt: { mode: "enumerated", forceRuntimeCurrentnessFalse: true },
      surfaces: {
        REWARDS_CATALOG: {
          maintenanceClass: "external-source",
          publishedSections: ["REWARDS_CATALOG", "REWARDS_EVIDENCE"],
          compatibilityGatedSections: [],
        },
      },
      sections: {
        REWARDS_CATALOG: {
          surfaceId: "REWARDS_CATALOG",
          publication: "published",
          payloadFile: "catalog.json",
          rowAdapter: "object-entries",
          rowIdField: null,
          evidence: {
            source: { mode: "row-field", field: "source" },
            verificationDate: { mode: "row-field", field: "verifiedAt" },
          },
          evidenceExemptRowIds: [],
          rowIds: ["Proof Card"],
          debt: {
            missingSourceRowIds: ["Proof Card"],
            invalidSourceRowIds: [],
            missingVerificationDateRowIds: ["Proof Card"],
            invalidVerificationDateRowIds: [],
          },
        },
        REWARDS_EVIDENCE: {
          surfaceId: "REWARDS_CATALOG",
          publication: "published",
          payloadFile: "catalog.json",
          rowAdapter: "rewards-evidence-rows",
          rowIdField: null,
          evidence: {
            source: { mode: "row-field", field: "sourceUrl" },
            verificationDate: { mode: "row-field", field: "observedAt" },
          },
          evidenceExemptRowIds: [],
          rowIds: ["Proof Card"],
          debt: {
            missingSourceRowIds: [],
            invalidSourceRowIds: [],
            missingVerificationDateRowIds: [],
            invalidVerificationDateRowIds: [],
          },
        },
      },
    });
    const entityPath = "$/Proof Card";
    const canonicalSignal = "collection:src/modules/rewardsCatalog.js#REWARDS_CATALOG";
    const census = {
      surfaces: [{
        id: "REWARDS_CATALOG",
        inventoryMetric: {
          coverageUnits: [
            {
              id: "cu:" + "c".repeat(64),
              signal: "payload:REWARDS_CATALOG",
              origin: "public/data/catalog.json#REWARDS_CATALOG",
              entityPath,
              role: "DERIVED",
              canonicalUnitId: null,
              semanticIdentityHash: sha256Canonical(["payload:REWARDS_CATALOG", entityPath]),
              valueHash: sha256Canonical({ published: true }),
            },
            {
              id: COVERAGE_UNIT_ID,
              signal: canonicalSignal,
              origin: "src/modules/rewardsCatalog.js",
              entityPath,
              role: "CANONICAL_FACT",
              canonicalUnitId: COVERAGE_UNIT_ID,
              semanticIdentityHash: sha256Canonical([canonicalSignal, entityPath]),
              valueHash: sha256Canonical({ modeled: true }),
            },
          ],
        },
      }],
    };
    const generated = buildCatalogCoverageRecordsFromRepository({
      root,
      contract,
      census,
      generatedAt: NOW,
    });
    expect(generated).toMatchObject({
      candidateDescriptorCount: 1,
      mappedDescriptorCount: 1,
      coverageUnitWithDescriptorCount: 1,
    });
    expect(generated.recordsBySurface.REWARDS_CATALOG[0]).toMatchObject({
      coverageUnitId: COVERAGE_UNIT_ID,
      state: "migration-debt",
      sources: [{
        url,
        watcher: { boundFacts: [{ verifiedAt: "2026-07-24" }] },
      }],
    });
  });

  it("preserves cancellation URLs as deterministic observation-only watcher sources", () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "catalog-link-observation-"));
    const url = "https://www.examplebank.com/close-account";
    const payload = { CANCELLATION_LINKS: { "Example Bank": url } };
    writeJson(path.join(root, "public/data/catalog.json"), payload);
    writeJson(path.join(root, "site/data/catalog.json"), payload);
    const surface = {
      id: "CANCELLATION_LINKS",
      classification: "external",
      risk: "medium",
      sources: { minimumPrimarySources: 1 },
      signals: ["payload:CANCELLATION_LINKS"],
    };
    const contract = { contractVersion: "fixture-v1", surfaces: [surface] };
    writeJson(path.join(root, "catalog/evidence/source-coverage-baseline.json"), {
      schemaVersion: 3,
      contractVersion: contract.contractVersion,
      establishedAt: "2026-07-25",
      policy: "fixture policy",
      migrationDebt: { mode: "none", forceRuntimeCurrentnessFalse: false },
      surfaces: {
        CANCELLATION_LINKS: {
          maintenanceClass: "link-health-and-semantic-audit",
          publishedSections: ["CANCELLATION_LINKS"],
          compatibilityGatedSections: [],
        },
      },
      sections: {
        CANCELLATION_LINKS: {
          surfaceId: "CANCELLATION_LINKS",
          publication: "published",
          payloadFile: "catalog.json",
          rowAdapter: "object-entries",
          rowIdField: null,
          evidence: null,
          evidenceExemptRowIds: [],
          rowIds: ["Example Bank"],
          debt: {
            missingSourceRowIds: [],
            invalidSourceRowIds: [],
            missingVerificationDateRowIds: [],
            invalidVerificationDateRowIds: [],
          },
        },
      },
    });
    const entityPath = "$/Example Bank";
    const valueHash = sha256Canonical(url);
    const payloadUnitId = "cu:" + "c".repeat(64);
    const tableUnitId = "cu:" + "d".repeat(64);
    const collectionUnitId = "cu:" + "e".repeat(64);
    const transformedValueHash = sha256Canonical({ compiled: url });
    const semanticIdentityHash = sha256Canonical([
      "input:scripts/cancellation/sources.json",
      entityPath,
    ]);
    const census = {
      surfaces: [{
        id: "CANCELLATION_LINKS",
        inventoryMetric: {
          coverageUnits: [
            {
              id: payloadUnitId,
              signal: "payload:CANCELLATION_LINKS",
              origin: "public/data/catalog.json#CANCELLATION_LINKS",
              entityPath,
              role: "DERIVED",
              canonicalUnitId: null,
              semanticIdentityHash: sha256Canonical(["payload:CANCELLATION_LINKS", entityPath]),
              valueHash,
            },
            {
              id: COVERAGE_UNIT_ID,
              signal: "input:scripts/cancellation/sources.json",
              origin: "scripts/cancellation/sources.json",
              entityPath,
              role: "CANONICAL_DETERMINISTIC",
              canonicalUnitId: COVERAGE_UNIT_ID,
              semanticIdentityHash,
              valueHash: sha256Canonical({ source: url }),
            },
            {
              id: tableUnitId,
              signal: "table:src/modules/tabs/renewals/helpers.ts#CANCELLATION_LINKS",
              origin: "src/modules/tabs/renewals/helpers.ts",
              entityPath,
              role: "CANONICAL_DETERMINISTIC",
              canonicalUnitId: tableUnitId,
              semanticIdentityHash: sha256Canonical([
                "table:src/modules/tabs/renewals/helpers.ts#CANCELLATION_LINKS",
                entityPath,
              ]),
              valueHash: transformedValueHash,
            },
            {
              id: collectionUnitId,
              signal: "collection:src/modules/tabs/renewals/helpers.ts#CANCELLATION_LINKS",
              origin: "src/modules/tabs/renewals/helpers.ts",
              entityPath,
              role: "CANONICAL_DETERMINISTIC",
              canonicalUnitId: collectionUnitId,
              semanticIdentityHash: sha256Canonical([
                "collection:src/modules/tabs/renewals/helpers.ts#CANCELLATION_LINKS",
                entityPath,
              ]),
              valueHash: transformedValueHash,
            },
          ],
        },
      }],
    };
    const generated = buildCatalogCoverageRecordsFromRepository({
      root,
      contract,
      census,
      generatedAt: NOW,
    });
    const record = generated.recordsBySurface.CANCELLATION_LINKS[0];
    expect(record).toMatchObject({
      coverageUnitId: COVERAGE_UNIT_ID,
      semanticIdentityHash,
      state: "deterministic",
      role: "CANONICAL_DETERMINISTIC",
      facts: null,
      lifecycle: null,
      assertions: [],
      debt: [],
    });
    expect(record.sources[0]).toMatchObject({
      role: "secondary",
      url,
      watcher: {
        domainPolicy: "exact-host:www.examplebank.com",
        urls: [url],
        boundFacts: [{ verifiedAt: null }],
      },
    });
    expect(validateCatalogCoverageRecord({ surface, record, asOf: NOW })).toEqual([]);
  });
});
