#!/usr/bin/env node
// C7 reconciliation candidate: a read-only, deterministic, lossless preparation of how the retained
// rewards evidence reads under the approved successor evaluator (rewards-semantic-evidence-v6).
//
// It adopts nothing and promotes nothing. The canonical observations, catalog and bundled receipt are
// only read. The output is one review envelope that no validator, generator or loader accepts as
// evidence (it is not an artifact, a catalog or a receipt), written outside every canonical path.
// Every step is existing tooling:
//   * the successor ledger classifies each retained observation, and is pinned (its hash, its
//     per-record class vector and its receipt reading), so a changed input refuses instead of
//     silently re-bucketing;
//   * the audit's replay re-reads a retained capture under v6 (S2e C3: it keeps the original
//     observedAt and records the parent it re-read);
//   * the real observation builder re-observes the two retained raw issuer responses of the
//     restricted-program rows, served in memory with their retained headers at the parent's own
//     instant (a declared TEST substitution for the network), and the result carries its parent;
//   * the audit's non-writing prepare construction reconciles under the current governed policy, so
//     every successor reading stays policy debt: nothing becomes current, nothing becomes fresh;
//   * the artifact validator reports what still fails, as of an explicit instant that may not be
//     earlier than this package's C7 reproduction.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import {
  buildRewardsEvidenceTargets,
  canonicalJson,
  evaluateNormalizedRewardsCapture,
  fetchRewardsEvidenceObservation,
  replayRewardsEvidenceObservation,
  runRewardsEvidenceAudit,
  stableHash,
  validateRewardsEvidenceArtifact,
} from "./catalog-rewards-evidence-audit.mjs";
import {
  decodeNormalizedEvidenceCapture,
  REWARDS_EVIDENCE_ALGORITHM_VERSION,
  REWARDS_EVIDENCE_V5_ALGORITHM_VERSION,
} from "./catalog-rewards-evidence-security.mjs";
import { readEvaluatorIdentityRegistry } from "./rewards-evidence-evaluator-identity.mjs";
import {
  associateReceiptWithLedger,
  buildRewardsEvidenceSuccessorLedger,
  interpretHistoricalV5,
  verifyRewardsEvidenceSuccessorLedger,
} from "./rewards-evidence-successor-ledger.mjs";
import { canonicalRewardsEvidenceHistoryHash } from "./rewards-evidence-reconciliation.mjs";
import { rewardsSurfaceFromContract } from "./generate-rewards-evidence-receipt.mjs";
import { RESTRICTED_REWARD_CURRENCIES } from "../shared/restrictedRewardPrograms.js";
import { REWARDS_EVIDENCE_RECEIPT } from "../src/modules/rewardsEvidenceReceipt.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
export const C7_CANDIDATE_TYPE = "rewards-evidence-c7-reconciliation-candidate";
// The C7 reproduction instant of this package (2026-09-26T00:09:35-04:00): no residual is computed
// as of any earlier instant, so the retained 2026-09-11/12 evidence can never be read as fresh.
export const C7_AS_OF_FLOOR = "2026-09-26T04:09:35.000Z";
// The exact inputs and ledger reading this candidate was reviewed against. Any difference refuses.
export const C7_PINNED = Object.freeze({
  parentArtifactSha256: "0d2f74651fe7fde260a9b40e7300284bc3ba2402f19e048a5f2e0d5394a2b909",
  canonicalCatalogSha256: "909f86ea519392f423adff9f5826c0ef00a6753aff1f8c863939e70ba7d026e5",
  candidateCatalogSha256: "db1c3775319f4df76b568eac5d6b8b635ac8623f9028a242cdbe599dc735c807",
  ledgerHash: "066eee0d8a51b9eeab531127865f426f31a0f79b87a5b02422a027896d38613f",
  classVectorHash: "91c82e1bc3f10cdcdf2e1a8f549626107cd2dfafbd790f7b5b093065a01e7b1f",
  classCounts: Object.freeze({ UNCHANGED_FACTS_PARSER_BINDING_CHANGED: 179, FACT_CHANGED: 2, NO_CAPTURE: 37, HISTORICAL_DISCREPANCY: 2 }),
  receiptInterpretedEqual: 15,
});
// The only catalog changes the candidate carries: a merchant-restricted program from the admitted
// restricted-program facts, replacing CASH on exactly the card the program names.
export const C7_RESTRICTED_CANDIDATE_ROWS = Object.freeze({
  "L.L.Bean Mastercard": "LLBEAN_BEAN_BUCKS",
  "T-Mobile Visa": "TMOBILE_REWARDS",
});
// The retained raw issuer responses (2026-09-12 release-evidence package, committed fixtures).
export const C7_RETAINED_RAW_RESPONSES = Object.freeze({
  "L.L.Bean Mastercard": Object.freeze({ fixture: "scripts/test-fixtures/retained-evidence/llbean-capture-9.json",
    packageSha256: "b2a191375eac38f7a2417b3c99904d49be7e9b9fbcbcd2bcd3cb00ebd36366f4" }),
  "T-Mobile Visa": Object.freeze({ fixture: "scripts/test-fixtures/retained-evidence/t-mobile-visa-capture-14.json",
    packageSha256: "71692f466345976451b2df49c1b3579a5181a6b4d505a46b9cccadfce3b1f402" }),
});
// What the candidate cannot settle even where it re-observes a record (carried in-band, per binding).
const UNRESOLVED_FLAGS = Object.freeze({
  "T-Mobile Visa": Object.freeze([
    "UNRESOLVED_CURRENTNESS",
    "ONLY_2026_09_12_BYTES",
    "FRESH_CAPTURE_NOT_AVAILABLE_2026_09_24_NETWORK_ERROR",
    "RECORD_PROOF_NAME_STATEMENT_NOT_RENDERED",
    "TOKEN_ADOPTION_NOT_DECIDABLE_ON_CURRENT_EVIDENCE",
  ]),
});
export const C7_DISPOSITIONS = Object.freeze({
  REBOUND: "REBOUND",
  REBOUND_FROM_RAW: "REBOUND_FROM_RAW",
  REJECTED_FOR_REBINDING: "REJECTED_FOR_REBINDING",
  UNRESOLVED_NEEDS_ACQUISITION: "UNRESOLVED_NEEDS_ACQUISITION",
});
const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/u;

const sha256 = (bytes) => crypto.createHash("sha256").update(bytes).digest("hex");
const compare = (left, right) => (left < right ? -1 : left > right ? 1 : 0);

function fail(code, detail = "") {
  throw Object.assign(new Error(code + (detail ? ": " + detail : "")), { code });
}

/** The canonical catalog with exactly the two restricted-program currency changes, each refused unless admitted. */
export function buildC7CandidateCatalog(canonicalCatalog) {
  const catalog = structuredClone(canonicalCatalog);
  const changes = [];
  for (const [cardName, program] of Object.entries(C7_RESTRICTED_CANDIDATE_ROWS)) {
    const row = catalog.REWARDS_CATALOG?.[cardName];
    const admitted = RESTRICTED_REWARD_CURRENCIES[program];
    if (!row || row.currency !== "CASH") fail("C7_CANDIDATE_ROW_NOT_CASH", cardName);
    if (!admitted || !admitted.cardKeys.includes(cardName)) fail("C7_CANDIDATE_PROGRAM_NOT_ADMITTED", cardName);
    row.currency = program;
    changes.push({ cardName, field: "/currency", from: "CASH", to: program });
  }
  return { catalog, changes };
}

function retainedRawResponse(cardName, root) {
  const pinned = C7_RETAINED_RAW_RESPONSES[cardName];
  const bytes = fs.readFileSync(path.join(root, pinned.fixture));
  if (sha256(bytes) !== pinned.packageSha256) fail("C7_RETAINED_RAW_PACKAGE_CHANGED", cardName);
  const response = JSON.parse(bytes).captures.find((capture) => capture.status === 200);
  const body = Buffer.from(response.bodyBase64, "base64");
  if (sha256(body) !== response.sha256) fail("C7_RETAINED_RAW_BODY_CHANGED", cardName);
  return { packageSha256: pinned.packageSha256, response, body };
}

const provedClaimIds = (observation) => (observation?.claimResults || [])
  .filter((claim) => claim?.status === "PROVED").map((claim) => String(claim.claimId)).sort();
const evaluationProjection = (value) => ({ semanticStatus: value.semanticStatus ?? null, semanticReason: value.semanticReason ?? null,
  contentHash: value.contentHash ?? null, identityProof: value.identityProof ?? null, claimResults: value.claimResults ?? null });

// A successor reading must be the ledger's reading, field for field: the ledger's evaluation of the
// same capture (re-derived and hash-bound to the ledger) equals what the candidate carries.
function assertLedgerReading(observation, entry, target, capture, catalog) {
  const recorded = entry.association.successorEvaluation;
  const evaluation = evaluateNormalizedRewardsCapture(entry.cardName, target.claims, capture, { productMarkerCatalog: catalog.REWARDS_CATALOG });
  if (!recorded || stableHash(evaluation) !== recorded.evaluationHash
    || recorded.algorithmVersion !== REWARDS_EVIDENCE_ALGORITHM_VERSION || observation.algorithmVersion !== REWARDS_EVIDENCE_ALGORITHM_VERSION
    || recorded.claimSetHash !== target.claimSetHash || observation.claimSetHash !== target.claimSetHash
    || observation.semanticStatus !== recorded.semanticStatus || (observation.semanticReason ?? null) !== recorded.semanticReason
    || canonicalJson(provedClaimIds(observation)) !== canonicalJson(recorded.provedClaimIds)
    || canonicalJson(evaluationProjection(observation)) !== canonicalJson(evaluationProjection(evaluation))
    || observation.contentHash !== entry.association.contentHash
    || observation.evidenceCapture?.captureHash !== entry.association.captureHash) {
    fail("C7_SUCCESSOR_READING_DIFFERS_FROM_LEDGER", entry.cardName);
  }
}

function groupErrors(errors) {
  const kinds = {};
  for (const error of errors) {
    const kind = error.replace(/: [^:]+$/u, "").replace(/ for [^:]+(:|$)/u, " for <card>$1");
    kinds[kind] = (kinds[kind] || 0) + 1;
  }
  return Object.fromEntries(Object.entries(kinds).sort(([left], [right]) => compare(left, right)));
}

function assertPinned(actual, expected, code) {
  if (canonicalJson(actual) !== canonicalJson(expected)) fail(code, `${canonicalJson(actual)} != ${canonicalJson(expected)}`);
}

/**
 * Build the review envelope. `historicalInterpretation` is the pinned v5 interpreter's output over
 * (parent bytes, canonical catalog bytes), as the successor ledger requires.
 */
export async function buildC7ReconciliationCandidate({
  parentArtifactBytes, canonicalCatalogBytes, asOf, historicalInterpretation, registry = readEvaluatorIdentityRegistry(),
  surfaceContract = JSON.parse(fs.readFileSync(path.join(ROOT, "catalog/surface-contract.json"), "utf8")), root = ROOT,
  bundledReceipt = REWARDS_EVIDENCE_RECEIPT,
}) {
  if (!Buffer.isBuffer(parentArtifactBytes) || !Buffer.isBuffer(canonicalCatalogBytes)) fail("C7_INPUTS_NOT_BYTES");
  assertPinned(sha256(parentArtifactBytes), C7_PINNED.parentArtifactSha256, "C7_PARENT_NOT_THE_REVIEWED_BYTES");
  assertPinned(sha256(canonicalCatalogBytes), C7_PINNED.canonicalCatalogSha256, "C7_CATALOG_NOT_THE_REVIEWED_BYTES");
  const parent = JSON.parse(parentArtifactBytes.toString("utf8"));
  const canonicalCatalog = JSON.parse(canonicalCatalogBytes.toString("utf8"));
  if (parent.algorithmVersion !== REWARDS_EVIDENCE_V5_ALGORITHM_VERSION) fail("C7_PARENT_NOT_V5", String(parent.algorithmVersion));
  // The residual is read as of an explicit instant, never before this package's C7 reproduction and
  // never before any instant an input records.
  const inputInstants = [parent.generatedAt, ...parent.observations.map((observation) => observation.observedAt)]
    .filter((value) => typeof value === "string");
  if (!ISO.test(asOf || "") || asOf < C7_AS_OF_FLOOR || inputInstants.some((instant) => asOf < instant)) {
    fail("C7_AS_OF_BELOW_FLOOR", String(asOf));
  }
  const { catalog, changes } = buildC7CandidateCatalog(canonicalCatalog);
  const candidateCatalogBytes = Buffer.from(JSON.stringify(catalog));
  assertPinned(sha256(candidateCatalogBytes), C7_PINNED.candidateCatalogSha256, "C7_CANDIDATE_CATALOG_UNEXPECTED");
  const freshnessSlaDays = Number(rewardsSurfaceFromContract(surfaceContract)?.freshness?.tightDays);
  if (!Number.isFinite(freshnessSlaDays) || freshnessSlaDays <= 0) fail("C7_SLA_UNREADABLE");

  // 1. The existing successor ledger, self-verified, then held to its pinned reading.
  const ledger = buildRewardsEvidenceSuccessorLedger({ parentArtifactBytes, parentArtifactSha256: sha256(parentArtifactBytes),
    productionCatalogBytes: canonicalCatalogBytes, currentCatalogBytes: candidateCatalogBytes, historicalInterpretation, registry });
  const ledgerFindings = verifyRewardsEvidenceSuccessorLedger(ledger, parentArtifactBytes,
    { productionCatalogBytes: canonicalCatalogBytes, currentCatalogBytes: candidateCatalogBytes, historicalInterpretation, registry });
  if (ledgerFindings.length) fail("C7_LEDGER_UNVERIFIED", ledgerFindings.join(","));
  assertPinned(ledger.ledgerHash, C7_PINNED.ledgerHash, "C7_LEDGER_NOT_THE_REVIEWED_READING");
  assertPinned(ledger.currentCatalog.sha256, C7_PINNED.candidateCatalogSha256, "C7_LEDGER_CATALOG_UNEXPECTED");
  assertPinned(stableHash(ledger.entries.map((entry) => [entry.index, entry.cardName, entry.class])), C7_PINNED.classVectorHash,
    "C7_LEDGER_CLASSES_CHANGED");
  assertPinned(Object.fromEntries(Object.entries(ledger.accounting.byClass).filter(([, count]) => count > 0)), C7_PINNED.classCounts,
    "C7_LEDGER_CLASS_COUNTS_CHANGED");
  const receiptAssociations = associateReceiptWithLedger(bundledReceipt, ledger);
  assertPinned(receiptAssociations.filter((row) => row.status === "INTERPRETED_EQUAL").length, C7_PINNED.receiptInterpretedEqual,
    "C7_RECEIPT_READING_CHANGED");

  // 2. One typed binding per retained observation. A class this candidate cannot migrate refuses the run.
  const targets = new Map(buildRewardsEvidenceTargets(catalog).map((target) => [target.cardName, target]));
  const bindings = [];
  const rebound = [];
  for (const entry of ledger.entries) {
    const observation = parent.observations[entry.index];
    const target = targets.get(entry.cardName);
    const a = entry.association;
    const base = { index: entry.index, recordId: entry.recordId, cardName: entry.cardName, parentObservationHash: entry.observationHash,
      parentIdentity: a.recordedIdentity, parentObservedAt: a.observedAt, parentCaptureHash: a.captureHash,
      parentClaimSetHash: a.claimSetHash.recorded, candidateClaimSetHash: a.claimSetHash.currentIdentity, ledgerClass: entry.class };
    if (entry.class === "UNCHANGED_FACTS_PARSER_BINDING_CHANGED") {
      const replay = replayRewardsEvidenceObservation(target, observation);
      if (replay.observedAt !== observation.observedAt || replay.replayedFromObservationHash !== entry.observationHash
        || replay.replayedFromAlgorithmVersion !== REWARDS_EVIDENCE_V5_ALGORITHM_VERSION) fail("C7_REPLAY_LINEAGE_INVALID", entry.cardName);
      assertLedgerReading(replay, entry, target, decodeNormalizedEvidenceCapture(observation.evidenceCapture), catalog);
      rebound.push(replay);
      bindings.push({ ...base, disposition: C7_DISPOSITIONS.REBOUND, bindingKind: "V6_REPLAY_OF_RETAINED_CAPTURE",
        candidateObservationHash: stableHash(replay), candidateStatus: replay.semanticStatus, candidateProvedClaimIds: provedClaimIds(replay),
        evidence: { captureHash: a.captureHash, contentHash: replay.contentHash, observedAt: replay.observedAt }, unresolved: [] });
    } else if (entry.class === "FACT_CHANGED" && Object.hasOwn(C7_RETAINED_RAW_RESPONSES, entry.cardName)) {
      const { packageSha256, response, body } = retainedRawResponse(entry.cardName, root);
      // A declared TEST substitution for the network: the retained response with its retained headers,
      // observed at the parent's own instant (the same retrieval event, so it is never a new, fresher one).
      const reobserved = await fetchRewardsEvidenceObservation(target, 5_000, {
        allowedHosts: new Set(target.allowedHosts), resolver: async () => [{ address: "8.8.8.8", family: 4 }],
        requestImpl: async () => ({ status: 200, headers: { ...response.headers }, body }),
        now: () => new Date(observation.observedAt),
      });
      const lineage = { ...reobserved, replayedFromAlgorithmVersion: REWARDS_EVIDENCE_V5_ALGORITHM_VERSION,
        replayedFromObservationHash: entry.observationHash };
      for (const field of ["observedAt", "contentHash", "etag", "lastModified", "finalUrl", "finalHost", "redirectCount", "redirectHosts",
        "httpStatus", "fetchStatus", "contentType"]) {
        if (canonicalJson(lineage[field] ?? null) !== canonicalJson(observation[field] ?? null)) fail("C7_RAW_REOBSERVATION_DIFFERS", `${entry.cardName}: ${field}`);
      }
      assertLedgerReading(lineage, entry, target, decodeNormalizedEvidenceCapture(lineage.evidenceCapture), catalog);
      rebound.push(lineage);
      bindings.push({ ...base, disposition: C7_DISPOSITIONS.REBOUND_FROM_RAW, bindingKind: "V6_REOBSERVATION_OF_RETAINED_RAW_RESPONSE",
        candidateObservationHash: stableHash(lineage), candidateStatus: lineage.semanticStatus, candidateProvedClaimIds: provedClaimIds(lineage),
        evidence: { retainedPackageSha256: packageSha256, wireSha256: response.sha256, packageObservedAt: response.observedAt,
          observedAt: lineage.observedAt, contentHash: lineage.contentHash, transport: "TEST_IN_MEMORY_RETAINED_RESPONSE" },
        unresolved: [...(UNRESOLVED_FLAGS[entry.cardName] || [])] });
    } else if (entry.class === "NO_CAPTURE") {
      bindings.push({ ...base, disposition: C7_DISPOSITIONS.UNRESOLVED_NEEDS_ACQUISITION, bindingKind: "NONE",
        candidateObservationHash: null, evidence: null, unresolved: ["NO_RETAINED_CAPTURE"] });
    } else if (entry.class === "HISTORICAL_DISCREPANCY") {
      // Never re-read: the recorded evaluation does not reproduce from its own capture. The discrepancy is kept.
      bindings.push({ ...base, disposition: C7_DISPOSITIONS.REJECTED_FOR_REBINDING, bindingKind: "NONE",
        candidateObservationHash: null, evidence: { recordedStatus: a.recordedStatus, recordedProvedClaimIds: a.recordedProvedClaimIds,
          ownIdentityReplay: a.ownIdentityReplay, successorEvaluation: a.successorEvaluation },
        unresolved: ["RECORDED_EVALUATION_DOES_NOT_REPRODUCE_FROM_ITS_CAPTURE"] });
    } else {
      fail("C7_MIGRATION_UNSUPPORTED", `${entry.cardName}: ${entry.class}`);
    }
  }
  rebound.sort((left, right) => compare(left.cardName, right.cardName));

  // 3. The existing, non-writing reconciliation under the current governed policy.
  const prepared = await runRewardsEvidenceAudit({ mode: "prepare", generatedAt: asOf, concurrency: 3, timeoutMs: 8_000,
    reconciliation: { newObservations: rebound },
    preparationInputs: { catalog, freshnessSlaDays, existing: parent, parentArtifactBytes } });
  const artifact = prepared.artifact;

  // 4. Lossless accounting, asserted rather than reported.
  const counts = Object.fromEntries(Object.values(C7_DISPOSITIONS).map((name) => [name, bindings.filter((row) => row.disposition === name).length]));
  const parentHistoryHashes = parent.observations.map((observation) => canonicalRewardsEvidenceHistoryHash(observation)).sort();
  const retainedHashes = artifact.retainedHistory.map((entry) => entry.parentObservationHash).sort();
  if (bindings.length !== parent.observations.length || new Set(bindings.map((row) => row.index)).size !== bindings.length
    || Object.values(counts).reduce((sum, value) => sum + value, 0) !== parent.observations.length
    || canonicalJson(retainedHashes) !== canonicalJson(parentHistoryHashes)
    || artifact.retainedHistory.some((entry) => canonicalRewardsEvidenceHistoryHash(entry.observation) !== entry.parentObservationHash)
    || canonicalJson(artifact.policyDebt.map((entry) => stableHash(entry.observation)).sort())
      !== canonicalJson(rebound.map((observation) => stableHash(observation)).sort())
    || artifact.observations.length !== 0
    || canonicalJson(artifact.retainedCatalogDebt) !== canonicalJson(parent.catalogDebt ?? [])
    // S3h: the candidate references the reviewed parent's exact bytes (hash and length) instead of embedding them.
    || artifact.predecessorReference?.parentArtifactHash !== sha256(parentArtifactBytes)
    || artifact.predecessorReference?.parentByteLength !== parentArtifactBytes.length) {
    fail("C7_ACCOUNTING_NOT_LOSSLESS");
  }

  // 5. What still fails, as of the explicit instant: the candidate as governed today.
  const validation = validateRewardsEvidenceArtifact(artifact, catalog, {
    now: new Date(asOf), freshnessSlaDays, enforcePromotedGate: true,
    requiredPromotedCardNames: Object.keys(catalog.REWARDS_EVIDENCE?.rows || {}).sort(),
    historyParentArtifact: parent, historyParentArtifactHash: sha256(parentArtifactBytes),
    historyBytesBySha256: new Map([[sha256(parentArtifactBytes), parentArtifactBytes]]),
    historyTargets: [...targets.values()].map((target) => ({ ...target, algorithmVersion: REWARDS_EVIDENCE_ALGORITHM_VERSION })),
  });
  const receipted = new Set(Object.keys(catalog.REWARDS_EVIDENCE?.rows || {}));
  const residual = { asOf, errorCount: validation.errors.length, structuralErrors: validation.structuralErrors,
    byKind: groupErrors(validation.errors),
    receiptedRowDebt: (validation.promotedDebt || []).filter((entry) => receipted.has(entry.cardName))
      .map((entry) => ({ cardName: entry.cardName, debt: entry.debt })).sort((left, right) => compare(left.cardName, right.cardName)) };

  const claimSetChanges = bindings.filter((row) => row.disposition === C7_DISPOSITIONS.REBOUND && row.parentClaimSetHash !== row.candidateClaimSetHash)
    .map((row) => ({ cardName: row.cardName, receipted: receipted.has(row.cardName), v5ClaimSetHash: row.parentClaimSetHash,
      v6ClaimSetHash: row.candidateClaimSetHash }));
  const body = {
    schemaVersion: 1, type: C7_CANDIDATE_TYPE, operationalAuthorization: false,
    adoption: "NONE: a review envelope; it is not an evidence artifact, a catalog or a receipt, and nothing canonical is written",
    freshness: "NONE: every rebound observation keeps the instant its bytes were retrieved; the residual is read as of " + asOf,
    inputs: { parentArtifactSha256: sha256(parentArtifactBytes), canonicalCatalogSha256: sha256(canonicalCatalogBytes),
      candidateCatalogSha256: sha256(candidateCatalogBytes), candidateCatalogVersion: String(catalog.version),
      evaluatorIdentities: ledger.identities, currentIdentity: REWARDS_EVIDENCE_ALGORITHM_VERSION,
      retainedRawResponses: Object.fromEntries(Object.entries(C7_RETAINED_RAW_RESPONSES).map(([name, value]) => [name, value.packageSha256])),
      freshnessSlaDays, asOfFloor: C7_AS_OF_FLOOR },
    candidateCatalogChanges: changes,
    ledger: { ledgerHash: ledger.ledgerHash, classVectorHash: C7_PINNED.classVectorHash, accounting: ledger.accounting,
      receiptReading: receiptAssociations.map((row) => ({ cardName: row.cardName, status: row.status })) },
    bindings,
    accounting: { parentObservationCount: parent.observations.length, ...counts, retainedHistoryCount: artifact.retainedHistory.length,
      policyDebtCount: artifact.policyDebt.length, currentObservationCount: artifact.observations.length,
      retainedCatalogDebtCount: artifact.retainedCatalogDebt.length },
    claimSetChanges,
    residual,
    reconciledArtifact: { artifactHash: stableHash(artifact), note: "carried only inside this envelope; never a standalone evidence file", artifact },
  };
  return { ...body, candidateHash: stableHash(body) };
}

function parseArgs(argv) {
  const options = {};
  for (let index = 0; index < argv.length; index += 2) {
    const [flag, value] = [argv[index], argv[index + 1]];
    if (!["--as-of", "--out"].includes(flag) || !value) fail("C7_USAGE", "--as-of ISO --out FILE");
    options[flag.slice(2)] = value;
  }
  if (!options["as-of"] || !options.out) fail("C7_USAGE", "--as-of and --out are required");
  return options;
}

// The envelope is written only outside the repository (or under its untracked `.local-test-logs/`),
// judged on real paths so a symlinked directory cannot place it inside, and never over an existing file.
function outputPath(requested) {
  const resolved = path.resolve(requested);
  if (fs.existsSync(resolved)) fail("C7_OUTPUT_EXISTS");
  const parent = fs.realpathSync(path.dirname(resolved));
  const out = path.join(parent, path.basename(resolved));
  const root = fs.realpathSync(ROOT);
  const logs = path.join(root, ".local-test-logs");
  if ((out === root || out.startsWith(root + path.sep)) && !out.startsWith(logs + path.sep)) fail("C7_OUTPUT_INSIDE_REPOSITORY");
  return out;
}

async function runCli() {
  const options = parseArgs(process.argv.slice(2));
  const out = outputPath(options.out);
  const parentArtifactBytes = fs.readFileSync(path.join(ROOT, "catalog/evidence/rewards-evidence-observations.json"));
  const canonicalCatalogBytes = fs.readFileSync(path.join(ROOT, "public/data/catalog.json"));
  const historicalInterpretation = interpretHistoricalV5({ parentArtifactBytes, productionCatalogBytes: canonicalCatalogBytes });
  const envelope = await buildC7ReconciliationCandidate({ parentArtifactBytes, canonicalCatalogBytes, asOf: options["as-of"], historicalInterpretation });
  fs.writeFileSync(out, JSON.stringify(envelope, null, 1) + "\n", { flag: "wx", mode: 0o600 });
  process.stdout.write(JSON.stringify({ out, candidateHash: envelope.candidateHash, accounting: envelope.accounting,
    residual: { asOf: envelope.residual.asOf, errorCount: envelope.residual.errorCount, byKind: envelope.residual.byKind } }) + "\n");
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await runCli();
