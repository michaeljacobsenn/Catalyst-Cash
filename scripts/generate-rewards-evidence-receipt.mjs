#!/usr/bin/env node

import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import {
  buildRewardsEvidenceTargets,
  stableHash,
  validateRewardsEvidenceArtifact,
} from "./catalog-rewards-evidence-audit.mjs";
import { REWARDS_EVIDENCE_ALGORITHM_VERSION } from "./catalog-rewards-evidence-security.mjs";
import { classifyRewardsEvidenceArtifact } from "./rewards-evidence-reconciliation-classification.mjs";
import { RESTRICTED_REWARD_CURRENCIES } from "../shared/restrictedRewardPrograms.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const CATALOG_RELATIVE_PATH = "public/data/catalog.json";
const CONTRACT_RELATIVE_PATH = "catalog/surface-contract.json";
const ARTIFACT_RELATIVE_PATH = "catalog/evidence/rewards-evidence-observations.json";
const RECEIPT_RELATIVE_PATH = "src/modules/rewardsEvidenceReceipt.js";
const RECEIPT_SCHEMA_VERSION = 2;
const MAX_FUTURE_SKEW_MS = 5 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

function isPlainObject(value) {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function isSha256(value) {
  return /^[a-f0-9]{64}$/.test(String(value || ""));
}

function sortForStableOutput(value) {
  if (Array.isArray(value)) return value.map(sortForStableOutput);
  if (isPlainObject(value)) {
    return Object.fromEntries(
      Object.entries(value)
        .sort(([left], [right]) => left.localeCompare(right))
        .map(([key, nested]) => [key, sortForStableOutput(nested)]),
    );
  }
  return value;
}

function readRegularJson(filePath, label) {
  const stat = fs.lstatSync(filePath);
  if (!stat.isFile() || stat.isSymbolicLink()) {
    throw new Error(`${label} must be a regular non-symlink file`);
  }
  return JSON.parse(fs.readFileSync(filePath, "utf8"));
}

export function rewardsSurfaceFromContract(contract) {
  const surface = contract?.surfaces?.find((candidate) => candidate?.id === "REWARDS_CATALOG");
  if (!surface) throw new Error("surface contract must include REWARDS_CATALOG");
  const freshnessSlaDays = Number(surface?.freshness?.tightDays);
  if (freshnessSlaDays !== 1) {
    throw new Error("REWARDS_CATALOG must retain its one-day tight freshness SLA");
  }
  return surface;
}

export function resolveRewardsReceiptRow(rewardsCatalog, cardName, visited = new Set()) {
  if (visited.has(cardName)) throw new Error(`REWARDS_CATALOG variant cycle at ${cardName}`);
  const row = rewardsCatalog?.[cardName];
  if (!isPlainObject(row)) return null;
  const nextVisited = new Set(visited);
  nextVisited.add(cardName);
  if (!row.variantOf) return { row: { ...row }, inheritanceChain: [cardName] };
  const parentName = String(row.variantOf);
  const parent = resolveRewardsReceiptRow(rewardsCatalog, parentName, nextVisited);
  return parent
    ? { row: { ...parent.row, ...row }, inheritanceChain: [...parent.inheritanceChain, cardName] }
    : { row: { ...row }, inheritanceChain: [cardName] };
}

function assertArtifactEnvelope(artifact, catalog, surface, targets) {
  if (!isPlainObject(artifact) || artifact.schemaVersion !== 2) {
    throw new Error("rewards evidence artifact must use schemaVersion 2");
  }
  if (artifact.algorithmVersion !== REWARDS_EVIDENCE_ALGORITHM_VERSION) {
    throw new Error("rewards evidence artifact algorithmVersion is stale");
  }
  if (artifact.surfaceContractHash !== stableHash(surface)) {
    throw new Error("rewards evidence artifact surfaceContractHash is stale");
  }
  if (artifact.rewardsCatalogHash !== stableHash(catalog.REWARDS_CATALOG)) {
    throw new Error("rewards evidence artifact rewardsCatalogHash is stale");
  }
  if (artifact.sourceRegistryHash !== stableHash(targets.map((target) => ({
    cardName: target.cardName,
    sourcePolicyHash: target.sourcePolicyHash,
  })))) {
    throw new Error("rewards evidence artifact sourceRegistryHash is stale");
  }
  if (artifact.policy?.freshnessSlaDays !== 1) {
    throw new Error("rewards evidence artifact must be governed by a one-day freshness SLA");
  }
  if (!Array.isArray(artifact.observations)
    || artifact.observationsHash !== stableHash(artifact.observations)) {
    throw new Error("rewards evidence artifact observationsHash is invalid");
  }
  if (!Array.isArray(artifact.catalogDebt)
    || artifact.catalogDebtHash !== stableHash(artifact.catalogDebt)) {
    throw new Error("rewards evidence artifact catalogDebtHash is invalid");
  }
  if (!Number.isFinite(new Date(artifact.generatedAt).getTime())) {
    throw new Error("rewards evidence artifact generatedAt is invalid");
  }
}

/**
 * A card that earns a merchant-restricted program (an evidence-bound fact naming its exact
 * catalog keys) must carry that program as its currency before any receipt certifies it:
 * a receipt row is never allowed to certify such a card as cash. Variants inherit the
 * program from any card in their inheritance chain. Returns the program when the row
 * contradicts it, else null.
 */
export function restrictedProgramCurrencyMismatch(resolvedRow, inheritanceChain) {
  const program = Object.entries(RESTRICTED_REWARD_CURRENCIES)
    .find(([, { cardKeys }]) => (inheritanceChain || []).some((key) => cardKeys.includes(key)))?.[0] || null;
  return program && resolvedRow?.currency !== program ? program : null;
}

function buildObservationMap(observations) {
  const byName = new Map();
  for (const observation of observations) {
    const cardName = String(observation?.cardName || "");
    if (!cardName) throw new Error("rewards evidence observation cardName is required");
    if (byName.has(cardName)) throw new Error(`duplicate rewards evidence observation: ${cardName}`);
    byName.set(cardName, observation);
  }
  return byName;
}

function assertSelectedObservation(target, observation) {
  if (target.cohort !== "PROMOTED_VERIFIED" || observation.cohort !== "PROMOTED_VERIFIED") {
    throw new Error(`receipt row is not promoted: ${target.cardName}`);
  }
  if (observation.fetchStatus !== "OK" || observation.semanticStatus !== "VERIFIED") {
    throw new Error(`receipt row is not verified: ${target.cardName}`);
  }
  if (observation.algorithmVersion !== REWARDS_EVIDENCE_ALGORITHM_VERSION) {
    throw new Error(`receipt row algorithmVersion is stale: ${target.cardName}`);
  }
  if (observation.sourceUrl !== target.sourceUrl
    || observation.rowFactHash !== target.rowFactHash
    || observation.claimSetHash !== target.claimSetHash
    || observation.sourcePolicyHash !== target.sourcePolicyHash) {
    throw new Error(`receipt row fact, claim, or source binding drifted: ${target.cardName}`);
  }
  for (const [label, value] of Object.entries({
    rowFactHash: observation.rowFactHash,
    claimSetHash: observation.claimSetHash,
    sourcePolicyHash: observation.sourcePolicyHash,
    contentHash: observation.contentHash,
    captureHash: observation.evidenceCapture?.captureHash,
  })) {
    if (!isSha256(value)) throw new Error(`receipt row has invalid ${label}: ${target.cardName}`);
  }
  if (observation.identityProof?.status !== "PROVED") {
    throw new Error(`receipt row lacks product identity proof: ${target.cardName}`);
  }
  const expectedClaimIds = target.claims.map((claim) => claim.id).sort();
  const provedClaimIds = (Array.isArray(observation.claimResults) ? observation.claimResults : [])
    .filter((result) => result?.status === "PROVED")
    .map((result) => String(result.claimId))
    .sort();
  if (new Set(provedClaimIds).size !== provedClaimIds.length
    || JSON.stringify(provedClaimIds) !== JSON.stringify(expectedClaimIds)) {
    throw new Error(`receipt row does not prove the exact modeled claim roster: ${target.cardName}`);
  }
  return provedClaimIds;
}

export function buildRewardsEvidenceReceipt({
  artifact,
  catalog,
  surface,
  now = new Date(),
  verifiedPromotedCardNames = null,
  // S3h (C-2): where the artifact's earlier generations are read from (default: this repository's store).
  historyStorePaths = undefined,
}) {
  if (!isPlainObject(catalog?.REWARDS_CATALOG)) {
    throw new Error("catalog must include REWARDS_CATALOG");
  }
  if (!(now instanceof Date) || !Number.isFinite(now.getTime())) {
    throw new Error("receipt generation requires a valid current time");
  }
  const freshnessSlaDays = Number(surface?.freshness?.tightDays);
  if (freshnessSlaDays !== 1) {
    throw new Error("receipt generation requires the one-day REWARDS_CATALOG SLA");
  }
  const targets = buildRewardsEvidenceTargets(catalog);
  if (classifyRewardsEvidenceArtifact(artifact).kind === "RECONCILED") {
    const validation = validateRewardsEvidenceArtifact(artifact, catalog, {
      now, freshnessSlaDays, enforcePromotedGate: false,
      ...(historyStorePaths ? { historyStorePaths } : {}),
    });
    if (validation.structuralErrors.length > 0) {
      throw new Error(`receipt generation requires a structurally valid artifact: ${validation.structuralErrors.join("; ")}`);
    }
  }
  assertArtifactEnvelope(artifact, catalog, surface, targets);
  const targetByName = new Map(targets.map((target) => [target.cardName, target]));
  const observationByName = buildObservationMap(artifact.observations);
  if (!Array.isArray(verifiedPromotedCardNames)) {
    throw new Error("receipt generation requires independently validated promoted card names");
  }
  const selectedNames = new Set(verifiedPromotedCardNames);
  const rows = {};
  for (const cardName of [...selectedNames].sort((left, right) => left.localeCompare(right))) {
    const target = targetByName.get(cardName);
    const observation = observationByName.get(cardName);
    if (!target || !observation) throw new Error(`verified receipt selection is missing ${cardName}`);
    const observedAt = new Date(observation.observedAt);
    if (!Number.isFinite(observedAt.getTime())) {
      throw new Error(`receipt row observedAt is invalid: ${cardName}`);
    }
    const ageMs = now.getTime() - observedAt.getTime();
    if (ageMs > freshnessSlaDays * DAY_MS || ageMs < -MAX_FUTURE_SKEW_MS) continue;
    const provedClaimIds = assertSelectedObservation(target, observation);
    const resolved = resolveRewardsReceiptRow(catalog.REWARDS_CATALOG, cardName);
    if (!resolved
      || JSON.stringify(resolved.inheritanceChain) !== JSON.stringify(target.inheritanceChain)
      || stableHash({
        cardName,
        inheritanceChain: resolved.inheritanceChain,
        resolvedRow: resolved.row,
      }) !== target.rowFactHash) {
      throw new Error(`receipt row resolution drifted: ${cardName}`);
    }
    const restrictedProgram = restrictedProgramCurrencyMismatch(resolved.row, resolved.inheritanceChain);
    if (restrictedProgram) {
      throw new Error(`receipt row would certify a ${restrictedProgram} card as ${resolved.row.currency}: ${cardName}`);
    }
    const nontrivialInheritance = resolved.inheritanceChain.length > 1
      || resolved.inheritanceChain[0] !== cardName;
    rows[cardName] = {
      claimSetHash: observation.claimSetHash,
      contentHash: observation.contentHash,
      evidenceCaptureHash: observation.evidenceCapture.captureHash,
      ...(nontrivialInheritance ? { inheritanceChain: resolved.inheritanceChain } : {}),
      observedAt: observation.observedAt,
      provedClaimIds,
      resolvedRow: resolved.row,
      rowFactHash: observation.rowFactHash,
      sourcePolicyHash: observation.sourcePolicyHash,
    };
  }
  return sortForStableOutput({
    schemaVersion: RECEIPT_SCHEMA_VERSION,
    algorithmVersion: artifact.algorithmVersion,
    generatedAt: now.toISOString(),
    freshnessSlaDays,
    surfaceContractHash: artifact.surfaceContractHash,
    rows,
  });
}

export function renderRewardsEvidenceReceipt(receipt) {
  return `/**
 * Generated from catalog/evidence/rewards-evidence-observations.json.
 * Do not edit by hand; run npm run catalog:rewards-evidence:receipt.
 * Normalized captures and proof excerpts are intentionally excluded.
 */

export const REWARDS_EVIDENCE_RECEIPT_SCHEMA_VERSION = ${RECEIPT_SCHEMA_VERSION};

export const REWARDS_EVIDENCE_RECEIPT = Object.freeze(${JSON.stringify(receipt)});
`;
}

export function writeRewardsEvidenceReceiptAtomically(filePath, content) {
  const target = path.resolve(filePath);
  const parent = path.dirname(target);
  const parentStat = fs.lstatSync(parent);
  if (!parentStat.isDirectory() || parentStat.isSymbolicLink()) {
    throw new Error("Rewards evidence receipt parent must be a regular directory");
  }
  let mode = 0o644;
  if (fs.existsSync(target)) {
    const targetStat = fs.lstatSync(target);
    if (!targetStat.isFile() || targetStat.isSymbolicLink()) {
      throw new Error("Rewards evidence receipt target must be a regular non-symlink file");
    }
    mode = targetStat.mode & 0o777;
  }
  const temporaryPath = path.join(
    parent,
    `.${path.basename(target)}.${process.pid}.${crypto.randomUUID()}.tmp`,
  );
  let descriptor = null;
  try {
    descriptor = fs.openSync(temporaryPath, "wx", mode);
    fs.writeFileSync(descriptor, content, "utf8");
    fs.fsyncSync(descriptor);
    fs.closeSync(descriptor);
    descriptor = null;
    fs.renameSync(temporaryPath, target);
    const directoryDescriptor = fs.openSync(parent, "r");
    try {
      fs.fsyncSync(directoryDescriptor);
    } finally {
      fs.closeSync(directoryDescriptor);
    }
  } catch (error) {
    if (descriptor !== null) fs.closeSync(descriptor);
    if (fs.existsSync(temporaryPath)) fs.unlinkSync(temporaryPath);
    throw error;
  }
}

export function loadRewardsEvidenceReceiptInputs(root = ROOT) {
  return {
    artifact: readRegularJson(path.join(root, ARTIFACT_RELATIVE_PATH), "Rewards evidence artifact"),
    catalog: readRegularJson(path.join(root, CATALOG_RELATIVE_PATH), "Published catalog"),
    contract: readRegularJson(path.join(root, CONTRACT_RELATIVE_PATH), "Surface contract"),
  };
}

export function buildCurrentRewardsEvidenceReceipt({ root = ROOT, now = new Date() } = {}) {
  if (path.resolve(root) !== ROOT) {
    throw new Error("Current receipt validation must run against the isolated repository root");
  }
  const { artifact, catalog, contract } = loadRewardsEvidenceReceiptInputs(root);
  const surface = rewardsSurfaceFromContract(contract);
  const validation = validateRewardsEvidenceArtifact(artifact, catalog, {
    now,
    freshnessSlaDays: surface.freshness.tightDays,
    enforcePromotedGate: false,
  });
  if (validation.structuralErrors.length > 0) {
    throw new Error(`Rewards evidence artifact is structurally invalid: ${validation.structuralErrors.join("; ")}`);
  }
  const debtNames = new Set(validation.promotedDebt.map((entry) => entry.cardName));
  const verifiedPromotedCardNames = buildRewardsEvidenceTargets(catalog)
    .filter((target) => target.cohort === "PROMOTED_VERIFIED" && !debtNames.has(target.cardName))
    .map((target) => target.cardName);
  if (verifiedPromotedCardNames.length !== validation.verifiedPromotedCount) {
    throw new Error("Rewards evidence validator and receipt selection counts diverged");
  }
  return buildRewardsEvidenceReceipt({
    artifact,
    catalog,
    surface,
    now,
    verifiedPromotedCardNames,
  });
}

export function runRewardsEvidenceReceipt({
  root = ROOT,
  checkOnly = false,
  printOnly = false,
  now = new Date(),
} = {}) {
  if (checkOnly && printOnly) throw new Error("--check and --print are mutually exclusive");
  const receipt = buildCurrentRewardsEvidenceReceipt({ root, now });
  const content = renderRewardsEvidenceReceipt(receipt);
  const outputPath = path.join(root, RECEIPT_RELATIVE_PATH);
  if (printOnly) return { content, outputPath, receipt, changed: null };
  const current = fs.existsSync(outputPath) ? fs.readFileSync(outputPath, "utf8") : null;
  let changed = current === null;
  if (current !== null) {
    try {
      const match = current.match(
        /export const REWARDS_EVIDENCE_RECEIPT = Object\.freeze\((\{[\s\S]*\})\);\s*$/,
      );
      if (!match) throw new Error("current receipt export is not parseable");
      const currentReceipt = JSON.parse(match[1]);
      const currentGeneratedAt = new Date(currentReceipt.generatedAt);
      if (!Number.isFinite(currentGeneratedAt.getTime())
        || currentGeneratedAt.getTime() > now.getTime() + MAX_FUTURE_SKEW_MS) {
        throw new Error("current receipt generatedAt is invalid");
      }
      const historicalReceipt = buildCurrentRewardsEvidenceReceipt({
        root,
        now: currentGeneratedAt,
      });
      const candidateAtCurrentTimestamp = sortForStableOutput({
        ...receipt,
        generatedAt: currentReceipt.generatedAt,
      });
      changed = current !== renderRewardsEvidenceReceipt(historicalReceipt)
        || current !== renderRewardsEvidenceReceipt(candidateAtCurrentTimestamp);
    } catch {
      changed = true;
    }
  }
  if (checkOnly && changed) {
    throw new Error("Rewards evidence receipt is stale; run npm run catalog:rewards-evidence:receipt");
  }
  if (!checkOnly && changed) writeRewardsEvidenceReceiptAtomically(outputPath, content);
  return { content, outputPath, receipt, changed };
}

function isMainModule() {
  return Boolean(process.argv[1]) && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
}

if (isMainModule()) {
  try {
    const args = process.argv.slice(2);
    const unknown = args.filter((argument) => argument !== "--check" && argument !== "--print");
    if (unknown.length > 0) throw new Error(`Unknown argument: ${unknown[0]}`);
    const result = runRewardsEvidenceReceipt({
      checkOnly: args.includes("--check"),
      printOnly: args.includes("--print"),
    });
    if (args.includes("--print")) {
      process.stdout.write(result.content);
    } else {
      console.log(
        `${args.includes("--check") ? "Validated" : "Generated"} rewards evidence receipt with `
        + `${Object.keys(result.receipt.rows).length} current verified promoted rows`,
      );
    }
  } catch (error) {
    console.error(error?.stack || error);
    process.exitCode = 1;
  }
}
