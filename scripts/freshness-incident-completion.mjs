#!/usr/bin/env node
// Completing an incident row: evidence in, acknowledgement out, or an exact refusal.
//
// A completed cycle leaves an incident row behind, and that row pins the
// attempt that raised it. Nothing in this repository ever cleared one, so the
// A3 state root grew an attempt's artifacts per cycle with no way back. This is
// the missing connection: from an open row, through the runtime's own evidence
// submission, verification and registration, to the runtime's own
// acknowledgement — and, when the runtime does not authorize that
// acknowledgement, to a refusal that changes nothing.
//
// Three rules govern everything below.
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
// Refusal happens before mutation. Every check that can be made by reading is
// made by reading — `assertObservationPromotable`, `verifyPacketForEvent`,
// `discoverControlProofCandidates`, which itself validates every candidate it
// returns — and only once all of them pass does anything claim a lease, write a
// packet or acknowledge a row. A refused incident leaves the state byte for
// byte as it was.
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
    verifyPacketForEvent: gateway.verifyPacketForEvent,
    submitControlPacket: control.submitControlPacket,
    acknowledgeVerifiedControlPacket: control.acknowledgeVerifiedControlPacket,
    discoverControlProofCandidates: control.discoverControlProofCandidates,
    claimProofReadyMaintenanceWork: queue.claimProofReadyMaintenanceWork,
    CATALOG_ACTORS: roles.CATALOG_ACTORS,
    actorHasCapability: roles.actorHasCapability,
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
  const base = { eventId: event.eventId, category: event.category, status: event.status, gateway, attemptId: event.attemptId ?? null };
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
 * Take the lease on exactly one event through the claim path the runtime
 * assigns to its kind, releasing anything else the claim swept up.
 *
 * The two paths are not interchangeable, and using the wrong one is why a
 * maintenance row looks unclaimable. A research row is claimed by
 * `claimPending`. A maintenance row cannot be: `actorMayClaimEvent` admits the
 * Judge only once the row carries the proof-ready control phase, and the only
 * thing that stamps that phase is `claimProofReadyMaintenanceWork`, which
 * stamps and claims in one transaction after re-deriving the proof candidates
 * itself. So the Judge's claim is the runtime's own, not a lease this module
 * arranges around it.
 *
 * Neither path claims by id, so a companion row that came along is put straight
 * back, immediately reclaimable, rather than being held by a pass that is not
 * going to review it.
 */
function claimOne(state, gateways, event, owner) {
  const claimed = gatewayFor(event) === INCIDENT_GATEWAY.CONTROL
    ? gateways.claimProofReadyMaintenanceWork(state.ledger, { owner, limit: 100 })
      .map((item) => item.event)
    : state.ledger.claimPending({ owner, limit: 100, categories: [event.category] });
  const retryAt = state.ledger.clock().toISOString();
  let held = false;
  for (const claim of claimed) {
    if (claim.eventId === event.eventId) {
      held = true;
      continue;
    }
    state.ledger.releaseClaim(claim.eventId, { owner, retryAt, reasonCode: "NOT_SELECTED" });
  }
  return held;
}

function releaseOne(state, eventId, owner) {
  try {
    state.ledger.releaseClaim(eventId, {
      owner,
      retryAt: state.ledger.clock().toISOString(),
      reasonCode: "REVIEW_INCOMPLETE",
    });
  } catch {
    // A lease that is already gone is not a failure of the refusal.
  }
}

/**
 * Complete one incident, or refuse it without changing anything.
 *
 * Ordering is the whole point. Every read-only check runs first; the lease, the
 * packet and the acknowledgement happen only after all of them have passed. A
 * failure after the lease is taken releases it again, so a refused pass leaves
 * no row held by a reviewer that is not coming back.
 */
export function completeIncident(state, gateways, event, request) {
  state.assertOwned("complete an incident");
  const inspected = inspectIncident(state, gateways, event, request);
  if (!inspected.ready) return { ...inspected, acknowledged: false, submitted: null };
  const gatewayRoot = path.join(state.stateRoot, "gateway");
  const owner = inspected.gateway === INCIDENT_GATEWAY.CONTROL ? request.actor : request.reviewer;
  if (!claimOne(state, gateways, event, owner)) {
    return { ...inspected, ready: false, acknowledged: false, submitted: null,
      refusal: refusal(INCIDENT_REFUSAL.EVENT_NOT_CLAIMED, "this actor could not take the event lease") };
  }
  try {
    if (inspected.gateway === INCIDENT_GATEWAY.CONTROL) {
      const submitted = gateways.submitControlPacket(state.ledger, gatewayRoot, event.eventId, {
        schemaVersion: 1,
        packetType: "CONTROL_DISPOSITION",
        eventId: event.eventId,
        generatedAt: isoSeconds(state.ledger.clock()),
        category: event.category,
        surfaceId: event.surfaceId,
        disposition: inspected.selected.disposition,
        evidenceHashes: inspected.selected.evidenceHashes,
        adapterResult: inspected.selected.adapterResult ?? null,
        resolutionCode: inspected.selected.resolutionCode,
        actor: request.actor,
      });
      const acknowledged = gateways.acknowledgeVerifiedControlPacket(
        state.ledger, gatewayRoot, event.eventId, {
          actor: request.actor,
          disposition: inspected.selected.disposition,
          resolutionCode: inspected.selected.resolutionCode,
          evidencePacketHash: submitted.packetHash,
          acceptedObservationHash: null,
        });
      return { ...inspected, acknowledged: true, submitted, event: acknowledged, refusal: null };
    }
    const submitted = gateways.submitEvidencePacket(
      state.ledger, gatewayRoot, event.eventId, inspected.packet);
    const acknowledged = state.ledger.acknowledgeEvent(event.eventId, {
      actor: request.actor,
      disposition: request.disposition,
      evidencePacketHash: submitted.packetHash,
      acceptedObservationHash: acknowledgementAcceptsObservation(event, request.decision)
        ? event.observationHash
        : null,
      resolutionCode: request.resolutionCode,
    });
    return { ...inspected, acknowledged: true, submitted, event: acknowledged, refusal: null };
  } catch (error) {
    releaseOne(state, event.eventId, owner);
    return { ...inspected, ready: false, acknowledged: false, submitted: null, refusal: refusalFrom(error) };
  }
}

/**
 * One completion pass over every open row.
 *
 * `requests` is keyed by event category, because a disposition is a decision
 * about a kind of incident rather than about one row. A category with no
 * request is still inspected and still reported; it is simply never completed.
 */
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

/**
 * What this pass did, what it refused, and what retention can therefore not
 * reclaim.
 *
 * The refusal counts are the point of the report. A state whose rows all refuse
 * is not a state with nothing to do; it is a state accumulating a pinned
 * attempt per cycle, and the reason each row gives is the exact contract that
 * would have to be satisfied for that to stop.
 */
export function buildIncidentCompletionReport(state, results, { checkedAt }) {
  const refusals = {};
  for (const result of results) {
    if (!result.refusal) continue;
    refusals[result.refusal.code] = (refusals[result.refusal.code] ?? 0) + 1;
  }
  const pins = incidentPinAttribution(state);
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
    })),
    acknowledged: results.filter((result) => result.acknowledged === true).length,
    refused: results.filter((result) => Boolean(result.refusal)).length,
    refusalsByCode: refusals,
    pins,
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
  if (!stateRoot) throw new Error("--state-root is required");
  const requestsArgument = argumentValue(args, "--requests");
  const complete = args.includes("--complete");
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
