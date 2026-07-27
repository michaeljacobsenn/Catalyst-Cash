#!/usr/bin/env node

import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import {
  canonicalJson,
  exactKeys,
  isCanonicalIso,
  isHash,
  isNonBlank,
  sha256Bytes,
  sha256Canonical,
} from "./catalog-maintenance-adapter-contracts.mjs";
import {
  bindCatalogCoverageExportBytes,
  buildCatalogCoverageExport,
  buildCatalogCoverageRecordsFromRepository,
  serializeCatalogCoverageExport,
} from "./catalog-coverage-export.mjs";
import {
  evaluateCatalogMaintenanceAdapters,
} from "./catalog-maintenance-adapters.mjs";
import {
  resolveCatalogMaintenanceLedgerEvidence,
  serializeCatalogMaintenanceResolution,
  verifyCatalogMaintenanceResolutionArtifact,
} from "./catalog-maintenance-ledger-resolution.mjs";
import {
  buildCatalogControlCensusProjection,
  buildCatalogControlCensusReceipt,
  buildCatalogSurfaceCensus,
  serializeCatalogControlCensusProjection,
  serializeCatalogControlCensusReceipt,
  summarizeCatalogSurfaceCensus,
  validateCatalogControlCensusProjection,
} from "./catalog-surface-census.mjs";

export const CATALOG_CONTROL_RELEASE_SCHEMA_VERSION = 2;
export const CATALOG_ADAPTER_RESOLUTION_SCHEMA_VERSION = 1;

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const STATUS_KEYS = ["BLOCKED", "FULL_PASS", "MIGRATION_REQUIRED", "REVIEW_READY"];
const PROMOTION_KEYS = [
  "schemaVersion", "type", "releaseId", "appSnapshotCommit", "generatedAt",
  "contractCanonicalHash", "contractBytesHash", "censusCanonicalHash",
  "censusBytesHash", "inventoryHash", "coverageUnitCount", "coverageUnitHash",
  "factUnitCount", "factUnitHash", "assetUnitCount", "assetUnitHash",
  "surfaceCount",
];
const ADAPTER_KEYS = [
  "schemaVersion", "type", "releaseId", "appSnapshotCommit",
  "promotedManifestBytesHash", "contractCanonicalHash", "contractBytesHash",
  "censusCanonicalHash", "censusBytesHash", "compactCensusReceiptCanonicalHash",
  "compactCensusReceiptBytesHash", "coverageExportCanonicalHash",
  "coverageExportBytesHash", "ledgerResolutionCanonicalHash",
  "ledgerResolutionBytesHash", "resolvedAt", "status", "current",
  "surfaceCount", "statusCounts", "surfaces", "adapterResolutionCanonicalHash",
];
const ADAPTER_SURFACE_KEYS = [
  "surfaceId", "adapter", "status", "current", "executable", "evidenceHash",
  "checkCount", "failedCheckCount", "promotionCheckCount",
  "failedPromotionCheckCount",
];
const MANIFEST_KEYS = [
  "schemaVersion", "type", "releaseId", "appSnapshotCommit", "generatedAt",
  "promotedManifestBytesHash", "contractCanonicalHash", "contractBytesHash",
  "censusCanonicalHash", "censusBytesHash", "compactCensusReceiptCanonicalHash",
  "compactCensusReceiptBytesHash", "coverageExportCanonicalHash",
  "coverageExportBytesHash", "ledgerResolutionCanonicalHash",
  "ledgerResolutionBytesHash", "adapterResolutionCanonicalHash",
  "adapterResolutionBytesHash", "surfaceCount", "statusCounts", "status",
  "factUnitCount", "factUnitHash", "assetUnitCount", "assetUnitHash",
  "current", "migrationDescriptorCounts", "artifacts", "bundleCanonicalHash",
];
const MANIFEST_ARTIFACT_KEYS = [
  "name", "kind", "canonicalHash", "bytesHash", "byteLength", "ledgerRef",
];
const RELEASE_BINDING_KEYS = [
  "schemaVersion", "type", "releaseId", "appSnapshotCommit",
  "promotionManifestCanonicalHash", "promotedManifestBytesHash",
  "contractCanonicalHash", "contractBytesHash", "censusCanonicalHash",
  "censusBytesHash", "compactCensusProjectionCanonicalHash",
  "compactCensusProjectionBytesHash", "compactCensusReceiptCanonicalHash",
  "compactCensusReceiptBytesHash", "coverageExportCanonicalHash",
  "coverageExportBytesHash", "ledgerResolutionCanonicalHash",
  "ledgerResolutionBytesHash", "adapterResolutionCanonicalHash",
  "adapterResolutionBytesHash", "bundleManifestCanonicalHash",
  "bundleManifestBytesHash", "artifactIndexCanonicalHash", "artifactCount",
  "surfaceCount", "factUnitCount", "factUnitHash", "assetUnitCount",
  "assetUnitHash", "componentCount", "statusCounts", "status", "current",
  "verifiedAt", "receiptCanonicalHash",
];
const MIGRATION_COUNT_KEYS = ["candidate", "mapped", "coverageUnits"];
const EXPANSION_RECEIPT_KEYS = [
  "schemaVersion", "type", "surfaceId", "eventId", "eventType", "reasonCode",
  "contractCanonicalHash", "contractBytesHash", "frontierHash",
  "coverageUnitCount", "coverageUnitHash", "cursorBefore", "cursorAfter",
  "enumeratedCount", "discoveredCount", "debtCount", "outcome", "checkedAt",
  "actor", "reviewer", "seedArtifacts", "debt",
];

function withoutField(value, field) {
  const copy = { ...value };
  delete copy[field];
  return copy;
}

function compareCodePoints(left, right) {
  return left < right ? -1 : left > right ? 1 : 0;
}

function canonicalBytes(value) {
  return Buffer.from(canonicalJson(value) + "\n", "utf8");
}

function parseJsonBytes(rawBytes, field) {
  const bytes = Buffer.isBuffer(rawBytes) || rawBytes instanceof Uint8Array
    ? Buffer.from(rawBytes)
    : typeof rawBytes === "string"
      ? Buffer.from(rawBytes, "utf8")
      : null;
  if (!bytes) throw new TypeError(field + " exact bytes are required");
  let document;
  try {
    document = JSON.parse(bytes.toString("utf8"));
  } catch {
    throw new TypeError(field + " must contain JSON");
  }
  return {
    bytes,
    document,
    canonicalHash: sha256Canonical(document),
    bytesHash: sha256Bytes(bytes),
  };
}

function bindSuppliedDocument(document, rawBytes, field) {
  const binding = parseJsonBytes(rawBytes, field);
  if (canonicalJson(binding.document) !== canonicalJson(document)) {
    throw new TypeError(field + " document does not match its exact bytes");
  }
  return binding;
}

function assertReleaseIdentity({ releaseId, appSnapshotCommit, generatedAt }) {
  if (!/^[A-Za-z0-9][A-Za-z0-9._:-]{2,127}$/.test(releaseId || "")) {
    throw new TypeError("releaseId is invalid");
  }
  if (!/^[a-f0-9]{40}$/.test(appSnapshotCommit || "")) {
    throw new TypeError("appSnapshotCommit must be an exact 40-character commit hash");
  }
  if (!isCanonicalIso(generatedAt)) throw new TypeError("generatedAt must be canonical ISO");
}

function exactStatusCounts(value, field) {
  if (!exactKeys(value, STATUS_KEYS)) throw new TypeError(field + " must contain exact status keys");
  for (const key of STATUS_KEYS) {
    if (!Number.isSafeInteger(value[key]) || value[key] < 0) {
      throw new TypeError(field + "." + key + " must be a nonnegative integer");
    }
  }
  return Object.fromEntries(STATUS_KEYS.map((key) => [key, value[key]]));
}

function expansionFrontierHash(surface) {
  return sha256Canonical({
    surfaceId: surface.id,
    frontier: surface.expansion?.frontier,
    cadenceDays: surface.expansion?.cadenceDays,
    expansionExecutor: surface.execution?.expansionExecutor,
  });
}

function ledgerDescriptor({ kind, ref, subject, bytes, observedAt }) {
  return {
    kind,
    ref,
    subject,
    sha256: sha256Bytes(bytes),
    observedAt,
  };
}

function buildExpansionDebtLedger({
  contract,
  census,
  contractCanonicalHash,
  contractBytesHash,
  releaseId,
  generatedAt,
}) {
  const censusById = new Map(census.surfaces.map((surface) => [surface.id, surface]));
  const files = [];
  const bytesByRef = new Map();
  const artifactRefsBySurface = {};
  for (const surface of [...contract.surfaces].sort((left, right) => left.id.localeCompare(right.id))) {
    if (!/^[A-Z][A-Z0-9_]{1,95}$/.test(surface.id || "")) {
      throw new TypeError("surface ID is unsafe for release artifact paths: " + String(surface.id));
    }
    const censusSurface = censusById.get(surface.id);
    if (!censusSurface) throw new TypeError("census surface missing: " + surface.id);
    const refBase = "ledger://release/" + releaseId + "/expansion/" + surface.id;
    const seedDocument = {
      schemaVersion: 1,
      type: "expansion-frontier-seed",
      surfaceId: surface.id,
      releaseId,
      coverageUnitCount: censusSurface.coverageUnitCount,
      coverageUnitHash: censusSurface.coverageUnitHash,
      disposition: "MIGRATION_DEBT",
    };
    const seedBytes = canonicalBytes(seedDocument);
    const seedDescriptor = ledgerDescriptor({
      kind: "expansion-frontier-seed",
      ref: refBase + "/seed",
      subject: surface.id + "/seed",
      bytes: seedBytes,
      observedAt: generatedAt,
    });
    const eventHash = sha256Canonical({ releaseId, surfaceId: surface.id });
    const receiptDocument = {
      schemaVersion: 1,
      type: "expansion-frontier-receipt",
      surfaceId: surface.id,
      eventId: "expansion-" + eventHash.slice(0, 32),
      eventType: "EXPANSION_DUE",
      reasonCode: "EXPANSION_CADENCE_DUE",
      contractCanonicalHash,
      contractBytesHash,
      frontierHash: expansionFrontierHash(surface),
      coverageUnitCount: censusSurface.coverageUnitCount,
      coverageUnitHash: censusSurface.coverageUnitHash,
      cursorBefore: "migration:" + eventHash.slice(0, 32),
      cursorAfter: "migration:" + eventHash.slice(0, 32),
      enumeratedCount: censusSurface.coverageUnitCount,
      discoveredCount: 0,
      debtCount: 1,
      outcome: "DEBT",
      checkedAt: generatedAt,
      actor: "catalog-release-generator",
      reviewer: "catalog-control-review-gate",
      seedArtifacts: [seedDescriptor],
      debt: [{
        code: "EXPANSION_FRONTIER_MIGRATION_DEBT",
        reason: "The governed release records the exact expansion denominator but does not claim a completed human-reviewed frontier search.",
        owner: "catalog-control",
        openedAt: generatedAt,
      }],
    };
    if (!exactKeys(receiptDocument, EXPANSION_RECEIPT_KEYS)) {
      throw new TypeError("expansion debt receipt schema mismatch for " + surface.id);
    }
    const receiptBytes = canonicalBytes(receiptDocument);
    const receiptDescriptor = ledgerDescriptor({
      kind: "expansion-frontier-receipt",
      ref: refBase + "/receipt",
      subject: surface.id,
      bytes: receiptBytes,
      observedAt: generatedAt,
    });
    const seedName = "ledger/expansion/" + surface.id + ".seed.json";
    const receiptName = "ledger/expansion/" + surface.id + ".receipt.json";
    files.push({ name: seedName, kind: seedDescriptor.kind, ledgerRef: seedDescriptor.ref, document: seedDocument, bytes: seedBytes });
    files.push({ name: receiptName, kind: receiptDescriptor.kind, ledgerRef: receiptDescriptor.ref, document: receiptDocument, bytes: receiptBytes });
    bytesByRef.set(seedDescriptor.ref, seedBytes);
    bytesByRef.set(receiptDescriptor.ref, receiptBytes);
    artifactRefsBySurface[surface.id] = { expansionSnapshot: receiptDescriptor };
  }
  return {
    files,
    artifactRefsBySurface,
    readArtifact(descriptor) {
      const bytes = bytesByRef.get(descriptor?.ref);
      if (!bytes) throw new Error("release ledger artifact is not present: " + String(descriptor?.ref));
      return Buffer.from(bytes);
    },
  };
}

function normalizeSuppliedLedgerEvidence(ledgerEvidence) {
  if (!ledgerEvidence || typeof ledgerEvidence !== "object" || Array.isArray(ledgerEvidence)
    || !exactKeys(ledgerEvidence, ["files", "artifactRefsBySurface", "currentnessRefsBySurface"])) {
    throw new TypeError(
      "ledgerEvidence must contain exact files, artifactRefsBySurface, and currentnessRefsBySurface keys",
    );
  }
  if (!Array.isArray(ledgerEvidence.files)
    || !ledgerEvidence.artifactRefsBySurface
    || typeof ledgerEvidence.artifactRefsBySurface !== "object"
    || Array.isArray(ledgerEvidence.artifactRefsBySurface)
    || !ledgerEvidence.currentnessRefsBySurface
    || typeof ledgerEvidence.currentnessRefsBySurface !== "object"
    || Array.isArray(ledgerEvidence.currentnessRefsBySurface)) {
    throw new TypeError("ledgerEvidence collections are invalid");
  }
  const files = [];
  const bytesByRef = new Map();
  const names = new Set();
  for (const [index, file] of ledgerEvidence.files.entries()) {
    if (!file || typeof file !== "object" || Array.isArray(file)
      || !exactKeys(file, ["name", "kind", "ledgerRef", "document", "bytes"])) {
      throw new TypeError("ledgerEvidence.files[" + index + "] exact keys required");
    }
    if (!safeArtifactName(file.name) || !file.name.startsWith("ledger/")
      || names.has(file.name) || !isNonBlank(file.kind, 96)
      || !/^ledger:\/\/[A-Za-z0-9][A-Za-z0-9_.:/-]{0,479}$/.test(file.ledgerRef || "")
      || bytesByRef.has(file.ledgerRef)) {
      throw new TypeError("ledgerEvidence.files[" + index + "] identity is invalid or duplicate");
    }
    const binding = bindSuppliedDocument(
      file.document,
      file.bytes,
      "ledgerEvidence.files[" + index + "]",
    );
    names.add(file.name);
    bytesByRef.set(file.ledgerRef, binding.bytes);
    files.push({ ...file, bytes: binding.bytes });
  }
  return {
    files,
    artifactRefsBySurface: ledgerEvidence.artifactRefsBySurface,
    currentnessRefsBySurface: ledgerEvidence.currentnessRefsBySurface,
    readArtifact(descriptor) {
      const bytes = bytesByRef.get(descriptor?.ref);
      if (!bytes) throw new Error("supplied release ledger artifact is not present: " + String(descriptor?.ref));
      return Buffer.from(bytes);
    },
  };
}

function buildAdapterResolutionDocument({
  evaluation,
  releaseBinding,
  contractBinding,
  censusBinding,
  censusReceipt,
  censusReceiptBytes,
  coverageBinding,
  ledgerResolution,
  ledgerResolutionBytes,
  resolvedAt,
}) {
  const statusCounts = exactStatusCounts(evaluation.counts, "adapter status counts");
  const surfaces = [...evaluation.surfaces]
    .sort((left, right) => left.surfaceId.localeCompare(right.surfaceId))
    .map((surface) => ({
      surfaceId: surface.surfaceId,
      adapter: surface.adapter,
      status: surface.status,
      current: surface.current === true,
      executable: surface.executable === true,
      evidenceHash: surface.evidenceHash,
      checkCount: surface.checks.length,
      failedCheckCount: surface.checks.filter((check) => !check.passed).length,
      promotionCheckCount: surface.promotionChecks.length,
      failedPromotionCheckCount: surface.promotionChecks.filter((check) => !check.passed).length,
    }));
  for (const surface of surfaces) {
    if (!exactKeys(surface, ADAPTER_SURFACE_KEYS)) throw new TypeError("adapter surface schema mismatch");
  }
  const document = {
    schemaVersion: CATALOG_ADAPTER_RESOLUTION_SCHEMA_VERSION,
    type: "catalog-maintenance-adapter-resolution",
    releaseId: releaseBinding.releaseId,
    appSnapshotCommit: releaseBinding.appSnapshotCommit,
    promotedManifestBytesHash: releaseBinding.promotedManifestBytesHash,
    contractCanonicalHash: contractBinding.canonicalHash,
    contractBytesHash: contractBinding.bytesHash,
    censusCanonicalHash: censusBinding.canonicalHash,
    censusBytesHash: censusBinding.bytesHash,
    compactCensusReceiptCanonicalHash: censusReceipt.receiptCanonicalHash,
    compactCensusReceiptBytesHash: sha256Bytes(censusReceiptBytes),
    coverageExportCanonicalHash: coverageBinding.canonicalHash,
    coverageExportBytesHash: coverageBinding.bytesHash,
    ledgerResolutionCanonicalHash: ledgerResolution.resolutionCanonicalHash,
    ledgerResolutionBytesHash: sha256Bytes(ledgerResolutionBytes),
    resolvedAt,
    status: evaluation.status,
    current: evaluation.current === true,
    surfaceCount: surfaces.length,
    statusCounts,
    surfaces,
    adapterResolutionCanonicalHash: "",
  };
  document.adapterResolutionCanonicalHash = sha256Canonical(
    withoutField(document, "adapterResolutionCanonicalHash"),
  );
  if (!exactKeys(document, ADAPTER_KEYS)) throw new TypeError("adapter resolution schema mismatch");
  return document;
}

function manifestArtifact(file) {
  return {
    name: file.name,
    kind: file.kind,
    canonicalHash: sha256Canonical(file.document),
    bytesHash: sha256Bytes(file.bytes),
    byteLength: file.bytes.length,
    ledgerRef: file.ledgerRef || null,
  };
}

function safeArtifactName(name) {
  if (typeof name !== "string" || name.length < 1 || name.length > 320 || name.includes("\\")) return false;
  if (path.posix.isAbsolute(name)) return false;
  const segments = name.split("/");
  return segments.every((segment) => segment && segment !== "." && segment !== ".." && /^[A-Za-z0-9._-]+$/.test(segment));
}

function validateManifestShape(manifest) {
  if (!exactKeys(manifest, MANIFEST_KEYS)) throw new TypeError("release bundle manifest exact keys required");
  if (manifest.schemaVersion !== CATALOG_CONTROL_RELEASE_SCHEMA_VERSION
    || manifest.type !== "catalog-control-release-bundle") throw new TypeError("release bundle manifest header invalid");
  assertReleaseIdentity(manifest);
  const statusCounts = exactStatusCounts(manifest.statusCounts, "manifest.statusCounts");
  if (!Number.isSafeInteger(manifest.surfaceCount) || manifest.surfaceCount < 1
    || Object.values(statusCounts).reduce((total, count) => total + count, 0) !== manifest.surfaceCount) {
    throw new TypeError("manifest surface and status counts mismatch");
  }
  if (![manifest.factUnitCount, manifest.assetUnitCount].every((count) =>
    Number.isSafeInteger(count) && count >= 0)) {
    throw new TypeError("manifest role denominator counts are invalid");
  }
  const expectedStatus = statusCounts.MIGRATION_REQUIRED > 0
    ? "MIGRATION_REQUIRED"
    : statusCounts.BLOCKED > 0
      ? "BLOCKED"
      : statusCounts.FULL_PASS === manifest.surfaceCount
        ? "FULL_PASS"
        : "REVIEW_READY";
  if (manifest.status !== expectedStatus
    || manifest.current !== (expectedStatus === "FULL_PASS")) {
    throw new TypeError("manifest status/current is inconsistent with exact counts");
  }
  const commonHashFields = [
    "promotedManifestBytesHash", "contractCanonicalHash", "contractBytesHash",
    "censusCanonicalHash", "censusBytesHash", "compactCensusReceiptCanonicalHash",
    "compactCensusReceiptBytesHash", "coverageExportCanonicalHash",
    "coverageExportBytesHash", "ledgerResolutionCanonicalHash",
    "ledgerResolutionBytesHash", "adapterResolutionCanonicalHash",
    "adapterResolutionBytesHash", "factUnitHash", "assetUnitHash",
    "bundleCanonicalHash",
  ];
  if (commonHashFields.some((field) => !isHash(manifest[field]))) {
    throw new TypeError("manifest common hash binding invalid");
  }
  if (!exactKeys(manifest.migrationDescriptorCounts, MIGRATION_COUNT_KEYS)) {
    throw new TypeError("manifest migration descriptor counts exact keys required");
  }
  for (const value of Object.values(manifest.migrationDescriptorCounts)) {
    if (!Number.isSafeInteger(value) || value < 0) throw new TypeError("manifest migration descriptor counts invalid");
  }
  if (manifest.migrationDescriptorCounts.mapped < manifest.migrationDescriptorCounts.candidate
    || manifest.migrationDescriptorCounts.coverageUnits > manifest.migrationDescriptorCounts.mapped) {
    throw new TypeError("manifest migration descriptor counts are inconsistent");
  }
  if (!Array.isArray(manifest.artifacts) || manifest.artifacts.length < 8) {
    throw new TypeError("manifest artifacts are incomplete");
  }
  const names = new Set();
  const refs = new Set();
  for (const [index, artifact] of manifest.artifacts.entries()) {
    if (!exactKeys(artifact, MANIFEST_ARTIFACT_KEYS)) throw new TypeError("manifest artifact exact keys required at " + index);
    if (!safeArtifactName(artifact.name) || names.has(artifact.name)) throw new TypeError("manifest artifact name invalid or duplicate");
    names.add(artifact.name);
    if (!isNonBlank(artifact.kind, 96) || !isHash(artifact.canonicalHash) || !isHash(artifact.bytesHash)
      || !Number.isSafeInteger(artifact.byteLength) || artifact.byteLength < 1) {
      throw new TypeError("manifest artifact binding invalid at " + artifact.name);
    }
    if (artifact.ledgerRef !== null) {
      if (!/^ledger:\/\/[A-Za-z0-9][A-Za-z0-9_.:/-]{0,479}$/.test(artifact.ledgerRef)
        || refs.has(artifact.ledgerRef)) throw new TypeError("manifest ledger reference invalid or duplicate");
      refs.add(artifact.ledgerRef);
    }
  }
  const sorted = [...manifest.artifacts].sort((left, right) => compareCodePoints(left.name, right.name));
  if (canonicalJson(sorted) !== canonicalJson(manifest.artifacts)) throw new TypeError("manifest artifacts must be sorted");
  if (manifest.bundleCanonicalHash !== sha256Canonical(withoutField(manifest, "bundleCanonicalHash"))) {
    throw new TypeError("release bundle manifest canonical hash mismatch");
  }
}

export async function buildCatalogControlReleaseArtifacts({
  contract,
  contractBytes,
  census,
  fullCensusBytes,
  recordsBySurface = {},
  ledgerEvidence = null,
  migrationDescriptorCounts = { candidate: 0, mapped: 0, coverageUnits: 0 },
  releaseId,
  appSnapshotCommit,
  generatedAt,
  trustedNow = generatedAt,
}) {
  assertReleaseIdentity({ releaseId, appSnapshotCommit, generatedAt });
  if (!isCanonicalIso(trustedNow) || Date.parse(generatedAt) > Date.parse(trustedNow) + 5 * 60_000) {
    throw new TypeError("trustedNow is invalid or precedes generatedAt beyond clock skew");
  }
  const contractBinding = bindSuppliedDocument(contract, contractBytes, "contract");
  const censusBinding = bindSuppliedDocument(census, fullCensusBytes, "full census");
  const promotionManifest = {
    schemaVersion: CATALOG_CONTROL_RELEASE_SCHEMA_VERSION,
    type: "catalog-control-promotion-manifest",
    releaseId,
    appSnapshotCommit,
    generatedAt,
    contractCanonicalHash: contractBinding.canonicalHash,
    contractBytesHash: contractBinding.bytesHash,
    censusCanonicalHash: censusBinding.canonicalHash,
    censusBytesHash: censusBinding.bytesHash,
    inventoryHash: census.inventoryHash,
    coverageUnitCount: census.coverageUnitCount,
    coverageUnitHash: census.coverageUnitHash,
    factUnitCount: census.factUnitCount,
    factUnitHash: census.factUnitHash,
    assetUnitCount: census.assetUnitCount,
    assetUnitHash: census.assetUnitHash,
    surfaceCount: census.surfaceCount,
  };
  if (!exactKeys(promotionManifest, PROMOTION_KEYS)) throw new TypeError("promotion manifest schema mismatch");
  const promotionBytes = canonicalBytes(promotionManifest);
  const releaseBinding = {
    appSnapshotCommit,
    promotedManifestBytesHash: sha256Bytes(promotionBytes),
    releaseId,
  };
  const censusProjection = buildCatalogControlCensusProjection({
    summary: census,
    fullCensusBytes: censusBinding.bytes,
    releaseBinding,
  });
  const censusProjectionBytes = Buffer.from(serializeCatalogControlCensusProjection(censusProjection), "utf8");
  const censusReceipt = buildCatalogControlCensusReceipt({
    projection: censusProjection,
    projectionBytes: censusProjectionBytes,
    checkedAt: generatedAt,
    trustedNow,
  });
  const censusReceiptBytes = Buffer.from(serializeCatalogControlCensusReceipt(censusReceipt), "utf8");
  const coverageExport = buildCatalogCoverageExport({
    contract,
    contractBytes: contractBinding.bytes,
    census,
    censusBytes: censusBinding.bytes,
    recordsBySurface,
    generatedAt,
    trustedNow,
    releaseBinding,
  });
  const coverageExportBytes = Buffer.from(serializeCatalogCoverageExport(coverageExport), "utf8");
  const coverageBinding = bindCatalogCoverageExportBytes({
    contract,
    contractBytes: contractBinding.bytes,
    census,
    censusBytes: censusBinding.bytes,
    bytes: coverageExportBytes,
    trustedNow,
  });
  const evidenceLedger = ledgerEvidence
    ? normalizeSuppliedLedgerEvidence(ledgerEvidence)
    : buildExpansionDebtLedger({
      contract,
      census,
      contractCanonicalHash: contractBinding.canonicalHash,
      contractBytesHash: contractBinding.bytesHash,
      releaseId,
      generatedAt,
    });
  const promotedRelease = {
    appSnapshotCommit,
    coverageExportBytesHash: coverageBinding.bytesHash,
    promotedManifestBytesHash: releaseBinding.promotedManifestBytesHash,
    releaseId,
  };
  const resolved = await resolveCatalogMaintenanceLedgerEvidence({
    contract,
    contractBytes: contractBinding.bytes,
    census,
    censusBytes: censusBinding.bytes,
    artifactRefsBySurface: evidenceLedger.artifactRefsBySurface,
    currentnessRefsBySurface: evidenceLedger.currentnessRefsBySurface || {},
    promotedRelease,
    resolvedAt: generatedAt,
    trustedNow,
    readArtifact: evidenceLedger.readArtifact,
  });
  if (!resolved.ok) {
    throw new TypeError("Catalog maintenance resolution failed: " + resolved.errors.slice(0, 12).join("; "));
  }
  const ledgerResolution = resolved.resolution;
  const suppliedLedgerRefs = evidenceLedger.files.map((file) => file.ledgerRef).sort();
  const resolvedLedgerRefs = ledgerResolution.artifacts.map((artifact) => artifact.ref).sort();
  if (canonicalJson(suppliedLedgerRefs) !== canonicalJson(resolvedLedgerRefs)) {
    throw new TypeError("release ledger files must exactly match recursively resolved evidence artifacts");
  }
  const ledgerResolutionBytes = Buffer.from(serializeCatalogMaintenanceResolution(ledgerResolution), "utf8");
  const evaluation = evaluateCatalogMaintenanceAdapters({
    contract,
    census,
    asOf: generatedAt,
    expectedContractCanonicalHash: contractBinding.canonicalHash,
    expectedContractBytesHash: contractBinding.bytesHash,
    expectedCensusCanonicalHash: censusBinding.canonicalHash,
    expectedCensusBytesHash: censusBinding.bytesHash,
    expectedInventoryHash: census.inventoryHash,
    expectedPromotedRelease: promotedRelease,
    ledgerResolution,
  });
  const adapterResolution = buildAdapterResolutionDocument({
    evaluation,
    releaseBinding,
    contractBinding,
    censusBinding,
    censusReceipt,
    censusReceiptBytes,
    coverageBinding,
    ledgerResolution,
    ledgerResolutionBytes,
    resolvedAt: generatedAt,
  });
  const adapterResolutionBytes = canonicalBytes(adapterResolution);
  const files = [
    { name: "promotion-manifest.json", kind: "promotion-manifest", document: promotionManifest, bytes: promotionBytes },
    { name: "contract.json", kind: "surface-contract", document: contract, bytes: contractBinding.bytes },
    { name: "census.full.json", kind: "full-census", document: census, bytes: censusBinding.bytes },
    { name: "census.projection.json", kind: "compact-census-projection", document: censusProjection, bytes: censusProjectionBytes },
    { name: "census.receipt.json", kind: "compact-census-receipt", document: censusReceipt, bytes: censusReceiptBytes },
    { name: "coverage.export.json", kind: "coverage-export", document: coverageExport, bytes: coverageExportBytes },
    { name: "maintenance.resolution.json", kind: "maintenance-resolution", document: ledgerResolution, bytes: ledgerResolutionBytes },
    { name: "maintenance.adapters.json", kind: "maintenance-adapters", document: adapterResolution, bytes: adapterResolutionBytes },
    ...evidenceLedger.files,
  ];
  const migrationCounts = {
    candidate: migrationDescriptorCounts.candidate,
    mapped: migrationDescriptorCounts.mapped,
    coverageUnits: migrationDescriptorCounts.coverageUnits,
  };
  if (!exactKeys(migrationCounts, MIGRATION_COUNT_KEYS)
    || Object.values(migrationCounts).some((value) => !Number.isSafeInteger(value) || value < 0)
    || migrationCounts.mapped < migrationCounts.candidate
    || migrationCounts.coverageUnits > migrationCounts.mapped) {
    throw new TypeError("migration descriptor counts are invalid");
  }
  const artifacts = files.map(manifestArtifact).sort((left, right) => compareCodePoints(left.name, right.name));
  const manifest = {
    schemaVersion: CATALOG_CONTROL_RELEASE_SCHEMA_VERSION,
    type: "catalog-control-release-bundle",
    releaseId,
    appSnapshotCommit,
    generatedAt,
    promotedManifestBytesHash: releaseBinding.promotedManifestBytesHash,
    contractCanonicalHash: contractBinding.canonicalHash,
    contractBytesHash: contractBinding.bytesHash,
    censusCanonicalHash: censusBinding.canonicalHash,
    censusBytesHash: censusBinding.bytesHash,
    compactCensusReceiptCanonicalHash: censusReceipt.receiptCanonicalHash,
    compactCensusReceiptBytesHash: sha256Bytes(censusReceiptBytes),
    coverageExportCanonicalHash: coverageBinding.canonicalHash,
    coverageExportBytesHash: coverageBinding.bytesHash,
    ledgerResolutionCanonicalHash: ledgerResolution.resolutionCanonicalHash,
    ledgerResolutionBytesHash: sha256Bytes(ledgerResolutionBytes),
    adapterResolutionCanonicalHash: adapterResolution.adapterResolutionCanonicalHash,
    adapterResolutionBytesHash: sha256Bytes(adapterResolutionBytes),
    surfaceCount: adapterResolution.surfaceCount,
    factUnitCount: census.factUnitCount,
    factUnitHash: census.factUnitHash,
    assetUnitCount: census.assetUnitCount,
    assetUnitHash: census.assetUnitHash,
    statusCounts: adapterResolution.statusCounts,
    status: adapterResolution.status,
    current: adapterResolution.current,
    migrationDescriptorCounts: migrationCounts,
    artifacts,
    bundleCanonicalHash: "",
  };
  manifest.bundleCanonicalHash = sha256Canonical(withoutField(manifest, "bundleCanonicalHash"));
  validateManifestShape(manifest);
  const manifestBytes = canonicalBytes(manifest);
  const fileMap = new Map(files.map((file) => [file.name, Buffer.from(file.bytes)]));
  fileMap.set("manifest.json", manifestBytes);
  return { files: fileMap, manifest, evaluation };
}

function requireBundleFile(files, name) {
  const bytes = files.get(name);
  if (!bytes) throw new TypeError("release bundle is missing " + name);
  return Buffer.from(bytes);
}

export async function verifyCatalogControlReleaseArtifacts(files) {
  if (!(files instanceof Map)) throw new TypeError("release bundle files must be a Map");
  const manifestBinding = parseJsonBytes(requireBundleFile(files, "manifest.json"), "manifest.json");
  const manifest = manifestBinding.document;
  validateManifestShape(manifest);
  if (files.size !== manifest.artifacts.length + 1) throw new TypeError("release bundle contains unindexed or missing files");
  const entryByName = new Map();
  const ledgerBytesByRef = new Map();
  for (const entry of manifest.artifacts) {
    const bytes = requireBundleFile(files, entry.name);
    const binding = parseJsonBytes(bytes, entry.name);
    if (entry.bytesHash !== binding.bytesHash || entry.canonicalHash !== binding.canonicalHash
      || entry.byteLength !== bytes.length) throw new TypeError(entry.name + " manifest hash binding mismatch");
    entryByName.set(entry.name, { entry, ...binding });
    if (entry.ledgerRef) ledgerBytesByRef.set(entry.ledgerRef, bytes);
  }
  for (const name of files.keys()) {
    if (name !== "manifest.json" && !entryByName.has(name)) throw new TypeError("unindexed bundle file " + name);
  }
  const promotion = entryByName.get("promotion-manifest.json");
  const contract = entryByName.get("contract.json");
  const census = entryByName.get("census.full.json");
  const projection = entryByName.get("census.projection.json");
  const receipt = entryByName.get("census.receipt.json");
  const coverage = entryByName.get("coverage.export.json");
  const ledger = entryByName.get("maintenance.resolution.json");
  const adapter = entryByName.get("maintenance.adapters.json");
  if ([promotion, contract, census, projection, receipt, coverage, ledger, adapter].some((value) => !value)) {
    throw new TypeError("release bundle core artifacts are incomplete");
  }
  if (!exactKeys(promotion.document, PROMOTION_KEYS)
    || promotion.document.schemaVersion !== CATALOG_CONTROL_RELEASE_SCHEMA_VERSION
    || promotion.document.type !== "catalog-control-promotion-manifest") throw new TypeError("promotion manifest invalid");
  const expectedCoreKinds = new Map([
    ["promotion-manifest.json", "promotion-manifest"],
    ["contract.json", "surface-contract"],
    ["census.full.json", "full-census"],
    ["census.projection.json", "compact-census-projection"],
    ["census.receipt.json", "compact-census-receipt"],
    ["coverage.export.json", "coverage-export"],
    ["maintenance.resolution.json", "maintenance-resolution"],
    ["maintenance.adapters.json", "maintenance-adapters"],
  ]);
  for (const [name, kind] of expectedCoreKinds) {
    const core = entryByName.get(name);
    if (core?.entry.kind !== kind || core.entry.ledgerRef !== null) {
      throw new TypeError(name + " kind or ledger reference invalid");
    }
  }
  const promotedManifestBytesHash = sha256Bytes(promotion.bytes);
  if (manifest.promotedManifestBytesHash !== promotedManifestBytesHash
    || promotion.document.releaseId !== manifest.releaseId
    || promotion.document.appSnapshotCommit !== manifest.appSnapshotCommit
    || promotion.document.generatedAt !== manifest.generatedAt
    || promotion.document.contractCanonicalHash !== contract.canonicalHash
    || promotion.document.contractBytesHash !== contract.bytesHash
    || promotion.document.censusCanonicalHash !== census.canonicalHash
    || promotion.document.censusBytesHash !== census.bytesHash
    || promotion.document.factUnitCount !== census.document.factUnitCount
    || promotion.document.factUnitHash !== census.document.factUnitHash
    || promotion.document.assetUnitCount !== census.document.assetUnitCount
    || promotion.document.assetUnitHash !== census.document.assetUnitHash
    || manifest.factUnitCount !== census.document.factUnitCount
    || manifest.factUnitHash !== census.document.factUnitHash
    || manifest.assetUnitCount !== census.document.assetUnitCount
    || manifest.assetUnitHash !== census.document.assetUnitHash) {
    throw new TypeError("promotion manifest release binding mismatch");
  }
  const contractSurfaceIds = (contract.document.surfaces || []).map((surface) => surface.id);
  const sortedContractSurfaceIds = [...contractSurfaceIds].sort((left, right) => left.localeCompare(right));
  if (canonicalJson(contractSurfaceIds) !== canonicalJson(sortedContractSurfaceIds)
    || new Set(contractSurfaceIds).size !== contractSurfaceIds.length) {
    throw new TypeError("contract surface IDs must be unique and localeCompare-sorted");
  }
  const surfaceSequences = [
    ["census projection", (projection.document.surfaces || []).map((surface) => surface.id)],
    ["coverage export", (coverage.document.surfaces || []).map((surface) => surface.surfaceId)],
    ["maintenance resolution", (ledger.document.surfaceBindings || []).map((surface) => surface.surfaceId)],
    ["maintenance adapters", (adapter.document.surfaces || []).map((surface) => surface.surfaceId)],
  ];
  for (const [field, ids] of surfaceSequences) {
    if (canonicalJson(ids) !== canonicalJson(contractSurfaceIds)) {
      throw new TypeError(field + " surface order/binding mismatch");
    }
  }
  for (const entry of manifest.artifacts.filter((artifact) => artifact.ledgerRef !== null)) {
    if (!entry.name.startsWith("ledger/")) throw new TypeError("manifest ledger artifact path mismatch");
  }
  const projectionErrors = validateCatalogControlCensusProjection({
    summary: census.document,
    fullCensusBytes: census.bytes,
    projection: projection.document,
  });
  if (projectionErrors.length > 0) throw new TypeError("compact census projection invalid: " + projectionErrors.join("; "));
  const rebuiltReceipt = buildCatalogControlCensusReceipt({
    projection: projection.document,
    projectionBytes: projection.bytes,
    checkedAt: receipt.document.checkedAt,
    trustedNow: manifest.generatedAt,
  });
  if (canonicalJson(rebuiltReceipt) !== canonicalJson(receipt.document)) throw new TypeError("compact census receipt derivation mismatch");
  const coverageBinding = bindCatalogCoverageExportBytes({
    contract: contract.document,
    contractBytes: contract.bytes,
    census: census.document,
    censusBytes: census.bytes,
    bytes: coverage.bytes,
    trustedNow: manifest.generatedAt,
  });
  if (coverageBinding.canonicalHash !== manifest.coverageExportCanonicalHash
    || coverageBinding.bytesHash !== manifest.coverageExportBytesHash
    || coverage.document.releaseId !== manifest.releaseId
    || coverage.document.appSnapshotCommit !== manifest.appSnapshotCommit
    || coverage.document.promotedManifestBytesHash !== promotedManifestBytesHash) {
    throw new TypeError("coverage export release binding mismatch");
  }
  const resolutionArtifact = {
    kind: "maintenance-resolution",
    ref: "ledger://release/" + manifest.releaseId + "/maintenance-resolution",
    subject: manifest.releaseId,
    sha256: ledger.bytesHash,
    observedAt: manifest.generatedAt,
  };
  const verifiedResolution = await verifyCatalogMaintenanceResolutionArtifact({
    contract: contract.document,
    contractBytes: contract.bytes,
    census: census.document,
    censusBytes: census.bytes,
    resolutionArtifact,
    resolutionBytes: ledger.bytes,
    trustedNow: manifest.generatedAt,
    readArtifact(descriptor) {
      const bytes = ledgerBytesByRef.get(descriptor?.ref);
      if (!bytes) throw new Error("indexed ledger artifact missing: " + String(descriptor?.ref));
      return Buffer.from(bytes);
    },
  });
  if (!verifiedResolution.ok) {
    throw new TypeError("maintenance resolution replay failed: " + verifiedResolution.errors.slice(0, 12).join("; "));
  }
  const indexedLedgerRefs = [...ledgerBytesByRef.keys()].sort();
  const resolvedLedgerRefs = (ledger.document.artifacts || []).map((artifact) => artifact.ref).sort();
  if (canonicalJson(indexedLedgerRefs) !== canonicalJson(resolvedLedgerRefs)) {
    throw new TypeError("manifest ledger artifact index does not exactly match resolution artifacts");
  }
  if (ledger.document.releaseId !== manifest.releaseId
    || ledger.document.appSnapshotCommit !== manifest.appSnapshotCommit
    || ledger.document.promotedManifestBytesHash !== promotedManifestBytesHash
    || ledger.document.coverageExportBytesHash !== coverageBinding.bytesHash) {
    throw new TypeError("maintenance resolution release binding mismatch");
  }
  const promotedRelease = {
    appSnapshotCommit: manifest.appSnapshotCommit,
    coverageExportBytesHash: coverageBinding.bytesHash,
    promotedManifestBytesHash,
    releaseId: manifest.releaseId,
  };
  const evaluation = evaluateCatalogMaintenanceAdapters({
    contract: contract.document,
    census: census.document,
    asOf: manifest.generatedAt,
    expectedContractCanonicalHash: contract.canonicalHash,
    expectedContractBytesHash: contract.bytesHash,
    expectedCensusCanonicalHash: census.canonicalHash,
    expectedCensusBytesHash: census.bytesHash,
    expectedInventoryHash: census.document.inventoryHash,
    expectedPromotedRelease: promotedRelease,
    ledgerResolution: verifiedResolution.resolution,
  });
  const expectedAdapter = buildAdapterResolutionDocument({
    evaluation,
    releaseBinding: {
      releaseId: manifest.releaseId,
      appSnapshotCommit: manifest.appSnapshotCommit,
      promotedManifestBytesHash,
    },
    contractBinding: contract,
    censusBinding: census,
    censusReceipt: receipt.document,
    censusReceiptBytes: receipt.bytes,
    coverageBinding,
    ledgerResolution: verifiedResolution.resolution,
    ledgerResolutionBytes: ledger.bytes,
    resolvedAt: manifest.generatedAt,
  });
  if (!exactKeys(adapter.document, ADAPTER_KEYS)
    || adapter.document.schemaVersion !== CATALOG_ADAPTER_RESOLUTION_SCHEMA_VERSION
    || adapter.document.type !== "catalog-maintenance-adapter-resolution"
    || adapter.document.releaseId !== manifest.releaseId
    || adapter.document.appSnapshotCommit !== manifest.appSnapshotCommit
    || adapter.document.promotedManifestBytesHash !== promotedManifestBytesHash
    || adapter.document.coverageExportBytesHash !== coverageBinding.bytesHash) {
    throw new TypeError("maintenance adapter release binding mismatch");
  }
  if (canonicalJson(expectedAdapter) !== canonicalJson(adapter.document)) {
    throw new TypeError("maintenance adapter resolution replay mismatch");
  }
  const commonChecks = [
    [manifest.contractCanonicalHash, contract.canonicalHash, "contractCanonicalHash"],
    [manifest.contractBytesHash, contract.bytesHash, "contractBytesHash"],
    [manifest.censusCanonicalHash, census.canonicalHash, "censusCanonicalHash"],
    [manifest.censusBytesHash, census.bytesHash, "censusBytesHash"],
    [manifest.compactCensusReceiptCanonicalHash, receipt.document.receiptCanonicalHash, "compactCensusReceiptCanonicalHash"],
    [manifest.compactCensusReceiptBytesHash, receipt.bytesHash, "compactCensusReceiptBytesHash"],
    [manifest.ledgerResolutionCanonicalHash, ledger.document.resolutionCanonicalHash, "ledgerResolutionCanonicalHash"],
    [manifest.ledgerResolutionBytesHash, ledger.bytesHash, "ledgerResolutionBytesHash"],
    [manifest.adapterResolutionCanonicalHash, adapter.document.adapterResolutionCanonicalHash, "adapterResolutionCanonicalHash"],
    [manifest.adapterResolutionBytesHash, adapter.bytesHash, "adapterResolutionBytesHash"],
  ];
  for (const [actual, expected, field] of commonChecks) {
    if (actual !== expected) throw new TypeError("manifest " + field + " mismatch");
  }
  if (manifest.surfaceCount !== adapter.document.surfaceCount
    || manifest.status !== adapter.document.status
    || manifest.current !== adapter.document.current
    || canonicalJson(manifest.statusCounts) !== canonicalJson(adapter.document.statusCounts)) {
    throw new TypeError("manifest adapter status summary mismatch");
  }
  return {
    ok: true,
    releaseId: manifest.releaseId,
    appSnapshotCommit: manifest.appSnapshotCommit,
    current: manifest.current,
    status: manifest.status,
    surfaceCount: manifest.surfaceCount,
    statusCounts: manifest.statusCounts,
    bundleCanonicalHash: manifest.bundleCanonicalHash,
  };
}

export function validateCatalogControlReleaseBindingReceipt(receipt) {
  const errors = [];
  if (!exactKeys(receipt, RELEASE_BINDING_KEYS)) return ["receipt:EXACT_KEYS_REQUIRED"];
  if (receipt.schemaVersion !== CATALOG_CONTROL_RELEASE_SCHEMA_VERSION
    || receipt.type !== "catalog-control-release-binding") errors.push("receipt:HEADER_INVALID");
  try {
    assertReleaseIdentity({
      releaseId: receipt.releaseId,
      appSnapshotCommit: receipt.appSnapshotCommit,
      generatedAt: receipt.verifiedAt,
    });
  } catch (error) {
    errors.push("receipt:" + String(error?.message || error));
  }
  const hashFields = RELEASE_BINDING_KEYS.filter((field) =>
    field.endsWith("Hash") && field !== "receiptCanonicalHash");
  if (hashFields.some((field) => !isHash(receipt[field]))) errors.push("receipt:HASH_BINDING_INVALID");
  let counts;
  try {
    counts = exactStatusCounts(receipt.statusCounts, "receipt.statusCounts");
  } catch (error) {
    errors.push(String(error?.message || error));
  }
  if (!Number.isSafeInteger(receipt.surfaceCount) || receipt.surfaceCount < 1
    || !Number.isSafeInteger(receipt.factUnitCount) || receipt.factUnitCount < 0
    || !Number.isSafeInteger(receipt.assetUnitCount) || receipt.assetUnitCount < 0
    || !Number.isSafeInteger(receipt.componentCount) || receipt.componentCount < 0
    || !Number.isSafeInteger(receipt.artifactCount) || receipt.artifactCount < 8) {
    errors.push("receipt:COUNTS_INVALID");
  }
  if (counts && Object.values(counts).reduce((total, count) => total + count, 0) !== receipt.surfaceCount) {
    errors.push("receipt:STATUS_COUNT_MISMATCH");
  }
  const expectedStatus = counts?.MIGRATION_REQUIRED > 0
    ? "MIGRATION_REQUIRED"
    : counts?.BLOCKED > 0
      ? "BLOCKED"
      : counts?.FULL_PASS === receipt.surfaceCount
        ? "FULL_PASS"
        : "REVIEW_READY";
  if (receipt.status !== expectedStatus || receipt.current !== (expectedStatus === "FULL_PASS")) {
    errors.push("receipt:STATUS_CURRENT_MISMATCH");
  }
  if (receipt.receiptCanonicalHash !== sha256Canonical(withoutField(receipt, "receiptCanonicalHash"))) {
    errors.push("receipt:CONTENT_HASH_MISMATCH");
  }
  return [...new Set(errors)].sort();
}

export async function buildCatalogControlReleaseBindingReceipt(files, {
  verifiedAt,
} = {}) {
  const verification = await verifyCatalogControlReleaseArtifacts(files);
  const manifestBytes = requireBundleFile(files, "manifest.json");
  const manifest = parseJsonBytes(manifestBytes, "manifest.json").document;
  const effectiveVerifiedAt = verifiedAt || manifest.generatedAt;
  if (!isCanonicalIso(effectiveVerifiedAt)
    || Date.parse(effectiveVerifiedAt) < Date.parse(manifest.generatedAt)) {
    throw new TypeError("binding receipt verifiedAt must be canonical and not precede bundle generation");
  }
  const byName = new Map(manifest.artifacts.map((artifact) => [artifact.name, artifact]));
  const promotion = byName.get("promotion-manifest.json");
  const projection = parseJsonBytes(
    requireBundleFile(files, "census.projection.json"),
    "census.projection.json",
  );
  const census = parseJsonBytes(requireBundleFile(files, "census.full.json"), "census.full.json");
  if (!promotion || !isHash(projection.document.projectionCanonicalHash)) {
    throw new TypeError("bundle cannot produce a complete tracked binding receipt");
  }
  const receipt = {
    schemaVersion: CATALOG_CONTROL_RELEASE_SCHEMA_VERSION,
    type: "catalog-control-release-binding",
    releaseId: manifest.releaseId,
    appSnapshotCommit: manifest.appSnapshotCommit,
    promotionManifestCanonicalHash: promotion.canonicalHash,
    promotedManifestBytesHash: manifest.promotedManifestBytesHash,
    contractCanonicalHash: manifest.contractCanonicalHash,
    contractBytesHash: manifest.contractBytesHash,
    censusCanonicalHash: manifest.censusCanonicalHash,
    censusBytesHash: manifest.censusBytesHash,
    compactCensusProjectionCanonicalHash: projection.document.projectionCanonicalHash,
    compactCensusProjectionBytesHash: projection.bytesHash,
    compactCensusReceiptCanonicalHash: manifest.compactCensusReceiptCanonicalHash,
    compactCensusReceiptBytesHash: manifest.compactCensusReceiptBytesHash,
    coverageExportCanonicalHash: manifest.coverageExportCanonicalHash,
    coverageExportBytesHash: manifest.coverageExportBytesHash,
    ledgerResolutionCanonicalHash: manifest.ledgerResolutionCanonicalHash,
    ledgerResolutionBytesHash: manifest.ledgerResolutionBytesHash,
    adapterResolutionCanonicalHash: manifest.adapterResolutionCanonicalHash,
    adapterResolutionBytesHash: manifest.adapterResolutionBytesHash,
    bundleManifestCanonicalHash: manifest.bundleCanonicalHash,
    bundleManifestBytesHash: sha256Bytes(manifestBytes),
    artifactIndexCanonicalHash: sha256Canonical(manifest.artifacts),
    artifactCount: manifest.artifacts.length,
    surfaceCount: manifest.surfaceCount,
    factUnitCount: manifest.factUnitCount,
    factUnitHash: manifest.factUnitHash,
    assetUnitCount: manifest.assetUnitCount,
    assetUnitHash: manifest.assetUnitHash,
    componentCount: census.document.componentCount,
    statusCounts: { ...manifest.statusCounts },
    status: manifest.status,
    current: manifest.current,
    verifiedAt: effectiveVerifiedAt,
    receiptCanonicalHash: "",
  };
  receipt.receiptCanonicalHash = sha256Canonical(withoutField(receipt, "receiptCanonicalHash"));
  const errors = validateCatalogControlReleaseBindingReceipt(receipt);
  if (errors.length > 0) throw new TypeError("release binding receipt invalid: " + errors.join("; "));
  return { receipt, verification };
}

export function serializeCatalogControlReleaseBindingReceipt(receipt) {
  const errors = validateCatalogControlReleaseBindingReceipt(receipt);
  if (errors.length > 0) throw new TypeError("release binding receipt invalid: " + errors.join("; "));
  return canonicalJson(receipt) + "\n";
}

export function writeCatalogControlReleaseBindingAtomically(filePath, receipt) {
  const target = path.resolve(filePath);
  const parent = path.dirname(target);
  const base = path.basename(target);
  if (!base || !base.endsWith(".json") || target === path.parse(target).root) {
    throw new TypeError("release binding receipt path is unsafe");
  }
  fs.mkdirSync(parent, { recursive: true });
  let mode = 0o644;
  if (fs.existsSync(target)) {
    const stat = fs.lstatSync(target);
    if (!stat.isFile() || stat.isSymbolicLink()) {
      throw new TypeError("release binding receipt target must be a regular non-symlink file");
    }
    mode = stat.mode & 0o777;
  }
  const temporaryPath = path.join(
    parent,
    "." + base + "." + process.pid + "." + sha256Canonical({ target, receipt }).slice(0, 16) + ".tmp",
  );
  const bytes = Buffer.from(serializeCatalogControlReleaseBindingReceipt(receipt), "utf8");
  let descriptor = null;
  try {
    descriptor = fs.openSync(temporaryPath, "wx", mode);
    fs.writeFileSync(descriptor, bytes);
    fs.fsyncSync(descriptor);
    fs.closeSync(descriptor);
    descriptor = null;
    fs.renameSync(temporaryPath, target);
    fsyncDirectory(parent);
  } catch (error) {
    if (descriptor !== null) fs.closeSync(descriptor);
    if (temporaryPath.startsWith(parent + path.sep + "." + base + ".") && fs.existsSync(temporaryPath)) {
      fs.unlinkSync(temporaryPath);
    }
    throw error;
  }
  return { path: target, bytesHash: sha256Bytes(bytes), receiptCanonicalHash: receipt.receiptCanonicalHash };
}

function fsyncDirectory(directory) {
  const descriptor = fs.openSync(directory, "r");
  try {
    fs.fsyncSync(descriptor);
  } finally {
    fs.closeSync(descriptor);
  }
}

export function writeCatalogControlReleaseAtomically(outputDirectory, files) {
  const finalPath = path.resolve(outputDirectory);
  const parent = path.dirname(finalPath);
  const base = path.basename(finalPath);
  if (!base || base === "." || base === ".." || finalPath === path.parse(finalPath).root) {
    throw new TypeError("release output directory is unsafe");
  }
  fs.mkdirSync(parent, { recursive: true });
  if (fs.existsSync(finalPath)) throw new Error("release output already exists: " + finalPath);
  const temporaryPath = fs.mkdtempSync(path.join(parent, "." + base + ".tmp-"));
  try {
    for (const [name, bytes] of [...files.entries()].sort(([left], [right]) => compareCodePoints(left, right))) {
      if (!safeArtifactName(name)) throw new TypeError("unsafe release artifact name: " + String(name));
      const target = path.join(temporaryPath, ...name.split("/"));
      const directory = path.dirname(target);
      fs.mkdirSync(directory, { recursive: true });
      const descriptor = fs.openSync(target, "wx", 0o644);
      try {
        fs.writeFileSync(descriptor, bytes);
        fs.fsyncSync(descriptor);
      } finally {
        fs.closeSync(descriptor);
      }
    }
    for (const directory of [path.join(temporaryPath, "ledger", "expansion"), path.join(temporaryPath, "ledger"), temporaryPath]) {
      if (fs.existsSync(directory)) fsyncDirectory(directory);
    }
    fs.renameSync(temporaryPath, finalPath);
    fsyncDirectory(parent);
  } catch (error) {
    if (temporaryPath.startsWith(parent + path.sep + "." + base + ".tmp-") && fs.existsSync(temporaryPath)) {
      fs.rmSync(temporaryPath, { recursive: true, force: true });
    }
    throw error;
  }
  return finalPath;
}

export function readCatalogControlReleaseDirectory(directory) {
  const root = path.resolve(directory);
  const manifestPath = path.join(root, "manifest.json");
  const manifestBytes = fs.readFileSync(manifestPath);
  const manifest = parseJsonBytes(manifestBytes, "manifest.json").document;
  validateManifestShape(manifest);
  const files = new Map([["manifest.json", manifestBytes]]);
  for (const artifact of manifest.artifacts) {
    if (!safeArtifactName(artifact.name)) throw new TypeError("unsafe artifact name in manifest");
    const target = path.resolve(root, ...artifact.name.split("/"));
    if (!target.startsWith(root + path.sep)) throw new TypeError("artifact path escapes release directory");
    const stat = fs.lstatSync(target);
    if (!stat.isFile() || stat.isSymbolicLink()) throw new TypeError("release artifact must be a regular non-symlink file");
    files.set(artifact.name, fs.readFileSync(target));
  }
  return files;
}

function gitText(root, args) {
  return execFileSync("git", args, { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
}

export function assertCatalogControlReleaseLineage({
  root,
  appSnapshotCommit,
  mainRef = "origin/main",
  runGit = gitText,
}) {
  let currentMainCommit;
  try {
    currentMainCommit = runGit(root, ["rev-parse", "--verify", mainRef + "^{commit}"]);
  } catch {
    throw new Error(
      "governed catalog release requires a resolvable " + mainRef
      + "; fetch the current main branch before generating a release",
    );
  }
  try {
    runGit(root, ["merge-base", "--is-ancestor", currentMainCommit, appSnapshotCommit]);
  } catch {
    throw new Error(
      "governed catalog release snapshot does not contain current " + mainRef
      + "; rebase or merge current main and re-verify before generating a release",
    );
  }
  return currentMainCommit;
}

export async function generateCatalogControlRelease({
  root = ROOT,
  outputDirectory,
  releaseId,
  generatedAt = new Date().toISOString(),
  requireClean = true,
}) {
  if (!outputDirectory) throw new TypeError("outputDirectory is required");
  const appSnapshotCommit = gitText(root, ["rev-parse", "HEAD"]);
  assertCatalogControlReleaseLineage({ root, appSnapshotCommit });
  if (requireClean) {
    const status = gitText(root, ["status", "--porcelain", "--untracked-files=all"]);
    if (status) throw new Error("governed catalog release requires a clean app snapshot");
  }
  const effectiveReleaseId = releaseId || (
    "catalog-" + generatedAt.replace(/[-:.TZ]/g, "") + "-" + appSnapshotCommit.slice(0, 12)
  );
  const contractBytes = fs.readFileSync(path.join(root, "catalog/surface-contract.json"));
  const contract = parseJsonBytes(contractBytes, "catalog/surface-contract.json").document;
  const censusResult = buildCatalogSurfaceCensus({ root });
  if (censusResult.errors.length > 0) {
    throw new Error("catalog surface census failed: " + censusResult.errors.slice(0, 12).join("; "));
  }
  if (canonicalJson(censusResult.contract) !== canonicalJson(contract)) {
    throw new Error("catalog census did not use the exact promoted contract document");
  }
  const census = summarizeCatalogSurfaceCensus(contract, censusResult.discovery, censusResult.graph);
  const fullCensusBytes = Buffer.from(JSON.stringify(census, null, 2) + "\n", "utf8");
  const generatedRecords = buildCatalogCoverageRecordsFromRepository({
    root,
    contract,
    census,
    generatedAt,
  });
  const built = await buildCatalogControlReleaseArtifacts({
    contract,
    contractBytes,
    census,
    fullCensusBytes,
    recordsBySurface: generatedRecords.recordsBySurface,
    migrationDescriptorCounts: {
      candidate: generatedRecords.candidateDescriptorCount,
      mapped: generatedRecords.mappedDescriptorCount,
      coverageUnits: generatedRecords.coverageUnitWithDescriptorCount,
    },
    releaseId: effectiveReleaseId,
    appSnapshotCommit,
    generatedAt,
  });
  await verifyCatalogControlReleaseArtifacts(built.files);
  const outputPath = writeCatalogControlReleaseAtomically(outputDirectory, built.files);
  return { ...built, outputPath };
}

function parseArgs(args) {
  const parsed = {
    outputDirectory: null,
    releaseId: null,
    generatedAt: null,
    verifyDirectory: null,
    writeBindingPath: null,
  };
  for (let index = 0; index < args.length; index += 1) {
    const argument = args[index];
    if (!["--out", "--release-id", "--generated-at", "--verify", "--write-binding"].includes(argument)) {
      throw new TypeError("unknown argument: " + argument);
    }
    const value = args[index + 1];
    if (!value || value.startsWith("--")) throw new TypeError(argument + " requires a value");
    index += 1;
    const field = {
      "--out": "outputDirectory",
      "--release-id": "releaseId",
      "--generated-at": "generatedAt",
      "--verify": "verifyDirectory",
      "--write-binding": "writeBindingPath",
    }[argument];
    if (parsed[field] !== null) throw new TypeError(argument + " may be supplied only once");
    parsed[field] = value;
  }
  if (parsed.verifyDirectory && (parsed.outputDirectory || parsed.releaseId || parsed.generatedAt)) {
    throw new TypeError("--verify cannot be combined with generation arguments");
  }
  if (parsed.writeBindingPath && !parsed.verifyDirectory) {
    throw new TypeError("--write-binding requires --verify");
  }
  if (!parsed.verifyDirectory && !parsed.outputDirectory) throw new TypeError("--out is required for generation");
  return parsed;
}

function isMainModule() {
  return Boolean(process.argv[1]) && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
}

if (isMainModule()) {
  try {
    const args = parseArgs(process.argv.slice(2));
    if (args.verifyDirectory) {
      const files = readCatalogControlReleaseDirectory(args.verifyDirectory);
      if (args.writeBindingPath) {
        const built = await buildCatalogControlReleaseBindingReceipt(files, {
          verifiedAt: new Date().toISOString(),
        });
        const written = writeCatalogControlReleaseBindingAtomically(
          args.writeBindingPath,
          built.receipt,
        );
        console.log(JSON.stringify({
          ...built.verification,
          bindingPath: written.path,
          bindingReceiptCanonicalHash: written.receiptCanonicalHash,
          bindingBytesHash: written.bytesHash,
        }));
      } else {
        console.log(JSON.stringify(await verifyCatalogControlReleaseArtifacts(files)));
      }
    } else {
      const result = await generateCatalogControlRelease({
        outputDirectory: args.outputDirectory,
        releaseId: args.releaseId || undefined,
        generatedAt: args.generatedAt || undefined,
      });
      console.log(JSON.stringify({
        outputPath: result.outputPath,
        releaseId: result.manifest.releaseId,
        status: result.manifest.status,
        current: result.manifest.current,
        surfaceCount: result.manifest.surfaceCount,
        statusCounts: result.manifest.statusCounts,
        bundleCanonicalHash: result.manifest.bundleCanonicalHash,
      }));
    }
  } catch (error) {
    console.error("Catalog control release failed closed: " + String(error?.message || error));
    process.exitCode = 1;
  }
}
