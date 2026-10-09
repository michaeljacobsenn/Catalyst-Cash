#!/usr/bin/env node

import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import {
  importImmutableModelReplayDirectory,
  serializeImmutableModelReplayCapability,
  validateImmutableModelReplayCapability,
  validateSerializedImmutableModelReplayPackage,
} from "./catalog-model-replay-package.mjs";
import {
  isCanonicalIso,
  isHash,
  isPlainObject,
  sha256Bytes,
  sha256Canonical,
} from "./catalog-maintenance-adapter-contracts.mjs";
import { buildCatalogRecordCensus } from "./catalog-record-census.mjs";
import { buildCatalogRecordEvidence } from "./catalog-record-evidence.mjs";
import {
  validateCatalogRecordControlCycleReceipt,
} from "./catalog-record-control-cycle-receipt.mjs";
import { validateCatalogRecordControlReceipt } from "./catalog-record-control-receipt.mjs";
import {
  buildCatalogRecordWatchPlan,
  validateCatalogRecordWatchPlan,
} from "./catalog-record-watch-plan.mjs";
import {
  createEmptyCatalogRecordReceiptBridge,
  loadCatalogRecordReceiptBridge,
  resolveCatalogRecordReceiptBridge,
  serializeCatalogRecordReceiptBridge,
  validateCatalogRecordReceiptBridgeBundle,
} from "./catalog-record-receipt-bridge.mjs";
import { buildRecordCurrentnessPayload } from "./catalog-record-currentness-payload.mjs";
import { validateRecordCurrentnessEnvelopeBinding } from "../shared/recordCurrentness.js";
import { RECORD_AUTHORIZATION_MODES } from "../shared/recordAvailability.js";
import { FINANCIAL_POLICY_CATALOG } from "../shared/financialPolicy.js";
import {
  FINANCIAL_SAFETY_SUPPORT_RESOURCES,
} from "../shared/financialSafetySupportResources.js";

const DEFAULT_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const DEFAULT_CATALOG_PATH = "public/data/catalog.json";
const RELEASE_TYPE = "catalog-record-release-bundle";
const RELEASE_SCHEMA_VERSION = 1;
const MAX_WATCH_PLAN_AGE_MS = 7 * 86_400_000;
const MODEL_REPLAY_REBUILD_TOKEN = Symbol("catalog-model-replay-rebuild");
const ARTIFACT_NAMES = Object.freeze([
  "inaccessible-records.json",
  "maintenance-receipts.json",
  "model-replay.json",
  "public-catalog.json",
  "receipt-bridge.json",
  "record-census.json",
  "record-control-cycle-receipt.json",
  "record-control-receipt.json",
  "record-currentness.json",
  "record-evidence.json",
  "record-watch-plan.json",
  "release-status.json",
  "source-catalog.json",
]);

function readJson(filePath) {
  return JSON.parse(fs.readFileSync(filePath, "utf8"));
}

function serializeJson(value) {
  return JSON.stringify(value, null, 2) + "\n";
}

function percent(numerator, denominator) {
  return denominator === 0 ? 0 : Number(((numerator / denominator) * 100).toFixed(2));
}

function assertReleaseIdentity({ releaseId, appSnapshotCommit, generatedAt }) {
  if (!/^[A-Za-z0-9][A-Za-z0-9._:-]{2,127}$/.test(releaseId || "")) {
    throw new TypeError("releaseId is invalid");
  }
  if (!/^[a-f0-9]{40}$/.test(appSnapshotCommit || "")) {
    throw new TypeError("appSnapshotCommit is invalid");
  }
  if (!isCanonicalIso(generatedAt)) {
    throw new TypeError("generatedAt must be a canonical ISO timestamp");
  }
}

export function validateImmutableModelReplay(
  replay,
  { generatedAt, requireDirectory = false } = {},
) {
  return validateImmutableModelReplayCapability(replay, {
    generatedAt,
    requireDirectory,
  });
}

function sanitizeSourceCatalog(catalog, { releaseId, generatedAt }) {
  if (!isPlainObject(catalog)) throw new TypeError("source catalog must be a plain object");
  const result = structuredClone(catalog);
  delete result.signature;
  delete result.publicKey;
  delete result.serverCatalog;
  delete result.RECORD_CURRENTNESS;
  result.FINANCIAL_POLICY_CATALOG = structuredClone(FINANCIAL_POLICY_CATALOG);
  result.FINANCIAL_SAFETY_SUPPORT_RESOURCES = structuredClone(
    FINANCIAL_SAFETY_SUPPORT_RESOURCES,
  );
  result.version = releaseId;
  result.generatedAt = generatedAt;
  return result;
}

function releaseSurfaceSummaries(evidence) {
  const external = evidence.surfaceSummaries.map((surface) => ({
    surfaceId: surface.surfaceId,
    maintenanceClass: "EXTERNAL_RECORD",
    current: surface.fullyCurrent,
    numerator: surface.verified,
    denominator: surface.denominator,
    state: surface.fullyCurrent ? "CURRENT" : "EVIDENCE_DEBT",
  }));
  const nonExternal = evidence.nonExternalMaintenance.surfaces.map((surface) => ({
    surfaceId: surface.surfaceId,
    maintenanceClass: surface.maintenanceClass,
    current: surface.current,
    numerator: surface.current ? 1 : 0,
    denominator: 1,
    state: surface.state,
  }));
  return [...external, ...nonExternal].sort((left, right) =>
    left.surfaceId.localeCompare(right.surfaceId));
}

function buildCandidateSafeServing(evidence, bindingErrors) {
  const numerator = bindingErrors.length === 0
    ? evidence.serving.receiptBacked + evidence.serving.withheld
    : 0;
  return {
    candidateEnforced: bindingErrors.length === 0,
    numerator,
    denominator: evidence.externalRecordDenominator,
    percent: percent(numerator, evidence.externalRecordDenominator),
    receiptBacked: evidence.serving.receiptBacked,
    withheld: evidence.serving.withheld,
    bindingErrors,
  };
}

function buildLiveSafeServing(evidence) {
  return {
    verified: false,
    numerator: 0,
    denominator: evidence.externalRecordDenominator,
    percent: 0,
    reasonCodes: ["LIVE_RELEASE_NOT_VERIFIED"],
  };
}

function buildOperationalControlStatus({
  evidence,
  recordControlValidation,
  recordControlCycleValidation,
  recordWatchPlan,
}) {
  const externalConfigured = recordControlValidation.errors.length === 0
    ? recordControlValidation.configuredExternalSurfaceCount
    : 0;
  const nonExternalConfigured = evidence.nonExternalMaintenance.surfaces
    .filter((surface) => surface.policyConfigured).length;
  const surfaceDenominator = evidence.surfaceCount;
  const configuredSurfaceCount = externalConfigured + nonExternalConfigured;
  const coveragePercent = percent(configuredSurfaceCount, surfaceDenominator);
  const registrationReasonCodes = recordControlValidation.errors.includes(
    "RECORD_CONTROL_RECEIPT_MISSING",
  )
    ? ["RECORD_WATCHER_REGISTRATION_NOT_VERIFIED"]
    : recordControlValidation.errors.length > 0
      ? ["RECORD_WATCHER_REGISTRATION_INVALID"]
      : [];
  const coverageComplete = configuredSurfaceCount === surfaceDenominator;
  const cycleVerified = coverageComplete
    && recordControlCycleValidation.verified === true
    && recordControlCycleValidation.errors.length === 0;
  const cycleReasonCodes = recordControlCycleValidation.errors.includes(
    "RECORD_CONTROL_CYCLE_RECEIPT_MISSING",
  )
    ? ["LIVE_CONTROLLER_CYCLE_NOT_VERIFIED"]
    : recordControlCycleValidation.errors.length > 0
      ? ["LIVE_CONTROLLER_CYCLE_INVALID"]
      : coverageComplete
        ? []
        : ["SURFACE_CONTROL_COVERAGE_INCOMPLETE"];
  const freshControlSurfaceCount = cycleVerified ? surfaceDenominator : 0;
  const freshnessPercent = percent(freshControlSurfaceCount, surfaceDenominator);
  return {
    operationalControlCoverage: {
      configuredSurfaceCount,
      surfaceDenominator,
      percent: coveragePercent,
      targetPercent: 100,
      targetMet: coveragePercent === 100,
      externalConfiguredSurfaceCount: externalConfigured,
      externalSurfaceDenominator: evidence.externalRecordSurfaceCount,
      nonExternalConfiguredSurfaceCount: nonExternalConfigured,
      nonExternalSurfaceDenominator: evidence.nonExternalMaintenance.surfaceCount,
      sourceDiscoveryDebtRecordCount: recordWatchPlan.counts.sourceDiscoveryDebtCount,
      recordControlReceiptPresent: recordControlValidation.present,
      recordControlReceiptCanonicalHash: recordControlValidation.receiptCanonicalHash,
      watcherRegistryHash: recordControlValidation.watcherRegistryHash,
      receiptErrors: recordControlValidation.errors,
    },
    operationalControlFreshness: {
      freshControlSurfaceCount,
      configuredSurfaceCount,
      surfaceDenominator,
      percent: freshnessPercent,
      targetPercent: 100,
      targetMet: freshnessPercent === 100,
      liveControllerVerified: cycleVerified,
      recordControlCycleReceiptPresent: recordControlCycleValidation.present,
      recordControlCycleReceiptCanonicalHash:
        recordControlCycleValidation.receiptCanonicalHash,
      cycleAttemptId: recordControlCycleValidation.attemptId,
      cycleGeneratedAt: recordControlCycleValidation.generatedAt,
      cycleSourceCount: recordControlCycleValidation.sourceCount,
      cycleErrors: recordControlCycleValidation.errors,
      reasonCodes: [...new Set([
        ...registrationReasonCodes,
        ...cycleReasonCodes,
      ])].sort(),
    },
  };
}

function buildReleaseStatus({
  evidence,
  initialCurrentness,
  finalCurrentness,
  bindingErrors,
  candidateSafeServing,
  liveSafeServing,
  recordControlValidation,
  recordControlCycleValidation,
  recordWatchPlan,
}) {
  const authorizedDecisionPayloads = initialCurrentness.sections
    .filter((section) => section.payloadPresent && section.current)
    .map((section) => section.payloadKey);
  const removedDecisionPayloads = initialCurrentness.sections
    .filter((section) => section.payloadPresent && !section.current)
    .map((section) => section.payloadKey);
  const absentDecisionPayloads = initialCurrentness.sections
    .filter((section) => !section.payloadPresent)
    .map((section) => section.payloadKey);
  const surfaceSummaries = releaseSurfaceSummaries(evidence);
  const operational = buildOperationalControlStatus({
    evidence,
    recordControlValidation,
    recordControlCycleValidation,
    recordWatchPlan,
  });
  return {
    schemaVersion: 1,
    type: "catalog-record-release-status",
    generatedAt: evidence.generatedAt,
    recordMetricVersion: evidence.recordMetricVersion,
    recordContractHash: evidence.recordContractHash,
    surfaceCount: evidence.surfaceCount,
    externalRecordSurfaceCount: evidence.externalRecordSurfaceCount,
    externalRecordDenominator: evidence.externalRecordDenominator,
    rawEvidenceBreadth: evidence.rawEvidence,
    candidateSafeServing,
    liveSafeServing,
    maintenanceCurrentness: evidence.evidenceCurrentness,
    operationalControlCoverage: operational.operationalControlCoverage,
    operationalControlFreshness: operational.operationalControlFreshness,
    fullCurrentness: evidence.rawEvidence.fullCurrent
      && evidence.evidenceCurrentness.fullCurrent
      && candidateSafeServing.candidateEnforced
      && liveSafeServing.verified
      && operational.operationalControlCoverage.targetMet
      && operational.operationalControlFreshness.targetMet
      && bindingErrors.length === 0,
    authorizedDecisionPayloads,
    removedDecisionPayloads,
    absentDecisionPayloads,
    finalDecisionSections: finalCurrentness.sections.map((section) => ({
      payloadKey: section.payloadKey,
      payloadPresent: section.payloadPresent,
      current: section.current,
      recordDenominator: section.recordDenominator,
      receiptBackedRecordCount: section.receiptBackedRecordCount,
      withheldRecordCount: section.withheldRecordCount,
    })),
    maintenanceClassSummaries: evidence.maintenanceClassSummaries,
    surfaceSummaries,
  };
}

function artifactEntry(name, document) {
  const bytes = serializeJson(document);
  return {
    name,
    canonicalHash: sha256Canonical(document),
    bytesHash: sha256Bytes(bytes),
    byteLength: Buffer.byteLength(bytes),
  };
}

export async function buildCatalogRecordRelease(options = {}) {
  if (Object.hasOwn(options, "receiptBindings")) {
    throw new TypeError(
      "receiptBindings is prohibited; pass a validated hash-closed receiptBridge capability",
    );
  }
  const {
    root = DEFAULT_ROOT,
    sourceCatalog,
    receiptBridge = null,
    nativeReceiptBridge = null,
    recordControlReceipt = null,
    recordControlCycleReceipt = null,
    recordWatchPlan: suppliedRecordWatchPlan = null,
    maintenanceReceipts = [],
    inaccessibleRecords = [],
    modelReplay,
    modelReplayRebuildToken = null,
    releaseId,
    appSnapshotCommit,
    generatedAt,
    rewardsAuthorizationMode = RECORD_AUTHORIZATION_MODES.FULL_SECTION,
    trustedRewardsBaseline = null,
    rewardsEvidenceReceipt = null,
    acceptedNativeBridgeCapability = null,
  } = options;
  assertReleaseIdentity({ releaseId, appSnapshotCommit, generatedAt });
  if (!Array.isArray(maintenanceReceipts) || !Array.isArray(inaccessibleRecords)) {
    throw new TypeError("release evidence inputs must be arrays");
  }
  const replayErrors = validateImmutableModelReplay(modelReplay, {
    generatedAt,
    requireDirectory: modelReplayRebuildToken !== MODEL_REPLAY_REBUILD_TOKEN,
  });
  if (replayErrors.length > 0) {
    throw new TypeError("immutable model replay invalid: " + replayErrors.join("; "));
  }

  const census = await buildCatalogRecordCensus({ root });
  if (census.errors.length > 0) {
    throw new TypeError("record census invalid: " + census.errors.join("; "));
  }
  const baselineEvidence = await buildCatalogRecordEvidence({
    root,
    asOf: generatedAt,
    maintenanceReceipts,
    inaccessibleRecords,
    nativeReceiptBridge,
  });
  if (baselineEvidence.errors.length > 0) {
    throw new TypeError("record evidence invalid: " + baselineEvidence.errors.join("; "));
  }
  const effectiveReceiptBridge = receiptBridge
    ? validateCatalogRecordReceiptBridgeBundle(
      serializeCatalogRecordReceiptBridge(receiptBridge),
      { asOf: generatedAt },
    )
    : createEmptyCatalogRecordReceiptBridge({
      recordContractHash: baselineEvidence.recordContractHash,
      generatedAt,
      manifestId: "catalog-record-empty-"
        + sha256Canonical({ releaseId, generatedAt }).slice(0, 32),
    });
  const bridgeResolution = resolveCatalogRecordReceiptBridge(effectiveReceiptBridge);
  if (bridgeResolution.recordContractHash !== baselineEvidence.recordContractHash) {
    throw new TypeError("receipt bridge record contract mismatch");
  }
  const evidence = await buildCatalogRecordEvidence({
    root,
    asOf: generatedAt,
    receiptBridge: effectiveReceiptBridge,
    maintenanceReceipts,
    inaccessibleRecords,
    nativeReceiptBridge,
  });
  if (evidence.errors.length > 0) {
    throw new TypeError("record evidence invalid: " + evidence.errors.join("; "));
  }
  if (census.externalRecordDenominator !== evidence.externalRecordDenominator
    || census.externalRecordSurfaceCount !== evidence.externalRecordSurfaceCount
    || census.surfaceCount !== evidence.surfaceCount
    || census.typedAdapterContractHash !== evidence.typedAdapterContractHash
    || census.nonExternalMaintenanceContractHash
      !== evidence.nonExternalMaintenanceContractHash) {
    throw new TypeError("record census and evidence contract mismatch");
  }
  const recordWatchPlan = suppliedRecordWatchPlan
    ? validateCatalogRecordWatchPlan(suppliedRecordWatchPlan, {
      expectedRecordContractHash: evidence.recordContractHash,
    })
    : await buildCatalogRecordWatchPlan({
      root,
      generatedAt,
    });
  const watchPlanAgeMs = Date.parse(generatedAt) - Date.parse(recordWatchPlan.generatedAt);
  if (watchPlanAgeMs < 0 || watchPlanAgeMs > MAX_WATCH_PLAN_AGE_MS) {
    throw new TypeError("record watch plan is stale or future-dated");
  }
  if (recordWatchPlan.recordContractHash !== evidence.recordContractHash
    || recordWatchPlan.typedAdapterContractHash !== evidence.typedAdapterContractHash
    || recordWatchPlan.externalSurfaceCount !== evidence.externalRecordSurfaceCount
    || recordWatchPlan.recordCount !== evidence.externalRecordDenominator) {
    throw new TypeError("record watch plan and evidence contract mismatch");
  }

  const governedSource = sanitizeSourceCatalog(sourceCatalog, { releaseId, generatedAt });
  if (rewardsAuthorizationMode === RECORD_AUTHORIZATION_MODES.PER_RECORD) {
    governedSource.REWARDS_EVIDENCE = {
      ...(rewardsEvidenceReceipt || governedSource.REWARDS_EVIDENCE),
      recordEvidenceState: { generatedAt, rows: evidence.rows },
    };
  }
  const initialCurrentness = await buildRecordCurrentnessPayload({
    catalog: governedSource,
    evidence,
    releaseId,
    appSnapshotCommit,
    generatedAt,
    rewardsAuthorizationMode,
    trustedRewardsBaseline,
    rewardsEvidenceReceipt,
    acceptedNativeBridgeCapability,
    evidenceRows: evidence.rows,
  });
  const publicCatalog = structuredClone(governedSource);
  for (const section of initialCurrentness.sections) {
    const retainPerRecordRewards = section.payloadKey === "REWARDS_CATALOG"
      && rewardsAuthorizationMode === RECORD_AUTHORIZATION_MODES.PER_RECORD
      && section.authorizationMode === RECORD_AUTHORIZATION_MODES.PER_RECORD;
    if (section.payloadPresent && !section.current && !retainPerRecordRewards) {
      delete publicCatalog[section.payloadKey];
    }
  }
  const finalCurrentness = await buildRecordCurrentnessPayload({
    catalog: publicCatalog,
    evidence,
    releaseId,
    appSnapshotCommit,
    generatedAt,
    rewardsAuthorizationMode,
    trustedRewardsBaseline,
    rewardsEvidenceReceipt,
    acceptedNativeBridgeCapability,
  });
  publicCatalog.RECORD_CURRENTNESS = finalCurrentness;
  const bindingErrors = await validateRecordCurrentnessEnvelopeBinding(publicCatalog, {
    now: new Date(generatedAt),
    trustedRewardsBaseline,
    rewardsEvidenceReceipt,
    evidenceRows: evidence.rows,
    acceptedNativeBridgeCapability,
  });
  if (bindingErrors.length > 0) {
    throw new TypeError("release serving binding invalid: " + bindingErrors.join("; "));
  }

  const candidateSafeServing = buildCandidateSafeServing(evidence, bindingErrors);
  const liveSafeServing = buildLiveSafeServing(evidence);
  const recordControlValidation = validateCatalogRecordControlReceipt({
    receipt: recordControlReceipt,
    recordWatchPlan,
    appSnapshotCommit,
    generatedAt,
  });
  if (recordControlReceipt !== null && recordControlValidation.errors.length > 0) {
    throw new TypeError(
      "record control receipt invalid: " + recordControlValidation.errors.join("; "),
    );
  }
  const recordControlCycleValidation = validateCatalogRecordControlCycleReceipt({
    receipt: recordControlCycleReceipt,
    recordControlReceipt,
    recordControlValidation,
    recordWatchPlan,
    surfaceCount: evidence.surfaceCount,
    appSnapshotCommit,
    generatedAt,
  });
  if (recordControlCycleReceipt !== null
    && recordControlCycleValidation.errors.length > 0) {
    throw new TypeError(
      "record control cycle receipt invalid: "
        + recordControlCycleValidation.errors.join("; "),
    );
  }
  const releaseStatus = buildReleaseStatus({
    evidence,
    initialCurrentness,
    finalCurrentness,
    bindingErrors,
    candidateSafeServing,
    liveSafeServing,
    recordControlValidation,
    recordControlCycleValidation,
    recordWatchPlan,
  });
  const documents = {
    "source-catalog.json": governedSource,
    "receipt-bridge.json": serializeCatalogRecordReceiptBridge(effectiveReceiptBridge),
    "maintenance-receipts.json": maintenanceReceipts,
    "inaccessible-records.json": inaccessibleRecords,
    "model-replay.json": serializeImmutableModelReplayCapability(modelReplay),
    "record-census.json": census,
    "record-control-cycle-receipt.json": recordControlCycleReceipt,
    "record-control-receipt.json": recordControlReceipt,
    "record-evidence.json": evidence,
    "record-currentness.json": finalCurrentness,
    "record-watch-plan.json": recordWatchPlan,
    "public-catalog.json": publicCatalog,
    "release-status.json": releaseStatus,
  };
  const artifacts = ARTIFACT_NAMES.map((name) => artifactEntry(name, documents[name]));
  const manifestBase = {
    schemaVersion: RELEASE_SCHEMA_VERSION,
    type: RELEASE_TYPE,
    releaseId,
    appSnapshotCommit,
    generatedAt,
    recordMetricVersion: evidence.recordMetricVersion,
    recordContractHash: evidence.recordContractHash,
    sourceCatalogCanonicalHash: sha256Canonical(governedSource),
    publicCatalogCanonicalHash: sha256Canonical(publicCatalog),
    rawEvidenceBreadth: releaseStatus.rawEvidenceBreadth,
    candidateSafeServing: releaseStatus.candidateSafeServing,
    liveSafeServing: releaseStatus.liveSafeServing,
    maintenanceCurrentness: releaseStatus.maintenanceCurrentness,
    operationalControlCoverage: releaseStatus.operationalControlCoverage,
    operationalControlFreshness: releaseStatus.operationalControlFreshness,
    fullCurrentness: releaseStatus.fullCurrentness,
    receiptBridgeBundleCanonicalHash: effectiveReceiptBridge.bundleCanonicalHash,
    watchManifestCanonicalHash: effectiveReceiptBridge.watchManifestCanonicalHash,
    recordWatchPlanCanonicalHash: recordWatchPlan.planCanonicalHash,
    artifacts,
  };
  const manifest = {
    ...manifestBase,
    bundleCanonicalHash: sha256Canonical(manifestBase),
  };
  return { manifest, documents };
}

export function writeCatalogRecordRelease({ directory, manifest, documents }) {
  const resolved = path.resolve(directory);
  if (fs.existsSync(resolved) && fs.readdirSync(resolved).length > 0) {
    throw new Error("release output directory must be absent or empty");
  }
  fs.mkdirSync(resolved, { recursive: true });
  for (const name of ARTIFACT_NAMES) {
    fs.writeFileSync(path.join(resolved, name), serializeJson(documents[name]), {
      flag: "wx",
    });
  }
  fs.writeFileSync(path.join(resolved, "manifest.json"), serializeJson(manifest), {
    flag: "wx",
  });
  return resolved;
}

export async function verifyCatalogRecordReleaseDirectory({
  root = DEFAULT_ROOT,
  directory,
  now = new Date(),
  trustedRewardsBaseline = null,
  rewardsEvidenceReceipt = null,
  nativeReceiptBridge = null,
  acceptedNativeBridgeCapability = null,
} = {}) {
  const resolved = path.resolve(directory);
  const expectedFiles = [...ARTIFACT_NAMES, "manifest.json"].sort();
  const actualFiles = fs.readdirSync(resolved).sort();
  if (JSON.stringify(actualFiles) !== JSON.stringify(expectedFiles)) {
    throw new Error("release directory file closure invalid");
  }
  const manifest = readJson(path.join(resolved, "manifest.json"));
  if (manifest.schemaVersion !== RELEASE_SCHEMA_VERSION || manifest.type !== RELEASE_TYPE) {
    throw new Error("release manifest header invalid");
  }
  const { bundleCanonicalHash, ...manifestBase } = manifest;
  if (!isHash(bundleCanonicalHash)
    || bundleCanonicalHash !== sha256Canonical(manifestBase)) {
    throw new Error("release manifest bundle hash invalid");
  }
  if (!Array.isArray(manifest.artifacts)
    || manifest.artifacts.map((artifact) => artifact.name).join("\n")
      !== ARTIFACT_NAMES.join("\n")) {
    throw new Error("release manifest artifact closure invalid");
  }

  const documents = {};
  for (const artifact of manifest.artifacts) {
    const filePath = path.join(resolved, artifact.name);
    const bytes = fs.readFileSync(filePath);
    const document = JSON.parse(bytes.toString("utf8"));
    if (artifact.byteLength !== bytes.length
      || artifact.bytesHash !== sha256Bytes(bytes)
      || artifact.canonicalHash !== sha256Canonical(document)) {
      throw new Error("release artifact hash invalid: " + artifact.name);
    }
    documents[artifact.name] = document;
  }
  const receiptBridge = validateCatalogRecordReceiptBridgeBundle(
    documents["receipt-bridge.json"],
    { asOf: manifest.generatedAt },
  );
  const modelReplay = validateSerializedImmutableModelReplayPackage(
    documents["model-replay.json"],
  );
  const rebuilt = await buildCatalogRecordRelease({
    root,
    sourceCatalog: documents["source-catalog.json"],
    receiptBridge,
    recordControlReceipt: documents["record-control-receipt.json"],
    recordControlCycleReceipt: documents["record-control-cycle-receipt.json"],
    recordWatchPlan: documents["record-watch-plan.json"],
    maintenanceReceipts: documents["maintenance-receipts.json"],
    inaccessibleRecords: documents["inaccessible-records.json"],
    modelReplay,
    modelReplayRebuildToken: MODEL_REPLAY_REBUILD_TOKEN,
    releaseId: manifest.releaseId,
    appSnapshotCommit: manifest.appSnapshotCommit,
    generatedAt: manifest.generatedAt,
    rewardsAuthorizationMode: documents["record-currentness.json"]?.schemaVersion === 2
      ? documents["record-currentness.json"].sections
        .find((section) => section.payloadKey === "REWARDS_CATALOG")?.authorizationMode
      : undefined,
    trustedRewardsBaseline,
    rewardsEvidenceReceipt,
    nativeReceiptBridge,
    acceptedNativeBridgeCapability,
  });
  for (const name of ARTIFACT_NAMES) {
    if (sha256Canonical(rebuilt.documents[name]) !== sha256Canonical(documents[name])) {
      throw new Error("release replay mismatch: " + name);
    }
  }
  if (sha256Canonical(rebuilt.manifest) !== sha256Canonical(manifest)) {
    throw new Error("release manifest replay mismatch");
  }
  const liveBindingErrors = await validateRecordCurrentnessEnvelopeBinding(
    documents["public-catalog.json"],
    {
      now,
      trustedRewardsBaseline,
      rewardsEvidenceReceipt,
      evidenceRows: documents["record-evidence.json"]?.rows,
      acceptedNativeBridgeCapability,
    },
  );
  if (liveBindingErrors.length > 0) {
    throw new Error("release currentness not live-valid: " + liveBindingErrors.join("; "));
  }
  return {
    ok: true,
    releaseId: manifest.releaseId,
    appSnapshotCommit: manifest.appSnapshotCommit,
    publicCatalogCanonicalHash: manifest.publicCatalogCanonicalHash,
    rawEvidenceBreadth: manifest.rawEvidenceBreadth,
    candidateSafeServing: manifest.candidateSafeServing,
    liveSafeServing: manifest.liveSafeServing,
    maintenanceCurrentness: manifest.maintenanceCurrentness,
    operationalControlCoverage: manifest.operationalControlCoverage,
    operationalControlFreshness: manifest.operationalControlFreshness,
    fullCurrentness: manifest.fullCurrentness,
  };
}

function gitHead(root) {
  return execFileSync("git", ["rev-parse", "HEAD"], {
    cwd: root,
    encoding: "utf8",
  }).trim();
}

function assertCleanWorktree(root) {
  const status = execFileSync("git", ["status", "--porcelain"], {
    cwd: root,
    encoding: "utf8",
  });
  if (status.trim()) throw new Error("release generation requires a clean worktree");
}

export function parseCatalogRecordReleaseArgs(argv) {
  const result = {};
  const allowed = new Set([
    "app-snapshot-commit",
    "catalog",
    "generated-at",
    "inaccessible-records",
    "maintenance-receipts",
    "model-replay",
    "model-replay-harness",
    "model-replay-prompt-root",
    "out",
    "receipt-bridge",
    "record-control-cycle-receipt",
    "record-control-receipt",
    "record-watch-plan",
    "release-id",
    "verify",
  ]);
  for (let index = 0; index < argv.length; index += 1) {
    const token = argv[index];
    if (!token.startsWith("--")) throw new TypeError("unexpected argument: " + token);
    const separator = token.indexOf("=");
    const key = separator > 2 ? token.slice(2, separator) : token.slice(2);
    const value = separator > 2 ? token.slice(separator + 1) : argv[++index];
    if (!allowed.has(key) || Object.hasOwn(result, key)
      || typeof value !== "string" || value.length < 1 || value.startsWith("--")) {
      if (key === "receipt-bindings") {
        throw new TypeError(
          "--receipt-bindings is prohibited; use a hash-closed --receipt-bridge directory",
        );
      }
      throw new TypeError("unexpected argument: " + token);
    }
    result[key] = value;
  }
  return result;
}

function optionalArrayFile(root, relativeOrAbsolute) {
  if (!relativeOrAbsolute) return [];
  const resolved = path.resolve(root, relativeOrAbsolute);
  const value = readJson(resolved);
  if (!Array.isArray(value)) throw new TypeError(resolved + " must contain an array");
  return value;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = parseCatalogRecordReleaseArgs(process.argv.slice(2));
  if (args.verify) {
    const result = await verifyCatalogRecordReleaseDirectory({
      root: DEFAULT_ROOT,
      directory: args.verify,
    });
    process.stdout.write(serializeJson(result));
  } else {
    assertCleanWorktree(DEFAULT_ROOT);
    if (!args.out
      || !args["model-replay"]
      || !args["model-replay-harness"]
      || !args["model-replay-prompt-root"]) {
      throw new TypeError(
        "--out, --model-replay directory, --model-replay-harness, "
          + "and --model-replay-prompt-root are required",
      );
    }
    const generatedAt = args["generated-at"] || new Date().toISOString();
    const appSnapshotCommit = args["app-snapshot-commit"] || gitHead(DEFAULT_ROOT);
    if (appSnapshotCommit !== gitHead(DEFAULT_ROOT)) {
      throw new Error("appSnapshotCommit must equal the clean worktree HEAD");
    }
    const releaseId = args["release-id"]
      || "catalog-record-" + generatedAt.replace(/[^0-9]/g, "").slice(0, 17);
    const built = await buildCatalogRecordRelease({
      root: DEFAULT_ROOT,
      sourceCatalog: readJson(path.resolve(DEFAULT_ROOT, args.catalog || DEFAULT_CATALOG_PATH)),
      receiptBridge: args["receipt-bridge"]
        ? loadCatalogRecordReceiptBridge({
          directory: path.resolve(DEFAULT_ROOT, args["receipt-bridge"]),
          asOf: generatedAt,
        })
        : null,
      recordControlReceipt: args["record-control-receipt"]
        ? readJson(path.resolve(DEFAULT_ROOT, args["record-control-receipt"]))
        : null,
      recordControlCycleReceipt: args["record-control-cycle-receipt"]
        ? readJson(path.resolve(DEFAULT_ROOT, args["record-control-cycle-receipt"]))
        : null,
      recordWatchPlan: args["record-watch-plan"]
        ? readJson(path.resolve(DEFAULT_ROOT, args["record-watch-plan"]))
        : null,
      maintenanceReceipts: optionalArrayFile(DEFAULT_ROOT, args["maintenance-receipts"]),
      inaccessibleRecords: optionalArrayFile(DEFAULT_ROOT, args["inaccessible-records"]),
      modelReplay: importImmutableModelReplayDirectory({
        directory: path.resolve(DEFAULT_ROOT, args["model-replay"]),
        harnessPath: path.resolve(DEFAULT_ROOT, args["model-replay-harness"]),
        promptRoot: path.resolve(DEFAULT_ROOT, args["model-replay-prompt-root"]),
      }),
      releaseId,
      appSnapshotCommit,
      generatedAt,
    });
    const directory = writeCatalogRecordRelease({
      directory: args.out,
      ...built,
    });
    process.stdout.write(serializeJson({
      directory,
      releaseId: built.manifest.releaseId,
      rawEvidenceBreadth: built.manifest.rawEvidenceBreadth,
      candidateSafeServing: built.manifest.candidateSafeServing,
      liveSafeServing: built.manifest.liveSafeServing,
      maintenanceCurrentness: built.manifest.maintenanceCurrentness,
      operationalControlCoverage: built.manifest.operationalControlCoverage,
      operationalControlFreshness: built.manifest.operationalControlFreshness,
      fullCurrentness: built.manifest.fullCurrentness,
      publicCatalogCanonicalHash: built.manifest.publicCatalogCanonicalHash,
    }));
  }
}
