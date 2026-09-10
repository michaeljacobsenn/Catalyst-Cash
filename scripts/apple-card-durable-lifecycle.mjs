// The one-record A3 lifecycle, run against durable state.
//
// `apple-card-connected-capture.mjs` proved a proposal can be derived from
// bytes a controlled capture returned. It opened a throwaway ledger in a fresh
// directory every time, so nothing it did could be repeated, interrupted,
// recovered or pruned — the parts of upkeep that only exist across runs.
//
// This module runs the same connected path inside the runtime's own durable
// attempt lifecycle, in one persistent state root: startup recovery, an
// attempt, its exclusive inflight namespace, the admission gate bound to that
// namespace, a recorded observation, the shared accounting validator, retention
// and its health report, registered artifacts, commit and publish. It adds no
// second ledger, no second journal and no second queue; where a decision is
// already the runtime's to make, it asks the runtime.
//
// ZERO AUTHORITATIVE CREDIT. The response is still fabricated at the transport
// fixture boundary and the binding's observation time is still pinned to the
// record's artifact date. Durability makes the machinery real; it does not make
// the evidence real.

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import {
  buildSyntheticFixtureBody,
  captureProvenance,
  captureThroughAdmission,
  evaluateCapturedRecord,
  loadQualifiedRuntime,
  readAdmissionAccounting,
  resolveQualifiedRuntimeRoot,
  syntheticAppleCardSource,
  CONNECTED_CAPTURE_CREDIT_NOTICE,
  CONNECTED_CAPTURE_OUTCOMES,
  SYNTHETIC_SOURCE_ID,
} from "./apple-card-connected-capture.mjs";
import { APPLE_CARD_PILOT } from "./apple-card-rewards-pilot.mjs";
import { loadPilotContext, pilotClock } from "./pilot-evidence-cycle.mjs";
import { sha256Canonical } from "./catalog-maintenance-adapter-contracts.mjs";
import {
  catalogRecordCandidateDocuments,
  writeCatalogRecordCandidate,
} from "./catalog-record-candidate.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

export const CANDIDATE_ARTIFACT_NAME = "catalog-record-candidate.json";
export const CANDIDATE_REGISTRATION_TYPE = "catalog-record-candidate-registration";
export const SYNTHETIC_SURFACE_ID = "REWARDS_CATALOG_SYNTHETIC";

export const DURABLE_LIFECYCLE_OUTCOMES = Object.freeze({
  REGISTERED_CANDIDATE: "REGISTERED_CANDIDATE",
  ALREADY_COMPLETE_NOT_DUE: "ALREADY_COMPLETE_NOT_DUE",
  ALREADY_REGISTERED_NO_CHANGE: "ALREADY_REGISTERED_NO_CHANGE",
  UNCHANGED_NO_CANDIDATE: "UNCHANGED_NO_CANDIDATE",
  QUARANTINED_EXTRACTION: "QUARANTINED_EXTRACTION",
  WITHHELD_EVIDENCE: "WITHHELD_EVIDENCE",
  WITHHELD_TRANSPORT_TEMPORARY: "WITHHELD_TRANSPORT_TEMPORARY",
  WITHHELD_SOURCE_BROKEN: "WITHHELD_SOURCE_BROKEN",
  REPAIRED_CANDIDATE_OUTPUT: "REPAIRED_CANDIDATE_OUTPUT",
});

// How many retained unresolved namespaces this state may carry before a cycle
// refuses to start new work. Every one of them is a request that was durably
// started and never seen to settle; retrying past this point would keep
// spending an allowance nobody can reconcile.
export const MAXIMUM_UNRESOLVED_NAMESPACES = 3;

// The runtime's own classification of a failed fetch. A 503 is a blocked or
// unavailable response the run should come back to; only 404 and 410 say the
// document is gone. Collapsing the two would retire a source because a host had
// a bad minute, so the distinction is taken from the runtime, not invented here.
const RETIRING_CLASSIFICATIONS = new Set(["BROKEN_SOURCE"]);

const OBSERVATION_STATUS_NAMES = Object.freeze([
  "UNCHANGED", "CHANGED", "FLAKY", "BINDING_MISS", "BROKEN_SOURCE",
  "REQUIRES_AGENT_FETCH", "FETCH_ERROR", "RECIPE_THIN", "NEW_BASELINE",
]);

export class DurableLifecycleCrash extends Error {
  constructor(cause, attemptId) {
    super(String(cause?.message || cause));
    this.name = "DurableLifecycleCrash";
    this.code = String(cause?.code || "RUN_FAILED");
    this.attemptId = attemptId;
  }
}

/**
 * The qualified runtime plus the durable-lifecycle modules: the attempt
 * publisher, startup recovery, retention and its health report, the shared
 * accounting validator that `run.mjs` exports, and the runtime's own fetch and
 * observation classifiers. Importing the settlement-fault preload here is
 * deliberate and inert: it does nothing unless ADMISSION_SETTLEMENT_FAULT is
 * set, and it is the runtime's own retained way to produce a lost settlement.
 */
export async function loadDurableRuntime(root = resolveQualifiedRuntimeRoot()) {
  const load = (relative) => import(pathToFileURL(path.join(root, relative)).href);
  const base = await loadQualifiedRuntime(root);
  const [controlPlane, admission, recovery, retention, health, content, run] = await Promise.all([
    load("lib/control-plane.mjs"),
    load("lib/request-admission.mjs"),
    load("lib/startup-recovery.mjs"),
    load("lib/retention.mjs"),
    load("lib/retention-health.mjs"),
    load("lib/content.mjs"),
    load("run.mjs"),
  ]);
  await load("test/fixtures/settlement-fault.mjs");
  return {
    ...base,
    AttemptPublisher: controlPlane.AttemptPublisher,
    AtomicRunLock: controlPlane.AtomicRunLock,
    sha256Hex: controlPlane.sha256Hex,
    hashJson: controlPlane.hashJson,
    reconcileStartupAttempts: recovery.reconcileStartupAttempts,
    readAdmissionJournal: admission.readAdmissionJournal,
    pruneOperationalArtifacts: retention.pruneOperationalArtifacts,
    pruneUntrustedCaptures: retention.pruneUntrustedCaptures,
    buildRetentionHealthReport: health.buildRetentionHealthReport,
    validateRetentionHealthReport: health.validateRetentionHealthReport,
    retentionIssueCodes: health.retentionIssueCodes,
    retentionSeverity: health.retentionSeverity,
    classifyObservation: content.classifyObservation,
    classifyFetchFailure: content.classifyFetchFailure,
    assertResolvedRequestAccounting: run.assertResolvedRequestAccounting,
    REQUEST_JOURNAL_NAME: admission.REQUEST_JOURNAL_NAME,
  };
}

/**
 * One synthetic surface and one synthetic source, in the manifest shape the
 * runtime's own validator accepts. The surface exists so the source has an
 * owner in the registry; it carries no facts and asserts nothing.
 */
export function syntheticDurableManifest(runtime, source, { generatedAt } = {}) {
  const registeredSource = {
    ...source,
    metadata: { synthetic: true },
    facts: [{
      factId: APPLE_CARD_PILOT.recordId,
      surfaceId: SYNTHETIC_SURFACE_ID,
      assertions: [{
        field: "canonicalEntityId",
        operator: "IDENTITY",
        value: APPLE_CARD_PILOT.recordId,
        unit: null,
        scope: APPLE_CARD_PILOT.recordId,
      }],
      requiredSourceRoles: ["PRIMARY"],
      lifecycleFields: [],
    }],
  };
  return {
    schemaVersion: 1,
    generatedAt: generatedAt || "2026-07-10T12:00:00.000Z",
    catalogVersion: "a3-durable-record-lifecycle-synthetic",
    inventoryOriginHash: runtime.sha256Hex("a3-durable-inventory"),
    surfaceContractHash: runtime.sha256Hex("a3-durable-surface-contract"),
    componentCensusHash: runtime.sha256Hex("a3-durable-census"),
    componentsDiscovered: 1,
    surfaces: [{
      surfaceId: SYNTHETIC_SURFACE_ID,
      inventoryVersion: "synthetic",
      inventoryHash: runtime.hashJson({ entries: [APPLE_CARD_PILOT.recordId] }),
      inventoryCount: 1,
      evidenceClass: "FINANCIAL",
      maintenanceAdapter: "rewards-adapter",
      expansionCadenceDays: 7,
      tightSlaDays: 1,
      slowSlaDays: 7,
      owner: "catalog-writer",
      lifecycleFields: [],
      sourcePolicy: {
        requiredOfficialSources: 1,
        officialOnly: true,
        allowSingleSourceException: false,
      },
      classificationStatus: "MIGRATION_REQUIRED",
      active: true,
    }],
    sources: [registeredSource],
  };
}

export async function syncSyntheticDurableManifest({ runtime, state, root = ROOT, sourceId = SYNTHETIC_SOURCE_ID } = {}) {
  const operationalContext = await loadPilotContext({ root, pilot: APPLE_CARD_PILOT });
  const sourceUrl = operationalContext.proofPolicy.sourceUrlValues[0];
  state.ledger.syncManifest(syntheticDurableManifest(
    runtime,
    syntheticAppleCardSource(sourceUrl, { sourceId }),
  ));
}

function lockOwner(stateRoot) {
  try {
    return JSON.parse(fs.readFileSync(path.join(stateRoot, ".run-lock", "owner.json"), "utf8"));
  } catch {
    return null;
  }
}

/**
 * Open one durable state root, taking the runtime's own state-root run lock
 * first.
 *
 * The lock is acquired before the ledger is opened and therefore before startup
 * reconciliation, because reconciliation is a mutation: without ownership a
 * second process will fail a live owner's attempt as interrupted and then
 * finish its own cycle on top of it. `AtomicRunLock` refuses a contender rather
 * than queueing it, and only takes over a lock that is both stale by its own
 * window and owned by a dead process.
 *
 * `lock: false` is for reading a state root — an inspector must never be able
 * to evict the owner it is looking at, and it mutates nothing.
 */
export function openDurableState({
  runtime, stateRoot, lock = true, lockStaleMs = null, clock,
  // Passed straight to the runtime's own `openVerifiedRuntimeLedger`, which is
  // the only thing that decides what they mean. The default is no options at
  // all, so every existing caller opens exactly the ledger it did before. A
  // disposable qualification state uses this to supply a watcher transport
  // trust policy; nothing operational is configured from here.
  ledgerOptions = null,
} = {}) {
  const resolved = path.resolve(stateRoot);
  fs.mkdirSync(resolved, { recursive: true, mode: 0o700 });
  const runLock = lock
    ? new runtime.AtomicRunLock(resolved, {
      ...(Number.isFinite(lockStaleMs) ? { staleMs: lockStaleMs } : {}),
      ...(clock ? { clock } : {}),
    })
    : null;
  const ownership = runLock ? runLock.acquire() : null;
  let ledger;
  try {
    ({ ledger } = runtime.openVerifiedRuntimeLedger(
      path.join(resolved, "catalog-control.sqlite"),
      {
        runtimePackageRoot: runtime.root,
        ...(ledgerOptions === null ? {} : { ledgerOptions }),
      },
    ));
  } catch (error) {
    try {
      runLock?.release();
    } catch {
      // Preserve the original failure.
    }
    throw error;
  }
  const publisher = new runtime.AttemptPublisher(path.join(resolved, "artifacts"), ledger);
  return {
    runtime,
    ledger,
    publisher,
    stateRoot: resolved,
    lock: runLock,
    ownership: ownership ? { acquiredAt: ownership.acquiredAt, held: true } : { held: false },
    /**
     * Ownership is re-read from disk, not remembered. A run that lost the lock
     * mid-cycle must not commit or publish on top of whoever holds it now.
     */
    assertOwned(stage) {
      if (!runLock) {
        // An inspection-only state exists so reading cannot evict an owner. It
        // is not authority to mutate, and must never be mistaken for it.
        const error = new Error("this state was opened for inspection only and cannot " + stage);
        error.code = "RUN_LOCK_REQUIRED";
        throw error;
      }
      const owner = lockOwner(resolved);
      if (!owner || owner.token !== runLock.token) {
        const error = new Error("run lock ownership was lost before " + stage);
        error.code = "RUN_LOCK_LOST";
        throw error;
      }
    },
    close() {
      try {
        ledger.close();
      } finally {
        if (runLock?.token) runLock.release();
      }
    },
  };
}

function publishedCandidateRows(ledger) {
  return ledger.db.prepare(`
    SELECT a.attempt_id AS attemptId, a.artifact_path AS artifactPath,
           a.completed_at AS completedAt, f.sha256 AS sha256
    FROM attempts a
    JOIN artifacts f ON f.attempt_id = a.attempt_id AND f.name = ?
    WHERE a.state = 'COMMITTED' AND a.published_at IS NOT NULL
    ORDER BY a.completed_at DESC, a.attempt_id DESC
  `).all(CANDIDATE_ARTIFACT_NAME);
}

/**
 * Every candidate this state has actually registered, read back from the
 * published bytes and checked against the hash the ledger recorded. A row whose
 * bytes no longer hash to its registration is reported as unverified rather
 * than silently trusted.
 */
export function readRegisteredCandidates(state) {
  const { ledger, runtime } = state;
  return publishedCandidateRows(ledger).map((row) => {
    const file = path.join(row.artifactPath, CANDIDATE_ARTIFACT_NAME);
    let bytes = null;
    try {
      bytes = fs.readFileSync(file);
    } catch {
      return { attemptId: row.attemptId, sha256Verified: false, document: null };
    }
    const sha256Verified = runtime.sha256Hex(bytes.toString("utf8")) === row.sha256;
    let document = null;
    try {
      document = JSON.parse(bytes.toString("utf8"));
    } catch {
      return { attemptId: row.attemptId, sha256Verified: false, document: null };
    }
    return {
      attemptId: row.attemptId,
      completedAt: row.completedAt,
      sha256Verified,
      document,
      surfaceId: document.surfaceId,
      recordId: document.recordId,
      recordValueHash: document.recordValueHash,
      captureContentHash: document.captureContentHash,
      expiresAt: document.expiresAt,
      asOf: document.asOf,
    };
  });
}

export function inflightJournals(state) {
  const { runtime } = state;
  const root = path.join(state.stateRoot, "artifacts", "inflight");
  if (!fs.existsSync(root)) return [];
  return fs.readdirSync(root, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => {
      const journalPath = path.join(root, entry.name, runtime.REQUEST_JOURNAL_NAME);
      const journal = runtime.readAdmissionJournal(journalPath);
      return {
        attemptId: entry.name,
        text: journal.text,
        present: journal.present,
        unresolvedReason: journal.present ? journal.reasonCode : "journalUnreadable",
      };
    })
    .sort((left, right) => (left.attemptId < right.attemptId ? -1 : 1));
}

/**
 * What the durable state says happened, read from the ledger and the filesystem
 * rather than from any report a run produced about itself.
 */
export function inspectDurableState(state) {
  const { ledger } = state;
  const count = (sql, ...parameters) =>
    Number(ledger.db.prepare(sql).get(...parameters)?.count || 0);
  const attemptRows = ledger.db.prepare(
    "SELECT attempt_id, state, error_code, published_at FROM attempts ORDER BY started_at, attempt_id",
  ).all();
  const registered = readRegisteredCandidates(state);
  return {
    attempts: {
      RUNNING: attemptRows.filter((row) => row.state === "RUNNING").length,
      COMMITTED: attemptRows.filter((row) => row.state === "COMMITTED").length,
      FAILED: attemptRows.filter((row) => row.state === "FAILED").length,
    },
    publishedAttempts: attemptRows.filter((row) => row.published_at).length,
    runningAttemptIds: attemptRows.filter((row) => row.state === "RUNNING").map((row) => row.attempt_id),
    failedAttemptErrorCodes: attemptRows
      .filter((row) => row.state === "FAILED")
      .map((row) => row.error_code),
    captureObjects: count("SELECT COUNT(*) AS count FROM capture_objects"),
    candidateReceipts: count("SELECT COUNT(*) AS count FROM candidate_capture_receipts"),
    observations: count("SELECT COUNT(*) AS count FROM observations"),
    observationStatuses: ledger.db
      .prepare("SELECT status FROM observations ORDER BY observed_at, observation_id")
      .all().map((row) => row.status),
    activeSources: ledger.db
      .prepare("SELECT source_id FROM sources WHERE active = 1 ORDER BY source_id")
      .all().map((row) => row.source_id),
    acceptedSources: count("SELECT COUNT(*) AS count FROM sources WHERE accepted_hash IS NOT NULL"),
    governedReleaseId: ledger.getMeta("governed_release_id"),
    criticalStateCorruptEvents: count(
      "SELECT COUNT(*) AS count FROM events WHERE category='STATE_CORRUPT' AND severity='CRITICAL'",
    ),
    registeredCandidates: registered,
    inflightNamespaces: inflightJournals(state).map((journal) => journal.attemptId),
    inflightJournals: inflightJournals(state),
  };
}

function observationFor({ runtime, capture, accounting, attempt, snapshot, sourceId }) {
  const observedAt = new Date().toISOString();
  const request = accounting.requests.at(-1) || null;
  const startedAt = attempt.started_at;
  const withinWindow = (value) => {
    const parsed = Date.parse(value || "");
    if (!Number.isFinite(parsed)
      || parsed < Date.parse(startedAt) || parsed > Date.parse(observedAt)) return startedAt;
    return new Date(parsed).toISOString();
  };
  if (capture.citation) {
    const citation = capture.citation;
    const status = runtime.classifyObservation(snapshot?.acceptedHash ?? null, citation.contentHash);
    return {
      observedAt,
      observation: {
        sourceId,
        status,
        observedHash: citation.contentHash,
        observedAt,
        evidence: {
          extractHash: citation.contentHash,
          finalHost: new URL(citation.finalUrl).hostname,
          httpStatus: capture.receipt.httpStatus,
          contentType: "HTML",
          recipeVersion: capture.source.recipe.version,
          redirectHosts: capture.receipt.redirectHosts,
          documents: [{
            role: capture.receipt.sourceRole,
            phase: "FIRST_PASS",
            contentHash: citation.contentHash,
            objectHash: citation.objectHash,
            byteLength: citation.byteLength,
            retrievedAt: citation.retrievedAt,
            selectorRef: citation.selectorRef,
          }],
          bindings: [{ factId: APPLE_CARD_PILOT.recordId, ok: true, missingAssertions: [] }],
          passes: [{
            phase: "FIRST_PASS",
            retrievedAt: citation.retrievedAt,
            observedHash: citation.contentHash,
            outcome: "SUCCESS",
            failures: [],
          }],
        },
        queueItems: [],
      },
    };
  }
  const httpStatus = Number(request?.status || 0);
  const status = runtime.classifyFetchFailure(httpStatus, "", capture.transportError?.message || "");
  return {
    observedAt,
    observation: {
      sourceId,
      status,
      observedHash: null,
      observedAt,
      evidence: {
        extractHash: null,
        finalHost: null,
        httpStatus,
        contentType: "UNKNOWN",
        recipeVersion: capture.source.recipe.version,
        redirectHosts: [],
        documents: [],
          bindings: [{
            factId: APPLE_CARD_PILOT.recordId,
            ok: false,
            missingAssertions: ["sourceUnavailable"],
          }],
        passes: [{
          phase: "FIRST_PASS",
          retrievedAt: withinWindow(request?.at),
          observedHash: null,
          outcome: "FAILED",
          failures: [{
            role: "PRIMARY",
            code: capture.transportError?.code || "CANDIDATE_FETCH_FAILED",
            httpStatus,
            finalHost: null,
          }],
        }],
      },
      queueItems: [],
    },
  };
}

function totalsFor(status, bindings = []) {
  return Object.fromEntries(OBSERVATION_STATUS_NAMES.map((name) => [
    name,
    name === status ? 1 : (name === "BINDING_MISS" ? bindings.filter((binding) => !binding.ok).length : 0),
  ]));
}

function registrationDocument({ evaluation, provenance, asOf, candidateDirectory }) {
  return {
    schemaVersion: 1,
    type: CANDIDATE_REGISTRATION_TYPE,
    surfaceId: APPLE_CARD_PILOT.surfaceId,
    recordId: APPLE_CARD_PILOT.recordId,
    recordValueHash: evaluation.validation.recordValueHash,
    operationalRecordValueHash: evaluation.validation.operationalRecordValueHash,
    proofTargetHash: evaluation.validation.proofTargetHash,
    evidenceRowsHash: evaluation.validation.evidenceRowsHash,
    captureContentHash: provenance.contentHash,
    captureReceiptHash: provenance.receiptHash,
    sourceId: provenance.sourceId,
    sourceRegistryHash: provenance.sourceRegistryHash,
    sourceRole: provenance.sourceRole,
    requestedUrl: provenance.requestedUrl,
    finalUrl: provenance.finalUrl,
    // The rest of the capture citation, so a later run can re-read the exact
    // stored bytes through the runtime's own verification and rebuild the
    // candidate capability instead of trusting this document's conclusions.
    captureObjectHash: provenance.objectHash,
    captureByteLength: provenance.byteLength,
    captureRetrievedAt: provenance.retrievedAt,
    captureSelectorRef: provenance.selectorRef,
    observedAt: evaluation.validation.observedAt,
    expiresAt: evaluation.validation.expiresAt,
    asOf,
    candidateDirectory: candidateDirectory ?? null,
    authoritativeCredit: "NONE",
    installed: false,
    signed: false,
    published: false,
    scheduled: false,
    paidExecution: false,
  };
}

/**
 * Report retained request exposure without turning an unreadable journal into
 * an exact debit. The runtime validator is authoritative: only an
 * `openRequests` result establishes a readable, valid lifecycle whose started
 * and unsettled request identities can be counted. Every other unresolved
 * result is explicitly unknown, including a missing journal.
 */
export function unresolvedExposure(state) {
  const journals = inflightJournals(state);
  const unresolved = journals.filter((journal) => journal.unresolvedReason !== null);
  const known = unresolved.filter((journal) => journal.unresolvedReason === "openRequests");
  const unknown = unresolved.filter((journal) => journal.unresolvedReason !== "openRequests");
  let knownRequests = 0;
  for (const journal of known) {
    const open = new Set();
    for (const line of journal.text.slice(0, -1).split("\n")) {
      const event = JSON.parse(line);
      if (event.type === "STARTED") open.add(event.id);
      else if (event.type === "SETTLED") open.delete(event.id);
    }
    knownRequests += open.size;
  }
  return {
    namespaces: unresolved.length,
    knownRequests,
    unknownAccounting: {
      namespaces: unknown.length,
      reasons: unknown.map((journal) => journal.unresolvedReason),
    },
    attemptIds: unresolved.map((journal) => journal.attemptId),
    reasons: unresolved.map((journal) => journal.unresolvedReason),
  };
}

/**
 * Compare a candidate directory against the exact bytes a branded capability
 * would write there.
 *
 * Nothing is read out of the files as a claim about themselves: the expected
 * content comes from the capability, which comes from the stored capture and
 * the registration. A directory is PRESENT only when it holds exactly the
 * expected names with exactly the expected bytes.
 *
 * An interrupted write leaves a prefix of a file it was appending, and leaves
 * later files absent. That is the only damage this owns: every present entry is
 * either byte-identical to what we would write or a strict prefix of it, and
 * there is nothing else in the directory. Anything else — an altered document,
 * an extra file — belongs to something this run must not touch.
 */
function candidateOutputState(directory, expectedDocuments, { claimed = false } = {}) {
  if (!directory) return { state: "NONE" };
  if (!expectedDocuments) return { state: "UNVERIFIABLE" };
  let entries;
  try {
    entries = fs.readdirSync(directory, { withFileTypes: true });
  } catch (error) {
    if (error?.code === "ENOENT") return { state: "MISSING" };
    return { state: "FOREIGN", reason: "OUTPUT_DIRECTORY_UNREADABLE" };
  }
  // The directory exists. Content can say whether it is intact; only a claim
  // can say whether it is ours, and without one nothing here may be reclaimed.
  if (!claimed) return { state: "FOREIGN", reason: "OUTPUT_DIRECTORY_NOT_CLAIMED" };
  const expectedNames = Object.keys(expectedDocuments);
  const unexpected = entries
    .map((entry) => entry.name)
    .filter((name) => !expectedNames.includes(name));
  if (unexpected.length > 0) {
    return { state: "FOREIGN", reason: "UNEXPECTED_ENTRY", entries: unexpected.sort() };
  }
  if (entries.some((entry) => !entry.isFile())) {
    return { state: "FOREIGN", reason: "UNEXPECTED_ENTRY_TYPE" };
  }
  const complete = [];
  const partial = [];
  const absent = [];
  for (const name of expectedNames) {
    const file = path.join(directory, name);
    let actual;
    try {
      actual = fs.readFileSync(file, "utf8");
    } catch (error) {
      if (error?.code === "ENOENT") {
        absent.push(name);
        continue;
      }
      return { state: "FOREIGN", reason: "OUTPUT_FILE_UNREADABLE", entries: [name] };
    }
    const expected = expectedDocuments[name];
    if (actual === expected) complete.push(name);
    else if (expected.startsWith(actual)) partial.push(name);
    else return { state: "FOREIGN", reason: "CONTENT_DOES_NOT_MATCH_REGISTERED_CANDIDATE", entries: [name] };
  }
  // MISSING means the directory itself is gone. A claimed directory holding
  // none of its documents is not missing: it is an allocation this system made
  // and was interrupted before it could write anything, and it is recoverable.
  if (partial.length === 0 && absent.length === 0) return { state: "PRESENT" };
  return { state: "INCOMPLETE", complete, partial, absent };
}

/**
 * Put the validated candidate on disk, after its registration is durable.
 *
 * The writer is still the only thing that produces output and still demands a
 * branded capability and a new path, so this cannot overwrite anything. A
 * directory that already holds this exact candidate is already materialized; a
 * directory holding anything else belongs to something this run must not touch.
 */
export const OUTPUT_CLAIM_DIRECTORY = "candidate-output-claims";
const OUTPUT_CLAIM_TYPE = "catalog-record-candidate-output-claim";

function claimRoot(state) {
  return path.join(state.stateRoot, OUTPUT_CLAIM_DIRECTORY);
}

function outputPathError(code, message, directory) {
  const error = new Error(message + ": " + directory);
  error.code = code;
  return error;
}

/**
 * Refuse a path this run cannot reason about before it touches anything.
 *
 * A symlinked parent means the directory name does not identify the bytes it
 * resolves to, and a symlinked output root would let a claim about one path
 * authorize deletion in another. Content validation, however exact, must never
 * be what authorizes following a link.
 */
function assertSafeOutputPath(directory) {
  const resolved = path.resolve(directory);
  const parent = path.dirname(resolved);
  let realParent;
  try {
    realParent = fs.realpathSync(parent);
  } catch {
    throw outputPathError("CANDIDATE_OUTPUT_PATH_UNSAFE", "candidate output parent is not a real directory", parent);
  }
  if (realParent !== parent) {
    throw outputPathError("CANDIDATE_OUTPUT_PATH_UNSAFE", "candidate output parent resolves elsewhere", parent);
  }
  let stat;
  try {
    stat = fs.lstatSync(resolved);
  } catch (error) {
    if (error?.code === "ENOENT") return { resolved, realParent, exists: false };
    throw outputPathError("CANDIDATE_OUTPUT_PATH_UNSAFE", "candidate output path is unreadable", resolved);
  }
  if (stat.isSymbolicLink() || !stat.isDirectory()) {
    throw outputPathError("CANDIDATE_OUTPUT_PATH_UNSAFE", "candidate output path is not a real directory", resolved);
  }
  return { resolved, realParent, exists: true };
}

/**
 * Record, exclusively and durably, that this attempt allocated this directory.
 *
 * The claim is written from inside the writer's allocation hook, so it can only
 * exist for a path this process created with an exclusive `mkdir`. It lives in
 * the state root rather than in the output, which keeps the candidate document
 * definition exactly as it is, and it binds the directory to the attempt, the
 * registered record value and the digests of the documents that belong there.
 */
function expectedDocumentHashes(state, expected) {
  return Object.fromEntries(
    Object.entries(expected).map(([name, body]) => [name, state.runtime.sha256Hex(body)]));
}

/**
 * Whether a claim describes exactly this state, this directory and these
 * documents. Anything else proves nothing, whoever wrote it.
 */
function claimDescribes(claim, state, directory, hashes) {
  return claim?.type === OUTPUT_CLAIM_TYPE
    && claim.stateRoot === state.stateRoot
    && claim.directory === directory
    && claim.realParent === path.dirname(directory)
    && JSON.stringify(claim.documentHashes) === JSON.stringify(hashes);
}

function writeOutputClaim(state, { attemptId, directory, realParent, validation, expected }) {
  const root = claimRoot(state);
  fs.mkdirSync(root, { recursive: true, mode: 0o700 });
  const claim = {
    schemaVersion: 1,
    type: OUTPUT_CLAIM_TYPE,
    attemptId,
    stateRoot: state.stateRoot,
    directory,
    realParent,
    recordValueHash: validation.recordValueHash,
    evidenceRowsHash: validation.evidenceRowsHash,
    documentHashes: Object.fromEntries(
      Object.entries(expected).map(([name, body]) => [name, state.runtime.sha256Hex(body)])),
    claimedAt: new Date().toISOString(),
  };
  const body = JSON.stringify(claim, null, 2) + "\n";
  const file = path.join(root, attemptId + ".json");
  // Recovering an attempt's own partial output re-allocates the directory, so
  // this attempt may already hold a claim for it. An existing claim that still
  // describes exactly this directory and these documents is the ownership
  // record and is kept; one that describes something else is not overwritten.
  let existing = null;
  try {
    existing = JSON.parse(fs.readFileSync(file, "utf8"));
  } catch (error) {
    if (error?.code !== "ENOENT") {
      throw outputPathError("CANDIDATE_OUTPUT_CLAIM_UNREADABLE", "existing output claim is unreadable", file);
    }
  }
  if (existing) {
    if (claimDescribes(existing, state, directory, claim.documentHashes)) return existing;
    throw outputPathError(
      "CANDIDATE_OUTPUT_CLAIM_CONFLICT", "an existing output claim describes different output", file);
  }
  const descriptor = fs.openSync(file, "wx", 0o600);
  try {
    fs.writeSync(descriptor, body);
    fs.fsyncSync(descriptor);
  } finally {
    fs.closeSync(descriptor);
  }
  return claim;
}

/**
 * The claim, if any, that proves this state allocated this directory for
 * exactly these documents. A claim that no longer describes the expected
 * content, or whose parent has moved, proves nothing and is not returned.
 */
function findOutputClaim(state, directory, expected) {
  const root = claimRoot(state);
  let names;
  try {
    names = fs.readdirSync(root);
  } catch {
    return null;
  }
  const wanted = expectedDocumentHashes(state, expected);
  for (const name of names.sort()) {
    let claim;
    try {
      claim = JSON.parse(fs.readFileSync(path.join(root, name), "utf8"));
    } catch {
      continue;
    }
    if (claimDescribes(claim, state, directory, wanted)) return claim;
  }
  return null;
}

function outputConflict(directory, existing) {
  const error = new Error(
    "candidate output path holds content this run did not write ("
    + (existing.reason || existing.state) + "): " + directory);
  error.code = "CANDIDATE_OUTPUT_CONFLICT";
  error.entries = existing.entries || [];
  return error;
}

/**
 * Reclaim a directory this run proved is its own partial output.
 *
 * Every entry was checked byte-for-byte first: each is either exactly what the
 * writer produces or a strict prefix of it, and nothing else is present. Only
 * those files are removed, so no foreign byte can reach this path, and the
 * writer then produces the whole output normally rather than a second
 * implementation patching the gap.
 */
function reclaimOwnedPartialOutput(directory, existing) {
  const reclaimed = [...existing.complete, ...existing.partial].sort();
  // Last check before the only destructive step in this module: every entry
  // must still be an ordinary file at the moment it is removed.
  for (const name of reclaimed) {
    const file = path.join(directory, name);
    const stat = fs.lstatSync(file);
    if (stat.isSymbolicLink() || !stat.isFile()) {
      throw outputPathError("CANDIDATE_OUTPUT_PATH_UNSAFE", "candidate output entry is not a real file", file);
    }
  }
  for (const name of reclaimed) fs.rmSync(path.join(directory, name));
  fs.rmdirSync(directory);
  return reclaimed;
}

/**
 * Put the validated candidate on disk, after its registration is durable.
 *
 * Ownership is settled before content is even looked at. A directory that
 * already exists is this system's only if a claim proves this state allocated
 * it for exactly these documents; without that claim it belongs to somebody
 * else no matter what it contains, including when it contains exactly the right
 * bytes. A path that does not exist yet is safe to allocate, because the
 * writer's `mkdir` is exclusive and cannot take over anything.
 */
function materializeCandidateOutput({
  state, attemptId = null, directory, validation, onAllocated = null, onFileWritten = null,
}) {
  const expected = catalogRecordCandidateDocuments(validation);
  const safe = assertSafeOutputPath(directory);
  const resolved = safe.resolved;
  const claim = safe.exists ? findOutputClaim(state, resolved, expected) : null;
  if (safe.exists && !claim) {
    throw outputPathError(
      "CANDIDATE_OUTPUT_UNCLAIMED",
      "candidate output path exists and this state has no claim to it",
      resolved);
  }
  const existing = candidateOutputState(resolved, expected, { claimed: Boolean(claim) });
  if (existing.state === "PRESENT") {
    return { directory: resolved, files: Object.keys(expected), reused: true, reclaimed: [], claimed: true };
  }
  if (existing.state === "FOREIGN") throw outputConflict(resolved, existing);
  const reclaimed = existing.state === "INCOMPLETE"
    ? reclaimOwnedPartialOutput(resolved, existing)
    : [];
  return {
    ...writeCatalogRecordCandidate({
      directory: resolved,
      validation,
      // The claim is written from inside the allocation hook, so it exists only
      // for a directory this process exclusively created. A recovery reuses the
      // claim the original attempt made and writes none.
      onAllocated: attemptId
        ? () => {
          writeOutputClaim(state, {
            attemptId, directory: resolved, realParent: safe.realParent, validation, expected,
          });
          onAllocated?.(resolved);
        }
        : onAllocated,
      onFileWritten,
    }),
    reused: false,
    reclaimed,
    claimed: true,
  };
}

/**
 * Re-materialize output for a registration whose recorded directory is gone.
 *
 * Nothing is copied and nothing is trusted: the stored capture is re-read
 * through `readVerifiedCandidateCapture`, the proposal is derived from those
 * bytes again, and the candidate capability is validated again. A repair that
 * cannot reproduce the registered record value hash refuses rather than writing
 * something that merely looks right.
 */
async function rebuildRegisteredCandidate({ root, runtime, state, operationalContext, registration }) {
  const { ledger } = state;
  const source = syntheticAppleCardSource(registration.requestedUrl, {
    sourceId: registration.sourceId,
  });
  const citation = {
    sourceId: registration.sourceId,
    sourceRole: registration.sourceRole,
    requestedUrl: registration.requestedUrl,
    finalUrl: registration.finalUrl,
    contentHash: registration.captureContentHash,
    objectHash: registration.captureObjectHash,
    byteLength: registration.captureByteLength,
    retrievedAt: registration.captureRetrievedAt,
    selectorRef: registration.captureSelectorRef,
    receiptHash: registration.captureReceiptHash,
  };
  const verified = runtime.readVerifiedCandidateCapture(ledger, source, citation);
  const evaluation = await evaluateCapturedRecord({
    root,
    operationalContext,
    capture: { source, citation, receipt: verified.receipt, bytes: verified.bytes, accounting: null },
    directory: undefined,
  });
  if (evaluation.outcome !== CONNECTED_CAPTURE_OUTCOMES.VERIFIED_CANDIDATE
    || evaluation.validation.recordValueHash !== registration.recordValueHash) {
    const error = new Error("stored capture no longer reproduces the registered candidate");
    error.code = "CANDIDATE_REPAIR_MISMATCH";
    throw error;
  }
  return { evaluation, validation: evaluation.validation };
}

/**
 * Re-materialize output for a registration whose recorded directory is gone or
 * only partly written, using the capability rebuilt above.
 */
function repairRegisteredOutput({ state, registration, attemptId, validation }) {
  if (typeof attemptId !== "string" || attemptId.length === 0) {
    throw outputPathError(
      "CANDIDATE_REPAIR_ATTEMPT_UNKNOWN",
      "repair requires the attempt the ledger says registered this output",
      registration.candidateDirectory);
  }
  return materializeCandidateOutput({
    state,
    // The trusted identity is the attempt the ledger records as having
    // published this registration, not anything the registration document says
    // about itself. A repair that allocates the directory must record the claim
    // under it, or the next cycle will correctly refuse its own output.
    attemptId,
    directory: registration.candidateDirectory,
    validation,
  });
}

/**
 * Classify every registered candidate's output against the bytes its own
 * capability would produce. Expected content is rebuilt from the stored capture
 * through the same validation the writer requires, so this cannot be satisfied
 * by a file describing itself.
 */
async function inspectRegisteredOutputs({ root, runtime, state, operationalContext, registered }) {
  const results = [];
  for (const entry of registered) {
    const directory = entry.document.candidateDirectory;
    if (!directory) {
      results.push({ entry, state: "NONE" });
      continue;
    }
    let expected = null;
    let validation = null;
    try {
      const rebuilt = await rebuildRegisteredCandidate({
        root, runtime, state, operationalContext, registration: entry.document,
      });
      validation = rebuilt.validation;
      expected = catalogRecordCandidateDocuments(validation);
    } catch (error) {
      results.push({ entry, state: "UNVERIFIABLE", error });
      continue;
    }
    let safe;
    try {
      safe = assertSafeOutputPath(directory);
    } catch (error) {
      results.push({ entry, validation, state: "UNSAFE", error });
      continue;
    }
    const claim = safe.exists ? findOutputClaim(state, safe.resolved, expected) : null;
    results.push({
      entry,
      validation,
      claim,
      ...candidateOutputState(safe.resolved, expected, { claimed: Boolean(claim) }),
    });
  }
  return results;
}

/**
 * One durable cycle for one record.
 *
 * The order is the runtime's: recover first, decide whether the work is due,
 * then open an attempt and its namespace, capture under the gate that namespace
 * owns, record what was observed, and only then let the shared accounting
 * validator decide whether anything may be finalized at all.
 */
export async function runDurableRecordCycle({
  root = ROOT,
  runtime,
  state,
  fixtureBody = null,
  candidateDirectory = null,
  recheck = false,
  // Whether this cycle owns the source registry. Standalone A3 qualification
  // does; a caller scheduling from an established registry does not, and
  // re-imposing the synthetic manifest there would deactivate every source
  // absent from it and overwrite persisted surface cadence.
  syncRegistry = true,
  crashOnUnresolvedAccounting = false,
  journalSourceId = null,
  cycleNow = null,
  fault = null,
  onAfterBegin = null,
  sourceId = SYNTHETIC_SOURCE_ID,
} = {}) {
  const { ledger, publisher } = state;
  // Ownership is asserted before anything reads or mutates durable state. The
  // lock itself was taken when the state was opened, ahead of the ledger; a
  // state opened for inspection has none and is refused here, not later.
  state.assertOwned("run a durable cycle");
  const injectFault = (name) => {
    if (fault !== name) return;
    const error = new Error("injected qualification fault at " + name);
    error.code = "FAULT_" + name.toUpperCase().replace(/[^A-Z0-9]/g, "_");
    throw error;
  };
  // The cycle clock decides only whether work is due. It never reaches the
  // evidence evaluator, the binding or any artifact, so no value of it can make
  // historical synthetic evidence current or earn credit.
  const cycleClock = cycleNow
    ? { now: new Date(cycleNow).toISOString(), source: "supplied" }
    : { now: new Date().toISOString(), source: "real" };
  const cleanups = [];
  const fixtureCalls = runtime.installControlledNetwork(
    { after: (fn) => cleanups.push(fn) },
    { body: fixtureBody ?? process.env.ADMISSION_NETWORK_BODY ?? runtime.defaultFixtureBody },
  );
  let attempt = null;
  try {
    // Recovery runs before any new work, so an interrupted attempt is resolved
    // by the runtime's own rules rather than raced by this one.
    const recovery = runtime.reconcileStartupAttempts({ ledger, publisher });
    const operationalContext = await loadPilotContext({ root, pilot: APPLE_CARD_PILOT });
    const declaredSourceUrl = operationalContext.proofPolicy.sourceUrlValues[0];
    const asOf = pilotClock(operationalContext).asOf;
    const source = syntheticAppleCardSource(declaredSourceUrl, { sourceId });
    if (syncRegistry) ledger.syncManifest(syntheticDurableManifest(runtime, source));
    const exposure = unresolvedExposure(state);
    const base = {
      credit: CONNECTED_CAPTURE_CREDIT_NOTICE,
      pilot: APPLE_CARD_PILOT,
      sourceId,
      declaredSourceUrl,
      asOf,
      cycleClock,
      ownership: state.ownership,
      recovery,
      unresolvedExposure: exposure,
      operationalRecordValueHash: sha256Canonical(operationalContext.operationalRecord.value),
    };
    const registered = readRegisteredCandidates(state)
      .filter((entry) => entry.sha256Verified
        && entry.surfaceId === APPLE_CARD_PILOT.surfaceId
        && entry.recordId === APPLE_CARD_PILOT.recordId);

    // Durable state that registered a candidate but has no output on disk is
    // inconsistent, and repairing it is replay: it re-reads stored bytes and
    // makes no request. That takes precedence over starting new work.
    //
    // A recorded output path that exists but holds something else is a
    // different inconsistency, and not one this run may resolve by writing: it
    // refuses and leaves those bytes exactly as they are.
    const outputStates = await inspectRegisteredOutputs({
      root, runtime, state, operationalContext, registered,
    });
    const unsafe = outputStates.find((item) => item.state === "UNSAFE");
    if (unsafe) throw unsafe.error;
    const unverifiable = outputStates.find((item) => item.state === "UNVERIFIABLE");
    if (unverifiable) {
      const error = new Error(
        "registered candidate output cannot be verified: "
        + String(unverifiable.error?.message || unverifiable.error));
      error.code = "CANDIDATE_OUTPUT_UNVERIFIABLE";
      throw error;
    }
    const foreign = outputStates.find((item) => item.state === "FOREIGN");
    if (foreign) throw outputConflict(foreign.entry.document.candidateDirectory, foreign);
    const damaged = outputStates.find((item) => item.state === "MISSING" || item.state === "INCOMPLETE");
    if (damaged) {
      const repaired = repairRegisteredOutput({
        state,
        registration: damaged.entry.document,
        attemptId: damaged.entry.attemptId,
        validation: damaged.validation,
      });
      return {
        ...base,
        outcome: DURABLE_LIFECYCLE_OUTCOMES.REPAIRED_CANDIDATE_OUTPUT,
        reason: damaged.state === "MISSING"
          ? "REGISTERED_OUTPUT_WAS_MISSING"
          : "REGISTERED_OUTPUT_WAS_INCOMPLETE",
        repaired: {
          state: damaged.state,
          reclaimedFiles: repaired.reclaimed,
          files: repaired.files,
        },
        replay: true,
        retry: null,
        attemptId: null,
        accounting: null,
        capture: null,
        observation: null,
        derived: damaged.validation ? { recordValueHash: damaged.validation.recordValueHash } : null,
        registration: {
          ...damaged.entry.document,
          attemptId: damaged.entry.attemptId,
          directory: repaired.directory,
          files: repaired.files,
        },
        retention: null,
        fixtureCalls: fixtureCalls.map((call) => ({ host: call.host, path: call.path })),
      };
    }

    const covering = registered.find((entry) => Date.parse(cycleClock.now) < Date.parse(entry.expiresAt));
    if (covering && !recheck) {
      // The work this cycle would do is already registered and has not expired.
      // Repeating it would spend a request and register a second copy of the
      // same conclusion, which is exactly what durable state exists to prevent.
      return {
        ...base,
        outcome: DURABLE_LIFECYCLE_OUTCOMES.ALREADY_COMPLETE_NOT_DUE,
        reason: "REGISTERED_CANDIDATE_NOT_EXPIRED",
        // Replay: the conclusion already exists and no request is made. This is
        // categorically different from the retry below, which does spend a
        // request because the last one is unaccounted for.
        replay: true,
        retry: null,
        attemptId: null,
        accounting: null,
        capture: null,
        observation: null,
        derived: null,
        retention: null,
        registration: {
          attemptId: covering.attemptId,
          recordValueHash: covering.recordValueHash,
          expiresAt: covering.expiresAt,
          directory: covering.document.candidateDirectory,
        },
        fixtureCalls: fixtureCalls.map((call) => ({ host: call.host, path: call.path })),
      };
    }
    // A prior request that was durably started and never settled does not make
    // the work replayable: nothing knows whether it reached the source. The
    // next cycle is a fresh, bounded retry that carries that exposure forward,
    // and past the cap it refuses rather than spending another request.
    const retry = exposure.namespaces > 0
      ? {
        authorized: exposure.unknownAccounting.namespaces === 0
          && exposure.namespaces < MAXIMUM_UNRESOLVED_NAMESPACES,
        reason: exposure.unknownAccounting.namespaces > 0
          ? "UNKNOWN_REQUEST_ACCOUNTING"
          : "PRIOR_REQUEST_UNRESOLVED",
        unresolvedNamespaces: exposure.namespaces,
        unresolvedRequests: exposure.knownRequests,
        unknownAccounting: exposure.unknownAccounting,
        priorAttemptIds: exposure.attemptIds,
        maximumUnresolvedNamespaces: MAXIMUM_UNRESOLVED_NAMESPACES,
      }
      : null;
    if (retry && !retry.authorized) {
      const error = new Error(
        retry.reason === "UNKNOWN_REQUEST_ACCOUNTING"
          ? "this state carries unknown request accounting; refusing to start another"
          : "this state carries " + exposure.namespaces + " unresolved request namespaces; refusing to start another");
      error.code = retry.reason === "UNKNOWN_REQUEST_ACCOUNTING"
        ? "UNKNOWN_REQUEST_ACCOUNTING"
        : "UNRESOLVED_EXPOSURE_LIMIT";
      throw error;
    }
    attempt = ledger.beginAttempt({
      runKind: "DIAGNOSTIC",
      epoch: new Date().toISOString().slice(0, 10),
      sourceIds: [sourceId],
    });
    const attemptNamespace = publisher.begin(attempt.attemptId);
    // The exact window the review exploited: an attempt exists and is RUNNING,
    // but nothing has been observed yet. Qualification pauses here to prove a
    // contender cannot reach this state.
    if (onAfterBegin) await onAfterBegin({ attemptId: attempt.attemptId, attemptNamespace });
    // The gate allocates its own capture root exclusively, so the parent must
    // already exist and the leaf must not: one attempt's raw diagnostic bodies
    // can never land in another's.
    const diagnosticCaptureRoot = path.join(state.stateRoot, "diagnostic-http");
    fs.mkdirSync(diagnosticCaptureRoot, { recursive: true, mode: 0o700 });
    const admission = runtime.createRequestAdmissionControl(attemptNamespace, {
      kind: "DIAGNOSTIC",
      captureRoot: path.join(diagnosticCaptureRoot, attempt.attemptId),
    });
    const snapshot = ledger.sourceSnapshot(sourceId);
    const capture = await captureThroughAdmission({
      runtime,
      ledger,
      admission,
      source,
      url: declaredSourceUrl,
      journalSourceId,
    });
    const { observation } = observationFor({
      runtime,
      capture,
      accounting: capture.accounting,
      attempt,
      snapshot,
      sourceId,
    });
    ledger.recordObservation(attempt.attemptId, observation);
    // Nothing below this line may run on unsettled accounting. The validator is
    // the runtime's, shared with retention, and it throws before any candidate
    // is validated, registered, committed or published.
    const accounting = runtime.assertResolvedRequestAccounting({
      ledger,
      attempt,
      attemptNamespace,
    });
    const evaluation = capture.citation && capture.bytes
      ? await evaluateCapturedRecord({ root, operationalContext, capture, directory: undefined })
      : null;
    const provenance = capture.citation ? captureProvenance(capture) : null;
    const decision = decide({ evaluation, provenance, registered, capture, runtime, observation });
    // The registration records the output path it intends to produce, and the
    // output itself is written only after that registration is published. A
    // failure anywhere in between therefore leaves no orphan directory, and the
    // recorded intent is what lets a later cycle repair a missing one.
    const registration = decision.outcome === DURABLE_LIFECYCLE_OUTCOMES.REGISTERED_CANDIDATE
      ? registrationDocument({
        evaluation,
        provenance,
        asOf,
        candidateDirectory: candidateDirectory ? path.resolve(candidateDirectory) : null,
      })
      : null;
    if (registration && registration.candidateDirectory) {
      // Refuse before anything is committed if the intended path is unsafe, or
      // already exists without a claim proving this state allocated it. A path
      // that merely holds the right bytes is still somebody else's.
      const expected = catalogRecordCandidateDocuments(evaluation.validation);
      const safe = assertSafeOutputPath(registration.candidateDirectory);
      if (safe.exists) {
        const claim = findOutputClaim(state, safe.resolved, expected);
        if (!claim) {
          throw outputPathError(
            "CANDIDATE_OUTPUT_UNCLAIMED",
            "candidate output path exists and this state has no claim to it",
            safe.resolved);
        }
        const existing = candidateOutputState(safe.resolved, expected, { claimed: true });
        if (existing.state === "FOREIGN") throw outputConflict(safe.resolved, existing);
      }
    }

    const retentionPins = ledger.retentionPins();
    const captureRetention = runtime.pruneUntrustedCaptures(state.stateRoot, new Date(), {
      pins: retentionPins,
    });
    const operationalRetention = runtime.pruneOperationalArtifacts(state.stateRoot, new Date(), {
      pins: retentionPins,
      activeAttemptIds: [attempt.attemptId],
    });
    const issueCodes = runtime.retentionIssueCodes(captureRetention, operationalRetention);
    const retentionHealth = runtime.buildRetentionHealthReport({
      attemptId: attempt.attemptId,
      checkedAt: new Date().toISOString(),
      capture: captureRetention,
      operational: operationalRetention,
    });
    for (const reasonCode of issueCodes) {
      ledger.enqueueControlEvent({
        category: "RETENTION_DUE",
        severity: runtime.retentionSeverity(reasonCode),
        sourceId: null,
        factId: null,
        surfaceId: null,
        payload: { reasonCode },
      });
    }

    state.assertOwned("artifact registration");
    injectFault("artifact-write");
    if (registration) {
      publisher.writeArtifact(attempt.attemptId, CANDIDATE_ARTIFACT_NAME, registration);
    }
    publisher.writeArtifact(attempt.attemptId, "retention-health.json", retentionHealth);
    // The work plan and the commit preview are read at the same moment, because
    // the runtime's commit check compares the summary against durable state as
    // it stands then, not as it stood earlier in the run.
    const discoveredSurfaceIds = [SYNTHETIC_SURFACE_ID];
    const workPlan = ledger.buildWorkPlan({
      discoveredSurfaceIds,
      ignoreAttemptId: attempt.attemptId,
    });
    const preview = ledger.previewAttemptCommitState(attempt.attemptId, { discoveredSurfaceIds });
    const summary = {
      durationMs: 1,
      totals: totalsFor(observation.status, observation.evidence.bindings),
      fullCurrent: preview.currentness.fullyCurrent,
      backlogCount: preview.currentness.openEventCount,
    };
    publisher.writeArtifact(attempt.attemptId, "work-plan.json", {
      ...workPlan,
      currentness: preview.currentness,
    });
    publisher.writeArtifact(attempt.attemptId, "run-summary.json", {
      ...summary,
      outcome: decision.outcome,
      reason: decision.reason,
    });
    // Only the exact journal bytes the validator judged are registered.
    publisher.writeArtifact(
      attempt.attemptId, runtime.REQUEST_JOURNAL_NAME, accounting.text, "text/plain");
    state.assertOwned("commit");
    injectFault("commit");
    ledger.commitAttempt(attempt.attemptId, summary);
    state.assertOwned("publication");
    injectFault("publish");
    const published = publisher.publish(attempt.attemptId);
    // Output is the last thing to appear. Everything above it is durable and
    // recoverable; if this step fails, the next cycle repairs it from the
    // published registration without making a request.
    injectFault("materialize");
    const written = registration && registration.candidateDirectory
      ? materializeCandidateOutput({
        state,
        attemptId: attempt.attemptId,
        directory: registration.candidateDirectory,
        validation: evaluation.validation,
        // `allocate` stops the writer immediately after the exclusive mkdir and
        // the claim it records there; `materialize-partial` stops it between its
        // real file writes. Both are states this system has to survive and
        // neither can be produced from outside the writer.
        onAllocated: fault === "allocate" ? () => injectFault("allocate") : null,
        onFileWritten: fault === "materialize-partial"
          ? (name) => { if (name === "candidate.json") injectFault("materialize-partial"); }
          : null,
      })
      : null;

    return {
      ...base,
      outcome: decision.outcome,
      reason: decision.reason,
      fieldPath: decision.fieldPath ?? null,
      replay: false,
      retry,
      attemptId: attempt.attemptId,
      accounting: capture.accounting,
      capture: provenance,
      transport: decision.transport ?? null,
      observation: { status: observation.status, observedHash: observation.observedHash },
      derived: evaluation?.derived ?? null,
      applied: evaluation?.result?.applied ?? null,
      binding: evaluation?.binding ?? null,
      validation: evaluation?.validation ? { ...evaluation.validation } : null,
      registration: registration
        ? { ...registration, directory: written?.directory ?? null, files: written?.files ?? [] }
        : null,
      retention: {
        capture: captureRetention,
        operational: operationalRetention,
        issueCodes,
        healthCanonicalHash: retentionHealth.reportCanonicalHash,
      },
      summary,
      publishedArtifactPath: published.artifactPath,
      fixtureCalls: fixtureCalls.map((call) => ({ host: call.host, path: call.path })),
    };
  } catch (error) {
    // A crash leaves the attempt RUNNING on purpose: that is the state a killed
    // process leaves behind, and the next run's startup recovery is what
    // resolves it. An ordinary failure fails the attempt closed, exactly as the
    // runtime entry does.
    if (crashOnUnresolvedAccounting) throw new DurableLifecycleCrash(error, attempt?.attemptId);
    if (attempt) {
      try {
        ledger.failAttempt(
          attempt.attemptId,
          String(error?.code || "RUN_FAILED").replace(/[^A-Za-z0-9._:-]/g, "_").slice(0, 200),
        );
      } catch {
        // Preserve the original failure.
      }
    }
    throw error;
  } finally {
    for (const cleanup of cleanups) cleanup();
  }
}

/**
 * Which of the runtime's outcomes this cycle reached. Every branch is a refusal
 * with a reason except the one that registers, and the registering branch
 * requires a validated candidate capability that no caller can forge.
 */
function decide({ evaluation, provenance, registered, capture, runtime, observation }) {
  if (!capture.citation || !capture.bytes) {
    const status = Number(capture.accounting.requests.at(-1)?.status || 0);
    const classification = runtime.classifyFetchFailure(
      status, "", capture.transportError?.message || "");
    const retired = RETIRING_CLASSIFICATIONS.has(classification);
    return {
      outcome: retired
        ? DURABLE_LIFECYCLE_OUTCOMES.WITHHELD_SOURCE_BROKEN
        : DURABLE_LIFECYCLE_OUTCOMES.WITHHELD_TRANSPORT_TEMPORARY,
      reason: capture.transportError?.code || "CANDIDATE_CAPTURE_UNAVAILABLE",
      transport: {
        httpStatus: status,
        classification,
        observationStatus: observation.status,
        sourceRetired: retired,
        // A temporary failure leaves the work due; the next cycle checks again
        // rather than treating one bad response as a retirement.
        dueForRecheck: !retired,
        error: capture.transportError,
      },
    };
  }
  if (evaluation.outcome === CONNECTED_CAPTURE_OUTCOMES.QUARANTINED_EXTRACTION
    || evaluation.outcome === CONNECTED_CAPTURE_OUTCOMES.WITHHELD_EVIDENCE
    || evaluation.outcome === CONNECTED_CAPTURE_OUTCOMES.UNCHANGED_NO_CANDIDATE) {
    return {
      outcome: DURABLE_LIFECYCLE_OUTCOMES[evaluation.outcome],
      reason: evaluation.reason,
      fieldPath: evaluation.fieldPath,
    };
  }
  const duplicate = registered.find((entry) =>
    entry.recordValueHash === evaluation.validation.recordValueHash
    && entry.captureContentHash === provenance.contentHash);
  if (duplicate) {
    return {
      outcome: DURABLE_LIFECYCLE_OUTCOMES.ALREADY_REGISTERED_NO_CHANGE,
      reason: "IDENTICAL_CANDIDATE_ALREADY_REGISTERED",
    };
  }
  return { outcome: DURABLE_LIFECYCLE_OUTCOMES.REGISTERED_CANDIDATE, reason: null };
}

function argumentValue(args, flag) {
  const index = args.indexOf(flag);
  if (index < 0) return null;
  const value = args[index + 1];
  if (value === undefined || value.startsWith("--")) throw new Error(`${flag} requires a value`);
  return value;
}

/**
 * Block this process at the handshake until it is released, so a qualification
 * contender meets a genuinely live owner holding the lock. Synchronous on
 * purpose: an owner that yielded here would not be holding anything.
 */
function pauseUntilReleased(handshake, timeoutMs = 120_000) {
  fs.writeFileSync(handshake + ".ready", process.pid + "\n");
  const deadline = Date.now() + timeoutMs;
  const shared = new Int32Array(new SharedArrayBuffer(4));
  while (!fs.existsSync(handshake + ".go")) {
    if (Date.now() > deadline) throw new Error("paused owner was never released");
    Atomics.wait(shared, 0, 0, 25);
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const stateRoot = argumentValue(args, "--state-root");
  if (!stateRoot) throw new Error("--state-root is required");
  const fixtureArgument = argumentValue(args, "--fixture");
  const lockStaleMsArgument = argumentValue(args, "--lock-stale-ms");
  const pauseAfterBegin = argumentValue(args, "--pause-after-begin");
  const runtime = await loadDurableRuntime();
  let state = null;
  try {
    state = openDurableState({
      runtime,
      stateRoot,
      lockStaleMs: lockStaleMsArgument === null ? null : Number(lockStaleMsArgument),
    });
    const result = await runDurableRecordCycle({
      runtime,
      state,
      fixtureBody: fixtureArgument === null
        ? null
        : await buildSyntheticFixtureBody({ overrides: JSON.parse(fixtureArgument) }),
      candidateDirectory: argumentValue(args, "--candidate"),
      recheck: args.includes("--recheck"),
      crashOnUnresolvedAccounting: args.includes("--crash-on-unresolved-accounting"),
      cycleNow: argumentValue(args, "--cycle-clock"),
      fault: argumentValue(args, "--fault"),
      onAfterBegin: pauseAfterBegin ? () => pauseUntilReleased(pauseAfterBegin) : null,
    });
    process.stdout.write(JSON.stringify(result, null, 2) + "\n");
    process.stdout.write("\nDURABLE RECORD CYCLE. Authoritative credit: NONE.\n");
  } catch (error) {
    process.stderr.write(String(error?.code || "RUN_FAILED") + ": " + String(error?.message || error) + "\n");
    process.exitCode = error instanceof DurableLifecycleCrash ? 70 : 1;
  } finally {
    state?.close();
  }
}
