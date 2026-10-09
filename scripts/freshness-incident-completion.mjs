#!/usr/bin/env node
// Completing an incident row: evidence in, acknowledgement out, or an exact refusal.
//
// An open row pins its attempt; completion follows the runtime's evidence,
// verification, registration, acknowledgement, or exact refusal path.
//
// The runtime is the authority. There is no second rule table here. Which
// disposition a category allows, which proof a rule demands, which actor may
// submit or acknowledge, and whether a claim is present in the captured bytes
// are all decided by `gateway.mjs`, `control-packet.mjs` and `control-plane.mjs`
// exactly as they stand. This module proposes a disposition and asks; it never
// decides. A caller-supplied claim value is checked against the source bytes by
// `assertionsMatchExactScope` before anything can be registered, so a value
// this module was handed cannot masquerade as source-extracted evidence.
//
// Preflight refusal and partial durable progress are different outcomes, and
// the result says which one happened. Every check that can be made by reading
// is made by reading — the stale-handle comparison, `assertObservationPromotable`,
// `verifyPacketForEvent`, `discoverControlProofCandidates`, the surviving-packet
// reader, and a preview of exactly which rows the queue would claim. A refusal
// from any of those is a preflight refusal and writes nothing at all.
//
// Once the claim is taken, nothing that follows is undone by returning.
// Releasing a lease is not a rollback: the maintenance claim has already
// stamped `workflowPhase`, `proofReadyAt` and `proofCandidateSetHash` into the
// row's payload, and the release moves `lease_until` and `updated_at` rather
// than restoring them. A packet registered before a failed acknowledgement
// stays registered. `durable` on every result reports exactly that, and a
// retry reuses the surviving packet through the runtime's own reader instead
// of regenerating bytes the immutable gateway would reject.
//
// This is not recurring work. It opens no admission namespace, begins no
// attempt, touches no transport and consumes no allowance. It is invoked
// explicitly, never from the recurring cycle, because registering a packet is a
// durable retention commitment (see `incidentPinAttribution`) and a schedule
// must not make that commitment on anyone's behalf.
//
// ZERO AUTHORITATIVE CREDIT. Acknowledging a row about synthetic fixture bytes
// records a machine disposition over machine evidence. It is not human review,
// not issuer verification, and not owner policy adoption.

import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import { loadDurableRuntime, openDurableState } from "./apple-card-durable-lifecycle.mjs";
import { buildFreshnessRepairPackets } from "./freshness-repair-packet.mjs";

/**
 * Which gateway the runtime requires for an event.
 *
 * This is `verifyPacketForEvent`'s own discriminator, quoted rather than
 * invented: an event without a source, an observation hash and an attempt
 * "requires a control disposition packet, not source evidence".
 */
export const INCIDENT_GATEWAY = Object.freeze({
  EVIDENCE: "EVIDENCE",
  CONTROL: "CONTROL",
});

/**
 * Refusals this module owns. Everything the runtime refuses is reported under
 * the runtime's own code, never re-coded into one of these.
 */
export const INCIDENT_REFUSAL = Object.freeze({
  NO_DISPOSITION_REQUEST: "NO_DISPOSITION_REQUEST",
  NO_QUALIFYING_CONTROL_PROOF: "NO_QUALIFYING_CONTROL_PROOF",
  DISPOSITION_NOT_OFFERED: "DISPOSITION_NOT_OFFERED",
  EVENT_NOT_CLAIMED: "EVENT_NOT_CLAIMED",
  ALREADY_ACKNOWLEDGED: "ALREADY_ACKNOWLEDGED",
  // The caller handed a snapshot that no longer describes the durable row.
  STALE_EVENT_HANDLE: "STALE_EVENT_HANDLE",
  // The queue would sweep companions in with the target, and it exposes no way
  // to ask for one row. Named in full by `MISSING_TARGETED_CLAIM_INTERFACE`.
  TARGETED_CLAIM_UNAVAILABLE: "TARGETED_CLAIM_UNAVAILABLE",
  // A packet is already registered for this event and does not describe the
  // requested disposition. Reusing it would misattribute somebody else's work.
  REGISTERED_PACKET_CONFLICT: "REGISTERED_PACKET_CONFLICT",
});

/**
 * The interface the sealed queue does not expose, stated exactly rather than
 * worked around.
 *
 * Both claim entries — `CatalogLedger.claimPending` and
 * `maintenance-queue.claimProofReadyMaintenanceWork` — select their candidates
 * by ordering and take the first `limit` of them. Neither accepts an event id.
 * Completing one row therefore either sweeps companions into the same claim, or
 * refuses. Releasing a companion afterwards is not a rollback: the maintenance
 * claim has already stamped `workflowPhase`, `proofReadyAt` and
 * `proofCandidateSetHash` into its payload, and the release leaves those in
 * place while moving `lease_until` and `updated_at`.
 */
export const MISSING_TARGETED_CLAIM_INTERFACE = Object.freeze({
  contract: "lib/control-plane.mjs CatalogLedger.claimPending, "
    + "lib/maintenance-queue.mjs claimProofReadyMaintenanceWork",
  missing: "a claim entry that takes one event id and leases only that row",
});

const OPEN_STATUSES = Object.freeze(["PENDING", "CLAIMED"]);

/**
 * The runtime's gateway modules, read from the sealed package.
 *
 * They are imported the same way the rest of this harness imports the qualified
 * runtime: by file URL from its own root, read only, never copied and never
 * rebuilt.
 */
export async function loadIncidentGateways(runtime) {
  const load = (relative) => import(pathToFileURL(path.join(runtime.root, relative)).href);
  const [gateway, control, queue, roles] = await Promise.all([
    load("lib/gateway.mjs"),
    load("lib/control-packet.mjs"),
    load("lib/maintenance-queue.mjs"),
    load("lib/roles.mjs"),
  ]);
  return Object.freeze({
    submitEvidencePacket: gateway.submitEvidencePacket,
    readVerifiedEvidencePacket: gateway.readVerifiedEvidencePacket,
    verifyPacketForEvent: gateway.verifyPacketForEvent,
    submitControlPacket: control.submitControlPacket,
    readVerifiedControlPacket: control.readVerifiedControlPacket,
    acknowledgeVerifiedControlPacket: control.acknowledgeVerifiedControlPacket,
    discoverControlProofCandidates: control.discoverControlProofCandidates,
    claimProofReadyMaintenanceWork: queue.claimProofReadyMaintenanceWork,
    proofReadyMaintenanceWork: queue.proofReadyMaintenanceWork,
    CATALOG_ACTORS: roles.CATALOG_ACTORS,
    actorHasCapability: roles.actorHasCapability,
    actorMayClaimEvent: roles.actorMayClaimEvent,
  });
}

function refusal(code, message) {
  return Object.freeze({ code: String(code || "REFUSED"), message: String(message || code) });
}

function refusalFrom(error) {
  return refusal(error?.code || "REFUSED", error?.message || error);
}

/** Every incident row a completion pass may act on. */
export function openIncidents(state) {
  return state.ledger.listEvents({ statuses: [...OPEN_STATUSES] });
}

export function gatewayFor(event) {
  return event?.sourceId && event?.observationHash && event?.attemptId
    ? INCIDENT_GATEWAY.EVIDENCE
    : INCIDENT_GATEWAY.CONTROL;
}

/**
 * Which attempt each open or packet-bound row pins, and why.
 *
 * This is read directly from the same three holds `retentionPins()` merges, so
 * a reader can see what acknowledgement would and would not change. It is
 * reporting, not a retention authority: nothing here removes a pin, and the
 * existing sweeps still take their pins from the ledger.
 *
 * The consequential fact it makes visible: `retentionPins()` pins an attempt
 * named by an event that has a row in `verified_packets`, with no status
 * filter, and `verified_packets` rows are never deleted. Acknowledging an
 * attempt-bound row therefore exchanges a queue pin for a permanent evidence
 * pin rather than releasing the attempt's artifacts. What acknowledgement does
 * release is future growth: an accepted baseline makes later cycles observe
 * UNCHANGED, and an UNCHANGED observation enqueues no row at all.
 */
export function incidentPinAttribution(state) {
  const rows = state.ledger.db.prepare(`
    SELECT e.event_id AS eventId, e.category, e.status, e.attempt_id AS attemptId,
           (SELECT COUNT(*) FROM verified_packets p WHERE p.event_id = e.event_id) AS packets
    FROM events e
    WHERE e.attempt_id IS NOT NULL
    ORDER BY e.created_at, e.event_id
  `).all();
  const byAttempt = new Map();
  for (const row of rows) {
    const open = OPEN_STATUSES.includes(row.status);
    const registered = Number(row.packets) > 0;
    if (!open && !registered) continue;
    const entry = byAttempt.get(row.attemptId) || { attemptId: row.attemptId, openRows: [], packetRows: [] };
    if (open) entry.openRows.push(row.eventId);
    if (registered) entry.packetRows.push(row.eventId);
    byAttempt.set(row.attemptId, entry);
  }
  const attempts = [...byAttempt.values()].sort((left, right) =>
    (left.attemptId < right.attemptId ? -1 : 1));
  return {
    attempts,
    pinnedByOpenRow: attempts.filter((entry) => entry.openRows.length > 0).length,
    // Growth acknowledgement cannot release: the packet outlives the row.
    pinnedByRegisteredPacket: attempts.filter((entry) => entry.packetRows.length > 0).length,
  };
}

/**
 * The candidate evidence packet for one event.
 *
 * Every field except the claim values is read from durable state: the event's
 * own binding, the registered fact contract, and the observation documents the
 * ledger recorded. The claim values are the reviewer's reading of the capture
 * and are supplied by the caller; the runtime proves them against the stored
 * capture bytes before the packet can be registered, and refuses the packet if
 * they are not jointly present in the exact scoped extract.
 */
export function buildEvidencePacket(state, event, { reviewer, decision, values = {}, generatedAt }) {
  const source = state.ledger.sourceSnapshot(event.sourceId);
  if (!source) throw Object.assign(new Error("event source is absent from the active registry"), { code: "REGISTRY_DRIFT" });
  // The exact fact scope of the event, as `exactFactSet` derives it.
  const facts = event.factId
    ? source.registry.facts.filter((fact) => fact.factId === event.factId)
    : event.surfaceId
      ? source.registry.facts.filter((fact) => fact.surfaceId === event.surfaceId)
      : source.registry.facts;
  const documents = state.ledger.observationDocuments(event.attemptId, event.sourceId);
  return {
    schemaVersion: 1,
    packetId: event.eventId,
    generatedAt,
    attemptId: event.attemptId,
    sourceId: event.sourceId,
    reviewer,
    observationHash: event.observationHash,
    decision,
    facts: facts.map((fact) => ({
      factId: fact.factId,
      surfaceId: fact.surfaceId,
      claims: fact.assertions.map((assertion) => ({
        field: assertion.field,
        operator: assertion.operator,
        // An IDENTITY claim is the contract's own anchor; anything substantive
        // must be read from the capture and is refused if it is not there.
        value: assertion.operator === "IDENTITY"
          ? assertion.value
          : (Object.hasOwn(values, assertion.field) ? values[assertion.field] : assertion.value),
        unit: assertion.unit,
        scope: assertion.scope,
        qualifiers: {},
      })),
      citations: documents
        .filter((document) => fact.requiredSourceRoles.includes(document.role))
        .map((document) => ({
          sourceId: event.sourceId,
          sourceRole: document.role,
          phase: document.phase,
          contentHash: document.contentHash,
          objectHash: document.objectHash,
          byteLength: document.byteLength,
          retrievedAt: document.retrievedAt,
          selectorRef: document.selectorRef ?? null,
        })),
    })),
  };
}

/**
 * Whether the runtime would require a promotable observation to acknowledge
 * this request.
 *
 * `acknowledgeEvent` accepts the reviewed observation for every final
 * disposition except the flaky-no-change case it names explicitly, and
 * accepting one demands proof-valid signed watcher transport. This mirrors that
 * one condition so the demand can be checked before anything is written; it
 * grants nothing, and the runtime still decides.
 */
function acknowledgementAcceptsObservation(event, decision) {
  return !(event.category === "SOURCE_FLAKY" && decision === "NO_MATERIAL_CHANGE");
}

/**
 * Everything that can be established about one incident without writing.
 *
 * A request is a proposal: a decision, disposition and resolution the caller
 * would like recorded. With no request, an incident is still inspected as far
 * as the runtime allows — for a control row that means the exact set of
 * dispositions the runtime is currently willing to authorize.
 */
export function inspectIncident(state, gateways, staleEvent, request = null) {
  // Re-read the row. A caller holding an event object from an earlier pass is
  // holding a snapshot, and a row acknowledged in between must be judged on
  // what it is now rather than on what it was when it was listed.
  const event = state.ledger.getEvent(staleEvent?.eventId) || staleEvent;
  const gateway = gatewayFor(event);
  const now = state.ledger.clock();
  const base = {
    eventId: event.eventId,
    category: event.category,
    status: event.status,
    gateway,
    attemptId: event.attemptId ?? null,
    // Which identity fields the caller's snapshot disagrees with. Inspection
    // itself always reads the durable row; completion refuses on any drift.
    staleHandle: staleHandleDrift(staleEvent, event),
  };
  if (!OPEN_STATUSES.includes(event.status)) {
    return { ...base, ready: false, refusal: refusal(INCIDENT_REFUSAL.ALREADY_ACKNOWLEDGED, "event is not open") };
  }
  if (gateway === INCIDENT_GATEWAY.CONTROL) {
    let candidates;
    try {
      candidates = gateways.discoverControlProofCandidates(state.ledger, event, now);
    } catch (error) {
      return { ...base, ready: false, candidates: [], refusal: refusalFrom(error) };
    }
    const offered = candidates.map((candidate) => ({
      disposition: candidate.disposition,
      resolutionCode: candidate.resolutionCode,
      proofType: candidate.proofType,
      evidenceHashes: candidate.evidenceHashes,
    }));
    if (candidates.length === 0) {
      return {
        ...base,
        ready: false,
        candidates: offered,
        refusal: refusal(INCIDENT_REFUSAL.NO_QUALIFYING_CONTROL_PROOF,
          "no disposition of this control event has a gateway-valid proof in this state"),
      };
    }
    if (!request) {
      return { ...base, ready: false, candidates: offered, refusal: refusal(INCIDENT_REFUSAL.NO_DISPOSITION_REQUEST, "control completion requires a requested disposition") };
    }
    const selected = candidates.find((candidate) =>
      candidate.disposition === request.disposition && candidate.resolutionCode === request.resolutionCode);
    if (!selected) {
      return { ...base, ready: false, candidates: offered, refusal: refusal(INCIDENT_REFUSAL.DISPOSITION_NOT_OFFERED, "requested disposition and resolution are not authorized for this event") };
    }
    return { ...base, ready: true, candidates: offered, selected, refusal: null };
  }
  if (!request) {
    return { ...base, ready: false, refusal: refusal(INCIDENT_REFUSAL.NO_DISPOSITION_REQUEST, "evidence completion requires a requested decision and disposition") };
  }
  // The acknowledgement's own precondition, asked of the runtime before the
  // reviewer's packet is written. Without it a submitted packet would register,
  // pin its attempt for good, and then fail to acknowledge.
  if (acknowledgementAcceptsObservation(event, request.decision)) {
    try {
      state.ledger.assertObservationPromotable({
        observationId: `${event.attemptId}:${event.sourceId}`,
        sourceId: event.sourceId,
        observedHash: event.observationHash,
      });
    } catch (error) {
      return { ...base, ready: false, refusal: refusalFrom(error) };
    }
  }
  const packet = buildEvidencePacket(state, event, {
    reviewer: request.reviewer,
    decision: request.decision,
    values: request.values,
    generatedAt: isoSeconds(now),
  });
  try {
    gateways.verifyPacketForEvent(state.ledger, event.eventId, packet, now);
  } catch (error) {
    return { ...base, ready: false, refusal: refusalFrom(error) };
  }
  return { ...base, ready: true, packet, refusal: null };
}

function isoSeconds(now) {
  return new Date(Math.floor(now.getTime() / 1000) * 1000).toISOString();
}

/**
 * The identity fields a caller's snapshot must still agree with.
 *
 * Status is deliberately absent: a row acknowledged since it was listed is not
 * a stale handle, it is a closed row, and `inspectIncident` already says so.
 * These are the fields that decide which gateway applies and what the packet
 * binds to, so disagreeing on any of them means the caller is describing a
 * different row than the one about to be mutated.
 */
const HANDLE_IDENTITY_FIELDS = Object.freeze([
  "category", "surfaceId", "attemptId", "sourceId", "observationHash", "factId",
]);

export function staleHandleDrift(handle, current) {
  if (!handle || !current) return [];
  return HANDLE_IDENTITY_FIELDS.filter((field) =>
    Object.hasOwn(handle, field) && (handle[field] ?? null) !== (current[field] ?? null));
}

/** The registration row the ledger holds for this event, or null. */
function registeredPacketRow(state, eventId) {
  return state.ledger.db
    .prepare("SELECT * FROM verified_packets WHERE event_id=?").get(eventId) ?? null;
}

function registrationRecord(row, { reused }) {
  return row === null ? null : Object.freeze({
    path: row.packet_path,
    packetHash: row.packet_hash,
    packetType: row.packet_type,
    actor: row.actor,
    reused,
  });
}

/**
 * A packet that survived a failed acknowledgement, verified rather than assumed.
 *
 * Submission registers before acknowledgement, and the registration is
 * immutable: `writeImmutableFile` refuses different bytes at the same path with
 * `GATEWAY_CONFLICT`. A retry that regenerates the packet therefore fails as
 * soon as the clock has moved past the second the first one recorded — the only
 * thing that changed is `generatedAt`. So a retry must not regenerate. It reads
 * the surviving packet back through the runtime's own reader, which revalidates
 * it against the event and calls `verifyRegisteredPacket`, and resumes.
 *
 * Reuse is allowed only when the surviving packet describes the same work: same
 * actor, and the same disposition and resolution — or, on the evidence gateway,
 * the same reviewer, decision and observation. Anything else is a genuine
 * conflict and is refused with the registration disclosed, because reusing it
 * would attribute one actor's decision to another's request.
 */
function survivingRegistration(state, gateways, event, inspected, request) {
  const row = registeredPacketRow(state, event.eventId);
  if (row === null) return { row: null, reusable: false, conflict: null };
  const gatewayRoot = path.join(state.stateRoot, "gateway");
  let verified;
  try {
    verified = inspected.gateway === INCIDENT_GATEWAY.CONTROL
      ? gateways.readVerifiedControlPacket(state.ledger, gatewayRoot, event.eventId)
      : gateways.readVerifiedEvidencePacket(state.ledger, gatewayRoot, event.eventId);
  } catch (error) {
    return { row, reusable: false, conflict: refusalFrom(error) };
  }
  const packet = verified.packet;
  const matches = inspected.gateway === INCIDENT_GATEWAY.CONTROL
    ? packet.actor === request.actor
      && packet.disposition === inspected.selected.disposition
      && packet.resolutionCode === inspected.selected.resolutionCode
    : packet.reviewer === request.reviewer
      && packet.decision === request.decision
      && packet.observationHash === event.observationHash;
  if (!matches) {
    return {
      row,
      reusable: false,
      conflict: refusal(INCIDENT_REFUSAL.REGISTERED_PACKET_CONFLICT,
        "a packet is already registered for this event and describes different work"),
    };
  }
  return { row, reusable: true, conflict: null, packetHash: verified.packetHash };
}

/**
 * Exactly which rows this owner's claim would take, read without taking any.
 *
 * For a maintenance row this is the queue's own lister — `claimProofReadyMaintenanceWork`
 * iterates precisely `proofReadyMaintenanceWork(ledger, { owner, limit, now })`,
 * so the preview and the claim cannot disagree. For a research row there is no
 * exported lister, so the same selection `claimPending` performs is reproduced
 * from the ledger's own `listEvents` and the roles module's own
 * `actorMayClaimEvent`: a row is available when it is PENDING with no live
 * retry stamp, or CLAIMED with an expired lease.
 */
export function claimableCandidates(state, gateways, event, owner) {
  const now = state.ledger.clock();
  if (gatewayFor(event) === INCIDENT_GATEWAY.CONTROL) {
    return gateways.proofReadyMaintenanceWork(state.ledger, { owner, limit: 100, now })
      .map((item) => item.event.eventId);
  }
  const nowMs = now.getTime();
  return state.ledger.listEvents({ statuses: [...OPEN_STATUSES] })
    .filter((row) => row.category === event.category)
    .filter((row) => (row.status === "PENDING"
      ? !row.leaseUntil || Date.parse(row.leaseUntil) <= nowMs
      : Date.parse(row.leaseUntil || "") <= nowMs))
    .filter((row) => gateways.actorMayClaimEvent(owner, row))
    .map((row) => row.eventId);
}

/**
 * Take the lease on one event through the claim path the runtime assigns to its
 * kind, asking for a single row.
 *
 * The two paths are not interchangeable, and using the wrong one is why a
 * maintenance row looks unclaimable. A research row is claimed by
 * `claimPending`. A maintenance row cannot be: `actorMayClaimEvent` admits the
 * Judge only once the row carries the proof-ready control phase, and the only
 * thing that stamps that phase is `claimProofReadyMaintenanceWork`, which
 * stamps and claims in one transaction after re-deriving the proof candidates
 * itself.
 *
 * Neither path claims by id. Asking for one row bounds what a lost race can
 * disturb to one companion instead of a hundred, and that companion is
 * reported rather than quietly released: the maintenance claim has already
 * written its proof-ready payload, and releasing does not take it back.
 */
function claimOne(state, gateways, event, owner) {
  const claimed = gatewayFor(event) === INCIDENT_GATEWAY.CONTROL
    ? gateways.claimProofReadyMaintenanceWork(state.ledger, { owner, limit: 1 })
      .map((item) => item.event)
    : state.ledger.claimPending({ owner, limit: 1, categories: [event.category] });
  const retryAt = state.ledger.clock().toISOString();
  const companions = [];
  let held = false;
  for (const claim of claimed) {
    if (claim.eventId === event.eventId) {
      held = true;
      continue;
    }
    companions.push(claim.eventId);
    try {
      state.ledger.releaseClaim(claim.eventId, { owner, retryAt, reasonCode: "NOT_SELECTED" });
    } catch {
      // A companion that cannot be released is still a companion this pass
      // disturbed, and `companions` is what reports it.
    }
  }
  return { held, companions };
}

function releaseOne(state, eventId, owner) {
  try {
    state.ledger.releaseClaim(eventId, {
      owner,
      retryAt: state.ledger.clock().toISOString(),
      reasonCode: "REVIEW_INCOMPLETE",
    });
    return true;
  } catch {
    // A lease that is already gone is not a failure of the refusal.
    return false;
  }
}

/**
 * Complete one incident, or refuse it.
 *
 * Two kinds of outcome are kept apart, because conflating them is how a caller
 * comes to believe nothing happened. A **preflight refusal** occurs before any
 * write: the state is untouched. **Partial durable progress** is everything
 * after the claim, and it is not undone by returning — releasing a lease is not
 * a rollback, the maintenance claim's proof-ready payload stays written, and a
 * registered packet stays registered. `durable` on the result says which of the
 * two happened and exactly what persisted.
 *
 * Order: reject a stale handle, inspect the current durable row, recover or
 * refuse an existing registration, confirm the queue can hand over this row
 * alone, and only then claim, submit and acknowledge. A retry that finds its
 * own surviving packet skips the claim entirely, so recovery disturbs nothing.
 */
export function completeIncident(state, gateways, handle, request) {
  state.assertOwned("complete an incident");
  const durable = {
    claimed: false, released: false, packetRegistered: false,
    packetReused: false, acknowledged: false, companionsMutated: [],
  };
  const current = state.ledger.getEvent(handle?.eventId) ?? null;
  const identity = {
    eventId: handle?.eventId ?? null,
    category: current?.category ?? handle?.category ?? null,
    status: current?.status ?? null,
    gateway: gatewayFor(current ?? handle),
    attemptId: current?.attemptId ?? null,
  };
  if (current === null) {
    return { ...identity, ready: false, acknowledged: false, submitted: null, durable,
      refusal: refusal(INCIDENT_REFUSAL.STALE_EVENT_HANDLE, "no durable event carries this identity") };
  }
  const drift = staleHandleDrift(handle, current);
  if (drift.length > 0) {
    return { ...identity, ready: false, acknowledged: false, submitted: null, durable, drift,
      refusal: refusal(INCIDENT_REFUSAL.STALE_EVENT_HANDLE,
        "the supplied event differs from the durable row on " + drift.join(", ")) };
  }
  const inspected = inspectIncident(state, gateways, current, request);
  if (!inspected.ready) return { ...inspected, acknowledged: false, submitted: null, durable };
  const gatewayRoot = path.join(state.stateRoot, "gateway");
  const owner = inspected.gateway === INCIDENT_GATEWAY.CONTROL ? request.actor : request.reviewer;

  const surviving = survivingRegistration(state, gateways, current, inspected, request);
  if (surviving.conflict) {
    durable.packetRegistered = true;
    return { ...inspected, ready: false, acknowledged: false,
      submitted: registrationRecord(surviving.row, { reused: false }), durable,
      refusal: surviving.conflict };
  }
  if (!surviving.reusable) {
    // The claim preflight, read-only. It runs only when a packet still has to
    // be submitted, because submission is the one step that needs the lease.
    let candidates;
    try {
      candidates = claimableCandidates(state, gateways, current, owner);
    } catch (error) {
      return { ...inspected, ready: false, acknowledged: false, submitted: null, durable,
        refusal: refusalFrom(error) };
    }
    if (candidates.length !== 1 || candidates[0] !== current.eventId) {
      return {
        ...inspected,
        ready: false,
        acknowledged: false,
        submitted: null,
        durable,
        wouldClaim: candidates,
        missingInterface: MISSING_TARGETED_CLAIM_INTERFACE,
        refusal: refusal(INCIDENT_REFUSAL.TARGETED_CLAIM_UNAVAILABLE,
          // A lower bound: the queue's own lister caps at its maximum limit, so
          // "at least" is the honest word when the cap is reached.
          "the queue would claim at least " + candidates.length + " rows and cannot be asked for one"),
      };
    }
    let claim;
    try {
      claim = claimOne(state, gateways, current, owner);
    } catch (error) {
      // An owner the queue refuses outright — an actor without the capability,
      // or one this claim path does not serve — is a refusal, not an escape.
      return { ...inspected, ready: false, acknowledged: false, submitted: null, durable,
        refusal: refusalFrom(error) };
    }
    durable.companionsMutated = claim.companions;
    if (!claim.held) {
      return { ...inspected, ready: false, acknowledged: false, submitted: null, durable,
        refusal: refusal(INCIDENT_REFUSAL.EVENT_NOT_CLAIMED, "this actor could not take the event lease") };
    }
    durable.claimed = true;
  }

  try {
    if (inspected.gateway === INCIDENT_GATEWAY.CONTROL) {
      const submitted = surviving.reusable
        ? { path: surviving.row.packet_path, packetHash: surviving.packetHash, duplicate: true, reused: true }
        : { ...gateways.submitControlPacket(state.ledger, gatewayRoot, current.eventId, {
          schemaVersion: 1,
          packetType: "CONTROL_DISPOSITION",
          eventId: current.eventId,
          generatedAt: isoSeconds(state.ledger.clock()),
          category: current.category,
          surfaceId: current.surfaceId,
          disposition: inspected.selected.disposition,
          evidenceHashes: inspected.selected.evidenceHashes,
          adapterResult: inspected.selected.adapterResult ?? null,
          resolutionCode: inspected.selected.resolutionCode,
          actor: request.actor,
        }), reused: false };
      durable.packetRegistered = true;
      durable.packetReused = surviving.reusable;
      const acknowledged = gateways.acknowledgeVerifiedControlPacket(
        state.ledger, gatewayRoot, current.eventId, {
          actor: request.actor,
          disposition: inspected.selected.disposition,
          resolutionCode: inspected.selected.resolutionCode,
          evidencePacketHash: submitted.packetHash,
          acceptedObservationHash: null,
        });
      durable.acknowledged = true;
      return { ...inspected, acknowledged: true, submitted, event: acknowledged, durable, refusal: null };
    }
    const submitted = surviving.reusable
      ? { path: surviving.row.packet_path, packetHash: surviving.packetHash, duplicate: true, reused: true }
      : { ...gateways.submitEvidencePacket(
        state.ledger, gatewayRoot, current.eventId, inspected.packet), reused: false };
    durable.packetRegistered = true;
    durable.packetReused = surviving.reusable;
    const acknowledged = state.ledger.acknowledgeEvent(current.eventId, {
      actor: request.actor,
      disposition: request.disposition,
      evidencePacketHash: submitted.packetHash,
      acceptedObservationHash: acknowledgementAcceptsObservation(current, request.decision)
        ? current.observationHash
        : null,
      resolutionCode: request.resolutionCode,
    });
    durable.acknowledged = true;
    return { ...inspected, acknowledged: true, submitted, event: acknowledged, durable, refusal: null };
  } catch (error) {
    // Report what is on disk, not what was intended. A packet registered before
    // the acknowledgement failed is still registered, still pins its attempt,
    // and is what the next retry will reuse.
    const row = registeredPacketRow(state, current.eventId);
    durable.packetRegistered = row !== null;
    if (durable.claimed) durable.released = releaseOne(state, current.eventId, owner);
    return { ...inspected, ready: false, acknowledged: false,
      submitted: registrationRecord(row, { reused: durable.packetReused }), durable,
      refusal: refusalFrom(error) };
  }
}

/** Complete open rows; unrequested categories are inspected but never completed. */
export function completeIncidents(state, gateways, { requests = {} } = {}) {
  const results = [];
  for (const event of openIncidents(state)) {
    const request = requests[event.category] ?? null;
    results.push(request
      ? completeIncident(state, gateways, event, request)
      : { ...inspectIncident(state, gateways, event, null), acknowledged: false, submitted: null });
  }
  return results;
}

const PUBLIC_REPAIR_DECISION = Object.freeze(["schemaVersion", "type", "decisionRequired", "incidentId", "nativeCategory", "code", "detail", "permittedNextStep", "packets", "coverage"]);
const PUBLIC_REPAIR_CODE = /^REPAIR_[A-Z0-9_]{3,96}$/;
const PUBLIC_INCIDENT_ID = /^evt-[A-Za-z0-9-]{8,160}$/;
const PUBLIC_NATIVE_CATEGORY = /^[A-Z][A-Z0-9_]{2,80}$/;
function publicRepairText(value, max = 240) {
  return typeof value === "string" && value.length > 0 && value.length <= max && /^[A-Za-z0-9 .,;:()/_-]+$/.test(value) ? value : null;
}
function publicRepairCoverage(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const fields = ["actionableEvents", "totalActionableEvents", "scannedEvents", "returnedEvents", "remainingEvents", "projectedPackets", "decisionRequiredEvents"];
  const output = {};
  for (const field of fields) if (Number.isInteger(value[field]) && value[field] >= 0) output[field] = value[field];
  return Object.keys(output).length ? Object.freeze(output) : null;
}
function publicRepairItem(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const output = {};
  for (const key of PUBLIC_REPAIR_DECISION) {
    if (key === "schemaVersion" && value[key] === 1) output[key] = 1;
    else if (key === "type" && value[key] === "catalyst-freshness-repair-decision") output[key] = value[key];
    else if (key === "decisionRequired" && value[key] === true) output[key] = true;
    else if (key === "code" && typeof value[key] === "string" && PUBLIC_REPAIR_CODE.test(value[key])) output[key] = value[key];
    else if (key === "incidentId" && typeof value[key] === "string" && PUBLIC_INCIDENT_ID.test(value[key])) output[key] = value[key];
    else if (key === "nativeCategory" && typeof value[key] === "string" && PUBLIC_NATIVE_CATEGORY.test(value[key])) output[key] = value[key];
    else if (["detail", "permittedNextStep"].includes(key)) {
      const text = publicRepairText(value[key]);
      if (text !== null) output[key] = text;
    } else if (key === "packets" && Array.isArray(value[key]) && value[key].length === 0) output[key] = [];
    else if (key === "coverage") {
      const coverage = publicRepairCoverage(value[key]);
      if (coverage !== null) output[key] = coverage;
    }
  }
  return output.schemaVersion === 1 && output.type === "catalyst-freshness-repair-decision" && output.decisionRequired === true && typeof output.code === "string" && typeof output.permittedNextStep === "string" ? Object.freeze(output) : null;
}
function publicRepairDecision(repair) {
  if (!repair?.decisionRequired) return null;
  const decisions = Array.isArray(repair.decisions) ? repair.decisions.map(publicRepairItem).filter(Boolean) : [];
  const globalDecision = Array.isArray(repair.decisions) ? null : publicRepairItem(repair);
  return Object.freeze({ decisions: Object.freeze(decisions), coverage: publicRepairCoverage(repair.coverage), globalDecision });
}

/** Report completion outcomes plus any separately trusted readonly repair packets. */
export function buildIncidentCompletionReport(state, results, {
  checkedAt, repairStateRoot = null, repairCheckoutRoot = null, repairAssignmentPath = null,
} = {}) {
  const repair = repairStateRoot === null && repairCheckoutRoot === null
    ? null : buildFreshnessRepairPackets({
      stateRoot: repairStateRoot, checkoutRoot: repairCheckoutRoot, assignmentPath: repairAssignmentPath,
    });
  const refusals = {};
  for (const result of results) {
    if (!result.refusal) continue;
    refusals[result.refusal.code] = (refusals[result.refusal.code] ?? 0) + 1;
  }
  const pins = state === null ? null : incidentPinAttribution(state);
  return {
    schemaVersion: 1,
    type: "catalog-incident-completion",
    checkedAt,
    incidents: results.map((result) => ({
      eventId: result.eventId,
      category: result.category,
      gateway: result.gateway,
      attemptId: result.attemptId,
      acknowledged: result.acknowledged === true,
      refusal: result.refusal ?? null,
      // What persisted, whatever the outcome. A refusal after the claim is not
      // the same fact as a refusal before it.
      durable: result.durable ?? null,
    })),
    acknowledged: results.filter((result) => result.acknowledged === true).length,
    refused: results.filter((result) => Boolean(result.refusal)).length,
    refusalsByCode: refusals,
    pins,
    inspection: state === null ? { available: false, reason: repair ? "IMMUTABLE_RETAINED_REPAIR_SNAPSHOT" : "NO_REPAIR_SNAPSHOT" } : { available: true },
    repairPackets: repair?.packets ?? [],
    repairDecision: publicRepairDecision(repair),
    // Stated, not assumed: this path opens no admission namespace and begins no
    // attempt, so it can never consume an allowance.
    requests: 0,
  };
}

function argumentValue(args, flag) {
  const index = args.indexOf(flag);
  if (index < 0) return null;
  const value = args[index + 1];
  if (value === undefined || value.startsWith("--")) throw new Error(`${flag} requires a value`);
  return value;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const stateRoot = argumentValue(args, "--state-root");
  const requestsArgument = argumentValue(args, "--requests");
  const repairStateRoot = argumentValue(args, "--repair-state-root");
  const repairCheckoutRoot = argumentValue(args, "--repair-checkout-root");
  const repairAssignmentPath = argumentValue(args, "--repair-assignment");
  const complete = args.includes("--complete");
  if (repairStateRoot !== null || repairCheckoutRoot !== null) {
    if (complete || requestsArgument !== null) throw new Error("repair packet input cannot be combined with completion inputs");
    const report = buildIncidentCompletionReport(null, [], {
      checkedAt: new Date().toISOString(), repairStateRoot, repairCheckoutRoot, repairAssignmentPath,
    });
    process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
    process.stdout.write("\nINCIDENT REPAIR PACKETS. Local-only; no durable state opened.\n");
    process.exitCode = 0;
  } else {
  if (!stateRoot) throw new Error("--state-root is required");
  const runtime = await loadDurableRuntime();
  const gateways = await loadIncidentGateways(runtime);
  let state = null;
  try {
    state = openDurableState({ runtime, stateRoot, lock: complete });
    const requests = requestsArgument === null ? {} : JSON.parse(requestsArgument);
    const results = complete
      ? completeIncidents(state, gateways, { requests })
      : openIncidents(state).map((event) => ({
        ...inspectIncident(state, gateways, event, requests[event.category] ?? null),
        acknowledged: false,
        submitted: null,
      }));
    const report = buildIncidentCompletionReport(state, results, {
      checkedAt: new Date().toISOString(),
    });
    process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
    process.stdout.write("\nINCIDENT COMPLETION. No acquisition. Authoritative credit: NONE.\n");
  } catch (error) {
    process.stderr.write(`${String(error?.code || "INCIDENT_COMPLETION_FAILED")}: ${String(error?.message || error)}\n`);
    process.exitCode = 1;
  } finally {
    state?.close();
  }
  }
}
