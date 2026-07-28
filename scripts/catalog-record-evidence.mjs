#!/usr/bin/env node

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import {
  exactKeys,
  isCanonicalIso,
  isHash,
  sha256Canonical,
} from "./catalog-maintenance-adapter-contracts.mjs";
import {
  OFFICIAL_HOST_ATTESTATION_OWNERS,
  buildRewardsEvidenceTargets,
  stableHash,
  validateRewardsEvidenceArtifact,
} from "./catalog-rewards-evidence-audit.mjs";
import {
  deriveExternalRecordRows,
  extractCatalogRecordSelectors,
} from "./catalog-record-census.mjs";
import { REWARDS_EVIDENCE_RECEIPT } from "../src/modules/rewardsEvidenceReceipt.js";

const DEFAULT_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const DAY_MS = 86_400_000;
const MAX_FUTURE_SKEW_MS = 5 * 60 * 1000;
const REWARDS_SURFACE = "REWARDS_CATALOG";
const VERIFIED = "VERIFIED";
const EVIDENCE_DEBT = "EVIDENCE_DEBT";
const INACCESSIBLE = "INACCESSIBLE";
const EVIDENCE_STATES = Object.freeze([VERIFIED, EVIDENCE_DEBT, INACCESSIBLE]);
const DIRECT_MONETARY_SURFACES = new Set([
  "IDLE_CASH_RATE_POLICY",
  "ISSUER_BOOST_PROGRAMS",
  "PUBLIC_CARD_INCENTIVES",
  "PUBLIC_OFFERS",
  "PUBLIC_WELCOME_BONUSES",
  "TAX_POLICY_TABLES",
]);
const METADATA_FIELDS = new Set([
  "evidenceDebtReason",
  "evidenceScope",
  "evidenceStatus",
  "lastReviewed",
  "notes",
  "observedAt",
  "source",
  "secondarySource",
  "sourceUrl",
  "sources",
  "supportingSources",
  "verifiedAt",
]);
const LIFECYCLE_FIELDS = new Set([
  "discontinuedAt",
  "effectiveFrom",
  "endsAt",
  "endsAtInstant",
  "expiresAt",
  "lastReviewed",
  "observedAt",
  "source",
  "secondarySource",
  "sourceUrl",
  "startsAt",
  "status",
  "supportingSources",
  "verifiedAt",
]);
const BINDING_KEYS = Object.freeze([
  "schemaVersion",
  "adapterId",
  "surfaceId",
  "recordId",
  "recordValueHash",
  "proofTargetHash",
  "observedAt",
  "expiresAt",
  "sourceAuthority",
  "sources",
  "coveredProofUnits",
  "officialHostAttestations",
]);
const SOURCE_KEYS = Object.freeze([
  "url",
  "finalUrl",
  "contentHash",
  "captureHash",
  "observedAt",
  "redirectHosts",
]);
const HOST_ATTESTATION_KEYS = Object.freeze([
  "hostname",
  "reviewedBy",
  "approvedBy",
  "evidenceHash",
]);
const INACCESSIBLE_KEYS = Object.freeze([
  "surfaceId",
  "recordId",
  "reasonCode",
  "observedAt",
  "sourceUrl",
]);

function readJson(root, relativePath) {
  return JSON.parse(fs.readFileSync(path.join(root, relativePath), "utf8"));
}

function canonicalIso(value) {
  return typeof value === "string" && isCanonicalIso(value);
}

function leafPaths(value, prefix = "") {
  if (Array.isArray(value)) {
    if (value.length === 0) return [prefix];
    return value.flatMap((child, index) => leafPaths(child, prefix + "/" + index));
  }
  if (value && typeof value === "object") {
    const entries = Object.entries(value);
    if (entries.length === 0) return [prefix];
    return entries.flatMap(([key, child]) =>
      leafPaths(child, prefix + "/" + key.replace(/~/g, "~0").replace(/\//g, "~1")));
  }
  return [prefix || "/"];
}

function topLevelField(proofUnit) {
  const field = String(proofUnit || "").split("/")[1] || "";
  return field.replace(/~1/g, "/").replace(/~0/g, "~");
}

function genericProofPolicy(record) {
  const leaves = leafPaths(record.value).sort();
  const lifecycleProofUnits = leaves.filter((field) => LIFECYCLE_FIELDS.has(topLevelField(field)));
  const riskCriticalProofUnits = leaves.filter((field) => {
    const topLevel = topLevelField(field);
    return !METADATA_FIELDS.has(topLevel) && !LIFECYCLE_FIELDS.has(topLevel);
  });
  return {
    adapterId: "generic-record-receipt-v1",
    riskCriticalProofUnits,
    lifecycleProofUnits: [
      ...lifecycleProofUnits,
      "receipt:observedAt",
      "receipt:expiresAt",
      "receipt:sourceAuthority",
    ].sort(),
    proofTargetHash: sha256Canonical({
      surfaceId: record.surfaceId,
      recordId: record.recordId,
      recordValueHash: sha256Canonical(record.value),
      riskCriticalProofUnits,
      lifecycleProofUnits,
    }),
  };
}

function rewardsProofPolicy(target) {
  const riskCriticalProofUnits = [
    "identity:product",
    ...target.claims.map((claim) => "claim:" + claim.id),
  ].sort();
  const lifecycleProofUnits = [
    "receipt:observedAt",
    "receipt:sourceAuthority",
    "receipt:sourcePolicy",
  ];
  return {
    adapterId: "rewards-semantic-evidence-v4",
    riskCriticalProofUnits,
    lifecycleProofUnits,
    proofTargetHash: target.rowFactHash,
  };
}

function bindingKey(surfaceId, recordId) {
  return surfaceId + "\u0000" + recordId;
}

function parseUrl(value, errors, field) {
  try {
    const parsed = new URL(value);
    if (parsed.protocol !== "https:" || parsed.username || parsed.password) {
      errors.push(field + ":OFFICIAL_HTTPS_URL_REQUIRED");
      return null;
    }
    return parsed;
  } catch {
    errors.push(field + ":OFFICIAL_HTTPS_URL_REQUIRED");
    return null;
  }
}

export function validateRecordEvidenceBinding({
  binding,
  record,
  proofPolicy,
  surface,
  asOf,
}) {
  const errors = [];
  if (!exactKeys(binding, BINDING_KEYS)) return ["BINDING_SHAPE_INVALID"];
  if (binding.schemaVersion !== 1) errors.push("BINDING_SCHEMA_UNSUPPORTED");
  if (binding.adapterId !== proofPolicy.adapterId) errors.push("ADAPTER_ID_MISMATCH");
  if (binding.surfaceId !== record.surfaceId || binding.recordId !== record.recordId) {
    errors.push("RECORD_IDENTITY_MISMATCH");
  }
  if (binding.recordValueHash !== sha256Canonical(record.value)) errors.push("RECORD_VALUE_HASH_MISMATCH");
  if (binding.proofTargetHash !== proofPolicy.proofTargetHash) errors.push("PROOF_TARGET_HASH_MISMATCH");
  if (binding.sourceAuthority !== surface.sourcePolicy.authority) errors.push("SOURCE_AUTHORITY_MISMATCH");
  if (!canonicalIso(binding.observedAt) || !canonicalIso(binding.expiresAt)) {
    errors.push("BINDING_LIFECYCLE_INVALID");
  } else {
    const observedMs = Date.parse(binding.observedAt);
    const expiresMs = Date.parse(binding.expiresAt);
    const asOfMs = Date.parse(asOf);
    if (observedMs > asOfMs + MAX_FUTURE_SKEW_MS) errors.push("BINDING_FUTURE_DATED");
    if (expiresMs < asOfMs || expiresMs < observedMs) errors.push("BINDING_STALE");
  }

  const requiredProofUnits = [
    ...proofPolicy.riskCriticalProofUnits,
    ...proofPolicy.lifecycleProofUnits,
  ].sort();
  if (!Array.isArray(binding.coveredProofUnits)
    || new Set(binding.coveredProofUnits).size !== binding.coveredProofUnits.length
    || JSON.stringify([...binding.coveredProofUnits].sort()) !== JSON.stringify(requiredProofUnits)) {
    errors.push("REQUIRED_PROOF_UNITS_INCOMPLETE");
  }

  if (!Array.isArray(binding.sources)
    || binding.sources.length < surface.sourcePolicy.minimumAuthoritativeSources) {
    errors.push("AUTHORITATIVE_SOURCE_MINIMUM_UNMET");
  }
  const contentHashes = new Set();
  const controlledHosts = new Set();
  for (const [index, source] of (Array.isArray(binding.sources) ? binding.sources : []).entries()) {
    const field = "sources[" + index + "]";
    if (!exactKeys(source, SOURCE_KEYS)) {
      errors.push(field + ":SOURCE_SHAPE_INVALID");
      continue;
    }
    if (!isHash(source.contentHash) || !isHash(source.captureHash)) {
      errors.push(field + ":SOURCE_HASH_INVALID");
    } else {
      contentHashes.add(source.contentHash);
    }
    if (!canonicalIso(source.observedAt) || source.observedAt !== binding.observedAt) {
      errors.push(field + ":SOURCE_OBSERVED_AT_MISMATCH");
    }
    const requested = parseUrl(source.url, errors, field + ".url");
    const final = parseUrl(source.finalUrl, errors, field + ".finalUrl");
    if (requested) controlledHosts.add(requested.hostname);
    if (final) controlledHosts.add(final.hostname);
    if (!Array.isArray(source.redirectHosts) || source.redirectHosts.length < 1
      || source.redirectHosts.some((host) => typeof host !== "string" || host.length > 253)) {
      errors.push(field + ":REDIRECT_CHAIN_INVALID");
    } else {
      source.redirectHosts.forEach((host) => controlledHosts.add(host));
      if (final && source.redirectHosts.at(-1) !== final.hostname) {
        errors.push(field + ":REDIRECT_CHAIN_FINAL_HOST_MISMATCH");
      }
    }
  }

  if (!Array.isArray(binding.officialHostAttestations)) {
    errors.push("OFFICIAL_HOST_ATTESTATIONS_REQUIRED");
  } else {
    const attestations = new Map();
    for (const [index, attestation] of binding.officialHostAttestations.entries()) {
      const field = "officialHostAttestations[" + index + "]";
      if (!exactKeys(attestation, HOST_ATTESTATION_KEYS)) {
        errors.push(field + ":ATTESTATION_SHAPE_INVALID");
        continue;
      }
      if (attestations.has(attestation.hostname)) errors.push(field + ":ATTESTATION_HOST_DUPLICATE");
      attestations.set(attestation.hostname, attestation);
      if (attestation.reviewedBy !== OFFICIAL_HOST_ATTESTATION_OWNERS.reviewer
        || attestation.approvedBy !== OFFICIAL_HOST_ATTESTATION_OWNERS.approver
        || attestation.reviewedBy === attestation.approvedBy) {
        errors.push(field + ":ATTESTATION_OWNERSHIP_INVALID");
      }
      if (!contentHashes.has(attestation.evidenceHash)) errors.push(field + ":ATTESTATION_EVIDENCE_UNBOUND");
    }
    if (JSON.stringify([...attestations.keys()].sort()) !== JSON.stringify([...controlledHosts].sort())) {
      errors.push("OFFICIAL_HOST_ATTESTATION_COVERAGE_INCOMPLETE");
    }
  }
  return [...new Set(errors)].sort();
}

function validateInaccessibleDescriptors(descriptors, recordByKey) {
  const errors = [];
  const byKey = new Map();
  for (const [index, descriptor] of (Array.isArray(descriptors) ? descriptors : []).entries()) {
    if (!exactKeys(descriptor, INACCESSIBLE_KEYS)) {
      errors.push("inaccessibleRecords[" + index + "]:SHAPE_INVALID");
      continue;
    }
    const key = bindingKey(descriptor.surfaceId, descriptor.recordId);
    if (!recordByKey.has(key)) errors.push("inaccessibleRecords[" + index + "]:RECORD_UNKNOWN");
    if (byKey.has(key)) errors.push("inaccessibleRecords[" + index + "]:DUPLICATE");
    if (!/^[A-Z][A-Z0-9_]{2,95}$/.test(descriptor.reasonCode || "")) {
      errors.push("inaccessibleRecords[" + index + "]:REASON_INVALID");
    }
    if (!canonicalIso(descriptor.observedAt)) errors.push("inaccessibleRecords[" + index + "]:OBSERVED_AT_INVALID");
    const urlErrors = [];
    parseUrl(descriptor.sourceUrl, urlErrors, "inaccessibleRecords[" + index + "].sourceUrl");
    errors.push(...urlErrors);
    byKey.set(key, descriptor);
  }
  return { errors, byKey };
}

function buildRewardsVerification({
  root,
  rawRecords,
  contract,
  asOf,
}) {
  const catalog = readJson(root, "public/data/catalog.json");
  const artifact = readJson(root, "catalog/evidence/rewards-evidence-observations.json");
  const rewardsSurfaceContract = contract.surfaces.find((surface) => surface.id === REWARDS_SURFACE);
  const freshnessSlaDays = Number(rewardsSurfaceContract?.freshness?.tightDays);
  const validation = validateRewardsEvidenceArtifact(artifact, catalog, {
    now: new Date(asOf),
    freshnessSlaDays,
    enforcePromotedGate: false,
  });
  const artifactErrors = [...validation.structuralErrors];
  if (artifact.policy?.hostAttestationOwners?.reviewer !== OFFICIAL_HOST_ATTESTATION_OWNERS.reviewer
    || artifact.policy?.hostAttestationOwners?.approver !== OFFICIAL_HOST_ATTESTATION_OWNERS.approver) {
    artifactErrors.push("REWARDS_HOST_ATTESTATION_OWNERSHIP_INVALID");
  }

  const targetByName = new Map(buildRewardsEvidenceTargets(catalog)
    .map((target) => [target.cardName, target]));
  const observationByName = new Map((artifact.observations || [])
    .map((observation) => [observation.cardName, observation]));
  const debtNames = new Set(validation.promotedDebt.map((entry) => entry.cardName));
  const verifiedNames = new Set([...targetByName.values()]
    .filter((target) => target.cohort === "PROMOTED_VERIFIED" && !debtNames.has(target.cardName))
    .map((target) => target.cardName));
  const receiptNames = Object.keys(REWARDS_EVIDENCE_RECEIPT.rows || {});
  if (REWARDS_EVIDENCE_RECEIPT.schemaVersion !== 1
    || REWARDS_EVIDENCE_RECEIPT.algorithmVersion !== artifact.algorithmVersion
    || REWARDS_EVIDENCE_RECEIPT.surfaceContractHash !== stableHash(rewardsSurfaceContract)
    || JSON.stringify([...receiptNames].sort()) !== JSON.stringify([...verifiedNames].sort())) {
    artifactErrors.push("REWARDS_RECEIPT_SET_OR_CONTRACT_INVALID");
  }

  const byRecordKey = new Map();
  for (const record of rawRecords.filter((row) => row.surfaceId === REWARDS_SURFACE)) {
    const cardName = record.value.cardKey;
    const target = targetByName.get(cardName);
    const receipt = REWARDS_EVIDENCE_RECEIPT.rows?.[cardName];
    const observation = observationByName.get(cardName);
    const proofPolicy = target ? rewardsProofPolicy(target) : genericProofPolicy(record);
    const rowErrors = artifactErrors.length > 0 ? ["REWARDS_EVIDENCE_ARTIFACT_STALE"] : [];
    if (receipt) {
      if (!target || !verifiedNames.has(cardName) || receipt.rowFactHash !== target.rowFactHash
        || receipt.claimSetHash !== target.claimSetHash
        || receipt.sourcePolicyHash !== target.sourcePolicyHash
        || receipt.sourceUrl !== target.sourceUrl
        || receipt.contentHash !== observation?.contentHash
        || receipt.evidenceCaptureHash !== observation?.evidenceCapture?.captureHash
        || receipt.observedAt !== observation?.observedAt
        || JSON.stringify([...receipt.provedClaimIds].sort())
          !== JSON.stringify(target.claims.map((claim) => claim.id).sort())) {
        rowErrors.push("REWARDS_RECEIPT_BINDING_INVALID");
      }
      const observedMs = Date.parse(receipt.observedAt);
      const asOfMs = Date.parse(asOf);
      if (!Number.isFinite(observedMs) || observedMs > asOfMs + MAX_FUTURE_SKEW_MS
        || asOfMs - observedMs > freshnessSlaDays * DAY_MS) {
        rowErrors.push("REWARDS_RECEIPT_STALE_OR_FUTURE");
      }
    }
    byRecordKey.set(bindingKey(record.surfaceId, record.recordId), {
      proofPolicy,
      // Schema v1 proves the modeled semantic claim roster, but not every
      // record-level risk field or a per-host reviewer+approver attestation.
      // Preserve it as reusable partial proof without promoting the record.
      receipt: null,
      partialEvidence: receipt && rowErrors.length === 0 ? {
        adapterId: proofPolicy.adapterId + "-partial",
        observedAt: receipt.observedAt,
        sourceUrl: receipt.sourceUrl,
        contentHash: receipt.contentHash,
        captureHash: receipt.evidenceCaptureHash,
        sourcePolicyHash: receipt.sourcePolicyHash,
        provedClaimCount: receipt.provedClaimIds.length,
      } : null,
      errors: receipt && rowErrors.length === 0
        ? ["OFFICIAL_HOST_ATTESTATION_INCOMPLETE", "REQUIRED_RISK_FIELDS_INCOMPLETE"]
        : rowErrors,
    });
  }
  return { artifactErrors: [...new Set(artifactErrors)].sort(), byRecordKey };
}

function percent(numerator, denominator) {
  return denominator === 0 ? 0 : Number(((numerator / denominator) * 100).toFixed(2));
}

export async function buildCatalogRecordEvidence({
  root = DEFAULT_ROOT,
  asOf = new Date().toISOString(),
  receiptBindings = [],
  inaccessibleRecords = [],
} = {}) {
  if (!canonicalIso(asOf)) throw new TypeError("asOf must be a canonical ISO timestamp");
  const extraction = await extractCatalogRecordSelectors({ root });
  const contract = readJson(root, extraction.registry.surfaceContractPath);
  const rawRecords = deriveExternalRecordRows(extraction.registry, extraction.selectorResults);
  const recordByKey = new Map(rawRecords.map((record) => [
    bindingKey(record.surfaceId, record.recordId),
    record,
  ]));
  const errors = [...extraction.errors];
  const surfaceById = new Map(extraction.registry.surfaces.map((surface) => [surface.surfaceId, surface]));
  const contractById = new Map(contract.surfaces.map((surface) => [surface.id, surface]));
  const externalSurfaceIds = extraction.registry.surfaces
    .filter((surface) => surface.maintenanceClass === "EXTERNAL_RECORD")
    .map((surface) => surface.surfaceId)
    .sort();

  const rewards = buildRewardsVerification({ root, rawRecords, contract, asOf });

  const bindingByKey = new Map();
  for (const [index, binding] of (Array.isArray(receiptBindings) ? receiptBindings : []).entries()) {
    const key = bindingKey(binding?.surfaceId, binding?.recordId);
    if (!recordByKey.has(key)) errors.push("receiptBindings[" + index + "]:RECORD_UNKNOWN");
    if (bindingByKey.has(key)) errors.push("receiptBindings[" + index + "]:DUPLICATE");
    bindingByKey.set(key, binding);
  }
  const inaccessible = validateInaccessibleDescriptors(inaccessibleRecords, recordByKey);
  errors.push(...inaccessible.errors);

  const rows = rawRecords.map((record) => {
    const key = bindingKey(record.surfaceId, record.recordId);
    const surface = surfaceById.get(record.surfaceId);
    const rewardResult = rewards.byRecordKey.get(key);
    const proofPolicy = rewardResult?.proofPolicy || genericProofPolicy(record);
    const binding = bindingByKey.get(key);
    const inaccessibleRecord = inaccessible.byKey.get(key);
    let state = EVIDENCE_DEBT;
    let reasonCodes = ["RECEIPT_MISSING"];
    let evidence = [];

    if (inaccessibleRecord) {
      state = INACCESSIBLE;
      reasonCodes = [inaccessibleRecord.reasonCode];
      evidence = [{
        adapterId: "explicit-inaccessible-source-v1",
        observedAt: inaccessibleRecord.observedAt,
        sourceUrl: inaccessibleRecord.sourceUrl,
      }];
    } else if (rewardResult?.receipt) {
      state = VERIFIED;
      reasonCodes = [];
      evidence = [rewardResult.receipt];
    } else if (rewardResult?.partialEvidence) {
      reasonCodes = rewardResult.errors;
      evidence = [rewardResult.partialEvidence];
    } else if (binding) {
      const bindingErrors = validateRecordEvidenceBinding({
        binding,
        record,
        proofPolicy,
        surface,
        asOf,
      });
      if (bindingErrors.length === 0) {
        state = VERIFIED;
        reasonCodes = [];
        evidence = [{
          adapterId: binding.adapterId,
          observedAt: binding.observedAt,
          sourceUrls: binding.sources.map((source) => source.url).sort(),
          contentHashes: binding.sources.map((source) => source.contentHash).sort(),
        }];
      } else {
        reasonCodes = bindingErrors;
      }
    } else if (rewardResult?.errors?.length) {
      reasonCodes = rewardResult.errors;
    } else if (record.tombstone) {
      reasonCodes = ["TOMBSTONE_LIFECYCLE_RECEIPT_REQUIRED"];
    }

    const automaticMonetaryGuidanceEligible = state === VERIFIED && (
      record.surfaceId === REWARDS_SURFACE
        ? rewardResult?.receipt?.denomination === "CASH"
        : DIRECT_MONETARY_SURFACES.has(record.surfaceId)
    );

    return {
      surfaceId: record.surfaceId,
      recordId: record.recordId,
      recordValueHash: sha256Canonical(record.value),
      proofTargetHash: proofPolicy.proofTargetHash,
      adapterId: proofPolicy.adapterId,
      riskCriticalProofUnitCount: proofPolicy.riskCriticalProofUnits.length,
      lifecycleProofUnitCount: proofPolicy.lifecycleProofUnits.length,
      state,
      reasonCodes,
      servingDisposition: state === VERIFIED ? "RECEIPT_BACKED" : "WITHHOLD",
      automaticMonetaryGuidanceEligible,
      tombstone: record.tombstone === true,
      partialEvidence: Boolean(rewardResult?.partialEvidence),
      evidence,
    };
  }).sort((left, right) =>
    left.surfaceId.localeCompare(right.surfaceId) || left.recordId.localeCompare(right.recordId));

  const stateCounts = Object.fromEntries(EVIDENCE_STATES.map((state) => [
    state,
    rows.filter((row) => row.state === state).length,
  ]));
  const surfaceSummaries = externalSurfaceIds.map((surfaceId) => {
    const surfaceRows = rows.filter((row) => row.surfaceId === surfaceId);
    const states = Object.fromEntries(EVIDENCE_STATES.map((state) => [
      state,
      surfaceRows.filter((row) => row.state === state).length,
    ]));
    return {
      surfaceId,
      sourceAuthority: surfaceById.get(surfaceId).sourcePolicy.authority,
      freshnessSlaDays: contractById.get(surfaceId).freshness.tightDays,
      denominator: surfaceRows.length,
      verified: states.VERIFIED,
      evidenceDebt: states.EVIDENCE_DEBT,
      inaccessible: states.INACCESSIBLE,
      rawBreadthPercent: percent(states.VERIFIED, surfaceRows.length),
      fullyCurrent: states.VERIFIED === surfaceRows.length,
    };
  });
  const recordContractHash = sha256Canonical({
    recordMetricVersion: extraction.registry.recordMetricVersion,
    registryVersion: extraction.registry.registryVersion,
    surfaceSummaries: externalSurfaceIds.map((surfaceId) => {
      const surfaceRows = rows.filter((row) => row.surfaceId === surfaceId);
      return {
        surfaceId,
        recordCount: surfaceRows.length,
        recordIdHash: sha256Canonical(surfaceRows.map((row) => row.recordId)),
        recordValueHash: sha256Canonical(surfaceRows.map((row) => [row.recordId, row.recordValueHash])),
      };
    }),
  });
  const evidenceRowsHash = sha256Canonical(rows);
  // This builder cannot self-assert serving enforcement. A release may set this
  // only after the app verifies a pinned-key signature over the exact contract
  // and per-record eligibility artifact.
  const releaseBound = false;
  const verified = stateCounts.VERIFIED;
  const withheld = stateCounts.EVIDENCE_DEBT + stateCounts.INACCESSIBLE;
  const monetaryEligible = rows.filter((row) => row.automaticMonetaryGuidanceEligible).length;
  const partialEvidenceRecords = rows.filter((row) => row.partialEvidence).length;
  const denominator = rows.length;
  return {
    schemaVersion: 1,
    type: "catalog-record-evidence",
    generatedAt: asOf,
    recordMetricVersion: extraction.registry.recordMetricVersion,
    registryVersion: extraction.registry.registryVersion,
    surfaceCount: extraction.registry.surfaces.length,
    externalRecordSurfaceCount: externalSurfaceIds.length,
    externalRecordDenominator: denominator,
    recordContractHash,
    evidenceRowsHash,
    rawEvidence: {
      numerator: verified,
      denominator,
      percent: percent(verified, denominator),
      fullCurrent: verified === denominator && errors.length === 0,
    },
    serving: {
      receiptBacked: verified,
      withheld,
      policyCovered: verified + withheld,
      denominator,
      policyCoveragePercent: percent(verified + withheld, denominator),
      releaseBound,
      safeServingNumerator: releaseBound ? verified + withheld : verified,
      safeServingPercent: percent(releaseBound ? verified + withheld : verified, denominator),
    },
    evidenceStateCounts: stateCounts,
    partialEvidenceRecordCount: partialEvidenceRecords,
    automaticMonetaryGuidance: {
      eligible: monetaryEligible,
      verifiedButIneligible: verified - monetaryEligible,
      withheldUnverified: withheld,
      denominator,
    },
    surfaceSummaries,
    rows,
    errors: [...new Set(errors)].sort(),
  };
}

function cliSummary(artifact) {
  return {
    schemaVersion: artifact.schemaVersion,
    type: artifact.type,
    generatedAt: artifact.generatedAt,
    recordMetricVersion: artifact.recordMetricVersion,
    registryVersion: artifact.registryVersion,
    surfaceCount: artifact.surfaceCount,
    externalRecordSurfaceCount: artifact.externalRecordSurfaceCount,
    externalRecordDenominator: artifact.externalRecordDenominator,
    recordContractHash: artifact.recordContractHash,
    evidenceRowsHash: artifact.evidenceRowsHash,
    rawEvidence: artifact.rawEvidence,
    serving: artifact.serving,
    evidenceStateCounts: artifact.evidenceStateCounts,
    partialEvidenceRecordCount: artifact.partialEvidenceRecordCount,
    automaticMonetaryGuidance: artifact.automaticMonetaryGuidance,
    surfaceSummaries: artifact.surfaceSummaries,
    errors: artifact.errors,
  };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const artifact = await buildCatalogRecordEvidence();
  process.stdout.write(JSON.stringify(cliSummary(artifact), null, 2) + "\n");
  if (artifact.errors.length > 0) process.exitCode = 1;
}
