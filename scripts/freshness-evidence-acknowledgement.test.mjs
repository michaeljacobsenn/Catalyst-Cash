// The evidence path, end to end, in a disposable state of its own.
//
// The A3 slice cannot acknowledge an evidence-category row, and the reasons are
// three separate missing pieces rather than one: its observations carry legacy
// capture documents so they are never promotable, its fact contract asserts
// only an identity so nothing substantive can be proved, and its document is
// flat text so there is no catalog scope for a contract to anchor on. This
// suite supplies all three as fixture configuration and drives the whole
// sequence the runtime already defines: capture, extraction and signed
// provenance, evidence submission, registration, acknowledgement, restart, and
// a later due occurrence whose identical content observes UNCHANGED.
//
// EXPLICITLY SYNTHETIC, EXPLICITLY EPHEMERAL. The watcher signing identity is
// generated per fixture in a temporary directory outside this checkout, outside
// the QA evidence tree and outside any production trust store, is trusted by
// exactly one disposable ledger, and is destroyed with it. No operational
// signing authority, owner adoption or production trust change is created here,
// and the accepted baseline this produces exists only inside that ledger.
//
// Scheduling time and receipt time are kept apart on purpose. The occurrence a
// cycle answers is a scheduling identity; the receipt's `retrievedAt` is when
// bytes were actually returned, and it is what the signer key window is checked
// against. Neither is derived from the other.

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { captureThroughAdmission } from "./apple-card-connected-capture.mjs";
import { loadDurableRuntime, openDurableState } from "./apple-card-durable-lifecycle.mjs";
import { runQueuedFreshnessCycle } from "./freshness-a5-integration.mjs";
import { budgetState } from "./freshness-budget-ledger.mjs";
import { readExecutionJournal } from "./freshness-execution-journal.mjs";
import {
  completeIncident,
  incidentPinAttribution,
  loadIncidentGateways,
  openIncidents,
} from "./freshness-incident-completion.mjs";
import {
  EVIDENCE_FACT_ID,
  EVIDENCE_FIELD,
  EVIDENCE_SOURCE_ID,
  EVIDENCE_SURFACE_ID,
  createEphemeralWatcherIdentity,
  discardEphemeralIdentities,
  loadEvidenceRuntime,
  runScopedEvidenceCycle,
  scopedEvidenceHtml,
  scopedEvidenceManifest,
  scopedEvidenceSource,
  scopedEvidencePacket,
  verifiedRuntimeRootHash,
} from "./freshness-evidence-fixture.mjs";
import {
  DIAGNOSTIC_CAPTURE_DIRECTORY,
  MAINTENANCE_RETENTION,
  runStateMaintenance,
} from "./freshness-state-maintenance.mjs";
import { age, cleanupWorkspaces, listing, workspace } from "./freshness-incident-completion.test-fixture.mjs";

const CHECKOUT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const SOURCE_URL = "https://www.apple.com/newsroom/2026/01/chase-to-become-new-issuer-of-apple-card/";
const RATE = "2.25";
const OCCURRENCE_A = "2026-07-10T12:00:00.000Z";
const OCCURRENCE_B = "2026-07-11T12:00:00.000Z";
const POLICY = Object.freeze([{
  sourceId: EVIDENCE_SOURCE_ID,
  surfaceId: EVIDENCE_SURFACE_ID,
  cadenceDays: 1,
  anchorAt: OCCURRENCE_A,
  category: "RECURRING_FRESHNESS",
}]);
const LIMIT = Object.freeze({ daily: 10, monthly: 100 });
const ACKNOWLEDGEMENT = Object.freeze({
  reviewer: "catalog-daily-investigator",
  actor: "catalog-sole-writer",
  decision: "NO_MATERIAL_CHANGE",
  disposition: "VERIFIED_NO_MATERIAL_CHANGE",
  resolutionCode: "BASELINE_VERIFIED_NO_CHANGE",
});

let runtime;
let evidenceRuntime;
let gateways;
let identity;
let space;
let state;
let source;
const cycles = {};
const network = [];
let acknowledgement;

function open() {
  return openDurableState({ runtime, stateRoot: space.stateRoot, ledgerOptions: identity.ledgerOptions });
}

/** One recurring occurrence, executed through the existing runner and journal. */
function occurrence(now) {
  return runQueuedFreshnessCycle({
    runtime,
    state,
    freshnessDirectory: path.join(space.base, "freshness"),
    limit: LIMIT,
    now: Date.parse(now),
    recurringPolicies: POLICY,
    supportedSourceId: EVIDENCE_SOURCE_ID,
    executeRecordCycle: async () => {
      const cycle = await runScopedEvidenceCycle({
        runtime, evidenceRuntime, captureThroughAdmission, identity, state, source,
        url: SOURCE_URL, scheduledFor: now,
      });
      cycles[cycle.attempt.attemptId] = cycle;
      return { ...cycle, outcome: cycle.status, accounting: cycle.capture.accounting };
    },
  });
}

function baselineRows(current = state) {
  return current.ledger.db
    .prepare("SELECT event_id, status, attempt_id FROM events WHERE category='NEW_BASELINE' ORDER BY created_at")
    .all();
}

beforeAll(async () => {
  runtime = await loadDurableRuntime();
  evidenceRuntime = await loadEvidenceRuntime(runtime);
  gateways = await loadIncidentGateways(runtime);
  space = workspace("evidence-ack-");
  fs.mkdirSync(space.stateRoot, { recursive: true, mode: 0o700 });
  identity = createEphemeralWatcherIdentity(evidenceRuntime, {
    stateRoot: space.stateRoot,
    // The sealed package's own verified identity. A placeholder would be
    // overwritten by `verifiedRuntimeLedgerOptions` and every receipt rejected.
    runtimePackageRootHash: verifiedRuntimeRootHash(evidenceRuntime, runtime),
  });
  runtime.installControlledNetwork(
    { after: (fn) => network.push(fn) },
    { body: scopedEvidenceHtml({ value: RATE }) },
  );
  source = scopedEvidenceSource(SOURCE_URL, { value: RATE });
  state = open();
  state.ledger.syncManifest(scopedEvidenceManifest(runtime, source));

  cycles.first = await occurrence(OCCURRENCE_A);
  const row = openIncidents(state).find((event) => event.category === "NEW_BASELINE");
  acknowledgement = completeIncident(state, gateways, row, {
    ...ACKNOWLEDGEMENT, values: { [EVIDENCE_FIELD]: RATE },
  });

  // Restart between the acknowledgement and everything that follows it.
  state.close();
  state = open();
  cycles.replayA = await occurrence(OCCURRENCE_A);
  cycles.second = await occurrence(OCCURRENCE_B);
  cycles.replayB = await occurrence(OCCURRENCE_B);
}, 900_000);

afterAll(() => {
  state?.close();
  for (const restore of network.splice(0)) restore();
  discardEphemeralIdentities();
  cleanupWorkspaces();
});

describe("capture, provenance and submission", () => {
  it("signs the exact bytes the admitted transport returned", () => {
    const first = cycles[Object.keys(cycles).find((key) => key.startsWith("diagnostic-"))];
    expect(first).toBeDefined();
    expect(first.capture.transportError).toBeNull();
    // `admittedResponseBytes` already checked the file against the gate's own
    // journalled digest; this asserts the receipt was derived from those bytes.
    expect(first.signed.persisted.receipt.capture.contentHash)
      .toBe(first.signed.persisted.rawReference.contentHash);
    expect(first.signed.document.rawByteLength).toBe(first.admitted.bytes.length);
    expect(first.signed.persisted.receipt.signer.keyFingerprint)
      .toBe(first.signed.document.signerFingerprint);
    expect(first.signed.persisted.receipt.extraction.runtimePackageRootHash)
      .toBe(verifiedRuntimeRootHash(evidenceRuntime, runtime));
  });

  it("keeps the exact catalog scope the fact contract anchors on", () => {
    const first = cycles[Object.keys(cycles).find((key) => key.startsWith("diagnostic-"))];
    const extract = first.signed.extraction.bytes.toString("utf8");
    expect(extract).toContain(`[section data-catalog-scope="${EVIDENCE_FACT_ID}"]`);
    expect(extract).toContain("[/section]");
    expect(extract).toContain(`${RATE}%`);
    expect(extract.length).toBeGreaterThanOrEqual(source.recipe.minChars);
  });

  it("makes the observation promotable through the ledger's own check", () => {
    const first = cycles[Object.keys(cycles).find((key) => key.startsWith("diagnostic-"))];
    const promotable = state.ledger.assertObservationPromotable({
      observationId: `${first.attempt.attemptId}:${EVIDENCE_SOURCE_ID}`,
      sourceId: EVIDENCE_SOURCE_ID,
      observedHash: first.signed.document.contentHash,
    });
    expect(promotable.documents).toHaveLength(1);
    expect(promotable.documents[0].role).toBe("PRIMARY");
    expect(promotable.documents[0].signerFingerprint).toMatch(/^[a-f0-9]{64}$/);
  });

  it("refuses a claim value that is not in the captured bytes", () => {
    // The contract proves values against the stored extract, so a reviewer's
    // reading that the document does not support cannot be registered.
    const first = cycles[Object.keys(cycles).find((key) => key.startsWith("diagnostic-"))];
    const packet = scopedEvidencePacket(state,
      { eventId: "evt-probe", sourceId: EVIDENCE_SOURCE_ID, attemptId: first.attempt.attemptId,
        observationHash: first.signed.document.contentHash },
      { reviewer: ACKNOWLEDGEMENT.reviewer, decision: "NO_MATERIAL_CHANGE", value: "9.99",
        generatedAt: new Date().toISOString() });
    expect(packet.facts[0].claims.find((claim) => claim.field === EVIDENCE_FIELD).value).toBe("9.99");
    expect(() => gateways.verifyPacketForEvent(state.ledger, "evt-probe", packet, new Date()))
      .toThrow();
  });
});

describe("registration, acknowledgement and the accepted baseline", () => {
  it("registers and acknowledges through the existing contracts", () => {
    expect(acknowledgement.refusal).toBeNull();
    expect(acknowledgement.acknowledged).toBe(true);
    expect(acknowledgement.durable).toMatchObject({
      claimed: true, packetRegistered: true, packetReused: false, acknowledged: true,
      companionsMutated: [],
    });
    const registered = state.ledger.db
      .prepare("SELECT * FROM verified_packets WHERE event_id=?").get(acknowledgement.eventId);
    expect(registered.packet_type).toBe("EVIDENCE");
    expect(registered.decision).toBe("NO_MATERIAL_CHANGE");
    expect(registered.actor).toBe(ACKNOWLEDGEMENT.reviewer);
    const packet = JSON.parse(fs.readFileSync(registered.packet_path, "utf8"));
    expect(packet.facts[0].factId).toBe(EVIDENCE_FACT_ID);
    expect(packet.facts[0].claims.map((claim) => claim.field).sort())
      .toEqual(["canonicalEntityId", EVIDENCE_FIELD].sort());
  });

  it("records the exact disposition, resolution and reviewer separation", () => {
    const row = state.ledger.getEvent(acknowledgement.eventId);
    expect(row.status).toBe("ACKNOWLEDGED");
    expect(row.disposition).toBe("VERIFIED_NO_MATERIAL_CHANGE");
    expect(row.payload.resolutionCode).toBe("BASELINE_VERIFIED_NO_CHANGE");
    // The runtime's own separation: the actor that acknowledges is not the
    // reviewer that submitted. Read from the durable row, which is where the
    // ledger records it.
    const stored = state.ledger.db
      .prepare("SELECT actor, evidence_packet_hash FROM events WHERE event_id=?")
      .get(acknowledgement.eventId);
    expect(stored.actor).toBe(ACKNOWLEDGEMENT.actor);
    expect(stored.actor).not.toBe(ACKNOWLEDGEMENT.reviewer);
    expect(stored.evidence_packet_hash).toBe(acknowledgement.submitted.packetHash);
  });

  it("advances the accepted baseline, and only inside this disposable ledger", () => {
    const first = cycles[Object.keys(cycles).find((key) => key.startsWith("diagnostic-"))];
    const snapshot = state.ledger.sourceSnapshot(EVIDENCE_SOURCE_ID);
    expect(snapshot.acceptedHash).toBe(first.signed.document.contentHash);
    expect(snapshot.acceptedObservationId).toBe(`${first.attempt.attemptId}:${EVIDENCE_SOURCE_ID}`);
    // The state root is a throwaway directory, and the identity that made the
    // acceptance possible lives outside every tracked tree.
    expect(space.stateRoot.startsWith(os.tmpdir()) || space.stateRoot.startsWith("/private"))
      .toBe(true);
    expect(space.stateRoot.startsWith(CHECKOUT)).toBe(false);
  });
});

describe("restart, later occurrences and unchanged recurrence", () => {
  it("observes UNCHANGED for identical content after restart", () => {
    const executed = Object.values(cycles).filter((cycle) => cycle?.attempt);
    expect(executed).toHaveLength(2);
    const [first, later] = executed.sort((left, right) =>
      Date.parse(left.observation.observedAt) - Date.parse(right.observation.observedAt));
    expect(first.status).toBe("NEW_BASELINE");
    expect(later.status).toBe("UNCHANGED");
    // Identical content, proved by the extract each cycle actually derived.
    expect(later.signed.document.contentHash).toBe(first.signed.document.contentHash);
    // Distinct receipts over distinct requests, all the same.
    expect(later.signed.document.receiptCanonicalHash)
      .not.toBe(first.signed.document.receiptCanonicalHash);
  });

  it("enqueues no second baseline row for unchanged content", () => {
    const rows = baselineRows();
    expect(rows).toHaveLength(1);
    expect(rows[0].status).toBe("ACKNOWLEDGED");
    expect(openIncidents(state).some((event) => event.category === "NEW_BASELINE")).toBe(false);
  });

  it("suppresses same-occurrence replay and treats a later occurrence as distinct", () => {
    expect(cycles.first.executorCalls).toBe(1);
    expect(cycles.replayA.executorCalls).toBe(0);
    expect(cycles.second.executorCalls).toBe(1);
    expect(cycles.replayB.executorCalls).toBe(0);
    const journal = readExecutionJournal(path.join(space.base, "freshness"));
    const requestIds = journal.attempts.map((entry) => entry.requestId);
    expect(requestIds).toHaveLength(2);
    expect(requestIds[0]).toContain(`~${OCCURRENCE_A}`);
    expect(requestIds[1]).toContain(`~${OCCURRENCE_B}`);
    expect(journal.attempts.every((entry) => entry.status === "SETTLED")).toBe(true);
  });

  it("accounts for exactly one admitted start per executed occurrence", () => {
    const budget = budgetState({
      directory: path.join(space.base, "freshness"), limit: LIMIT, now: Date.now(),
    });
    expect(budget.spent).toBe(2);
    expect(budget.outstanding).toBe(0);
    for (const cycle of Object.values(cycles).filter((entry) => entry?.attempt)) {
      expect(cycle.capture.accounting.startedCount).toBe(1);
      expect(cycle.capture.accounting.settledCount).toBe(1);
      expect(cycle.capture.accounting.unresolvedReason).toBeNull();
    }
    expect(Number(state.ledger.db.prepare("SELECT COUNT(*) AS count FROM attempts").get().count))
      .toBe(2);
  });

  it("keeps scheduling time out of the receipt and attempt chronology", () => {
    const executed = Object.values(cycles).filter((cycle) => cycle?.attempt);
    for (const cycle of executed) {
      const scheduled = Date.parse(cycle.scheduledFor);
      const retrieved = Date.parse(cycle.signed.document.retrievedAt);
      const observed = Date.parse(cycle.observation.observedAt);
      expect(Number.isFinite(scheduled)).toBe(true);
      // The occurrence is a pinned 2026-07 instant; the receipt and the attempt
      // are the real clock. Neither is derived from the other.
      expect(retrieved).toBeGreaterThan(scheduled);
      expect(observed).toBeGreaterThanOrEqual(retrieved);
      expect(cycle.signed.persisted.receipt.retrievedAt).toBe(cycle.signed.document.retrievedAt);
      expect(cycle.signed.persisted.receipt.retrievedAt).not.toBe(cycle.scheduledFor);
    }
    expect(executed.map((cycle) => cycle.scheduledFor)).toEqual([OCCURRENCE_A, OCCURRENCE_B]);
  });

  it("leaves no private material anywhere inside the state root", () => {
    const trustPolicy = identity.ledgerOptions.watcherTransportTrustPolicy;
    expect(trustPolicy.trustStorePath.startsWith(space.stateRoot)).toBe(false);
    expect(trustPolicy.trustStorePath.startsWith(CHECKOUT)).toBe(false);
    const secret = fs.readFileSync(path.join(identity.externalRoot, "watcher-transport-key.json"), "utf8");
    const material = JSON.parse(secret).privateKeyPkcs8Base64;
    expect(typeof material).toBe("string");
    const found = [];
    const walk = (directory) => {
      for (const entry of listing(directory)) {
        const target = path.join(directory, entry);
        const stat = fs.lstatSync(target);
        if (stat.isSymbolicLink()) continue;
        if (stat.isDirectory()) walk(target);
        else if (fs.readFileSync(target).includes(material)) found.push(target);
      }
    };
    walk(space.stateRoot);
    expect(found).toEqual([]);
  });
});

describe("retention holds, measured separately for each kind of material", () => {
  let report;
  let originating;
  let later;

  beforeAll(() => {
    const executed = Object.values(cycles).filter((cycle) => cycle?.attempt)
      .sort((left, right) => Date.parse(left.observation.observedAt) - Date.parse(right.observation.observedAt));
    originating = executed[0].attempt.attemptId;
    later = executed[1].attempt.attemptId;
    const captures = path.join(space.stateRoot, DIAGNOSTIC_CAPTURE_DIRECTORY);
    for (const name of listing(captures)) {
      age(path.join(captures, name), MAINTENANCE_RETENTION.diagnosticRetentionDays + 5);
    }
    // Well past the runtime's own 400-day attempt window, so nothing survives
    // published artifacts by being young. No retention policy is changed.
    const diagnostics = path.join(space.stateRoot, "artifacts", "diagnostics");
    for (const name of listing(diagnostics)) age(path.join(diagnostics, name), 500);
    report = runStateMaintenance(state, { now: Date.now() });
  }, 300_000);

  it("holds the originating attempt through its registered evidence packet", () => {
    const attribution = incidentPinAttribution(state);
    const entry = attribution.attempts.find((row) => row.attemptId === originating);
    expect(entry.packetRows).toHaveLength(1);
    expect(entry.openRows).toEqual([]);
    expect(state.ledger.retentionPins().attemptIds).toContain(originating);
  });

  it("does not hold the later attempt, which answered no row", () => {
    const attribution = incidentPinAttribution(state);
    expect(attribution.attempts.some((row) => row.attemptId === later)).toBe(false);
  });

  it("reclaims the later attempt's raw bodies and keeps the originating ones", () => {
    expect(report.diagnosticCaptures.removed).toEqual([later]);
    expect(report.diagnosticCaptures.retained)
      .toEqual([{ name: originating, reason: "PINNED" }]);
    expect(listing(path.join(space.stateRoot, DIAGNOSTIC_CAPTURE_DIRECTORY))).toEqual([originating]);
  });

  it("keeps the published artifacts the packet holds and reclaims the ones nothing holds", () => {
    // This is the case the earlier probe could not isolate. Both attempt
    // directories are aged past the runtime's 400-day window; the only
    // difference between them is the registered packet, and it is the only
    // thing left holding one of them.
    expect(listing(path.join(space.stateRoot, "artifacts", "diagnostics"))).toEqual([originating]);
    expect(report.operational.removedDiagnostics).toBe(1);
    expect(report.operational.retainedPins.attemptIds).toBe(1);
  });

  it("keeps the registered packet, its file and the capture objects it cites", () => {
    const pins = state.ledger.retentionPins();
    const registered = state.ledger.db
      .prepare("SELECT packet_path FROM verified_packets WHERE event_id=?").get(acknowledgement.eventId);
    expect(fs.existsSync(registered.packet_path)).toBe(true);
    expect(pins.packetPaths).toContain(registered.packet_path);
    const cited = state.ledger.db
      .prepare("SELECT evidence_hash FROM verified_packet_evidence WHERE evidence_kind='CAPTURE_OBJECT'")
      .all().map((row) => row.evidence_hash);
    expect(cited.length).toBeGreaterThan(0);
    for (const hash of cited) expect(pins.captureObjectHashes).toContain(hash);
    expect(report.capture.removedObjects ?? 0).toBe(0);
  });

  it("makes no request and begins no attempt to do any of it", () => {
    expect(report.requests).toBe(0);
    expect(Number(state.ledger.db.prepare("SELECT COUNT(*) AS count FROM attempts").get().count)).toBe(2);
  });
});
