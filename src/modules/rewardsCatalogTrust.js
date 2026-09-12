import { hashCatalogValueSync } from "../../shared/catalogValueHash.js";
import { SUPPORTED_REWARDS_EVIDENCE_ALGORITHM_VERSION } from "./rewardsEvidenceRuntime.js";
import { isVerifiedCatalogEnvelope } from "../../shared/catalogEnvelopeSignature.js";

const HASH_PATTERN = /^[a-f0-9]{64}$/;
const RECORD_ID_PATTERN = /^rewards-card:[a-z0-9]+(?:-[a-z0-9]+)*$/;
const ATTESTATION_REVIEWER = "catalog-independent-safety-net";
const ATTESTATION_APPROVER = "catalog-maintenance-judge";
const DECISION_READY_VALUATION_METADATA = new WeakSet();
const ROOT_KEYS = Object.freeze([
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
const ATTESTATION_KEYS = Object.freeze([
  "hostname",
  "reviewedBy",
  "approvedBy",
  "evidenceHash",
]);

function isPlainObject(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

function exactKeys(value, expected) {
  if (!isPlainObject(value)) return false;
  const actual = Object.keys(value).sort();
  const required = [...expected].sort();
  return actual.length === required.length &&
    actual.every((key, index) => key === required[index]);
}

function canonicalIso(value) {
  if (typeof value !== "string") return false;
  const parsed = new Date(value);
  return Number.isFinite(parsed.getTime()) && parsed.toISOString() === value;
}

function parseHttps(value) {
  try {
    const parsed = new URL(value);
    return parsed.protocol === "https:" && !parsed.username && !parsed.password
      ? parsed
      : null;
  } catch {
    return null;
  }
}

function normalizeIdentity(value) {
  return String(value ?? "")
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/&/g, " and ")
    .replace(/\+/g, " plus ")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

function requiredProofUnits(receiptRow) {
  return [
    "identity:product",
    ...receiptRow.provedClaimIds.map((claimId) => "claim:" + claimId),
    "receipt:observedAt",
    "receipt:sourceAuthority",
    "receipt:sourcePolicy",
  ].sort();
}

function validateSources(binding, receiptRow) {
  if (!Array.isArray(binding.sources) || binding.sources.length === 0) return null;
  const receiptSourceUrl = String(receiptRow?.resolvedRow?.source || binding.sources[0]?.url || "");
  if (!parseHttps(receiptSourceUrl)) return null;
  const controlledHosts = new Set();
  const contentHashes = new Set();

  for (const source of binding.sources) {
    if (!exactKeys(source, SOURCE_KEYS)) return null;
    if (!HASH_PATTERN.test(source.contentHash) || !HASH_PATTERN.test(source.captureHash)) {
      return null;
    }
    if (
      source.observedAt !== binding.observedAt ||
      source.observedAt !== receiptRow.observedAt
    ) {
      return null;
    }
    const requested = parseHttps(source.url);
    const final = parseHttps(source.finalUrl);
    if (!requested || !final) return null;
    if (
      source.url !== receiptSourceUrl ||
      source.contentHash !== receiptRow.contentHash ||
      source.captureHash !== receiptRow.evidenceCaptureHash
    ) {
      return null;
    }
    if (
      !Array.isArray(source.redirectHosts) ||
      source.redirectHosts.length === 0 ||
      source.redirectHosts.some((host) =>
        typeof host !== "string" ||
        host.length === 0 ||
        host.length > 253
      ) ||
      source.redirectHosts.at(-1) !== final.hostname
    ) {
      return null;
    }
    controlledHosts.add(requested.hostname);
    controlledHosts.add(final.hostname);
    source.redirectHosts.forEach((host) => controlledHosts.add(host));
    contentHashes.add(source.contentHash);
  }

  return { controlledHosts, contentHashes };
}

function validateHostAttestations(binding, controlledHosts, contentHashes) {
  if (!Array.isArray(binding.officialHostAttestations)) return false;
  const attestations = new Map();
  for (const attestation of binding.officialHostAttestations) {
    if (!exactKeys(attestation, ATTESTATION_KEYS)) return false;
    if (
      typeof attestation.hostname !== "string" ||
      attestations.has(attestation.hostname) ||
      attestation.reviewedBy !== ATTESTATION_REVIEWER ||
      attestation.approvedBy !== ATTESTATION_APPROVER ||
      attestation.reviewedBy === attestation.approvedBy ||
      !contentHashes.has(attestation.evidenceHash)
    ) {
      return false;
    }
    attestations.set(attestation.hostname, attestation);
  }
  return JSON.stringify([...attestations.keys()].sort()) ===
    JSON.stringify([...controlledHosts].sort());
}

export function getRewardsDecisionBindingFailure(
  cardName,
  receiptRow,
  referenceDate = new Date(),
) {
  const binding = receiptRow?.recordEvidenceBinding;
  if (!isPlainObject(binding)) return "record_evidence_binding_missing";
  if (!exactKeys(binding, ROOT_KEYS)) return "record_evidence_binding_invalid";
  if (
    binding.schemaVersion !== 1 ||
    binding.adapterId !== SUPPORTED_REWARDS_EVIDENCE_ALGORITHM_VERSION ||
    binding.surfaceId !== "REWARDS_CATALOG" ||
    binding.recordId !== "rewards-card:" + normalizeIdentity(cardName) ||
    !RECORD_ID_PATTERN.test(binding.recordId) ||
    !HASH_PATTERN.test(binding.recordValueHash) ||
    binding.proofTargetHash !== receiptRow.rowFactHash ||
    binding.recordValueHash !== hashCatalogValueSync((() => {
      const { abstract: _abstract, rotatingCalendar: _calendar, ...rules } = receiptRow.resolvedRow;
      return { cardKey: cardName, ...rules };
    })()) ||
    typeof binding.sourceAuthority !== "string" ||
    binding.sourceAuthority.trim().length === 0 ||
    binding.observedAt !== receiptRow.observedAt ||
    !canonicalIso(binding.observedAt) ||
    !canonicalIso(binding.expiresAt)
  ) {
    return "record_evidence_binding_invalid";
  }

  const reference = referenceDate instanceof Date
    ? referenceDate
    : new Date(referenceDate);
  const referenceMs = reference.getTime();
  const observedMs = Date.parse(binding.observedAt);
  const expiresMs = Date.parse(binding.expiresAt);
  if (
    !Number.isFinite(referenceMs) ||
    !Number.isFinite(observedMs) ||
    !Number.isFinite(expiresMs) ||
    observedMs > referenceMs + 5 * 60 * 1000 ||
    expiresMs < referenceMs ||
    expiresMs < observedMs
  ) {
    return "record_evidence_binding_stale";
  }

  const requiredUnits = requiredProofUnits(receiptRow);
  if (
    !Array.isArray(binding.coveredProofUnits) ||
    new Set(binding.coveredProofUnits).size !== binding.coveredProofUnits.length ||
    JSON.stringify([...binding.coveredProofUnits].sort()) !==
      JSON.stringify(requiredUnits)
  ) {
    return "required_risk_fields_incomplete";
  }

  const sources = validateSources(binding, receiptRow);
  if (!sources) return "record_evidence_sources_invalid";
  if (!validateHostAttestations(
    binding,
    sources.controlledHosts,
    sources.contentHashes,
  )) {
    return "official_host_attestation_incomplete";
  }
  return null;
}

export function isRewardsCatalogMutationAuthorized(envelope, mutation = {}) {
  if (!isVerifiedCatalogEnvelope(envelope) || !isPlainObject(mutation)) {
    return false;
  }
  const exactSignedChild = (value, payloadKey) =>
    value == null || envelope[payloadKey] === value;
  return exactSignedChild(mutation.catalog, "REWARDS_CATALOG") &&
    exactSignedChild(mutation.valuations, "VALUATIONS") &&
    exactSignedChild(mutation.valuationsMetadata, "VALUATIONS_METADATA") &&
    exactSignedChild(mutation.evidenceReceipt, "REWARDS_EVIDENCE");
}

export function isValuationMetadataDecisionReady(metadata) {
  return isPlainObject(metadata) &&
    DECISION_READY_VALUATION_METADATA.has(metadata);
}
