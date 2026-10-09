#!/usr/bin/env node
// Successor ledger: a read-only, lossless account of a byte-identified rewards-evidence
// artifact under the evaluator-identity policy. Every parent observation keeps its index
// and hash; each is interpreted only by the identity it names, over the catalog it is
// claimed to have been produced against, and compared (never relabelled) with the current
// identity over the current catalog. It writes nothing canonical and grants no authority.
import crypto from "node:crypto";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import {
  buildRewardsEvidenceTargets,
  canonicalJson,
  evaluateNormalizedRewardsCapture,
  stableHash,
} from "./catalog-rewards-evidence-audit.mjs";
import {
  decodeNormalizedEvidenceCapture,
  REWARDS_EVIDENCE_ALGORITHM_VERSION,
  REWARDS_EVIDENCE_V5_ALGORITHM_VERSION,
} from "./catalog-rewards-evidence-security.mjs";
import { readEvaluatorIdentityRegistry } from "./rewards-evidence-evaluator-identity.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const SANDBOX_EXEC = "/usr/bin/sandbox-exec";
const NO_NETWORK_SANDBOX_PROFILE = "(version 1) (allow default) (deny network*)";

// One primary class per entry, highest first. Flags keep what the class does not say.
export const LEDGER_CLASS_PRECEDENCE = Object.freeze([
  "MALFORMED",
  "DUPLICATE",
  "UNSUPPORTED_EVALUATOR_IDENTITY",
  "MISLABELLED_IDENTITY",
  "TARGET_REMOVED",
  "PRODUCTION_CATALOG_UNAVAILABLE",
  "SOURCE_CHANGED",
  "FACT_CHANGED",
  "NO_CAPTURE",
  "HISTORICAL_DISCREPANCY",
  "UNCHANGED_FACTS_PARSER_BINDING_CHANGED",
  "UNCHANGED",
]);

const HASH = /^[a-f0-9]{64}$/;

function sha256(value) {
  return crypto.createHash("sha256").update(value).digest("hex");
}

function fail(code) {
  const error = new Error(code);
  error.code = code;
  throw error;
}

function isPlainObject(value) {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

export function rewardsRecordId(cardName) {
  return "rewards-card:" + cardName.normalize("NFKD").replace(/[̀-ͯ]/g, "")
    .replace(/&/g, " and ").replace(/\+/g, " plus ").toLowerCase()
    .replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
}

function provedClaimIds(evaluation) {
  return (Array.isArray(evaluation?.claimResults) ? evaluation.claimResults : [])
    .filter((claim) => claim?.status === "PROVED").map((claim) => String(claim.claimId)).sort();
}

// The recorded evaluation, exactly as the audit replays it for verified evidence.
function evaluationProjection(evaluation) {
  return evaluation ? {
    semanticStatus: evaluation.semanticStatus ?? null,
    semanticReason: evaluation.semanticReason ?? null,
    contentHash: evaluation.contentHash ?? null,
    identityProof: evaluation.identityProof ?? null,
    claimResults: evaluation.claimResults ?? null,
  } : null;
}

function malformedReasons(observation) {
  if (!isPlainObject(observation)) return ["OBSERVATION_NOT_AN_OBJECT"];
  const reasons = [];
  if (typeof observation.cardName !== "string" || observation.cardName.length === 0) reasons.push("CARD_NAME_INVALID");
  if (typeof observation.algorithmVersion !== "string" || observation.algorithmVersion.length === 0) reasons.push("EVALUATOR_IDENTITY_MISSING");
  for (const key of ["rowFactHash", "sourcePolicyHash", "claimSetHash"]) {
    if (!HASH.test(String(observation[key] || ""))) reasons.push(key.toUpperCase() + "_INVALID");
  }
  if (typeof observation.sourceUrl !== "string" || observation.sourceUrl.length === 0) reasons.push("SOURCE_URL_INVALID");
  if (observation.evidenceCapture != null) {
    try {
      const capture = decodeNormalizedEvidenceCapture(observation.evidenceCapture);
      if (observation.contentHash != null && sha256(capture.text) !== observation.contentHash) reasons.push("CAPTURE_CONTENT_HASH_MISMATCH");
    } catch {
      reasons.push("CAPTURE_UNDECODABLE");
    }
  }
  return reasons;
}

/** Everything an entry states about the parent record itself, derived from the parent bytes alone. */
function parentDerivedFields(observation, index, firstIndexByName) {
  const plain = isPlainObject(observation);
  const cardName = plain && typeof observation.cardName === "string" && observation.cardName ? observation.cardName : null;
  const duplicateOfIndex = cardName !== null && firstIndexByName.has(cardName) ? firstIndexByName.get(cardName) : null;
  if (cardName !== null && duplicateOfIndex === null) firstIndexByName.set(cardName, index);
  return {
    index,
    observationHash: stableHash(observation),
    cardName,
    recordId: cardName ? rewardsRecordId(cardName) : null,
    malformedReasons: malformedReasons(observation),
    duplicateOfIndex,
    recordedIdentity: plain && typeof observation.algorithmVersion === "string" ? observation.algorithmVersion : null,
    recorded: plain ? { rowFactHash: observation.rowFactHash ?? null, sourceUrl: observation.sourceUrl ?? null,
      sourcePolicyHash: observation.sourcePolicyHash ?? null } : { rowFactHash: null, sourceUrl: null, sourcePolicyHash: null },
    recordedClaimSetHash: plain ? observation.claimSetHash ?? null : null,
    captureHash: plain ? observation.evidenceCapture?.captureHash ?? null : null,
    contentHash: plain ? observation.contentHash ?? null : null,
    observedAt: plain ? observation.observedAt ?? null : null,
    recordedStatus: plain ? observation.semanticStatus ?? null : null,
    recordedProvedClaimIds: provedClaimIds(observation),
  };
}

function entryParentFields(entry) {
  const a = entry.association || {};
  return { index: entry.index, observationHash: entry.observationHash, cardName: entry.cardName, recordId: entry.recordId,
    malformedReasons: entry.malformedReasons, duplicateOfIndex: entry.duplicateOfIndex, recordedIdentity: a.recordedIdentity,
    recorded: a.recorded, recordedClaimSetHash: a.claimSetHash?.recorded, captureHash: a.captureHash, contentHash: a.contentHash,
    observedAt: a.observedAt, recordedStatus: a.recordedStatus, recordedProvedClaimIds: a.recordedProvedClaimIds };
}

/**
 * The primary class is a pure function of the entry's recorded association, so an
 * independent verifier can recompute it from the ledger alone.
 */
export function classifyLedgerEntry(entry) {
  const a = entry.association;
  if (entry.malformedReasons.length) return "MALFORMED";
  if (entry.duplicateOfIndex !== null) return "DUPLICATE";
  if (!entry.identityRegistered) return "UNSUPPORTED_EVALUATOR_IDENTITY";
  if (a.claimSetHash.reproducesUnderOwnIdentity === false && a.claimSetHash.reproducesUnderOtherIdentity === true) return "MISLABELLED_IDENTITY";
  if (a.current === null) return "TARGET_REMOVED";
  if (!a.production || a.production.rowFactHash !== a.recorded.rowFactHash || a.production.sourceUrl !== a.recorded.sourceUrl
    || a.production.sourcePolicyHash !== a.recorded.sourcePolicyHash || a.claimSetHash.reproducesUnderOwnIdentity !== true) {
    return "PRODUCTION_CATALOG_UNAVAILABLE";
  }
  if (a.current.sourceUrl !== a.recorded.sourceUrl || a.current.sourcePolicyHash !== a.recorded.sourcePolicyHash) return "SOURCE_CHANGED";
  if (a.current.rowFactHash !== a.recorded.rowFactHash) return "FACT_CHANGED";
  if (!a.captureHash) return "NO_CAPTURE";
  if (a.ownIdentityReplay?.equalsRecorded !== true) return "HISTORICAL_DISCREPANCY";
  if (a.recordedIdentity !== a.currentIdentity || a.claimSetHash.recorded !== a.current.claimSetHash) return "UNCHANGED_FACTS_PARSER_BINDING_CHANGED";
  return "UNCHANGED";
}

function entryFlags(entry) {
  const a = entry.association;
  return {
    historicalDiscrepancy: a.ownIdentityReplay ? a.ownIdentityReplay.equalsRecorded === false : false,
    claimSetDrift: a.current ? a.claimSetHash.recorded !== a.current.claimSetHash : false,
    identityDiffers: a.recordedIdentity !== a.currentIdentity,
    noCapture: !a.captureHash,
    factChanged: a.current ? a.current.rowFactHash !== a.recorded.rowFactHash : false,
    sourceChanged: a.current ? a.current.sourceUrl !== a.recorded.sourceUrl || a.current.sourcePolicyHash !== a.recorded.sourcePolicyHash : false,
  };
}

function targetBinding(target) {
  return target ? { claimSetHash: target.claimSetHash, rowFactHash: target.rowFactHash, sourceUrl: target.sourceUrl, sourcePolicyHash: target.sourcePolicyHash } : null;
}

/**
 * Build the ledger. `historicalInterpretation` is the pinned v5 interpreter's index-keyed
 * output over (parent bytes, production catalog bytes); the in-tree identity is evaluated
 * here. Inputs are byte-identified; a parent that does not parse is refused whole.
 */
export function buildRewardsEvidenceSuccessorLedger({
  parentArtifactBytes, parentArtifactSha256, productionCatalogBytes, currentCatalogBytes,
  historicalInterpretation, registry,
}) {
  if (!Buffer.isBuffer(parentArtifactBytes) || sha256(parentArtifactBytes) !== parentArtifactSha256) fail("LEDGER_PARENT_BYTES_UNIDENTIFIED");
  let parent;
  try { parent = JSON.parse(parentArtifactBytes.toString("utf8")); } catch { fail("LEDGER_PARENT_UNPARSEABLE"); }
  if (!isPlainObject(parent) || !Array.isArray(parent.observations)) fail("LEDGER_PARENT_UNPARSEABLE");
  const productionCatalog = JSON.parse(productionCatalogBytes.toString("utf8"));
  const currentCatalog = JSON.parse(currentCatalogBytes.toString("utf8"));
  const identities = new Map((registry?.identities || []).map((entry) => [entry.algorithmVersion, entry]));
  const v5Registered = identities.has(REWARDS_EVIDENCE_V5_ALGORITHM_VERSION);
  if (!identities.has(REWARDS_EVIDENCE_ALGORITHM_VERSION)) fail("LEDGER_CURRENT_IDENTITY_UNREGISTERED");
  const historicalEntries = historicalInterpretation?.entries;
  if (!Array.isArray(historicalEntries) || historicalEntries.length !== parent.observations.length
    || historicalEntries.some((entry, index) => entry?.index !== index)
    || historicalInterpretation.parentProfile?.inputDigests?.artifactSha256 !== parentArtifactSha256
    || historicalInterpretation.parentProfile?.inputDigests?.catalogSha256 !== sha256(productionCatalogBytes)) {
    fail("LEDGER_HISTORICAL_INTERPRETATION_UNBOUND");
  }
  const productionV6 = new Map(buildRewardsEvidenceTargets(productionCatalog).map((target) => [target.cardName, target]));
  const currentV6 = new Map(buildRewardsEvidenceTargets(currentCatalog).map((target) => [target.cardName, target]));
  const firstIndexByName = new Map();
  const entries = parent.observations.map((observation, index) => {
    const derived = parentDerivedFields(observation, index, firstIndexByName);
    const { cardName, duplicateOfIndex, recordedIdentity } = derived;
    const reasons = derived.malformedReasons;
    const identityRegistered = recordedIdentity !== null && identities.has(recordedIdentity);
    const historical = historicalEntries[index];
    const own = recordedIdentity === REWARDS_EVIDENCE_V5_ALGORITHM_VERSION ? historical.target
      : recordedIdentity === REWARDS_EVIDENCE_ALGORITHM_VERSION ? targetBinding(productionV6.get(cardName)) : null;
    const other = recordedIdentity === REWARDS_EVIDENCE_V5_ALGORITHM_VERSION ? targetBinding(productionV6.get(cardName))
      : recordedIdentity === REWARDS_EVIDENCE_ALGORITHM_VERSION && v5Registered ? historical.target : null;
    let ownIdentityReplay = null;
    let successorEvaluation = null;
    let capture = null;
    if (reasons.length === 0 && observation.evidenceCapture != null) capture = decodeNormalizedEvidenceCapture(observation.evidenceCapture);
    if (capture && own && identityRegistered) {
      const replay = recordedIdentity === REWARDS_EVIDENCE_V5_ALGORITHM_VERSION ? historical.evaluation
        : evaluateNormalizedRewardsCapture(cardName, productionV6.get(cardName).claims, capture,
          { productMarkerCatalog: productionCatalog.REWARDS_CATALOG });
      ownIdentityReplay = replay ? {
        interpreter: recordedIdentity === REWARDS_EVIDENCE_V5_ALGORITHM_VERSION ? "PINNED:" + historicalInterpretation.parentProfile.commit : "IN_TREE",
        semanticStatus: replay.semanticStatus, provedClaimIds: provedClaimIds(replay),
        equalsRecorded: canonicalJson(evaluationProjection(replay)) === canonicalJson(evaluationProjection(observation)),
      } : { interpreter: "PINNED:" + historicalInterpretation.parentProfile.commit, semanticStatus: null, provedClaimIds: [],
        equalsRecorded: false, error: historical.error };
    }
    const current = cardName ? currentV6.get(cardName) : null;
    if (capture && current) {
      const evaluation = evaluateNormalizedRewardsCapture(cardName, current.claims, capture,
        { productMarkerCatalog: currentCatalog.REWARDS_CATALOG });
      successorEvaluation = { algorithmVersion: REWARDS_EVIDENCE_ALGORITHM_VERSION, claimSetHash: current.claimSetHash,
        semanticStatus: evaluation.semanticStatus, semanticReason: evaluation.semanticReason ?? null,
        provedClaimIds: provedClaimIds(evaluation), evaluationHash: stableHash(evaluation) };
    }
    const entry = {
      index,
      observationHash: derived.observationHash,
      cardName,
      recordId: derived.recordId,
      malformedReasons: reasons,
      duplicateOfIndex,
      identityRegistered,
      association: {
        recordedIdentity,
        currentIdentity: REWARDS_EVIDENCE_ALGORITHM_VERSION,
        recorded: derived.recorded,
        production: own ? { rowFactHash: own.rowFactHash, sourceUrl: own.sourceUrl, sourcePolicyHash: own.sourcePolicyHash } : null,
        current: current ? targetBinding(current) : null,
        claimSetHash: {
          recorded: derived.recordedClaimSetHash,
          ownIdentity: own?.claimSetHash ?? null,
          currentIdentity: current?.claimSetHash ?? null,
          reproducesUnderOwnIdentity: own ? own.claimSetHash === observation.claimSetHash : null,
          reproducesUnderOtherIdentity: other ? other.claimSetHash === observation.claimSetHash : null,
        },
        captureHash: derived.captureHash,
        contentHash: derived.contentHash,
        observedAt: derived.observedAt,
        recordedStatus: derived.recordedStatus,
        recordedProvedClaimIds: derived.recordedProvedClaimIds,
        ownIdentityReplay,
        successorEvaluation,
      },
    };
    entry.class = classifyLedgerEntry(entry);
    entry.flags = entryFlags(entry);
    return entry;
  });
  const byClass = Object.fromEntries(LEDGER_CLASS_PRECEDENCE.map((name) => [name, entries.filter((entry) => entry.class === name).length]));
  const flagCounts = Object.fromEntries(Object.keys(entries[0]?.flags || {}).map((flag) => [flag, entries.filter((entry) => entry.flags[flag]).length]));
  const body = {
    schemaVersion: 1,
    type: "rewards-evidence-successor-ledger",
    operationalAuthorization: false,
    parent: { artifactSha256: parentArtifactSha256, algorithmVersion: parent.algorithmVersion ?? null, generatedAt: parent.generatedAt ?? null,
      observationsHash: parent.observationsHash ?? null, rewardsCatalogHash: parent.rewardsCatalogHash ?? null },
    productionCatalog: { sha256: sha256(productionCatalogBytes), rewardsCatalogHash: stableHash(productionCatalog.REWARDS_CATALOG),
      matchesParentEnvelope: stableHash(productionCatalog.REWARDS_CATALOG) === parent.rewardsCatalogHash },
    currentCatalog: { sha256: sha256(currentCatalogBytes), rewardsCatalogHash: stableHash(currentCatalog.REWARDS_CATALOG) },
    identities: Object.fromEntries([...identities].map(([name, entry]) => [name, { digest: entry.conformance.digest, interpreter: entry.interpreter }])),
    currentIdentity: REWARDS_EVIDENCE_ALGORITHM_VERSION,
    historicalInterpreter: historicalInterpretation.parentProfile.commit,
    historicalInterpretationHash: stableHash(historicalInterpretation),
    entries,
    accounting: { parentObservationCount: parent.observations.length, entryCount: entries.length, byClass, flagCounts },
  };
  return { ...body, ledgerHash: stableHash(body) };
}

/** How each receipt row reads under the identity the receipt names. */
export function associateReceiptWithLedger(receipt, ledger) {
  const byName = new Map(ledger.entries.filter((entry) => entry.cardName && entry.duplicateOfIndex === null).map((entry) => [entry.cardName, entry]));
  return Object.entries(receipt?.rows || {}).sort(([left], [right]) => left.localeCompare(right)).map(([cardName, row]) => {
    const entry = byName.get(cardName);
    const a = entry?.association;
    const checks = entry ? {
      identity: a.recordedIdentity === receipt.algorithmVersion,
      claimSetHash: a.claimSetHash.recorded === row.claimSetHash,
      contentHash: a.contentHash === row.contentHash,
      evidenceCaptureHash: a.captureHash === row.evidenceCaptureHash,
      rowFactHash: a.recorded.rowFactHash === row.rowFactHash,
      observedAt: a.observedAt === row.observedAt,
      provedClaimIdsUnderOwnIdentity: canonicalJson(a.ownIdentityReplay?.provedClaimIds || null) === canonicalJson([...row.provedClaimIds].sort()),
      replayEqualsRecorded: a.ownIdentityReplay?.equalsRecorded === true,
    } : null;
    return { cardName, receiptAlgorithmVersion: receipt.algorithmVersion, observationIndex: entry?.index ?? null,
      interpretedBy: a?.ownIdentityReplay?.interpreter ?? null, checks,
      status: checks && Object.values(checks).every(Boolean) ? "INTERPRETED_EQUAL" : entry ? "INTERPRETATION_DIFFERS" : "NO_OBSERVATION" };
  });
}

/**
 * Falsifiable losslessness: indices are exactly 0..n-1 in parent order, each entry's hash
 * re-derives from the byte-identified parent, each class recomputes from its association,
 * the accounting sums, and the ledger hash binds the body.
 */
export function verifyRewardsEvidenceSuccessorLedger(ledger, parentArtifactBytes, rebuildInputs = null) {
  const errors = [];
  if (sha256(parentArtifactBytes) !== ledger?.parent?.artifactSha256) return ["LEDGER_PARENT_BYTES_MISMATCH"];
  const parent = JSON.parse(parentArtifactBytes.toString("utf8"));
  const { ledgerHash, ...body } = ledger;
  if (stableHash(body) !== ledgerHash) errors.push("LEDGER_HASH_MISMATCH");
  if (!Array.isArray(ledger.entries) || ledger.entries.length !== parent.observations.length) errors.push("LEDGER_ENTRY_COUNT_MISMATCH");
  const firstIndexByName = new Map();
  const registered = new Set(Object.keys(ledger.identities || {}));
  (ledger.entries || []).forEach((entry, position) => {
    if (entry.index !== position) errors.push("LEDGER_INDEX_ORDER_INVALID:" + position);
    if (entry.observationHash !== stableHash(parent.observations[position])) errors.push("LEDGER_OBSERVATION_HASH_MISMATCH:" + position);
    // Everything the entry says about the record itself must re-derive from the parent bytes.
    if (position < parent.observations.length
      && canonicalJson(entryParentFields(entry)) !== canonicalJson(parentDerivedFields(parent.observations[position], position, firstIndexByName))) {
      errors.push("LEDGER_PARENT_FIELDS_NOT_REPRODUCED:" + position);
    }
    if (entry.identityRegistered !== registered.has(entry.association?.recordedIdentity)) errors.push("LEDGER_IDENTITY_REGISTRATION_NOT_REPRODUCED:" + position);
    if (classifyLedgerEntry(entry) !== entry.class) errors.push("LEDGER_CLASS_NOT_REPRODUCED:" + position);
  });
  // Interpretation and successor evaluation are reproduced only by rebuilding from the same inputs.
  if (rebuildInputs) {
    const rebuilt = buildRewardsEvidenceSuccessorLedger({ ...rebuildInputs, parentArtifactBytes, parentArtifactSha256: sha256(parentArtifactBytes) });
    if (rebuilt.ledgerHash !== ledgerHash) errors.push("LEDGER_REBUILD_MISMATCH");
  }
  const counted = Object.values(ledger.accounting?.byClass || {}).reduce((sum, value) => sum + value, 0);
  if (counted !== parent.observations.length || ledger.accounting?.entryCount !== parent.observations.length) errors.push("LEDGER_ACCOUNTING_MISMATCH");
  for (const name of LEDGER_CLASS_PRECEDENCE) {
    if ((ledger.accounting?.byClass?.[name] ?? -1) !== (ledger.entries || []).filter((entry) => entry.class === name).length) errors.push("LEDGER_CLASS_COUNT_MISMATCH:" + name);
  }
  return errors;
}

/** Every original observation, verified against the ledger's per-index hash. */
export function recoverParentObservations(ledger, parentArtifactBytes) {
  if (verifyRewardsEvidenceSuccessorLedger(ledger, parentArtifactBytes).length) fail("LEDGER_UNVERIFIED");
  return JSON.parse(parentArtifactBytes.toString("utf8")).observations;
}

export function interpretHistoricalV5({ root = ROOT, parentArtifactBytes, productionCatalogBytes }) {
  if (process.platform !== "darwin" || !fs.existsSync(SANDBOX_EXEC)) fail("V5_INTERPRETER_SANDBOX_UNAVAILABLE");
  const input = JSON.stringify({ artifactBase64: parentArtifactBytes.toString("base64"), artifactSha256: sha256(parentArtifactBytes),
    catalogBase64: productionCatalogBytes.toString("base64"), catalogSha256: sha256(productionCatalogBytes) });
  return JSON.parse(execFileSync(SANDBOX_EXEC, ["-p", NO_NETWORK_SANDBOX_PROFILE, process.execPath, "--experimental-vm-modules",
    "scripts/rewards-semantic-evidence-v6-historical-worker.mjs", "--stdin-ledger"], { cwd: root, input, encoding: "utf8",
    maxBuffer: 256 << 20, env: { PATH: process.env.PATH, HISTORICAL_NETWORK_SANDBOX: "macos-sandbox-exec-deny-network" },
    stdio: ["pipe", "pipe", "pipe"] }));
}

function parseArgs(argv) {
  const options = {};
  for (let index = 0; index < argv.length; index += 2) {
    const [flag, value] = [argv[index], argv[index + 1]];
    if (!["--parent", "--production-catalog", "--current-catalog", "--receipt-module", "--out"].includes(flag) || !value) fail("LEDGER_USAGE_INVALID");
    options[flag.slice(2)] = value;
  }
  if (!options.out) fail("LEDGER_USAGE_INVALID");
  return options;
}

async function runCli() {
  const options = parseArgs(process.argv.slice(2));
  const out = path.resolve(options.out);
  if (out === ROOT || out.startsWith(ROOT + path.sep) && !out.startsWith(path.join(ROOT, ".local-test-logs") + path.sep)) fail("LEDGER_OUTPUT_INSIDE_REPOSITORY");
  if (fs.existsSync(out)) fail("LEDGER_OUTPUT_EXISTS");
  const parentArtifactBytes = fs.readFileSync(path.resolve(options.parent || path.join(ROOT, "catalog/evidence/rewards-evidence-observations.json")));
  const productionCatalogBytes = fs.readFileSync(path.resolve(options["production-catalog"] || path.join(ROOT, "public/data/catalog.json")));
  const currentCatalogBytes = fs.readFileSync(path.resolve(options["current-catalog"] || path.join(ROOT, "public/data/catalog.json")));
  const historicalInterpretation = interpretHistoricalV5({ parentArtifactBytes, productionCatalogBytes });
  const ledger = buildRewardsEvidenceSuccessorLedger({ parentArtifactBytes, parentArtifactSha256: sha256(parentArtifactBytes),
    productionCatalogBytes, currentCatalogBytes, historicalInterpretation, registry: readEvaluatorIdentityRegistry() });
  const verification = verifyRewardsEvidenceSuccessorLedger(ledger, parentArtifactBytes, { productionCatalogBytes, currentCatalogBytes,
    historicalInterpretation: interpretHistoricalV5({ parentArtifactBytes, productionCatalogBytes }), registry: readEvaluatorIdentityRegistry() });
  if (verification.length) fail("LEDGER_SELF_VERIFICATION_FAILED: " + verification.join(","));
  const receiptModule = options["receipt-module"] ? await import(path.resolve(options["receipt-module"])) : await import("../src/modules/rewardsEvidenceReceipt.js");
  const receiptAssociations = associateReceiptWithLedger(receiptModule.REWARDS_EVIDENCE_RECEIPT, ledger);
  fs.writeFileSync(out, JSON.stringify({ ledger, receiptAssociations }, null, 1) + "\n", { flag: "wx", mode: 0o600 });
  process.stdout.write(JSON.stringify({ out, ledgerHash: ledger.ledgerHash, accounting: ledger.accounting,
    receipt: receiptAssociations.reduce((counts, row) => ({ ...counts, [row.status]: (counts[row.status] || 0) + 1 }), {}) }) + "\n");
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await runCli();
