// Recovery, isolation and identity for incident completion.
//
// Three reproduced defects, each with the durable state it turns on.
//
// Submission registers before acknowledgement, and the registration is
// immutable. A failed acknowledgement therefore leaves a real packet behind,
// and a retry that regenerates the packet fails the moment the clock has moved
// past the second the first one recorded — the only field that changed is
// `generatedAt`. So these cases close and reopen the state and wait past that
// precision before retrying, which is the shape a restart actually has.
//
// Neither claim entry in the sealed queue takes an event id, so completing one
// row either sweeps companions into the same claim or refuses. It refuses, and
// the cases below check that it refuses *before* writing, against the state's
// real contents rather than its shape.
//
// A caller's event object is a snapshot. These cases hand completion snapshots
// that disagree with the durable row on category, surface and gateway
// classification, and require refusal before any mutation rather than a
// predictable binding mismatch after one.
//
// Lease release is not rollback, and the cases say so explicitly: the
// maintenance claim stamps the row's payload before anything else happens, and
// releasing leaves that stamp exactly where it is.

import fs from "node:fs";
import path from "node:path";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { buildSyntheticFixtureBody } from "./apple-card-connected-capture.mjs";
import { loadDurableRuntime, openDurableState } from "./apple-card-durable-lifecycle.mjs";
import {
  INCIDENT_REFUSAL,
  claimableCandidates,
  completeIncident,
  inspectIncident,
  loadIncidentGateways,
  openIncidents,
} from "./freshness-incident-completion.mjs";
import {
  BASELINE_REQUEST,
  JUDGE_REQUEST,
  REPAIR_REQUEST,
  ROOT,
  cleanupWorkspaces,
  durableFingerprint,
  enqueueCompanionUpkeepRows,
  listing,
  stateWithUpkeepIncident,
} from "./freshness-incident-completion.test-fixture.mjs";

const JUDGE = "catalog-maintenance-judge";
let runtime;
let gateways;
let fixtureBody;

/** The acknowledgement fails after the packet has really been registered. */
function withAcknowledgementFault(base) {
  return {
    ...base,
    acknowledgeVerifiedControlPacket() {
      const error = new Error("injected acknowledgement fault");
      error.code = "INJECTED_ACK_FAULT";
      throw error;
    },
  };
}

/** The submission fails after the claim has really been taken. */
function withSubmissionFault(base) {
  return {
    ...base,
    submitControlPacket() {
      const error = new Error("injected submission fault");
      error.code = "INJECTED_SUBMIT_FAULT";
      throw error;
    },
  };
}

function upkeepRow(state) {
  return openIncidents(state).find((event) => event.category === "SURFACE_UPKEEP_FAILED");
}

function gatewayFiles(space) {
  return listing(path.join(space.stateRoot, "gateway", "verified-control"));
}

function packetCount(state) {
  return Number(state.ledger.db.prepare("SELECT COUNT(*) AS count FROM verified_packets").get().count);
}

beforeAll(async () => {
  runtime = await loadDurableRuntime();
  gateways = await loadIncidentGateways(runtime);
  fixtureBody = await buildSyntheticFixtureBody({ root: ROOT, overrides: { "catch-all": "2.25" } });
}, 300_000);

afterAll(() => cleanupWorkspaces());

describe("a registration that survives a failed acknowledgement is recovered, not regenerated", () => {
  let fixture;
  let eventId;
  let failed;
  let packetBytes;

  beforeAll(async () => {
    fixture = await stateWithUpkeepIncident({ runtime, fixtureBody, prefix: "incident-recover-" });
    const target = upkeepRow(fixture.state);
    eventId = target.eventId;
    failed = completeIncident(fixture.state, withAcknowledgementFault(gateways), target, JUDGE_REQUEST);
    packetBytes = fs.readFileSync(failed.submitted.path);
    fixture.state.close();
    fixture.state = null;
  }, 600_000);

  afterAll(() => fixture?.state?.close());

  it("discloses the surviving registration instead of reporting nothing was submitted", () => {
    expect(failed.acknowledged).toBe(false);
    expect(failed.refusal.code).toBe("INJECTED_ACK_FAULT");
    expect(failed.submitted).not.toBeNull();
    expect(failed.submitted.packetType).toBe("CONTROL");
    expect(failed.submitted.packetHash).toMatch(/^[a-f0-9]{64}$/);
    expect(failed.durable).toMatchObject({
      claimed: true, released: true, packetRegistered: true, packetReused: false, acknowledged: false,
    });
  });

  it("does not pretend the release rolled the claim back", () => {
    const state = openDurableState({ runtime, stateRoot: fixture.space.stateRoot, lock: false });
    try {
      const row = state.ledger.getEvent(eventId);
      expect(row.status).toBe("PENDING");
      expect(row.leaseOwner).toBeNull();
      // Written by the claim, and still here. Releasing moved the lease; it did
      // not take the stamp back.
      expect(row.payload.workflowPhase).toBe("PROOF_READY_CONTROL");
      expect(row.payload.proofReadyAt).toMatch(/^\d{4}-\d{2}-\d{2}T/);
      expect(row.payload.proofCandidateSetHash).toMatch(/^[a-f0-9]{64}$/);
      expect(Number.isFinite(Date.parse(row.leaseUntil))).toBe(true);
    } finally {
      state.close();
    }
  });

  it("reuses the exact packet after close, reopen and a later clock second", async () => {
    // Past the one-second precision the packet's own timestamp carries: a
    // regenerated packet would differ in `generatedAt` alone and the immutable
    // gateway would refuse it as a conflict.
    await new Promise((resolve) => setTimeout(resolve, 1_300));
    fixture.state = openDurableState({ runtime, stateRoot: fixture.space.stateRoot });
    const reread = openIncidents(fixture.state).find((event) => event.eventId === eventId);
    const retry = completeIncident(fixture.state, gateways, reread, JUDGE_REQUEST);
    expect(retry.refusal).toBeNull();
    expect(retry.acknowledged).toBe(true);
    expect(retry.submitted.packetHash).toBe(failed.submitted.packetHash);
    expect(retry.durable).toMatchObject({
      claimed: false, packetRegistered: true, packetReused: true, acknowledged: true,
    });
    // Recovery took no lease at all, so it disturbed nothing.
    expect(retry.durable.companionsMutated).toEqual([]);
    const acknowledged = fixture.state.ledger.getEvent(eventId);
    expect(acknowledged.status).toBe("ACKNOWLEDGED");
    expect(acknowledged.disposition).toBe("AUDIT_PASSED");
    expect(acknowledged.payload.resolutionCode).toBe("SURFACE_CHECK_PASSED");
  }, 60_000);

  it("leaves exactly one registration and the original packet bytes", () => {
    expect(packetCount(fixture.state)).toBe(1);
    expect(gatewayFiles(fixture.space)).toEqual([`${eventId}.json`]);
    expect(fs.readFileSync(failed.submitted.path)).toEqual(packetBytes);
    const registered = fixture.state.ledger.db
      .prepare("SELECT packet_hash, actor, disposition, resolution_code FROM verified_packets WHERE event_id=?")
      .get(eventId);
    expect(registered.packet_hash).toBe(failed.submitted.packetHash);
    expect(registered.actor).toBe(JUDGE);
    expect(registered.disposition).toBe("AUDIT_PASSED");
    expect(registered.resolution_code).toBe("SURFACE_CHECK_PASSED");
  });
});

describe("a surviving registration for different work is a conflict, not something to reuse", () => {
  let fixture;

  beforeAll(async () => {
    fixture = await stateWithUpkeepIncident({ runtime, fixtureBody, prefix: "incident-conflict-" });
    const target = upkeepRow(fixture.state);
    completeIncident(fixture.state, withAcknowledgementFault(gateways), target, JUDGE_REQUEST);
  }, 600_000);

  afterAll(() => fixture?.state.close());

  it("refuses a different disposition and discloses the registration that blocks it", () => {
    const target = upkeepRow(fixture.state);
    const before = durableFingerprint(fixture.state);
    const result = completeIncident(fixture.state, gateways, target, REPAIR_REQUEST);
    expect(result.acknowledged).toBe(false);
    expect(result.refusal.code).toBe(INCIDENT_REFUSAL.REGISTERED_PACKET_CONFLICT);
    expect(result.submitted).not.toBeNull();
    expect(result.submitted.reused).toBe(false);
    expect(result.durable.packetRegistered).toBe(true);
    expect(result.durable.claimed).toBe(false);
    // The conflict is a preflight refusal: it happens before the claim.
    expect(durableFingerprint(fixture.state)).toEqual(before);
    expect(packetCount(fixture.state)).toBe(1);
  });

  it("still completes the disposition the surviving packet actually describes", () => {
    const target = upkeepRow(fixture.state);
    const result = completeIncident(fixture.state, gateways, target, JUDGE_REQUEST);
    expect(result.acknowledged).toBe(true);
    expect(result.durable.packetReused).toBe(true);
    expect(packetCount(fixture.state)).toBe(1);
  });
});

describe("completing one row never claims, stamps or reschedules another", () => {
  let crowded;
  let paired;
  let solo;

  beforeAll(async () => {
    crowded = await stateWithUpkeepIncident({
      runtime, fixtureBody, prefix: "incident-crowded-",
      // Enqueued through the ledger's own control queue, before the proving
      // checkpoint, so every one of them is a genuinely qualifying companion:
      // a row created after that checkpoint fails the runtime's own
      // `completed_at >= createdAt` proof test and is not a candidate at all.
      beforeProof: ({ state }) => { enqueueCompanionUpkeepRows(state, 101); },
    });
    paired = await stateWithUpkeepIncident({
      runtime, fixtureBody, prefix: "incident-paired-",
      beforeProof: ({ state }) => { enqueueCompanionUpkeepRows(state, 1); },
    });
    solo = await stateWithUpkeepIncident({ runtime, fixtureBody, prefix: "incident-solo-" });
  }, 1_200_000);

  afterAll(() => {
    crowded?.state.close();
    paired?.state.close();
    solo?.state.close();
  });

  it("refuses before mutation when the queue would sweep companions in", () => {
    const rows = openIncidents(crowded.state).filter((event) => event.category === "SURFACE_UPKEEP_FAILED");
    expect(rows.length).toBe(102);
    const target = rows.find((event) => event.attemptId === crowded.first.attemptId);
    const before = durableFingerprint(crowded.state);
    const result = completeIncident(crowded.state, gateways, target, JUDGE_REQUEST);
    expect(result.acknowledged).toBe(false);
    expect(result.refusal.code).toBe(INCIDENT_REFUSAL.TARGETED_CLAIM_UNAVAILABLE);
    expect(result.wouldClaim.length).toBeGreaterThan(1);
    expect(result.durable).toMatchObject({ claimed: false, packetRegistered: false, companionsMutated: [] });
    // Nothing claimed, nothing stamped, nothing rescheduled, no packet.
    expect(durableFingerprint(crowded.state)).toEqual(before);
    for (const row of openIncidents(crowded.state)) {
      expect(row.status).toBe("PENDING");
      expect(row.payload.workflowPhase).toBeUndefined();
    }
  });

  it("names the exact interface the queue does not expose", () => {
    const rows = openIncidents(crowded.state).filter((event) => event.category === "SURFACE_UPKEEP_FAILED");
    const target = rows.find((event) => event.attemptId === crowded.first.attemptId);
    const result = completeIncident(crowded.state, gateways, target, JUDGE_REQUEST);
    expect(result.missingInterface.contract).toContain("claimProofReadyMaintenanceWork");
    expect(result.missingInterface.missing).toContain("one event id");
  });

  it("counts a row this same owner already holds among the rows the claim would take", () => {
    // The sealed queue treats the owner's own live claim as available to that
    // owner, so a bulk claim can re-enter work it is already holding. The
    // preview has to agree with the queue about that, or completion would
    // refuse on a count it under-reported.
    const held = gateways.claimProofReadyMaintenanceWork(paired.state.ledger, { owner: JUDGE, limit: 1 })
      .map((item) => item.event);
    expect(held).toHaveLength(1);
    expect(held[0].status).toBe("CLAIMED");
    expect(held[0].leaseOwner).toBe(JUDGE);
    const target = openIncidents(paired.state)
      .find((event) => event.category === "SURFACE_UPKEEP_FAILED" && event.eventId !== held[0].eventId);
    expect(target).toBeDefined();
    const candidates = claimableCandidates(paired.state, gateways, target, JUDGE);
    expect(candidates).toEqual(expect.arrayContaining([target.eventId, held[0].eventId]));
    const before = durableFingerprint(paired.state);
    const result = completeIncident(paired.state, gateways, target, JUDGE_REQUEST);
    expect(result.acknowledged).toBe(false);
    expect(result.refusal.code).toBe(INCIDENT_REFUSAL.TARGETED_CLAIM_UNAVAILABLE);
    expect(result.wouldClaim).toEqual(expect.arrayContaining([held[0].eventId]));
    expect(durableFingerprint(paired.state)).toEqual(before);
  });

  it("is not blocked by ordinary companions the queue would not hand this owner", () => {
    // The state also carries NEW_BASELINE rows and an UNOWNED_SURFACE row. They
    // are open, but no disposition of theirs has a proof here, so the Judge's
    // claim never sees them and the target is the sole candidate.
    const other = openIncidents(solo.state)
      .filter((event) => event.category !== "SURFACE_UPKEEP_FAILED");
    expect(other.length).toBeGreaterThan(0);
    const target = upkeepRow(solo.state);
    expect(claimableCandidates(solo.state, gateways, target, JUDGE)).toEqual([target.eventId]);
    const result = completeIncident(solo.state, gateways, target, JUDGE_REQUEST);
    expect(result.acknowledged).toBe(true);
    expect(result.durable.companionsMutated).toEqual([]);
    // Every other open row is exactly as it was: no claim, no stamp, no reschedule.
    for (const row of other) {
      const now = solo.state.ledger.getEvent(row.eventId);
      expect(now.status).toBe(row.status);
      expect(now.leaseOwner).toBe(row.leaseOwner);
      expect(now.leaseUntil).toBe(row.leaseUntil);
      expect(now.updatedAt).toBe(row.updatedAt);
      expect(now.payload).toEqual(row.payload);
    }
  });
});

describe("a stale handle is rejected before anything is mutated", () => {
  let fixture;
  let target;

  beforeAll(async () => {
    fixture = await stateWithUpkeepIncident({ runtime, fixtureBody, prefix: "incident-stale-" });
    target = upkeepRow(fixture.state);
  }, 600_000);

  afterAll(() => fixture?.state.close());

  function refusesStale(handle, field) {
    const before = durableFingerprint(fixture.state);
    const result = completeIncident(fixture.state, gateways, handle, JUDGE_REQUEST);
    expect(result.acknowledged).toBe(false);
    expect(result.refusal.code).toBe(INCIDENT_REFUSAL.STALE_EVENT_HANDLE);
    expect(result.drift).toContain(field);
    expect(result.durable).toMatchObject({ claimed: false, packetRegistered: false, companionsMutated: [] });
    expect(durableFingerprint(fixture.state)).toEqual(before);
  }

  it("refuses a stale category", () => {
    refusesStale({ ...target, category: "RETENTION_DUE" }, "category");
  });

  it("refuses a stale surface", () => {
    refusesStale({ ...target, surfaceId: "REWARDS_CATALOG_OTHER" }, "surfaceId");
  });

  it("refuses a handle whose gateway classification is stale", () => {
    // Carrying a source, an observation and an attempt makes this handle look
    // like an evidence row. The durable row is a control row, and the two must
    // never be reconciled silently.
    const handle = {
      ...target,
      sourceId: "synthetic-apple-card-rewards-fixture",
      observationHash: "0".repeat(64),
    };
    const before = durableFingerprint(fixture.state);
    const result = completeIncident(fixture.state, gateways, handle, BASELINE_REQUEST);
    expect(result.refusal.code).toBe(INCIDENT_REFUSAL.STALE_EVENT_HANDLE);
    expect(result.drift.sort()).toEqual(["observationHash", "sourceId"]);
    expect(durableFingerprint(fixture.state)).toEqual(before);
  });

  it("reports the drift from inspection while still reading the durable row", () => {
    const inspected = inspectIncident(
      fixture.state, gateways, { ...target, category: "RETENTION_DUE" }, JUDGE_REQUEST);
    // Inspection is read-only and always judges the current row, so it still
    // finds the real category and the real proof candidates.
    expect(inspected.category).toBe("SURFACE_UPKEEP_FAILED");
    expect(inspected.staleHandle).toEqual(["category"]);
    expect(inspected.ready).toBe(true);
  });

  it("still completes the same row when the handle is current", () => {
    const result = completeIncident(fixture.state, gateways, upkeepRow(fixture.state), JUDGE_REQUEST);
    expect(result.acknowledged).toBe(true);
    expect(result.durable).toMatchObject({ claimed: true, packetRegistered: true, acknowledged: true });
  });
});

describe("results stay truthful when the queue or a later step refuses", () => {
  let fixture;

  beforeAll(async () => {
    fixture = await stateWithUpkeepIncident({ runtime, fixtureBody, prefix: "incident-truthful-" });
  }, 600_000);

  afterAll(() => fixture?.state.close());

  it("turns an owner the queue will not serve into a refusal, not an exception", () => {
    const target = upkeepRow(fixture.state);
    const before = durableFingerprint(fixture.state);
    let result;
    expect(() => {
      result = completeIncident(fixture.state, gateways, target, {
        ...JUDGE_REQUEST, actor: "catalog-daily-investigator",
      });
    }).not.toThrow();
    expect(result.acknowledged).toBe(false);
    expect(result.refusal.message).toContain("catalog-maintenance-judge");
    expect(result.durable).toMatchObject({ claimed: false, packetRegistered: false });
    expect(durableFingerprint(fixture.state)).toEqual(before);
  });

  it("reports a post-claim failure as durable progress rather than a clean refusal", () => {
    const target = upkeepRow(fixture.state);
    const result = completeIncident(
      fixture.state, withSubmissionFault(gateways), target, JUDGE_REQUEST);
    expect(result.acknowledged).toBe(false);
    expect(result.refusal.code).toBe("INJECTED_SUBMIT_FAULT");
    expect(result.submitted).toBeNull();
    expect(result.durable).toMatchObject({
      claimed: true, released: true, packetRegistered: false, acknowledged: false,
    });
    // What the claim wrote is still written. This is the fact the previous
    // blanket "byte-identical refusal" claim obscured.
    const row = fixture.state.ledger.getEvent(target.eventId);
    expect(row.status).toBe("PENDING");
    expect(row.payload.workflowPhase).toBe("PROOF_READY_CONTROL");
    expect(gatewayFiles(fixture.space)).toEqual([]);
    expect(packetCount(fixture.state)).toBe(0);
  });

  it("retries successfully afterwards, because nothing durable was corrupted", () => {
    const result = completeIncident(fixture.state, gateways, upkeepRow(fixture.state), JUDGE_REQUEST);
    expect(result.acknowledged).toBe(true);
    expect(packetCount(fixture.state)).toBe(1);
  });
});
