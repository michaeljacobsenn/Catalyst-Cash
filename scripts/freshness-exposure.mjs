#!/usr/bin/env node
// How many admitted requests this state has started and never seen settle.
//
// A number is only usable as a debit if something authoritative produced it.
// The runtime's `readAdmissionJournal` reads a journal once and judges exactly
// the bytes it read with the same validator retention uses, returning one
// reason code. That judgement — not this file's own parsing, and not a
// caller's assertion — decides whether an exposure figure exists at all:
//
//   null           every started request carries a valid, exactly associated
//                  settlement. Nothing is open. Countable.
//   openRequests   every record parsed and every lifecycle and association was
//                  valid; some requests are still open. Countable, and the open
//                  ones are the exposure.
//   anything else  the accounting is unreadable, unsupported, lifecycle-invalid
//                  or association-invalid. No count can be established from it,
//                  and treating that as zero would spend an allowance nobody
//                  can reconcile. Unknown, and refused.
//
// Double counting is the other half. An open request may already be represented
// by an aggregate hold, because the hold was taken before the request started
// and is still outstanding. Charging both would reduce the allowance twice for
// one request. Association is explicit: an admitted request records the
// reservation identity it was started under as its `sourceId`, so an open
// request matching an active hold is that hold's, and one matching nothing is
// something this state cannot account for — which is refused, not guessed and
// not silently counted as zero.

import fs from "node:fs";
import path from "node:path";

export const EXPOSURE_REASON = Object.freeze({
  MISSING_JOURNAL: "MISSING_JOURNAL",
  JOURNAL_UNREADABLE: "JOURNAL_UNREADABLE",
  SCHEMA_UNSUPPORTED: "SCHEMA_UNSUPPORTED",
  LIFECYCLE_INVALID: "LIFECYCLE_INVALID",
  ASSOCIATION_INVALID: "ASSOCIATION_INVALID",
  UNASSOCIABLE_REQUEST: "UNASSOCIABLE_REQUEST",
});

// The validator's reason codes, mapped to why no count exists. `openRequests`
// is absent on purpose: it is the one non-null code that still permits a count.
const UNKNOWN_BY_REASON = Object.freeze({
  journalUnreadable: EXPOSURE_REASON.JOURNAL_UNREADABLE,
  schemaUnsupported: EXPOSURE_REASON.SCHEMA_UNSUPPORTED,
  lifecycleInvalid: EXPOSURE_REASON.LIFECYCLE_INVALID,
  associationInvalid: EXPOSURE_REASON.ASSOCIATION_INVALID,
});

function inflightRoot(state) {
  return path.join(state.stateRoot, "artifacts", "inflight");
}

function inflightNamespaces(state) {
  try {
    return fs.readdirSync(inflightRoot(state), { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name)
      .sort();
  } catch {
    return [];
  }
}

/**
 * The requests a journal left open, by the identity they were started under.
 *
 * Only called once the canonical validator has said `openRequests`, which means
 * every record parsed and every lifecycle and association was valid. Reading the
 * open ids out of bytes the validator has already vouched for is bookkeeping;
 * doing it to bytes it refused would be guessing.
 */
function openRequestSources(text) {
  const open = new Map();
  for (const line of text.split("\n").filter(Boolean)) {
    const event = JSON.parse(line);
    if (event.type === "STARTED") open.set(event.id, event.sourceId);
    else if (event.type === "SETTLED") open.delete(event.id);
  }
  return [...open.values()];
}

/**
 * Exposure this state can actually establish, or an explicit refusal.
 *
 * `holds` are the identities of reservations currently outstanding in the
 * budget ledger. An open request naming one of them is already paid for by that
 * hold and is reported as covered; one naming anything else cannot be attributed
 * and makes the whole figure unknown.
 */
export function qualifiedRequestExposure({ runtime, state, holds = [] } = {}) {
  const held = new Set(holds);
  const namespaces = inflightNamespaces(state);
  const covered = [];
  const uncovered = [];
  for (const attemptId of namespaces) {
    const journalPath = path.join(inflightRoot(state), attemptId, runtime.REQUEST_JOURNAL_NAME);
    const accounting = runtime.readAdmissionJournal(journalPath);
    if (!accounting.present) {
      // A namespace exists but carries no accounting at all. That is the
      // absence of a record, not a record that says nothing happened.
      return { known: false, reason: EXPOSURE_REASON.MISSING_JOURNAL, attemptId, namespaces };
    }
    if (accounting.reasonCode !== null && accounting.reasonCode !== "openRequests") {
      return {
        known: false,
        reason: UNKNOWN_BY_REASON[accounting.reasonCode] ?? EXPOSURE_REASON.JOURNAL_UNREADABLE,
        validatorReason: accounting.reasonCode,
        attemptId,
        namespaces,
      };
    }
    if (accounting.reasonCode === null) continue;
    for (const sourceId of openRequestSources(accounting.text)) {
      if (held.has(sourceId)) covered.push({ attemptId, sourceId });
      else uncovered.push({ attemptId, sourceId });
    }
  }
  if (uncovered.length > 0) {
    // A request that started under an identity no outstanding hold accounts for
    // is real spend nothing reserved. Its association cannot be established, so
    // it is refused rather than guessed at or quietly counted as nothing.
    return {
      known: false,
      reason: EXPOSURE_REASON.UNASSOCIABLE_REQUEST,
      namespaces,
      unattributed: uncovered,
    };
  }
  return {
    known: true,
    namespaces,
    unresolvedRequests: covered.length,
    covered: covered.length,
    uncovered: 0,
    // Zero, and that is the point. Every open request here is already
    // represented by an outstanding hold, and that hold already reduces the
    // allowance. Charging it again would reduce the allowance twice for one
    // request; leaving an unheld one uncharged would be worse, which is why
    // those are refused above rather than reaching this line.
    chargeable: 0,
    coveredBy: covered,
  };
}

/**
 * The exposure figure in the shape the budget ledger's accounting qualification
 * expects, refusing rather than substituting a zero.
 */
export function exposureAccounting(exposure) {
  return exposure.known
    ? { known: true, unresolvedRequests: exposure.chargeable }
    : { known: false, unresolvedRequests: 0 };
}
