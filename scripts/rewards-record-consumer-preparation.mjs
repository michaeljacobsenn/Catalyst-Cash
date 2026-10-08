#!/usr/bin/env node
// Preparation only. No authoritative file writer, transport or signing path.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  buildRewardsEvidenceReceipt,
  renderRewardsEvidenceReceipt,
  rewardsSurfaceFromContract,
} from "./generate-rewards-evidence-receipt.mjs";
import {
  buildRewardsEvidenceTargets, stableHash, validateRewardsEvidenceArtifact,
} from "./catalog-rewards-evidence-audit.mjs";
import { decodeNormalizedEvidenceCapture } from "./catalog-rewards-evidence-security.mjs";
import { isSupportedRewardsEvidenceAlgorithmVersion } from "../src/modules/rewardsEvidenceRuntime.js";
import { buildCatalogRecordWatchPlan } from "./catalog-record-watch-plan.mjs";
import {
  loadCatalogRecordReceiptBridge,
  resolveCatalogRecordReceiptBridge,
} from "./catalog-record-receipt-bridge.mjs";
import { validateRecordEvidenceBinding } from "./catalog-record-evidence.mjs";
import {
  buildTypedRecordProofPolicy,
} from "./catalog-typed-record-adapters.mjs";
import { prepareRetainedNativeRewardsAssociations } from "./rewards-native-extract-preparation.mjs";
import { canonicalRewardsRecordParts } from "./catalog-decision-record-values.mjs";
import {
  isCanonicalIso, isHash, sha256Bytes, sha256Canonical,
} from "./catalog-maintenance-adapter-contracts.mjs";
import { reconcileNativeRewardsBindings } from "./rewards-native-binding-reconciliation.mjs";
import { validateReconciledRewardsEvidenceHistory } from "./rewards-evidence-reconciliation-validation.mjs";
import { DEFAULT_REWARDS_EVIDENCE_HISTORY_STORE, rewardsEvidenceHistoryStoreFor } from "./rewards-evidence-history-store.mjs";
import {
  compileAuthenticatedNativeRewardsConsumerReceipt,
  resolveCompiledNativeRecordBindings,
} from "./rewards-native-record-consumer-compiler.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
// A projected binding names the evaluator identity of the receipt it projects; it never
// relabels a historical (v5) receipt as the current identity or the reverse.
const DAY_MS = 86_400_000;
const CANDIDATE_HASH_HELPER = fs.readFileSync(new URL("./rewards-consumer-templates/catalogValueHash.mjs", import.meta.url), "utf8");
const HISTORICAL_REWARDS_PROJECTIONS = new WeakMap();
const AUTHENTICATED_REWARDS_CONSUMER_EVIDENCE = new WeakMap();

// Channel A binds an exact reconciled artifact to its byte-identified parent.
// Parent diagnostics are retained as diagnostics; only unexplained projection
// failures reject the capability. This capability has no authority by itself.
export function validateHistoricalRewardsProjection({
  artifact, parentArtifact, parentArtifactHash, catalog, asOf,
  // S3h: the artifact names its parent by hash. Its exact bytes come from the caller (checked against
  // the hash here) or from the history store; earlier generations come from the store.
  parentArtifactBytes = null, historyStorePaths = [DEFAULT_REWARDS_EVIDENCE_HISTORY_STORE],
}) {
  if (!isCanonicalIso(asOf) || !artifact || !parentArtifact || !isHash(parentArtifactHash)
    || (parentArtifactBytes !== null && (!Buffer.isBuffer(parentArtifactBytes)
      || crypto.createHash("sha256").update(parentArtifactBytes).digest("hex") !== parentArtifactHash))) {
    throw new TypeError("historical rewards projection inputs invalid");
  }
  const targets = buildRewardsEvidenceTargets(catalog).map((target) => ({
    ...target, algorithmVersion: artifact.algorithmVersion,
  }));
  const historySources = { historyStorePaths,
    historyBytesBySha256: parentArtifactBytes === null ? null : new Map([[parentArtifactHash, parentArtifactBytes]]) };
  const validationOptions = { now: new Date(asOf), freshnessSlaDays: 1, enforcePromotedGate: false, ...historySources };
  const parentDiagnostics = validateRewardsEvidenceArtifact(parentArtifact, catalog, validationOptions);
  const artifactDiagnostics = validateRewardsEvidenceArtifact(artifact, catalog, validationOptions);
  const projection = validateReconciledRewardsEvidenceHistory({
    artifact, parentArtifact, parentArtifactHash, targets, ...historySources,
  });
  const parentByName = new Map(parentArtifact.observations.map((observation) => [observation?.cardName, observation]));
  const historicalIdentityDiagnostic = "algorithmVersion " + parentArtifact.algorithmVersion
    + " is a historical evaluator identity; current evidence requires " + artifact.algorithmVersion;
  const retainedParentHashes = new Set((artifact.retainedHistory || [])
    .filter((entry) => entry?.parentArtifactHash === parentArtifactHash
      && entry.parentObservationHash === stableHash(entry.observation))
    .map((entry) => entry.parentObservationHash));
  const parentHashByName = new Map(parentArtifact.observations.map((observation) => [observation?.cardName, stableHash(observation)]));
  const explainedParentDiagnostic = (error) => {
    // A historical parent under the current identity is explained only when the child
    // retains every parent observation (the reconciled history is validated separately).
    if (error === historicalIdentityDiagnostic) {
      return [...parentHashByName.values()].every((hash) => retainedParentHashes.has(hash));
    }
    const match = /^observation source, row, policy, algorithm, or claim roster drift: (.+)$/.exec(error);
    return Boolean(match && parentByName.get(match[1]) && retainedParentHashes.has(parentHashByName.get(match[1])));
  };
  const structuralErrors = [
    ...parentDiagnostics.structuralErrors
      .filter((error) => !explainedParentDiagnostic(error))
      .map((error) => "PARENT_ARTIFACT_INVALID:" + error),
    ...artifactDiagnostics.structuralErrors.map((error) => "ARTIFACT_INVALID:" + error),
  ];
  if (structuralErrors.length > 0 || !projection.valid) {
    throw new TypeError("historical rewards projection has unexplained drift: " + [
      ...new Set([...structuralErrors, ...projection.errors]),
    ].sort().join(","));
  }
  const capability = Object.freeze({
    type: "validated-historical-rewards-projection", operationalAuthorization: false,
  });
  HISTORICAL_REWARDS_PROJECTIONS.set(capability, Object.freeze({
    parentDiagnosticCount: parentDiagnostics.structuralErrors.length,
    projectionErrorCount: projection.errors.length,
  }));
  return capability;
}

export async function prepareAuthenticatedRewardsConsumerEvidence({
  historicalProjection, nativeCapability, asOf,
}) {
  const historical = HISTORICAL_REWARDS_PROJECTIONS.get(historicalProjection);
  if (!historical) throw new TypeError("validated historical projection capability required");
  const compiled = await compileAuthenticatedNativeRewardsConsumerReceipt({
    capability: nativeCapability, asOf,
  });
  const native = resolveCompiledNativeRecordBindings(nativeCapability, asOf);
  const capability = Object.freeze({
    type: "authenticated-rewards-consumer-evidence", operationalAuthorization: false,
  });
  AUTHENTICATED_REWARDS_CONSUMER_EVIDENCE.set(capability, Object.freeze({
    nativeCapability, preparedAt: asOf, historicalParentDiagnosticCount: historical.parentDiagnosticCount,
    compilerOutcomes: structuredClone(compiled.outcomes), receipt: structuredClone(compiled.receipt),
    nativeBindingCount: native.bindings.length, nativeBridgeHash: native.bridgeHash,
  }));
  return capability;
}

export function resolveAuthenticatedRewardsConsumerEvidence(capability, asOf) {
  const prepared = AUTHENTICATED_REWARDS_CONSUMER_EVIDENCE.get(capability);
  if (!prepared || !isCanonicalIso(asOf) || Date.parse(asOf) < Date.parse(prepared.preparedAt)
    || Date.parse(asOf) - Date.parse(prepared.preparedAt) > 300_000) {
    throw new TypeError("authenticated rewards consumer evidence capability required within five minutes");
  }
  const native = resolveCompiledNativeRecordBindings(prepared.nativeCapability, asOf);
  if (native.bridgeHash !== prepared.nativeBridgeHash) {
    throw new TypeError("authenticated rewards consumer evidence native binding changed");
  }
  return Object.freeze({
    type: "authenticated-rewards-consumer-evidence", operationalAuthorization: false,
    nativeCapability: prepared.nativeCapability, preparedAt: prepared.preparedAt,
    historicalParentDiagnosticCount: prepared.historicalParentDiagnosticCount,
    compilerOutcomes: structuredClone(prepared.compilerOutcomes), receipt: structuredClone(prepared.receipt),
    nativeBindingCount: prepared.nativeBindingCount, nativeBridgeHash: prepared.nativeBridgeHash,
  });
}

function normalizeIdentity(value) {
  return value.normalize("NFKD").replace(/[\u0300-\u036f]/g, "")
    .replace(/&/g, " and ").replace(/\+/g, " plus ").toLowerCase()
    .replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
}

// Only a bridge capability produced by the existing hash-closed validator is
// accepted. Its operational provenance still requires real owners' events.
export function projectRewardsConsumerReceipt({
  receipt, catalog, adapterContractHash, recordContractHash,
  registrySurface, surface, receiptBridge = null, asOf,
}) {
  if (!isCanonicalIso(asOf) || !isSupportedRewardsEvidenceAlgorithmVersion(receipt?.algorithmVersion)
    || receipt.schemaVersion !== 2 || receipt.freshnessSlaDays !== 1
    || receipt.surfaceContractHash !== stableHash(surface)
    || !isCanonicalIso(receipt.generatedAt)
    || Date.parse(receipt.generatedAt) > Date.parse(asOf) + 300_000) {
    throw new TypeError("candidate receipt version, contract or clock invalid");
  }
  const targetByName = new Map(buildRewardsEvidenceTargets({
    REWARDS_CATALOG: catalog, PUBLIC_WELCOME_BONUSES: [],
  }).map((target) => [target.cardName, target]));
  const resolution = resolveCatalogRecordReceiptBridge(receiptBridge);
  if (receiptBridge && resolution.recordContractHash !== recordContractHash) {
    throw new TypeError("receipt bridge record contract mismatch");
  }
  const bindingById = new Map(resolution.bindings
    .filter((binding) => binding.surfaceId === "REWARDS_CATALOG")
    .map((binding) => [binding.recordId, binding]));
  const result = structuredClone(receipt);
  const outcomes = [];
  const validatedBindingProfiles = new Map();
  for (const [cardName, row] of Object.entries(result.rows)) {
    // Never retain a caller's unvalidated projection.
    delete row.recordEvidenceBinding;
    const recordId = "rewards-card:" + normalizeIdentity(cardName);
    const record = {
      surfaceId: "REWARDS_CATALOG", recordId,
      value: canonicalRewardsRecordParts(catalog, cardName).recordValue,
      tombstone: false,
    };
    const policy = buildTypedRecordProofPolicy(record, { adapterContractHash });
    const binding = bindingById.get(recordId);
    const errors = [];
    const target = targetByName.get(cardName);
    if (!target || row.claimSetHash !== target.claimSetHash
      || row.sourcePolicyHash !== target.sourcePolicyHash
      || row.rowFactHash !== target.rowFactHash
      || row.resolvedRow.source !== target.sourceUrl
      || !Array.isArray(row.provedClaimIds)
      || JSON.stringify(row.provedClaimIds) !== JSON.stringify(
        target.claims.map((claim) => claim.id).sort())) {
      errors.push("SEMANTIC_TARGET_CLAIM_OR_SOURCE_POLICY_MISMATCH");
    }
    const observedMs = Date.parse(row.observedAt);
    if (!Number.isFinite(observedMs) || !isCanonicalIso(row.observedAt)
      || observedMs > Date.parse(asOf) + 300_000
      || Date.parse(asOf) - observedMs > DAY_MS) errors.push("SEMANTIC_RECEIPT_STALE_OR_FUTURE");
    const inheritanceChain = row.inheritanceChain || [cardName];
    if (stableHash({ cardName, inheritanceChain, resolvedRow: row.resolvedRow }) !== row.rowFactHash
      || sha256Canonical(record.value) !== sha256Canonical(
        canonicalRewardsRecordParts({ [cardName]: row.resolvedRow }, cardName).recordValue)) {
      errors.push("SEMANTIC_RECEIPT_RECORD_MISMATCH");
    }
    if (!binding) errors.push("VALIDATED_TYPED_BINDING_MISSING");
    else {
      errors.push(...validateRecordEvidenceBinding({
        binding, record, proofPolicy: policy, surface: registrySurface,
        freshnessSlaDays: surface.freshness.tightDays, asOf,
      }));
      if (binding.observedAt !== row.observedAt
        || binding.sources.length !== 1
        || binding.sources.some((source) => source.url !== row.resolvedRow.source
          || source.captureHash !== row.evidenceCaptureHash)) {
        errors.push("SEMANTIC_TO_TYPED_SOURCE_ASSOCIATION_INVALID");
      }
    }
    if (errors.length === 0) {
      validatedBindingProfiles.set(recordId, {
        bindingCanonicalHash: sha256Canonical(binding),
        assertions: policy.requiredAssertions.map((assertion) => ({
          proofUnit: assertion.proofUnit, fieldPath: assertion.fieldPath,
          fieldPattern: assertion.fieldPattern, role: assertion.role,
          valueHash: assertion.valueHash, valueType: assertion.type,
        })),
      });
      row.recordEvidenceBinding = {
        schemaVersion: 1, adapterId: receipt.algorithmVersion, surfaceId: record.surfaceId,
        recordId, recordValueHash: binding.recordValueHash,
        // Typed proofTargetHash is validated above; runtime targets the exact
        // semantic row hash. These are intentionally different hash domains.
        proofTargetHash: row.rowFactHash,
        observedAt: binding.observedAt, expiresAt: binding.expiresAt,
        sourceAuthority: binding.sourceAuthority,
        sources: structuredClone(binding.sources),
        coveredProofUnits: [
          "identity:product",
          ...row.provedClaimIds.map((id) => "claim:" + id),
          "receipt:observedAt", "receipt:sourceAuthority", "receipt:sourcePolicy",
        ].sort(),
        officialHostAttestations: structuredClone(binding.officialHostAttestations),
      };
    }
    outcomes.push({
      cardName, recordId, runtimeBindingPrepared: errors.length === 0,
      reasonCodes: [...new Set(errors)].sort(),
      typedProofTargetHash: policy.proofTargetHash,
      semanticProofTargetHash: row.rowFactHash,
    });
  }
  return { receipt: result, outcomes, bridgeHash: resolution.bundleCanonicalHash, validatedBindingProfiles };
}

function planClosedBridgeBindings(bindings, profiles) {
  return bindings.map((binding) => {
    const profile = profiles?.get(binding.recordId);
    const profilesByProofUnit = new Map(profile?.assertions?.map((assertion) => [
      assertion.proofUnit, assertion,
    ]));
    const profileMatchesBinding = profile?.bindingCanonicalHash === sha256Canonical(binding);
    return {
      ...binding,
      assertions: (binding.assertions || []).map((assertion) => {
        const validated = profilesByProofUnit.get(assertion.proofUnit);
        if (!profileMatchesBinding || !validated || assertion.fieldPath !== validated.fieldPath
          || assertion.valueHash !== validated.valueHash || assertion.valueType !== validated.valueType) return assertion;
        return { ...assertion, fieldPattern: validated.fieldPattern, role: validated.role };
      }),
    };
  });
}

export function buildRewardsConsumerReadiness({
  plan, receiptBridge = null, asOf, validatedBindingProfiles = null,
}) {
  if (!isCanonicalIso(asOf) || !Array.isArray(plan?.records)) {
    throw new TypeError("rewards consumer readiness inputs invalid");
  }
  const resolution = resolveCatalogRecordReceiptBridge(receiptBridge);
  const governed = plan.records.filter((record) =>
    ["REWARDS_CATALOG", "ROTATING_CATEGORIES"].includes(record.surfaceId));
  if (receiptBridge && resolution.recordContractHash !== plan.recordContractHash) {
    return {
      operationalAuthorization: false,
      bridgeHash: resolution.bundleCanonicalHash,
      bindings: [],
      outcomes: governed.map((record) => ({
        surfaceId: record.surfaceId,
        recordId: record.recordId,
        policyStatus: "BLOCKED",
        bindingStatus: "INCOMPATIBLE",
        currentnessStatus: "NOT_EVALUATED",
        preparationStatus: "BLOCKED",
        bindingPrepared: false,
        reasonCodes: ["NATIVE_TO_APP_RECORD_CONTRACT_MISMATCH"],
      })),
    };
  }
  const reconciliation = reconcileNativeRewardsBindings({
    bindings: planClosedBridgeBindings(resolution.bindings, validatedBindingProfiles),
    plan,
    asOf,
  });
  return {
    ...reconciliation,
    bridgeHash: resolution.bundleCanonicalHash,
    operationalAuthorization: false,
  };
}

export function buildRewardsConsumerCandidateFiles({ receipt, root = ROOT }) {
  const runtimePath = "src/modules/rewardsEvidenceRuntime.js";
  const trustPath = "src/modules/rewardsCatalogTrust.js";
  const signaturePath = "shared/catalogEnvelopeSignature.js";
  const evidencePath = "scripts/catalog-record-evidence.mjs";
  if (sha256Bytes(fs.readFileSync(path.join(root, evidencePath))) !== "fe6fbd3089816f19bccaa5fee6fc8ed2d285351882b805e9957e6a1da626f2de") {
    throw new TypeError("candidate record evidence base drift");
  }
  const runtime = fs.readFileSync(path.join(root, runtimePath), "utf8");
  const trust = fs.readFileSync(path.join(root, trustPath), "utf8");
  const signature = fs.readFileSync(path.join(root, signaturePath), "utf8");
  const replaceOnce = (text, before, after) => {
    if (text.split(before).length !== 2) throw new TypeError("candidate base contract drift");
    return text.replace(before, after);
  };
  // Reuse the exact existing compatibility change; extend the independent
  // runtime binding adapter check to that same supported version.
  let candidateRuntime = replaceOnce(runtime,
    'SUPPORTED_REWARDS_EVIDENCE_ALGORITHM_VERSION = "rewards-semantic-evidence-v4"',
    'SUPPORTED_REWARDS_EVIDENCE_ALGORITHM_VERSION = "rewards-semantic-evidence-v5"');
  candidateRuntime = 'import { validateNativeRewardsProofAssociation } from "../../shared/catalogValueHash.js";\n' + candidateRuntime;
  candidateRuntime = replaceOnce(candidateRuntime,
    "receiptRowMatchesCatalog(cardName, receiptRow, catalog)\n",
    "receiptRowMatchesCatalog(cardName, receiptRow, catalog) && validateNativeRewardsProofAssociation(receipt, receiptRow)\n");
  let candidateTrust = replaceOnce(
    'import { hashCatalogValueSync } from "../../shared/catalogValueHash.js";\n' +
    'import { SUPPORTED_REWARDS_EVIDENCE_ALGORITHM_VERSION } from "./rewardsEvidenceRuntime.js";\n' + trust,
    'binding.adapterId !== "rewards-semantic-evidence-v4"',
    "binding.adapterId !== SUPPORTED_REWARDS_EVIDENCE_ALGORITHM_VERSION");
  candidateTrust = replaceOnce(candidateTrust,
    "binding.proofTargetHash !== receiptRow.rowFactHash ||",
    `binding.proofTargetHash !== receiptRow.rowFactHash ||
    binding.recordValueHash !== hashCatalogValueSync((() => {
      const { abstract: _abstract, rotatingCalendar: _calendar, ...rules } = receiptRow.resolvedRow;
      return { cardKey: cardName, ...rules };
    })()) ||`);
  // A verified mutable object must lose its capability if signed bytes change.
  let candidateSignature = replaceOnce(signature,
    "const VERIFIED_CATALOG_ENVELOPES = new WeakSet();",
    "const VERIFIED_CATALOG_ENVELOPES = new WeakMap();");
  candidateSignature = replaceOnce(candidateSignature,
    "return isPlainObject(envelope) && VERIFIED_CATALOG_ENVELOPES.has(envelope);",
    `if (!isPlainObject(envelope)) return false;
  const verifiedPayload = VERIFIED_CATALOG_ENVELOPES.get(envelope);
  if (!verifiedPayload) return false;
  try {
    return verifiedPayload === catalogEnvelopeSignaturePayload(envelope);
  } catch {
    return false;
  }`);
  candidateSignature = replaceOnce(candidateSignature,
    "VERIFIED_CATALOG_ENVELOPES.add(envelope);",
    "VERIFIED_CATALOG_ENVELOPES.set(envelope, catalogEnvelopeSignaturePayload(envelope));");
  return {
    "src/modules/rewardsEvidenceReceipt.js": renderRewardsEvidenceReceipt(receipt),
    [runtimePath]: candidateRuntime, [trustPath]: candidateTrust,
    [signaturePath]: candidateSignature,
    "shared/catalogValueHash.js": CANDIDATE_HASH_HELPER,
    [evidencePath]: fs.readFileSync(new URL("./rewards-consumer-templates/catalog-record-evidence.mjs", import.meta.url), "utf8"),
  };
}

export async function prepareRewardsConsumerPackage({
  root = ROOT, asOf = new Date().toISOString(), receiptBridge = null,
  preparationInputs = null,
} = {}) {
  if (path.resolve(root) !== ROOT) throw new TypeError("preparation uses this isolated checkout");
  if (preparationInputs !== null && preparationInputs?.syntheticOnly !== true) {
    throw new TypeError("preparation inputs are limited to explicitly synthetic tests");
  }
  const readJson = (relative) => JSON.parse(fs.readFileSync(path.join(root, relative), "utf8"));
  const catalog = preparationInputs?.catalog || readJson("public/data/catalog.json");
  const surface = preparationInputs?.surface
    || rewardsSurfaceFromContract(readJson("catalog/surface-contract.json"));
  const registry = preparationInputs?.registry || readJson("catalog/maintenance-surface-registry.json");
  const registrySurface = registry.surfaces.find((row) => row.surfaceId === "REWARDS_CATALOG");
  const plan = preparationInputs?.plan || await buildCatalogRecordWatchPlan({ root, generatedAt: asOf });
  const artifact = preparationInputs?.artifact || readJson("catalog/evidence/rewards-evidence-observations.json");
  const artifactValidation = validateRewardsEvidenceArtifact(
    artifact,
    catalog,
    { now: new Date(asOf), freshnessSlaDays: surface.freshness.tightDays, enforcePromotedGate: false,
      // The history store beside this root's canonical file (a synthetic test may name its own).
      historyStorePaths: preparationInputs?.historyStorePaths || [rewardsEvidenceHistoryStoreFor(root)] },
  );
  const artifactErrors = [
    ...artifactValidation.structuralErrors,
    ...(artifactValidation.catalogChangedSinceGeneration === true ? ["CATALOG_CHANGED_SINCE_GENERATION"] : []),
  ];
  if (artifactErrors.length > 0) {
    const nativeReadiness = buildRewardsConsumerReadiness({ plan, receiptBridge, asOf });
    const reasonCodes = [
      ...artifactErrors.map((error) =>
        "CURRENT_REWARDS_EVIDENCE_ARTIFACT_INVALID:" + error),
      ...nativeReadiness.outcomes.flatMap((outcome) => outcome.reasonCodes),
    ].filter((reason, index, all) => all.indexOf(reason) === index).sort();
    const prerequisiteRecords = plan.records
      .filter((record) => ["REWARDS_CATALOG", "ROTATING_CATEGORIES"].includes(record.surfaceId))
      .map((record) => ({
        ...record, semanticReceiptPresent: false, runtimeBindingPrepared: false,
        runtimeBindingReasons: reasonCodes,
        captureAssociation: null,
        missingInputs: record.requiredAssertions.map((assertion) => ({
          proofUnit: assertion.proofUnit, fieldPath: assertion.fieldPath,
          valueHash: assertion.valueHash, valueType: assertion.type,
          prerequisite: "current rewards evidence artifact with exact target associations",
        })),
      }));
    return {
      schemaVersion: 1, type: "rewards-consumer-preparation", asOf, operationalAuthorization: false,
      preparationStatus: "BLOCKED", reasonCodes, partialSemanticRowCount: 0, projectedBindingCount: 0,
      recordContractHash: plan.recordContractHash, typedAdapterContractHash: plan.typedAdapterContractHash,
      watchPlanHash: plan.planCanonicalHash,
      wholeSectionPrerequisites: plan.surfaceSummaries
        .filter((row) => ["REWARDS_CATALOG", "ROTATING_CATEGORIES"].includes(row.surfaceId)),
      outcomes: prerequisiteRecords.map((record) => ({
        recordId: record.recordId, surfaceId: record.surfaceId, runtimeBindingPrepared: false,
        reasonCodes,
      })),
      prerequisiteRecords,
      nativeReadiness,
      nativeSourceAssociations: [],
    };
  }
  const debtNames = new Set(artifactValidation.promotedDebt.map((entry) => entry.cardName));
  const verifiedPromotedCardNames = buildRewardsEvidenceTargets(catalog)
    .filter((target) => target.cohort === "PROMOTED_VERIFIED" && !debtNames.has(target.cardName))
    .map((target) => target.cardName);
  const receipt = buildRewardsEvidenceReceipt({
    artifact, catalog, surface, now: new Date(asOf), verifiedPromotedCardNames,
  });
  const projection = projectRewardsConsumerReceipt({
    receipt, catalog: catalog.REWARDS_CATALOG,
    adapterContractHash: plan.typedAdapterContractHash,
    recordContractHash: plan.recordContractHash,
    registrySurface, surface, receiptBridge, asOf,
  });
  const nativeReadiness = buildRewardsConsumerReadiness({
    plan, receiptBridge, asOf, validatedBindingProfiles: projection.validatedBindingProfiles,
  });
  const observations = artifact.observations;
  const governedRecords = plan.records.filter((record) =>
    ["REWARDS_CATALOG", "ROTATING_CATEGORIES"].includes(record.surfaceId));
  const projectionByRecordId = new Map(projection.outcomes.map((outcome) => [outcome.recordId, outcome]));
  const dispositionByCardName = new Map((artifact.dispositions || []).map((entry) => [entry.cardName, entry]));
  const projectionFailures = governedRecords.flatMap((record) => {
    const outcome = projectionByRecordId.get(record.recordId);
    const native = nativeReadiness.outcomes.find((entry) => entry.recordId === record.recordId
      && entry.surfaceId === record.surfaceId);
    const reasons = [];
    const cardName = outcome?.cardName || Object.keys(catalog.REWARDS_CATALOG || {}).find((name) =>
      "rewards-card:" + normalizeIdentity(name) === record.recordId);
    const disposition = cardName && dispositionByCardName.get(cardName);
    if (!outcome) reasons.push("CURRENT_SEMANTIC_RECEIPT_MISSING");
    else if (!outcome.runtimeBindingPrepared) reasons.push(...outcome.reasonCodes);
    if (disposition && !["CURRENT", "NEW_CURRENT"].includes(disposition.disposition)) {
      reasons.push("RECONCILIATION_POLICY_BLOCKED:" + disposition.disposition);
    }
    if (!native?.bindingPrepared) reasons.push(...(native?.reasonCodes || ["NATIVE_TO_APP_RECORD_BINDING_MISSING"]));
    return reasons;
  });
  if (projectionFailures.length > 0) {
    const reasonCodes = [...new Set(projectionFailures)].sort();
    return {
      schemaVersion: 1, type: "rewards-consumer-preparation", asOf, operationalAuthorization: false,
      preparationStatus: "BLOCKED", reasonCodes, partialSemanticRowCount: 0, projectedBindingCount: 0,
      recordContractHash: plan.recordContractHash, typedAdapterContractHash: plan.typedAdapterContractHash,
      watchPlanHash: plan.planCanonicalHash,
      wholeSectionPrerequisites: plan.surfaceSummaries
        .filter((row) => ["REWARDS_CATALOG", "ROTATING_CATEGORIES"].includes(row.surfaceId)),
      outcomes: governedRecords.map((record) => ({
        recordId: record.recordId, surfaceId: record.surfaceId, runtimeBindingPrepared: false, reasonCodes,
      })),
      prerequisiteRecords: governedRecords.map((record) => ({
        ...record, semanticReceiptPresent: false, runtimeBindingPrepared: false,
        runtimeBindingReasons: reasonCodes, captureAssociation: null,
      })),
      nativeReadiness, nativeSourceAssociations: [],
    };
  }
  const prerequisiteRecords = plan.records
    .filter((record) => ["REWARDS_CATALOG", "ROTATING_CATEGORIES"].includes(record.surfaceId))
    .map((record) => {
      const outcome = projection.outcomes.find((row) => row.recordId === record.recordId);
      const observation = observations.find((row) => row.cardName === outcome?.cardName);
      let captureAssociation = null;
      if (observation && outcome) {
        const capture = decodeNormalizedEvidenceCapture(observation.evidenceCapture);
        captureAssociation = {
          normalizedCaptureHash: observation.evidenceCapture.captureHash,
          normalizedTextHash: sha256Bytes(capture.text),
          textHashMatchesReceipt: sha256Bytes(capture.text) === receipt.rows[outcome.cardName].contentHash,
          existingTypedEntityMarker: capture.text.split("\n").includes("entity: " + record.recordId),
        };
      }
      return {
        ...record, semanticReceiptPresent: Boolean(outcome),
        runtimeBindingPrepared: outcome?.runtimeBindingPrepared || false,
        runtimeBindingReasons: outcome?.reasonCodes || ["CURRENT_SEMANTIC_RECEIPT_MISSING"],
        captureAssociation,
        // A work request, never receipt-bindings.json or an APPROVED event.
        missingInputs: record.requiredAssertions.map((assertion) => ({
          proofUnit: assertion.proofUnit, fieldPath: assertion.fieldPath,
          valueHash: assertion.valueHash, valueType: assertion.type,
          prerequisite: "parser-resolved issuer source region for this exact field and entity",
        })),
      };
    });
  return {
    schemaVersion: 1, type: "rewards-consumer-preparation",
    asOf, operationalAuthorization: false, preparationStatus: "READY_FOR_FURTHER_REVIEW", reasonCodes: [],
    partialSemanticRowCount: Object.keys(receipt.rows).length,
    projectedBindingCount: projection.outcomes.filter((row) => row.runtimeBindingPrepared).length,
    recordContractHash: plan.recordContractHash,
    typedAdapterContractHash: plan.typedAdapterContractHash,
    watchPlanHash: plan.planCanonicalHash,
    wholeSectionPrerequisites: plan.surfaceSummaries
      .filter((row) => ["REWARDS_CATALOG", "ROTATING_CATEGORIES"].includes(row.surfaceId)),
    outcomes: projection.outcomes, prerequisiteRecords,
    nativeReadiness,
    nativeSourceAssociations: preparationInputs?.nativeSourceAssociations
      || await prepareRetainedNativeRewardsAssociations({ receipt, root }),
    receipt: projection.receipt,
  };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  if (args.length !== 0 && (args.length !== 2 || args[0] !== "--bridge-directory")) {
    throw new TypeError("only --bridge-directory DIR is supported; no writer or signer");
  }
  const asOf = new Date().toISOString();
  const receiptBridge = args.length ? loadCatalogRecordReceiptBridge({ directory: args[1], asOf }) : null;
  process.stdout.write(JSON.stringify(await prepareRewardsConsumerPackage({ asOf, receiptBridge }), null, 2) + "\n");
}
