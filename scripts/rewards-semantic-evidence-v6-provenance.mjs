import crypto from "node:crypto";
import { execFileSync } from "node:child_process";

import {
  buildRewardsEvidenceTargets,
  canonicalJson,
  stableHash,
  validateRewardsEvidenceArtifact,
} from "./catalog-rewards-evidence-audit.mjs";
import { decodeNormalizedEvidenceCapture } from "./catalog-rewards-evidence-security.mjs";

export const PINNED_PARENT_ARTIFACT_SHA256 = "0d2f74651fe7fde260a9b40e7300284bc3ba2402f19e048a5f2e0d5394a2b909";
// The parent snapshot's inputs are historical evidence, not current executable input: they are the exact
// catalog, surface contract and maintenance registry the v5 parent artifact was produced under, at the
// parent commit the historical worker also reads its closure from. They are read from that commit and
// authenticated by git blob id and sha256 (the historical worker's mechanism), so a later change to the
// working-tree files — e.g. a census step adding unrelated surface units — neither breaks nor alters the
// parent snapshot, and any substitution of the historical bytes is refused. The working-tree catalog is
// still held equal to the pinned one by the derivation (a current-input check, unchanged).
export const PINNED_PARENT_COMMIT = "0da71ba833ec17d86c64a435806c7f47625c2016";
export const PINNED_INPUTS = Object.freeze({
  catalog: { relative: "public/data/catalog.json", blob: "260e7cd22286ae48fea78b66d9cad1fc481cb68c",
    sha256: "909f86ea519392f423adff9f5826c0ef00a6753aff1f8c863939e70ba7d026e5" },
  surfaceContract: { relative: "catalog/surface-contract.json", blob: "15118a3845bd4b840d284f4dd7597e5388d6f3ae",
    sha256: "9157af88a4b07368e34cd9763078fed32847087a5f0cca424bebb583559abc04" },
  maintenanceRegistry: { relative: "catalog/maintenance-surface-registry.json", blob: "d021230b70dd4813bc5500c2a2fb22fc8d0ec5a0",
    sha256: "708be88ad214c42bf0a0752991cd2854f67b0211b809e5c97efb740c786ee68e" },
});

function sha256(value) {
  return crypto.createHash("sha256").update(value).digest("hex");
}

function fail(code) {
  const error = new Error(code);
  error.code = code;
  throw error;
}

function isHash(value) {
  return /^[a-f0-9]{64}$/.test(String(value || ""));
}

function readPinnedHistoricalBytes(root, pin, commit) {
  // Replace refs are ignored so a refusal names the real cause; the sha256 below is what carries integrity.
  const git = (args, encoding) => execFileSync("git", args, { cwd: root, encoding, stdio: ["ignore", "pipe", "ignore"],
    env: { PATH: process.env.PATH, ...(process.env.HOME ? { HOME: process.env.HOME } : {}), GIT_NO_REPLACE_OBJECTS: "1" } });
  let bytes = null;
  try {
    if (git(["rev-parse", "--verify", `${commit}^{commit}`], "utf8").trim() !== commit) return null;
    if (git(["rev-parse", `${commit}:${pin.relative}`], "utf8").trim() !== pin.blob) return null;
    bytes = git(["cat-file", "blob", pin.blob], "buffer");
  } catch {
    return null;
  }
  return bytes;
}

function readPinnedJson(root, pin, commit = PINNED_PARENT_COMMIT) {
  const bytes = readPinnedHistoricalBytes(root, pin, commit);
  if (!bytes || sha256(bytes) !== pin.sha256) fail("V6_PARENT_INPUT_PIN_FAILED: " + pin.relative);
  try {
    return JSON.parse(bytes.toString("utf8"));
  } catch {
    fail("V6_PARENT_INPUT_JSON_INVALID: " + pin.relative);
  }
}

function requireObservationShape(observation) {
  const text = typeof observation?.cardName === "string" && typeof observation?.sourceUrl === "string"
    && isHash(observation?.claimSetHash) && isHash(observation?.rowFactHash)
    && isHash(observation?.sourcePolicyHash) && observation?.algorithmVersion === "rewards-semantic-evidence-v5"
    && typeof observation?.observedAt === "string" && Number.isFinite(Date.parse(observation.observedAt))
    && typeof observation?.fetchStatus === "string" && typeof observation?.semanticStatus === "string"
    && typeof observation?.semanticReason !== "undefined" && typeof observation?.sourceOrigin === "string";
  if (!text) fail("V6_PARENT_OBSERVATION_SHAPE_INVALID: " + String(observation?.cardName || "unknown"));
}

function requireCaptureAssociation(observation, target, captureAssociations) {
  const capture = decodeNormalizedEvidenceCapture(observation.evidenceCapture);
  if (!isHash(observation.contentHash) || sha256(capture.text) !== observation.contentHash) {
    fail("V6_PARENT_CAPTURE_CONTENT_HASH_INVALID: " + observation.cardName);
  }
  if (observation.fetchStatus !== "OK" || !Number.isInteger(observation.httpStatus)
    || typeof observation.finalUrl !== "string" || typeof observation.finalHost !== "string"
    || !Array.isArray(observation.redirectHosts) || observation.redirectHosts.at(-1) !== observation.finalHost
    || observation.redirectCount !== observation.redirectHosts.length - 1) {
    fail("V6_PARENT_TRANSPORT_ASSOCIATION_INVALID: " + observation.cardName);
  }
  const final = new URL(observation.finalUrl);
  if (final.hostname !== observation.finalHost || !target.allowedHosts.includes(final.hostname)
    || observation.redirectHosts.some((host) => !target.allowedHosts.includes(host))) {
    fail("V6_PARENT_SOURCE_ASSOCIATION_INVALID: " + observation.cardName);
  }
  const association = {
    sourceUrl: observation.sourceUrl,
    finalUrl: observation.finalUrl,
    finalHost: observation.finalHost,
    contentHash: observation.contentHash,
    captureHash: observation.evidenceCapture.captureHash,
  };
  const known = captureAssociations.get(association.captureHash);
  if (known && stableHash(known) !== stableHash(association)) {
    fail("V6_PARENT_CAPTURE_REUSED_ACROSS_SOURCE_ASSOCIATIONS: " + observation.cardName);
  }
  captureAssociations.set(association.captureHash, association);
  return capture;
}

function targetSourceBindingMatches(observation, target) {
  return observation.sourceUrl === target.sourceUrl && observation.rowFactHash === target.rowFactHash
    && observation.sourcePolicyHash === target.sourcePolicyHash;
}

function requireRewardsCatalogRegistryEntry(maintenanceRegistry) {
  const entries = maintenanceRegistry?.surfaces;
  const entry = Array.isArray(entries) ? entries.find((candidate) => candidate?.surfaceId === "REWARDS_CATALOG") : null;
  if (!entry || entry.maintenanceClass !== "EXTERNAL_RECORD"
    || entry.maintenanceGate !== "surface-policy-receipt-and-required-field-validation"
    || entry.recordSelectorId !== "rewards-catalog-v1"
    || entry.sourcePolicy?.authority !== "official-issuer-product-or-program-terms"
    || entry.sourcePolicy?.minimumAuthoritativeSources !== 1
    || entry.sourcePolicy?.additionalSourceRule !== "only-when-one-source-does-not-cover-all-required-fields"
    || entry.sourcePolicy?.requiredFieldPolicy !== "surface-contract-lifecycle-schema") {
    fail("V6_PARENT_REGISTRY_BINDING_INVALID");
  }
}

export function loadPinnedParentInputs(root, { commit = PINNED_PARENT_COMMIT, pins = PINNED_INPUTS } = {}) {
  const catalog = readPinnedJson(root, pins.catalog, commit);
  const surfaceContract = readPinnedJson(root, pins.surfaceContract, commit);
  const maintenanceRegistry = readPinnedJson(root, pins.maintenanceRegistry, commit);
  return { catalog, surfaceContract, maintenanceRegistry };
}

export function validatePinnedParentSnapshot({ artifact, artifactBytes, catalog, surfaceContract, maintenanceRegistry, historicalTargets }) {
  if (!Buffer.isBuffer(artifactBytes) || sha256(artifactBytes) !== PINNED_PARENT_ARTIFACT_SHA256) {
    fail("V6_PARENT_ARTIFACT_BYTES_PIN_FAILED");
  }
  let parsedArtifact;
  try {
    parsedArtifact = JSON.parse(artifactBytes.toString("utf8"));
  } catch {
    fail("V6_PARENT_ARTIFACT_JSON_INVALID");
  }
  if (canonicalJson(artifact) !== canonicalJson(parsedArtifact)) fail("V6_PARENT_ARTIFACT_OBJECT_BYTES_MISMATCH");
  if (!artifact || artifact.schemaVersion !== 2 || artifact.algorithmVersion !== "rewards-semantic-evidence-v5"
    || !Array.isArray(artifact.observations) || !Array.isArray(artifact.catalogDebt)
    || artifact.observationsHash !== stableHash(artifact.observations)
    || artifact.catalogDebtHash !== stableHash(artifact.catalogDebt)) {
    fail("V6_PARENT_ARTIFACT_ENVELOPE_INVALID");
  }
  const targets = buildRewardsEvidenceTargets(catalog);
  const targetByName = new Map(targets.map((target) => [target.cardName, target]));
  const historicalByName = new Map(historicalTargets.map((target) => [target.cardName, target]));
  if (historicalByName.size !== targets.length || !artifact.observations.length) fail("V6_PARENT_ROSTER_INVALID");
  const baseline = validateRewardsEvidenceArtifact(artifact, catalog, {
    now: new Date(artifact.generatedAt), freshnessSlaDays: 1, enforcePromotedGate: false,
  });
  const expectedDrift = [];
  const captureAssociations = new Map();
  const observations = new Map();
  for (const observation of artifact.observations) {
    requireObservationShape(observation);
    if (observations.has(observation.cardName)) fail("V6_PARENT_OBSERVATION_DUPLICATE: " + observation.cardName);
    const target = targetByName.get(observation.cardName);
    const historical = historicalByName.get(observation.cardName);
    if (!target || !historical || historical.claimSetHash !== observation.claimSetHash) {
      fail("V6_PARENT_HISTORICAL_CLAIM_BINDING_INVALID: " + observation.cardName);
    }
    if (!targetSourceBindingMatches(observation, target)) fail("V6_PARENT_FACT_OR_SOURCE_BINDING_INVALID: " + observation.cardName);
    if (observation.evidenceCapture) requireCaptureAssociation(observation, target, captureAssociations);
    observations.set(observation.cardName, observation);
    if (target.claimSetHash !== observation.claimSetHash) expectedDrift.push(observation.cardName);
  }
  // The canonical validator now emits v6, so this historical v5 parent is reported as a
  // historical identity and every record differs by algorithm; the claim-set drift above
  // is still established record by record from the targets.
  const expectedErrorSet = new Set([
    "algorithmVersion rewards-semantic-evidence-v5 is a historical evaluator identity; current evidence requires rewards-semantic-evidence-v6",
    ...artifact.observations.map((observation) => "observation source, row, policy, algorithm, or claim roster drift: " + observation.cardName),
  ]);
  if (baseline.structuralErrors.length !== expectedErrorSet.size
    || baseline.structuralErrors.some((error) => !expectedErrorSet.has(error))) {
    fail("V6_PARENT_VALIDATOR_ERRORS_UNEXPECTED");
  }
  if (artifact.rewardsCatalogHash !== stableHash(catalog.REWARDS_CATALOG)
    || artifact.surfaceContractHash !== stableHash(surfaceContract.surfaces.find((surface) => surface.id === "REWARDS_CATALOG"))
    || artifact.sourceRegistryHash !== stableHash(targets.map((target) => ({ cardName: target.cardName, sourcePolicyHash: target.sourcePolicyHash })))) {
    fail("V6_PARENT_CONTRACT_BINDING_INVALID");
  }
  requireRewardsCatalogRegistryEntry(maintenanceRegistry);
  return { targets, targetByName, observations, expectedDrift, baselineStructuralErrors: baseline.structuralErrors };
}
