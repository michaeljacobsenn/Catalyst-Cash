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
import { writeCatalogRecordCandidate } from "./catalog-record-candidate.mjs";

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
});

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
    sha256Hex: controlPlane.sha256Hex,
    hashJson: controlPlane.hashJson,
    reconcileStartupAttempts: recovery.reconcileStartupAttempts,
    pruneOperationalArtifacts: retention.pruneOperationalArtifacts,
    pruneUntrustedCaptures: retention.pruneUntrustedCaptures,
    buildRetentionHealthReport: health.buildRetentionHealthReport,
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
    sources: [source],
  };
}

export function openDurableState({ runtime, stateRoot } = {}) {
  const resolved = path.resolve(stateRoot);
  fs.mkdirSync(resolved, { recursive: true, mode: 0o700 });
  const { ledger } = runtime.openVerifiedRuntimeLedger(
    path.join(resolved, "catalog-control.sqlite"),
    { runtimePackageRoot: runtime.root },
  );
  const publisher = new runtime.AttemptPublisher(path.join(resolved, "artifacts"), ledger);
  return {
    runtime,
    ledger,
    publisher,
    stateRoot: resolved,
    close() { ledger.close(); },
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

function inflightJournals(state) {
  const { runtime } = state;
  const root = path.join(state.stateRoot, "artifacts", "inflight");
  if (!fs.existsSync(root)) return [];
  return fs.readdirSync(root, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => {
      const journalPath = path.join(root, entry.name, runtime.REQUEST_JOURNAL_NAME);
      const text = fs.existsSync(journalPath) ? fs.readFileSync(journalPath, "utf8") : null;
      return {
        attemptId: entry.name,
        text,
        unresolvedReason: text === null
          ? "journalUnreadable"
          : runtime.validateAdmissionJournalText(text),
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
          bindings: [],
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
        bindings: [],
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

function totalsFor(status) {
  return Object.fromEntries(OBSERVATION_STATUS_NAMES.map((name) => [name, name === status ? 1 : 0]));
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
    requestedUrl: provenance.requestedUrl,
    finalUrl: provenance.finalUrl,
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
  crashOnUnresolvedAccounting = false,
  sourceId = SYNTHETIC_SOURCE_ID,
} = {}) {
  const { ledger, publisher } = state;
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
    ledger.syncManifest(syntheticDurableManifest(runtime, source));
    const base = {
      credit: CONNECTED_CAPTURE_CREDIT_NOTICE,
      pilot: APPLE_CARD_PILOT,
      sourceId,
      declaredSourceUrl,
      asOf,
      recovery,
      operationalRecordValueHash: sha256Canonical(operationalContext.operationalRecord.value),
    };
    const registered = readRegisteredCandidates(state)
      .filter((entry) => entry.sha256Verified
        && entry.surfaceId === APPLE_CARD_PILOT.surfaceId
        && entry.recordId === APPLE_CARD_PILOT.recordId);
    const covering = registered.find((entry) => Date.parse(asOf) < Date.parse(entry.expiresAt));
    if (covering && !recheck) {
      // The work this cycle would do is already registered and has not expired.
      // Repeating it would spend a request and register a second copy of the
      // same conclusion, which is exactly what durable state exists to prevent.
      return {
        ...base,
        outcome: DURABLE_LIFECYCLE_OUTCOMES.ALREADY_COMPLETE_NOT_DUE,
        reason: "REGISTERED_CANDIDATE_NOT_EXPIRED",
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
    attempt = ledger.beginAttempt({
      runKind: "DIAGNOSTIC",
      epoch: new Date().toISOString().slice(0, 10),
      sourceIds: [sourceId],
    });
    const attemptNamespace = publisher.begin(attempt.attemptId);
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
    const written = decision.outcome === DURABLE_LIFECYCLE_OUTCOMES.REGISTERED_CANDIDATE
      && candidateDirectory
      ? writeCatalogRecordCandidate({ directory: candidateDirectory, validation: evaluation.validation })
      : null;
    const registration = decision.outcome === DURABLE_LIFECYCLE_OUTCOMES.REGISTERED_CANDIDATE
      ? registrationDocument({
        evaluation,
        provenance,
        asOf,
        candidateDirectory: written?.directory ?? null,
      })
      : null;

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
      totals: totalsFor(observation.status),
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
    ledger.commitAttempt(attempt.attemptId, summary);
    const published = publisher.publish(attempt.attemptId);

    return {
      ...base,
      outcome: decision.outcome,
      reason: decision.reason,
      fieldPath: decision.fieldPath ?? null,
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
  if (!value || value.startsWith("--")) throw new Error(`${flag} requires a value`);
  return value;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const stateRoot = argumentValue(args, "--state-root");
  if (!stateRoot) throw new Error("--state-root is required");
  const fixtureArgument = argumentValue(args, "--fixture");
  const runtime = await loadDurableRuntime();
  const state = openDurableState({ runtime, stateRoot });
  try {
    const result = await runDurableRecordCycle({
      runtime,
      state,
      fixtureBody: fixtureArgument === null
        ? null
        : await buildSyntheticFixtureBody({ overrides: JSON.parse(fixtureArgument) }),
      candidateDirectory: argumentValue(args, "--candidate"),
      recheck: args.includes("--recheck"),
      crashOnUnresolvedAccounting: args.includes("--crash-on-unresolved-accounting"),
    });
    process.stdout.write(JSON.stringify(result, null, 2) + "\n");
    process.stdout.write("\nDURABLE RECORD CYCLE. Authoritative credit: NONE.\n");
  } catch (error) {
    process.stderr.write(String(error?.code || "RUN_FAILED") + ": " + String(error?.message || error) + "\n");
    process.exitCode = error instanceof DurableLifecycleCrash ? 70 : 1;
  } finally {
    state.close();
  }
}
