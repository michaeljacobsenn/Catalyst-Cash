import crypto from "node:crypto";
import fs from "node:fs";

import { describe, expect, it } from "vitest";

import {
  sha256Canonical,
} from "./catalog-maintenance-adapter-contracts.mjs";
import {
  CATALOG_MAINTENANCE_ADAPTER_COUNT,
  CATALOG_MAINTENANCE_ADAPTER_GROUPS,
  CATALOG_MAINTENANCE_STATUSES,
  MAINTENANCE_ADAPTER_REGISTRY,
  evaluateCatalogMaintenanceAdapters,
  evaluateCatalogMaintenanceSurface,
  validateMaintenanceAdapterRegistry,
} from "./catalog-maintenance-adapters.mjs";
import {
  resolveCatalogMaintenanceLedgerEvidence,
} from "./catalog-maintenance-ledger-resolution.mjs";

const AS_OF = "2026-07-25T12:00:00.000Z";
const PROMOTED_RELEASE = Object.freeze({
  appSnapshotCommit: "a".repeat(40),
  coverageExportBytesHash: hash("coverage-export"),
  promotedManifestBytesHash: hash("promotion-manifest"),
  releaseId: "adapter-test-release-v5",
});
const realContract = JSON.parse(
  fs.readFileSync(new URL("../catalog/surface-contract.json", import.meta.url), "utf8"),
);

function hash(value) {
  return crypto.createHash("sha256").update(value).digest("hex");
}

function bytesHash(value) {
  return hash(Buffer.isBuffer(value) ? value : Buffer.from(value));
}

function artifactLedger() {
  const bytesByRef = new Map();
  let sequence = 0;

  function add(kind, subject, value, forcedRef) {
    const bytes = Buffer.isBuffer(value)
      ? Buffer.from(value)
      : Buffer.from(JSON.stringify(value) + "\n");
    sequence += 1;
    const ref = forcedRef || (
      "ledger://catalog/tests/"
      + subject.replace(/[^A-Za-z0-9_.:/-]/g, "-")
      + "/"
      + String(sequence)
    );
    const descriptor = {
      kind,
      ref,
      subject,
      sha256: bytesHash(bytes),
      observedAt: AS_OF,
    };
    bytesByRef.set(ref, bytes);
    return descriptor;
  }

  return {
    add,
    readArtifact(descriptor) {
      const bytes = bytesByRef.get(descriptor.ref);
      if (!bytes) throw new Error("unknown test artifact " + descriptor.ref);
      return Buffer.from(bytes);
    },
  };
}

function fixtureFor(surfaceId, {
  identityCollisionCount = 0,
  omitIdentityCollisionMetric = false,
} = {}) {
  const source = realContract.surfaces.find((surface) => surface.id === surfaceId);
  if (!source) throw new Error("unknown surface fixture " + surfaceId);
  const surface = structuredClone(source);
  delete surface.sources.documentDistinctness;
  delete surface.sources.roleRequirements;
  surface.signals = ["input:fixture"];
  surface.factSchema = {
    schemaVersion: 1,
    requiredFactFields: [{
      allowNotApplicable: false,
      path: "identity.recordId",
      provenance: "deterministic-derived",
      type: "string",
      validationMode: "coverage-unit-id",
    }],
    relations: [{
      fields: ["identity.recordId"],
      id: "identity-is-coverage-unit",
      operator: "coverage-unit-reference",
    }],
  };
  surface.lifecycleFields = ["reviewedAt"];
  surface.lifecycleSchema = [{
    path: "reviewedAt",
    provenance: "evidence-metadata",
    type: "iso-temporal",
    validationMode: "artifact-observed-at",
  }];

  const coverageUnitId = "cu:" + hash(surfaceId);
  const coverageUnitIds = [coverageUnitId];
  const coverageUnitHash = sha256Canonical(coverageUnitIds);
  const emptyUnitHash = sha256Canonical([]);
  const semanticIdentityHash = hash(surfaceId + "/semantic-identity");
  const valueHash = hash(surfaceId + "/value");
  const inventoryMetric = {
    metricVersion: "catalog-semantic-entities-v6",
    entityCount: 1,
    entityHash: hash(surfaceId + "/entity"),
    identityCollisionHash: sha256Canonical(
      identityCollisionCount === 0 ? [] : [surfaceId + "/collision"],
    ),
    coverageUnitCount: 1,
    coverageUnitHash,
    coverageUnitIds,
    factUnitCount: 1,
    factUnitHash: coverageUnitHash,
    factUnitIds: coverageUnitIds,
    assetUnitCount: 0,
    assetUnitHash: emptyUnitHash,
    assetUnitIds: [],
    coverageUnits: [{
      id: coverageUnitId,
      signal: "input:fixture",
      origin: "fixture.json",
      entityPath: "$/fixture",
      role: "CANONICAL_FACT",
      canonicalUnitId: coverageUnitId,
      semanticIdentityHash,
      valueHash,
    }],
    valueHash,
    signalCount: 1,
  };
  if (!omitIdentityCollisionMetric) {
    inventoryMetric.identityCollisionCount = identityCollisionCount;
  }
  const censusSurface = {
    id: surface.id,
    signals: ["input:fixture"],
    signalCount: 1,
    coverageUnitCount: 1,
    coverageUnitHash,
    coverageUnitIds,
    factUnitCount: 1,
    factUnitHash: coverageUnitHash,
    factUnitIds: coverageUnitIds,
    assetUnitCount: 0,
    assetUnitHash: emptyUnitHash,
    assetUnitIds: [],
    inventoryMetric,
  };
  const contract = {
    contractVersion: "adapter-fixture-" + surface.id,
    surfaces: [surface],
  };
  const census = {
    contractVersion: contract.contractVersion,
    inventoryHash: hash(surface.id + "/inventory"),
    reachabilityHash: hash(surface.id + "/reachability"),
    coverageUnitCount: 1,
    coverageUnitHash,
    factUnitCount: 1,
    factUnitHash: coverageUnitHash,
    assetUnitCount: 0,
    assetUnitHash: emptyUnitHash,
    surfaces: [censusSurface],
  };
  const contractBytes = Buffer.from(JSON.stringify(contract, null, 2) + "\n");
  const censusBytes = Buffer.from(JSON.stringify(census, null, 2) + "\n");
  return {
    surface,
    censusSurface,
    contract,
    census,
    contractBytes,
    censusBytes,
    coverageUnitId,
    hashes: {
      contractCanonicalHash: sha256Canonical(contract),
      contractBytesHash: bytesHash(contractBytes),
      censusCanonicalHash: sha256Canonical(census),
      censusBytesHash: bytesHash(censusBytes),
    },
    definition: MAINTENANCE_ADAPTER_REGISTRY[surface.maintenanceAdapter],
  };
}

function deliveryEvidence(fixture, ledger, options) {
  const value = { surfaceId: fixture.surface.id, version: "1" };
  const binding = {
    contractCanonicalHash: fixture.hashes.contractCanonicalHash,
    contractBytesHash: fixture.hashes.contractBytesHash,
    censusCanonicalHash: fixture.hashes.censusCanonicalHash,
    censusBytesHash: fixture.hashes.censusBytesHash,
    coverageExportBytesHash: PROMOTED_RELEASE.coverageExportBytesHash,
    appSnapshotCommit: PROMOTED_RELEASE.appSnapshotCommit,
    promotedManifestBytesHash: PROMOTED_RELEASE.promotedManifestBytesHash,
    releaseId: PROMOTED_RELEASE.releaseId,
  };
  const targets = fixture.surface.delivery.map((target, index) => {
    const producer = ledger.add(
      "delivery-producer",
      fixture.surface.id + "/delivery/" + target + "/producer",
      {
        schemaVersion: 1,
        type: "delivery-snapshot",
        surfaceId: fixture.surface.id,
        target,
        side: "producer",
        ...binding,
        value,
      },
    );
    const consumerValue = options.deliveryMismatch === true && index === 0
      ? { ...value, version: "2" }
      : value;
    const consumer = ledger.add(
      "delivery-consumer",
      fixture.surface.id + "/delivery/" + target + "/consumer",
      {
        schemaVersion: 1,
        type: "delivery-snapshot",
        surfaceId: fixture.surface.id,
        target,
        side: "consumer",
        ...binding,
        value: consumerValue,
      },
    );
    return {
      target,
      producerArtifact: producer,
      consumerArtifact: consumer,
    };
  });
  return {
    value,
    descriptor: ledger.add(
      "delivery-index",
      fixture.surface.id + "/delivery-index",
      {
        schemaVersion: 1,
        type: "delivery-index",
        surfaceId: fixture.surface.id,
        ...binding,
        verifiedAt: AS_OF,
        targets,
      },
    ),
  };
}

function approvalEvidence(fixture, ledger, deliveryValue, options) {
  if (
    !fixture.definition.groups.includes(
      CATALOG_MAINTENANCE_ADAPTER_GROUPS.BUSINESS_PARITY_APPROVAL,
    )
    || options.omitApproval === true
  ) return null;
  return ledger.add(
    "business-approval",
    fixture.surface.id + "/approval",
    {
      schemaVersion: 1,
      type: "business-approval",
      surfaceId: fixture.surface.id,
      approvalId: fixture.surface.id + "-approval",
      version: "1",
      decision: options.approvalDecision || "approved",
      approvedAt: AS_OF,
      approver: "catalog-governance",
      approvedValueHash: sha256Canonical(deliveryValue),
    },
  );
}

function derivedEvidence(fixture, ledger, options) {
  if (
    !fixture.definition.groups.includes(
      CATALOG_MAINTENANCE_ADAPTER_GROUPS.DERIVED_TELEMETRY_FIXTURES,
    )
  ) return null;
  const expectedHash = hash(fixture.surface.id + "/fixture-expected");
  const telemetryRequired = fixture.definition.requirements.telemetryRequired === true;
  const sampleCount = options.telemetrySamples ?? 25;
  return ledger.add(
    "derived-validation",
    fixture.surface.id + "/derived-validation",
    {
      schemaVersion: 1,
      type: "derived-validation",
      surfaceId: fixture.surface.id,
      fixtures: {
        version: "1",
        cases: [{
          caseId: "case-1",
          inputHash: hash(fixture.surface.id + "/fixture-input"),
          expectedHash,
          actualHash: expectedHash,
        }],
      },
      telemetry: telemetryRequired ? {
        windowStart: "2026-07-01T12:00:00.000Z",
        windowEnd: AS_OF,
        samples: Array.from({ length: sampleCount }, (_, index) => ({
          sampleId: "sample-" + String(index + 1),
          outcome: "accepted",
        })),
      } : null,
    },
  );
}

function billingEvidence(fixture, ledger, options) {
  if (fixture.definition.requirements.billingParity !== true) return null;
  const channels = ["app-store", "revenuecat", "runtime-config"].map((channel) => {
    const terms = options.billingMismatch === true && channel === "runtime-config"
      ? { price: 999 }
      : { price: 10 };
    return {
      channel,
      artifact: ledger.add(
        "billing-catalog",
        fixture.surface.id + "/billing/" + channel,
        {
          schemaVersion: 1,
          type: "billing-catalog",
          surfaceId: fixture.surface.id,
          channel,
          products: [{
            productId: "catalyst.pro.monthly",
            planId: "pro",
            terms,
          }],
        },
      ),
    };
  });
  return ledger.add(
    "billing-index",
    fixture.surface.id + "/billing-index",
    {
      schemaVersion: 1,
      type: "billing-index",
      surfaceId: fixture.surface.id,
      channels,
    },
  );
}

function sourceEvidence(fixture, ledger) {
  const sourceId = "source-1";
  const registryId = fixture.surface.id.toLowerCase() + "-registry";
  const observationId = fixture.surface.id.toLowerCase() + "-observation";
  const url = "https://issuer.com/catalog";
  const locator = "fixture source content";
  const registryArtifact = ledger.add(
    "source-registry-record",
    fixture.surface.id + "/source-registry/" + registryId,
    {
      schemaVersion: 1,
      type: "source-registry-record",
      surfaceId: fixture.surface.id,
      registryId,
      sourceId,
      role: "secondary",
      url,
      documentRoles: [],
      coveredPaths: [],
      watcher: null,
    },
    "ledger://catalog/source-registry/" + registryId,
  );
  const contentArtifact = ledger.add(
    "source-content",
    fixture.surface.id + "/source-content/" + observationId,
    Buffer.from(locator),
    "ledger://catalog/source-content/" + observationId,
  );
  const observationArtifact = ledger.add(
    "source-observation",
    fixture.surface.id + "/source-observation/" + observationId,
    {
      schemaVersion: 1,
      type: "source-observation",
      surfaceId: fixture.surface.id,
      sourceId,
      registryId,
      observationId,
      requestedUrl: url,
      finalUrl: url,
      observedAt: AS_OF,
      fetchStatus: "OK",
      httpStatus: 200,
      captureFormat: "text-utf8-v1",
      contentHash: contentArtifact.sha256,
      locator,
      contentArtifact,
    },
    "ledger://catalog/source-observations/" + observationId,
  );
  const proofRef = (
    "artifact:"
    + observationArtifact.ref.replace(/^ledger:\/\//, "")
    + "#"
    + observationArtifact.sha256
  );
  const facts = { identity: { recordId: fixture.coverageUnitId } };
  const lifecycle = { reviewedAt: AS_OF };
  const record = {
    coverageUnitId: fixture.coverageUnitId,
    recordId: fixture.coverageUnitId,
    role: "CANONICAL_FACT",
    canonicalUnitId: fixture.coverageUnitId,
    semanticIdentityHash: fixture.censusSurface.inventoryMetric.coverageUnits[0].semanticIdentityHash,
    valueHash: fixture.censusSurface.inventoryMetric.coverageUnits[0].valueHash,
    state: "watchable",
    facts,
    factValueHash: sha256Canonical(facts),
    lifecycle,
    lifecycleValueHash: sha256Canonical(lifecycle),
    sourceIds: [sourceId],
    assertions: [
      {
        path: "facts.identity.recordId",
        provenance: "deterministic-derived",
        validationMode: "coverage-unit-id",
        sourceId: null,
        locator: null,
        valueHash: sha256Canonical(fixture.coverageUnitId),
        proofRef: null,
        derivationId: "coverage-unit-id",
        extractor: null,
        transformId: null,
      },
      {
        path: "lifecycle.reviewedAt",
        provenance: "evidence-metadata",
        validationMode: "artifact-observed-at",
        sourceId: null,
        locator: null,
        valueHash: sha256Canonical(AS_OF),
        proofRef,
        derivationId: null,
        extractor: null,
        transformId: null,
      },
    ],
    adapterProofRefs: [],
    evidenceBindings: [],
    evidenceDisposition: "semantically-verified",
    automaticGuidanceEligible: true,
    debt: [],
  };
  return ledger.add(
    "source-index",
    fixture.surface.id + "/source-index",
    {
      schemaVersion: 1,
      type: "source-index",
      surfaceId: fixture.surface.id,
      factUnitCount: 1,
      factUnitHash: fixture.censusSurface.factUnitHash,
      sources: [{
        sourceId,
        role: "secondary",
        registryId,
        observationId,
        registryArtifact,
        observationArtifact,
      }],
      records: [record],
    },
  );
}

function expansionEvidence(fixture, ledger) {
  const seedArtifact = ledger.add(
    "expansion-frontier-seed",
    fixture.surface.id + "/expansion-seed",
    Buffer.from("fixture frontier seed"),
  );
  return ledger.add(
    "expansion-frontier-receipt",
    fixture.surface.id + "/expansion-receipt",
    {
      schemaVersion: 1,
      type: "expansion-frontier-receipt",
      surfaceId: fixture.surface.id,
      eventId: fixture.surface.id + "-expansion-event",
      eventType: "EXPANSION_DUE",
      reasonCode: "EXPANSION_CADENCE_DUE",
      contractCanonicalHash: fixture.hashes.contractCanonicalHash,
      contractBytesHash: fixture.hashes.contractBytesHash,
      frontierHash: sha256Canonical({
        surfaceId: fixture.surface.id,
        frontier: fixture.surface.expansion.frontier,
        cadenceDays: fixture.surface.expansion.cadenceDays,
        expansionExecutor: fixture.surface.execution.expansionExecutor,
      }),
      coverageUnitCount: 1,
      coverageUnitHash: fixture.censusSurface.coverageUnitHash,
      cursorBefore: "cursor-before",
      cursorAfter: "cursor-after",
      enumeratedCount: 1,
      discoveredCount: 0,
      debtCount: 0,
      outcome: "COMPLETE",
      checkedAt: AS_OF,
      actor: "catalog-expansion-actor",
      reviewer: "catalog-expansion-reviewer",
      seedArtifacts: [seedArtifact],
      debt: [],
    },
  );
}

function currentnessEvidence(fixture, ledger, evidenceHash) {
  const publicationId = fixture.surface.id + "-publication";
  const publicationArtifact = ledger.add(
    "currentness-publication",
    fixture.surface.id + "/currentness-publication",
    {
      schemaVersion: 1,
      type: "currentness-publication",
      publicationId,
      surfaceId: fixture.surface.id,
      contractCanonicalHash: fixture.hashes.contractCanonicalHash,
      contractBytesHash: fixture.hashes.contractBytesHash,
      censusCanonicalHash: fixture.hashes.censusCanonicalHash,
      censusBytesHash: fixture.hashes.censusBytesHash,
      inventoryHash: fixture.census.inventoryHash,
      coverageExportBytesHash: PROMOTED_RELEASE.coverageExportBytesHash,
      appSnapshotCommit: PROMOTED_RELEASE.appSnapshotCommit,
      promotedManifestBytesHash: PROMOTED_RELEASE.promotedManifestBytesHash,
      releaseId: PROMOTED_RELEASE.releaseId,
      evidenceHash,
      publishedAt: AS_OF,
    },
  );
  const verificationArtifact = ledger.add(
    "currentness-verification",
    fixture.surface.id + "/currentness-verification",
    {
      schemaVersion: 1,
      type: "currentness-verification",
      surfaceId: fixture.surface.id,
      publicationId,
      publicationArtifactRef: publicationArtifact.ref,
      publicationArtifactSha256: publicationArtifact.sha256,
      outcome: "verified",
      verifiedAt: AS_OF,
      verifier: "catalog-control-ledger-v1",
    },
  );
  return { publicationArtifact, verificationArtifact };
}

async function resolveFixture(fixture, options = {}) {
  const ledger = artifactLedger();
  const delivery = deliveryEvidence(fixture, ledger, options);
  const refs = {
    deliverySnapshot: delivery.descriptor,
    sourceSnapshot: sourceEvidence(fixture, ledger),
    expansionSnapshot: expansionEvidence(fixture, ledger),
  };
  const approval = approvalEvidence(fixture, ledger, delivery.value, options);
  if (approval) refs.approvalSnapshot = approval;
  const derived = derivedEvidence(fixture, ledger, options);
  if (derived) refs.derivedSnapshot = derived;
  const billing = billingEvidence(fixture, ledger, options);
  if (billing) refs.billingSnapshot = billing;
  if (options.corruptDeliveryArtifactHash === true) {
    refs.deliverySnapshot.sha256 = "0".repeat(64);
  }
  const currentnessRefsBySurface = {};
  if (options.currentnessEvidenceHash) {
    currentnessRefsBySurface[fixture.surface.id] = currentnessEvidence(
      fixture,
      ledger,
      options.currentnessEvidenceHash,
    );
  }
  return resolveCatalogMaintenanceLedgerEvidence({
    contract: fixture.contract,
    contractBytes: fixture.contractBytes,
    census: fixture.census,
    censusBytes: fixture.censusBytes,
    artifactRefsBySurface: { [fixture.surface.id]: refs },
    currentnessRefsBySurface,
    promotedRelease: PROMOTED_RELEASE,
    resolvedAt: AS_OF,
    trustedNow: AS_OF,
    readArtifact: ledger.readArtifact,
  });
}

async function resolvedFixture(fixture, options = {}) {
  const result = await resolveFixture(fixture, options);
  if (!result.ok) {
    throw new Error("fixture resolution failed: " + result.errors.slice(0, 12).join("; "));
  }
  return result.resolution;
}

function evaluateFixture(fixture, ledgerResolution, definition = fixture.definition) {
  return evaluateCatalogMaintenanceSurface({
    surface: fixture.surface,
    censusSurface: fixture.censusSurface,
    definition,
    asOf: AS_OF,
    expectedContractCanonicalHash: fixture.hashes.contractCanonicalHash,
    expectedContractBytesHash: fixture.hashes.contractBytesHash,
    expectedCensusCanonicalHash: fixture.hashes.censusCanonicalHash,
    expectedCensusBytesHash: fixture.hashes.censusBytesHash,
    expectedInventoryHash: fixture.census.inventoryHash,
    expectedCensusGraphHash: fixture.census.reachabilityHash,
    expectedPromotedRelease: PROMOTED_RELEASE,
    ledgerResolution,
  });
}

describe("catalog maintenance adapter registry", () => {
  it("binds every contract surface to an executable adapter", () => {
    const result = validateMaintenanceAdapterRegistry(realContract);
    expect(result).toEqual({
      ok: true,
      count: CATALOG_MAINTENANCE_ADAPTER_COUNT,
      errors: [],
    });
    expect(realContract.surfaces).toHaveLength(CATALOG_MAINTENANCE_ADAPTER_COUNT);
    expect(Object.keys(MAINTENANCE_ADAPTER_REGISTRY))
      .toHaveLength(CATALOG_MAINTENANCE_ADAPTER_COUNT);
    expect(Object.values(MAINTENANCE_ADAPTER_REGISTRY).every((entry) =>
      typeof entry.evaluate === "function")).toBe(true);
  });

  it("uses non-source gates for deterministic brand and merchant configuration", () => {
    const brand = Object.values(MAINTENANCE_ADAPTER_REGISTRY)
      .find((entry) => entry.surfaceId === "BRAND_ASSET_REGISTRY");
    const merchants = Object.values(MAINTENANCE_ADAPTER_REGISTRY)
      .find((entry) => entry.surfaceId === "MERCHANT_DATABASE");

    expect(brand.adapter).toBe("deterministic-brand-config-and-asset-parity");
    expect(brand.groups).toEqual([
      CATALOG_MAINTENANCE_ADAPTER_GROUPS.BUSINESS_PARITY_APPROVAL,
      CATALOG_MAINTENANCE_ADAPTER_GROUPS.ASSETS,
      CATALOG_MAINTENANCE_ADAPTER_GROUPS.DELIVERY_PARITY,
    ]);
    expect(merchants.adapter).toBe("deterministic-merchant-config-and-delivery-parity");
    expect(merchants.groups).toEqual([
      CATALOG_MAINTENANCE_ADAPTER_GROUPS.BUSINESS_PARITY_APPROVAL,
      CATALOG_MAINTENANCE_ADAPTER_GROUPS.DELIVERY_PARITY,
    ]);
    expect(merchants.requirements.telemetryRequired).toBe(false);
  });

  it("fails closed when an adapter is absent or throws", async () => {
    const first = realContract.surfaces[0];
    const { [first.maintenanceAdapter]: removed, ...missingRegistry } =
      MAINTENANCE_ADAPTER_REGISTRY;
    expect(removed.surfaceId).toBe(first.id);
    const missing = evaluateCatalogMaintenanceAdapters({
      contract: realContract,
      census: { surfaces: [] },
      registry: missingRegistry,
      asOf: AS_OF,
    });
    expect(missing.status).toBe(CATALOG_MAINTENANCE_STATUSES.MIGRATION_REQUIRED);
    expect(missing.registry.errors).toContain(
      "SURFACE_ADAPTER_MISSING_" + first.id + "_" + first.maintenanceAdapter,
    );

    const fixture = fixtureFor("CATALOG_ENDPOINT_ALLOWLIST");
    const resolution = await resolvedFixture(fixture);
    const broken = evaluateFixture(fixture, resolution, {
      ...fixture.definition,
      evaluate() {
        throw new Error("attack-case");
      },
    });
    expect(broken.errors[0]).toEqual({
      code: "ADAPTER_EXECUTION_FAILED",
      detail: "attack-case",
    });
  });
});

describe("catalog maintenance adapter state machine", () => {
  it("rejects absent, malformed, and self-asserted evidence before adapter execution", async () => {
    const fixture = fixtureFor("CATALOG_ENDPOINT_ALLOWLIST");
    const resolution = await resolvedFixture(fixture);
    const absent = evaluateFixture(fixture, undefined);
    expect(absent.status).toBe(CATALOG_MAINTENANCE_STATUSES.MIGRATION_REQUIRED);
    expect(absent.errors[0].code).toBe("LEDGER_RESOLUTION_REQUIRED");

    const selfAsserted = evaluateFixture(fixture, structuredClone(resolution));
    expect(selfAsserted.status).toBe(CATALOG_MAINTENANCE_STATUSES.MIGRATION_REQUIRED);
    expect(selfAsserted.errors[0].code).toBe("LEDGER_RESOLUTION_REQUIRED");

    const malformed = await resolveFixture(fixture, {
      corruptDeliveryArtifactHash: true,
    });
    expect(malformed.ok).toBe(false);
    expect(malformed.errors.some((error) => error.includes("BYTE_HASH_MISMATCH"))).toBe(true);
  });

  it("uses REVIEW_READY only after resolver-created exact evidence passes", async () => {
    const fixture = fixtureFor("CATALOG_ENDPOINT_ALLOWLIST");
    const first = evaluateFixture(fixture, await resolvedFixture(fixture));
    const second = evaluateFixture(fixture, await resolvedFixture(fixture));
    expect(first.status).toBe(CATALOG_MAINTENANCE_STATUSES.REVIEW_READY);
    expect(first.current).toBe(false);
    expect(first.evidenceHash).toBe(second.evidenceHash);
    expect(first.checks.every((check) => check.passed)).toBe(true);
    expect(first.promotionChecks[0].code)
      .toBe("VERIFIED_CURRENTNESS_PUBLICATION_PENDING");

    const changed = evaluateFixture(
      fixture,
      await resolvedFixture(fixture, { deliveryMismatch: true }),
    );
    expect(changed.evidenceHash).not.toBe(first.evidenceHash);
    expect(changed.status).toBe(CATALOG_MAINTENANCE_STATUSES.BLOCKED);
    expect(changed.checks.map((check) => check.code))
      .toContain("DELIVERY_PARITY_NOT_PROVEN");
  });

  it("uses FULL_PASS only for a separately resolved matching ledger publication", async () => {
    const fixture = fixtureFor("CATALOG_ENDPOINT_ALLOWLIST");
    const reviewReady = evaluateFixture(fixture, await resolvedFixture(fixture));
    const full = evaluateFixture(
      fixture,
      await resolvedFixture(fixture, {
        currentnessEvidenceHash: reviewReady.evidenceHash,
      }),
    );
    expect(Object.isFrozen(full)).toBe(true);
    expect(full.status).toBe(CATALOG_MAINTENANCE_STATUSES.FULL_PASS);
    expect(full.current).toBe(true);

    const stale = evaluateFixture(
      fixture,
      await resolvedFixture(fixture, {
        currentnessEvidenceHash: "0".repeat(64),
      }),
    );
    expect(stale.status).toBe(CATALOG_MAINTENANCE_STATUSES.BLOCKED);
    expect(stale.promotionChecks[0].code)
      .toBe("VERIFIED_CURRENTNESS_PUBLICATION_INVALID");
  });

  it("blocks plan without durable approval and exact billing parity", async () => {
    const fixture = fixtureFor("PLAN_CATALOG");
    const result = evaluateFixture(
      fixture,
      await resolvedFixture(fixture, {
        omitApproval: true,
        billingMismatch: true,
      }),
    );
    expect(result.status).toBe(CATALOG_MAINTENANCE_STATUSES.BLOCKED);
    expect(result.checks.map((check) => check.code))
      .toContain("DURABLE_APPROVAL_MISSING");
    expect(result.checks.map((check) => check.code))
      .toContain("BILLING_STOREFRONT_RUNTIME_PARITY_MISSING");
  });

  it("requires non-empty telemetry for institution, merchant, and recurring rules", async () => {
    for (const id of [
      "INSTITUTION_IDENTITY_ALIASES",
      "MERCHANT_IDENTITY_RULES",
      "RECURRING_DETECTION_POLICY",
    ]) {
      const fixture = fixtureFor(id);
      const result = evaluateFixture(
        fixture,
        await resolvedFixture(fixture, { telemetrySamples: 0 }),
      );
      expect(result.status).toBe(CATALOG_MAINTENANCE_STATUSES.BLOCKED);
      expect(result.checks.map((check) => check.code))
        .toContain("DERIVED_TELEMETRY_EVIDENCE_MISSING");
    }
  });

  it("blocks a missing or positive v5 semantic identity-collision metric", async () => {
    const missingFixture = fixtureFor("CATALOG_ENDPOINT_ALLOWLIST", {
      omitIdentityCollisionMetric: true,
    });
    const missing = evaluateFixture(
      missingFixture,
      await resolvedFixture(missingFixture),
    );
    expect(missing.checks.map((check) => check.code))
      .toContain("SEMANTIC_IDENTITY_COLLISION_METRIC_MISSING");

    const collisionFixture = fixtureFor("CATALOG_ENDPOINT_ALLOWLIST", {
      identityCollisionCount: 1,
    });
    const collision = evaluateFixture(
      collisionFixture,
      await resolvedFixture(collisionFixture),
    );
    expect(collision.checks.map((check) => check.code))
      .toContain("SEMANTIC_IDENTITY_COLLISION");
  });

  it("classifies endpoint parity as derived and loyalty logos as official external upkeep", () => {
    const endpoint = realContract.surfaces.find(
      (surface) => surface.id === "CATALOG_ENDPOINT_ALLOWLIST",
    );
    const logo = realContract.surfaces.find(
      (surface) => surface.id === "LOYALTY_PROGRAM_LOGO_ASSETS",
    );
    expect(endpoint.classification).toBe("derived");
    expect(MAINTENANCE_ADAPTER_REGISTRY[endpoint.maintenanceAdapter].groups)
      .toEqual([CATALOG_MAINTENANCE_ADAPTER_GROUPS.DELIVERY_PARITY]);
    expect(logo.classification).toBe("external");
    expect(logo.sources).toMatchObject({
      minimumPrimarySources: 1,
      officialOnly: true,
    });
  });
});
