#!/usr/bin/env node
// Preparation only. No authoritative file writer, transport or signing path.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  buildCurrentRewardsEvidenceReceipt,
  renderRewardsEvidenceReceipt,
  rewardsSurfaceFromContract,
} from "./generate-rewards-evidence-receipt.mjs";
import { buildRewardsEvidenceTargets, stableHash } from "./catalog-rewards-evidence-audit.mjs";
import { decodeNormalizedEvidenceCapture } from "./catalog-rewards-evidence-security.mjs";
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
  isCanonicalIso, sha256Bytes, sha256Canonical,
} from "./catalog-maintenance-adapter-contracts.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const VERSION = "rewards-semantic-evidence-v5";
const DAY_MS = 86_400_000;
const CANDIDATE_HASH_HELPER = fs.readFileSync(new URL("./rewards-consumer-templates/catalogValueHash.mjs", import.meta.url), "utf8");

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
  if (!isCanonicalIso(asOf) || receipt?.algorithmVersion !== VERSION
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
          || source.contentHash !== row.contentHash
          || source.captureHash !== row.evidenceCaptureHash)) {
        errors.push("SEMANTIC_TO_TYPED_SOURCE_ASSOCIATION_INVALID");
      }
    }
    if (errors.length === 0) {
      row.recordEvidenceBinding = {
        schemaVersion: 1, adapterId: VERSION, surfaceId: record.surfaceId,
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
  return { receipt: result, outcomes, bridgeHash: resolution.bundleCanonicalHash };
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
  nativeAssociationProvider = prepareRetainedNativeRewardsAssociations,
} = {}) {
  if (path.resolve(root) !== ROOT) throw new TypeError("preparation uses this isolated checkout");
  const readJson = (relative) => JSON.parse(fs.readFileSync(path.join(root, relative), "utf8"));
  const catalog = readJson("public/data/catalog.json");
  const surface = rewardsSurfaceFromContract(readJson("catalog/surface-contract.json"));
  const registry = readJson("catalog/maintenance-surface-registry.json");
  const registrySurface = registry.surfaces.find((row) => row.surfaceId === "REWARDS_CATALOG");
  const receipt = buildCurrentRewardsEvidenceReceipt({ root, now: new Date(asOf) });
  const plan = await buildCatalogRecordWatchPlan({ root, generatedAt: asOf });
  const projection = projectRewardsConsumerReceipt({
    receipt, catalog: catalog.REWARDS_CATALOG,
    adapterContractHash: plan.typedAdapterContractHash,
    recordContractHash: plan.recordContractHash,
    registrySurface, surface, receiptBridge, asOf,
  });
  const observations = readJson("catalog/evidence/rewards-evidence-observations.json").observations;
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
    asOf, operationalAuthorization: false,
    partialSemanticRowCount: Object.keys(receipt.rows).length,
    projectedBindingCount: projection.outcomes.filter((row) => row.runtimeBindingPrepared).length,
    recordContractHash: plan.recordContractHash,
    typedAdapterContractHash: plan.typedAdapterContractHash,
    watchPlanHash: plan.planCanonicalHash,
    wholeSectionPrerequisites: plan.surfaceSummaries
      .filter((row) => ["REWARDS_CATALOG", "ROTATING_CATEGORIES"].includes(row.surfaceId)),
    outcomes: projection.outcomes, prerequisiteRecords,
    nativeSourceAssociations: await nativeAssociationProvider({ receipt, root }),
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
