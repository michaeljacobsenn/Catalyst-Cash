// Incident completion, and what it costs.
//
// These cases are about durable outcomes on both sides of one connection. On
// the near side: an incident row that the runtime's own contracts can carry all
// the way from a staged proof to an acknowledgement, and rows that cannot,
// refusing at the exact contract that stops them without touching a byte. On
// the far side: what the existing retention sweeps do afterwards.
//
// The far side is the part worth stating plainly, because it is the opposite of
// what the previous checkpoint expected. Acknowledging an attempt-bound row
// does not release that attempt's residue. `retentionPins()` pins an attempt
// named by any event holding a row in `verified_packets`, with no status
// filter, and those rows are never deleted; the maintenance sweeps take the
// same set through `packetReferencedAttempts`. So acknowledgement exchanges a
// queue hold for a permanent evidence hold, and residue that was reclaimable
// while the row was merely open stops being reclaimable once it is answered.
// Two states, identical but for the acknowledgement, are run below to show it.
//
// The surface checkpoints are explicitly synthetic fixture setup, staged
// through the lifecycle's existing `onAfterBegin` hook. The A3 cycle runs no
// surface maintenance adapter and none is claimed for it here; the checkpoints
// exist so a maintenance-category row and its later proof both exist in one
// disposable state. They are machine assertions over a synthetic surface, not
// human review, issuer verification or owner policy adoption.

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { buildSyntheticFixtureBody } from "./apple-card-connected-capture.mjs";
import { APPLE_CARD_PILOT } from "./apple-card-rewards-pilot.mjs";
import {
  loadDurableRuntime,
  openDurableState,
  runDurableRecordCycle,
  syncSyntheticDurableManifest,
  OUTPUT_CLAIM_DIRECTORY,
} from "./apple-card-durable-lifecycle.mjs";
import {
  INCIDENT_GATEWAY,
  INCIDENT_REFUSAL,
  completeIncident,
  incidentPinAttribution,
  inspectIncident,
  loadIncidentGateways,
  openIncidents,
} from "./freshness-incident-completion.mjs";
import {
  DIAGNOSTIC_CAPTURE_DIRECTORY,
  MAINTENANCE_RETENTION,
  runStateMaintenance,
} from "./freshness-state-maintenance.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const DAY_MS = 86_400_000;
// The scheduling clock the rest of the A5 suites pin, so a settled record stays
// settled and a replay is a replay rather than an expiry.
const BEFORE_EXPIRY = "2026-07-10T18:00:00.000Z";
const SURFACE_ID = "REWARDS_CATALOG_SYNTHETIC";
const temporaryDirectories = [];
let runtime;
let gateways;
let fixtureBody;

function workspace(prefix) {
  const base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), prefix)));
  temporaryDirectories.push(base);
  return { base, stateRoot: path.join(base, "a3"), candidate: path.join(base, "candidate") };
}

function removeSealedTree(target) {
  let entries;
  try {
    fs.chmodSync(target, 0o700);
    entries = fs.readdirSync(target, { withFileTypes: true });
  } catch {
    return;
  }
  for (const entry of entries) {
    if (entry.isDirectory() && !entry.isSymbolicLink()) removeSealedTree(path.join(target, entry.name));
  }
}

function listing(directory) {
  try {
    return fs.readdirSync(directory).sort();
  } catch {
    return [];
  }
}

function age(target, days) {
  const when = new Date(Date.now() - days * DAY_MS);
  fs.utimesSync(target, when, when);
}

/**
 * One synthetic surface checkpoint, written and recorded while the attempt that
 * produced it is still running. Fixture authority, stated as such: the status is
 * supplied by the case, and the inventory it reports is the surface's own.
 */
function stageSurfaceCheckpoint(state, status) {
  return ({ attemptId }) => {
    const surface = state.ledger.surfaceSnapshot(SURFACE_ID);
    const completedAt = new Date().toISOString();
    const written = state.publisher.writeArtifact(attemptId, "surface-check.json", {
      schemaVersion: 1,
      attemptId,
      surfaceId: surface.surfaceId,
      inventory: { entries: [APPLE_CARD_PILOT.recordId] },
      inventoryHash: surface.inventoryHash,
      discoveredCount: surface.inventoryCount,
      adapterVersion: surface.maintenanceAdapter,
      status,
      completedAt,
    });
    state.ledger.recordSurfaceCheckpoint(attemptId, {
      surfaceId: surface.surfaceId,
      inventoryHash: surface.inventoryHash,
      adapterVersion: surface.maintenanceAdapter,
      status,
      completedAt,
      evidenceHash: written.sha256,
      discoveredCount: surface.inventoryCount,
    });
  };
}

/**
 * A disposable state carrying one maintenance row and, one cycle later, the
 * exact published proof that answers it.
 */
async function stateWithUpkeepIncident(prefix, { withCandidate = false } = {}) {
  const space = workspace(prefix);
  const state = openDurableState({ runtime, stateRoot: space.stateRoot });
  await syncSyntheticDurableManifest({ runtime, state, root: ROOT });
  const first = await runDurableRecordCycle({
    root: ROOT, runtime, state, fixtureBody, syncRegistry: false, cycleNow: BEFORE_EXPIRY,
    candidateDirectory: withCandidate ? space.candidate : null,
    onAfterBegin: stageSurfaceCheckpoint(state, "BLOCKED"),
  });
  const second = await runDurableRecordCycle({
    root: ROOT, runtime, state, fixtureBody, syncRegistry: false, recheck: true,
    cycleNow: BEFORE_EXPIRY,
    onAfterBegin: stageSurfaceCheckpoint(state, "PASS"),
  });
  return { space, state, first, second };
}

function upkeepRow(state) {
  return openIncidents(state).find((event) => event.category === "SURFACE_UPKEEP_FAILED");
}

function baselineRow(state) {
  return openIncidents(state).find((event) => event.category === "NEW_BASELINE");
}

/** Everything a refusal must leave exactly as it found it. */
function durableFingerprint(state) {
  const stateRoot = state.stateRoot;
  return {
    database: fs.readFileSync(path.join(stateRoot, "catalog-control.sqlite")).length,
    events: state.ledger.db
      .prepare("SELECT event_id, status, disposition, payload_json, lease_owner FROM events ORDER BY event_id")
      .all(),
    packets: state.ledger.db.prepare("SELECT event_id, packet_hash FROM verified_packets ORDER BY event_id").all(),
    attempts: Number(state.ledger.db.prepare("SELECT COUNT(*) AS count FROM attempts").get().count),
    pins: state.ledger.retentionPins(),
    gateway: listing(path.join(stateRoot, "gateway", "verified-control"))
      .concat(listing(path.join(stateRoot, "gateway", "verified"))),
  };
}

const JUDGE_REQUEST = Object.freeze({
  actor: "catalog-maintenance-judge",
  disposition: "AUDIT_PASSED",
  resolutionCode: "SURFACE_CHECK_PASSED",
});

const BASELINE_REQUEST = Object.freeze({
  reviewer: "catalog-daily-investigator",
  actor: "catalog-sole-writer",
  decision: "NO_MATERIAL_CHANGE",
  disposition: "VERIFIED_NO_MATERIAL_CHANGE",
  resolutionCode: "BASELINE_VERIFIED_NO_CHANGE",
  values: {},
});

beforeAll(async () => {
  runtime = await loadDurableRuntime();
  gateways = await loadIncidentGateways(runtime);
  fixtureBody = await buildSyntheticFixtureBody({ root: ROOT, overrides: { "catch-all": "2.25" } });
}, 300_000);

afterAll(() => {
  for (const created of temporaryDirectories) {
    removeSealedTree(created);
    fs.rmSync(created, { recursive: true, force: true });
  }
});

describe("a supported incident completes the runtime's own submission, registration and acknowledgement", () => {
  let fixture;
  let event;
  let offered;
  let result;

  beforeAll(async () => {
    fixture = await stateWithUpkeepIncident("incident-supported-");
    event = upkeepRow(fixture.state);
    // Read while the row is still open: completion closes it, and a closed row
    // offers nothing.
    offered = inspectIncident(fixture.state, gateways, event, null);
    result = completeIncident(fixture.state, gateways, event, JUDGE_REQUEST);
  }, 600_000);

  afterAll(() => fixture?.state.close());

  it("offers only the dispositions the runtime's own rule table authorizes", () => {
    const inspected = offered;
    expect(inspected.gateway).toBe(INCIDENT_GATEWAY.CONTROL);
    expect(inspected.candidates.map((candidate) => candidate.disposition).sort())
      .toEqual(["AUDIT_PASSED", "RECIPE_REPAIRED"]);
    for (const candidate of inspected.candidates) expect(candidate.proofType).toBe("SURFACE_CHECK");
    // Nothing is completed without a request, however many dispositions qualify.
    expect(inspected.ready).toBe(false);
    expect(inspected.refusal.code).toBe(INCIDENT_REFUSAL.NO_DISPOSITION_REQUEST);
  });

  it("acknowledges with the exact disposition, resolution and evidence binding", () => {
    expect(result.refusal).toBeNull();
    expect(result.acknowledged).toBe(true);
    const acknowledged = fixture.state.ledger.getEvent(event.eventId);
    expect(acknowledged.status).toBe("ACKNOWLEDGED");
    expect(acknowledged.disposition).toBe("AUDIT_PASSED");
    expect(acknowledged.payload.resolutionCode).toBe("SURFACE_CHECK_PASSED");
    // The runtime's own proof-ready handoff stamped the row before the Judge
    // could claim it; this module did not arrange a lease around that path.
    expect(acknowledged.payload.workflowPhase).toBe("PROOF_READY_CONTROL");
    expect(acknowledged.leaseOwner).toBeNull();
  });

  it("registers the packet durably against the published proof artifact", () => {
    const registered = fixture.state.ledger.db
      .prepare("SELECT * FROM verified_packets WHERE event_id=?").get(event.eventId);
    expect(registered.packet_type).toBe("CONTROL");
    expect(registered.packet_hash).toBe(result.submitted.packetHash);
    expect(registered.actor).toBe(JUDGE_REQUEST.actor);
    const body = fs.readFileSync(registered.packet_path, "utf8");
    expect(JSON.parse(body).evidenceHashes).toEqual(result.selected.evidenceHashes);
    // The cited evidence is the second cycle's published surface checkpoint.
    const artifact = fixture.state.ledger.db
      .prepare("SELECT attempt_id, name FROM artifacts WHERE sha256=?")
      .get(result.selected.evidenceHashes[0]);
    expect(artifact.name).toBe("surface-check.json");
    expect(artifact.attempt_id).toBe(fixture.second.attemptId);
  });

  it("begins no attempt, opens no namespace and consumes no allowance", () => {
    expect(Number(fixture.state.ledger.db.prepare("SELECT COUNT(*) AS count FROM attempts").get().count))
      .toBe(2);
    expect(Number(fixture.state.ledger.db
      .prepare("SELECT COUNT(*) AS count FROM attempts WHERE state='RUNNING'").get().count)).toBe(0);
    expect(listing(path.join(fixture.space.stateRoot, DIAGNOSTIC_CAPTURE_DIRECTORY)))
      .toEqual([fixture.first.attemptId, fixture.second.attemptId].sort());
  });

  it("refuses a second completion of the same row instead of registering another packet", () => {
    const again = completeIncident(fixture.state, gateways, event, JUDGE_REQUEST);
    expect(again.acknowledged).toBe(false);
    expect(again.refusal.code).toBe(INCIDENT_REFUSAL.ALREADY_ACKNOWLEDGED);
    expect(Number(fixture.state.ledger.db
      .prepare("SELECT COUNT(*) AS count FROM verified_packets").get().count)).toBe(1);
  });
});

describe("acknowledgement happens only where the existing contract authorizes it", () => {
  let fixture;

  beforeAll(async () => {
    fixture = await stateWithUpkeepIncident("incident-refusal-");
  }, 600_000);

  afterAll(() => fixture?.state.close());

  it("refuses a disposition the runtime does not offer, and changes nothing", () => {
    const event = upkeepRow(fixture.state);
    const before = durableFingerprint(fixture.state);
    const result = completeIncident(fixture.state, gateways, event, {
      actor: JUDGE_REQUEST.actor, disposition: "DELIVERY_RESTORED", resolutionCode: "SURFACE_CHECK_PASSED",
    });
    expect(result.acknowledged).toBe(false);
    expect(result.refusal.code).toBe(INCIDENT_REFUSAL.DISPOSITION_NOT_OFFERED);
    expect(durableFingerprint(fixture.state)).toEqual(before);
  });

  it("refuses a resolution code that does not belong to the offered disposition", () => {
    const event = upkeepRow(fixture.state);
    const before = durableFingerprint(fixture.state);
    const result = completeIncident(fixture.state, gateways, event, {
      actor: JUDGE_REQUEST.actor, disposition: "AUDIT_PASSED", resolutionCode: "RETENTION_HEALTHY",
    });
    expect(result.refusal.code).toBe(INCIDENT_REFUSAL.DISPOSITION_NOT_OFFERED);
    expect(durableFingerprint(fixture.state)).toEqual(before);
  });

  it("refuses the evidence-gateway row at the runtime's own authority boundary", () => {
    const event = baselineRow(fixture.state);
    const before = durableFingerprint(fixture.state);
    const inspected = inspectIncident(fixture.state, gateways, event, BASELINE_REQUEST);
    expect(inspected.gateway).toBe(INCIDENT_GATEWAY.EVIDENCE);
    expect(inspected.ready).toBe(false);
    // The exact contract: an acknowledgement that accepts the reviewed
    // observation demands proof-valid signed watcher transport, and this slice
    // records legacy capture documents. The refusal is the runtime's own code.
    expect(inspected.refusal.code).toBe("TRANSPORT_PROVENANCE_UNAVAILABLE");
    const result = completeIncident(fixture.state, gateways, event, BASELINE_REQUEST);
    expect(result.acknowledged).toBe(false);
    expect(result.refusal.code).toBe("TRANSPORT_PROVENANCE_UNAVAILABLE");
    // Refused before the lease, the packet or the acknowledgement: no gateway
    // file, no registered packet, no claimed row, no changed payload.
    expect(durableFingerprint(fixture.state)).toEqual(before);
    expect(fixture.state.ledger.getEvent(event.eventId).status).toBe("PENDING");
  });

  it("refuses a control row whose dispositions have no proof in this state", () => {
    const event = openIncidents(fixture.state).find((row) => row.category === "UNOWNED_SURFACE");
    const before = durableFingerprint(fixture.state);
    const result = completeIncident(fixture.state, gateways, event, {
      actor: JUDGE_REQUEST.actor, disposition: "EXPANSION_ACCEPTED", resolutionCode: "SURFACE_CONTRACT_REGISTERED",
    });
    expect(result.acknowledged).toBe(false);
    expect(result.refusal.code).toBe(INCIDENT_REFUSAL.NO_QUALIFYING_CONTROL_PROOF);
    expect(durableFingerprint(fixture.state)).toEqual(before);
  });
});

describe("restart preserves acknowledgement, ownership, accounting and replay", () => {
  let fixture;
  let eventId;

  beforeAll(async () => {
    fixture = await stateWithUpkeepIncident("incident-restart-", { withCandidate: true });
    const event = upkeepRow(fixture.state);
    eventId = event.eventId;
    expect(completeIncident(fixture.state, gateways, event, JUDGE_REQUEST).acknowledged).toBe(true);
    fixture.state.close();
    fixture.state = null;
  }, 600_000);

  afterAll(() => fixture?.state?.close());

  it("reopens with the acknowledgement, the packet and the accounting intact", () => {
    fixture.state = openDurableState({ runtime, stateRoot: fixture.space.stateRoot });
    const reopened = fixture.state.ledger.getEvent(eventId);
    expect(reopened.status).toBe("ACKNOWLEDGED");
    expect(reopened.disposition).toBe("AUDIT_PASSED");
    expect(Number(fixture.state.ledger.db
      .prepare("SELECT COUNT(*) AS count FROM verified_packets").get().count)).toBe(1);
    expect(openIncidents(fixture.state).map((event) => event.eventId)).not.toContain(eventId);
  });

  it("replays the settled record cycle without a new execution or a new packet", async () => {
    const before = {
      attempts: Number(fixture.state.ledger.db.prepare("SELECT COUNT(*) AS count FROM attempts").get().count),
      receipts: Number(fixture.state.ledger.db
        .prepare("SELECT COUNT(*) AS count FROM candidate_capture_receipts").get().count),
      packets: Number(fixture.state.ledger.db
        .prepare("SELECT COUNT(*) AS count FROM verified_packets").get().count),
    };
    const replay = await runDurableRecordCycle({
      root: ROOT, runtime, state: fixture.state, fixtureBody, syncRegistry: false, recheck: false,
      cycleNow: BEFORE_EXPIRY,
    });
    expect(replay.outcome).toBe("ALREADY_COMPLETE_NOT_DUE");
    expect(replay.replay).toBe(true);
    const after = {
      attempts: Number(fixture.state.ledger.db.prepare("SELECT COUNT(*) AS count FROM attempts").get().count),
      receipts: Number(fixture.state.ledger.db
        .prepare("SELECT COUNT(*) AS count FROM candidate_capture_receipts").get().count),
      packets: Number(fixture.state.ledger.db
        .prepare("SELECT COUNT(*) AS count FROM verified_packets").get().count),
    };
    expect(after).toEqual(before);
    expect(fixture.state.ledger.getEvent(eventId).status).toBe("ACKNOWLEDGED");
  }, 300_000);

  it("refuses to complete anything from a state opened for inspection only", () => {
    const inspection = openDurableState({
      runtime, stateRoot: fixture.space.stateRoot, lock: false,
    });
    try {
      const open = openIncidents(inspection);
      expect(open.length).toBeGreaterThan(0);
      expect(() => completeIncident(inspection, gateways, open[0], JUDGE_REQUEST))
        .toThrow(/inspection only/);
    } finally {
      inspection.close();
    }
  });
});

describe("what acknowledgement does to the sweeps that follow it", () => {
  // The same state twice, differing only in whether the row was answered. Both
  // are aged past the window, both run the existing maintenance pass, and the
  // difference is the whole point: an answered row's residue is held for good.
  let open;
  let answered;

  beforeAll(async () => {
    open = await stateWithUpkeepIncident("incident-retention-open-");
    answered = await stateWithUpkeepIncident("incident-retention-ack-");
    const event = upkeepRow(answered.state);
    expect(completeIncident(answered.state, gateways, event, JUDGE_REQUEST).acknowledged).toBe(true);
  }, 900_000);

  afterAll(() => {
    open?.state.close();
    answered?.state.close();
  });

  function maintain(fixture) {
    const captures = path.join(fixture.space.stateRoot, DIAGNOSTIC_CAPTURE_DIRECTORY);
    for (const name of listing(captures)) {
      age(path.join(captures, name), MAINTENANCE_RETENTION.diagnosticRetentionDays + 5);
    }
    return runStateMaintenance(fixture.state, { now: Date.now() });
  }

  it("reclaims the residue of an attempt that only carries open rows", () => {
    const report = maintain(open);
    // An open incident row pins the attempt's published artifacts through the
    // existing sweep, but it is deliberately not a hold on raw transport
    // bodies, so the aged capture directories go.
    expect(report.diagnosticCaptures.removed.sort())
      .toEqual([open.first.attemptId, open.second.attemptId].sort());
    expect(report.diagnosticCaptures.retained).toEqual([]);
    expect(report.requests).toBe(0);
  }, 300_000);

  it("holds the answered row's attempt for good, because a registered packet names it", () => {
    const report = maintain(answered);
    expect(report.diagnosticCaptures.removed).toEqual([answered.second.attemptId]);
    expect(report.diagnosticCaptures.retained)
      .toEqual([{ name: answered.first.attemptId, reason: "PINNED" }]);
    // Nothing later releases this. The pin is a row in `verified_packets`, the
    // sweep reads exactly that set, and those rows are never deleted.
    const attribution = incidentPinAttribution(answered.state);
    expect(attribution.pinnedByRegisteredPacket).toBe(1);
    expect(attribution.attempts.find((entry) => entry.attemptId === answered.first.attemptId).packetRows)
      .toHaveLength(1);
    expect(maintain(answered).diagnosticCaptures.retained)
      .toEqual([{ name: answered.first.attemptId, reason: "PINNED" }]);
  }, 300_000);

  it("reports both states truthfully rather than reporting either clean", () => {
    const report = runStateMaintenance(answered.state, { now: Date.now() });
    expect(report.health.type).toBe("catalog-state-maintenance-health");
    // The runtime's own report is carried whole and still accepted by its own
    // validator, whatever this pass found beside it.
    expect(() => runtime.validateRetentionHealthReport(report.health.retention)).not.toThrow();
    expect(report.health.sweeps.diagnosticCaptures.blockedByReference.byReason.PINNED).toBe(1);
    expect(report.health.blockedByReference.total).toBeGreaterThan(0);
    expect(report.health.unattributed.total).toBe(0);
    expect(report.health.cleanupFailures).toBe(0);
    expect(report.health.clean).toBe(report.health.issueCodes.length === 0);
  }, 300_000);
});
