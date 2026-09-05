// Deterministic work selection for the freshness runner.
//
// The current arrangement spends six unconditional model runs to discover
// whether there is anything to do. Making the choice deterministic is what lets
// invocation become due-driven instead: given the same inputs, the same batch
// comes out, and a run with nothing due can say so without paying to find out.
//
// Three rules here exist because their absence is what goes wrong in practice:
//
//  1. Maintenance backlog always looks more urgent than discovery, so discovery
//     starves. A bounded share of every batch is reserved for it.
//  2. Two runners reading the same remaining allowance will both start. Cost is
//     reserved against a token that a second reservation cannot reuse.
//  3. An unmeasured cost reads as zero and is therefore always affordable. It
//     is unavailable, and unavailable does not buy anything.
//
// Pure and side-effect free. Nothing here schedules, invokes, spends or
// activates; it decides an order and a bounded batch.

export const WORK_KIND = Object.freeze({ MAINTENANCE: "MAINTENANCE", DISCOVERY: "DISCOVERY" });

export const NOT_SELECTED = Object.freeze({
  IN_RETRY_BACKOFF: "IN_RETRY_BACKOFF",
  NOT_YET_DUE: "NOT_YET_DUE",
  BATCH_FULL: "BATCH_FULL",
  COST_UNAVAILABLE: "COST_UNAVAILABLE",
  ALLOWANCE_EXHAUSTED: "ALLOWANCE_EXHAUSTED",
});

const IMPACT_RANK = Object.freeze({ HIGH: 0, MEDIUM: 1, LOW: 2 });

function impactRank(value) {
  return IMPACT_RANK[value] ?? IMPACT_RANK.LOW;
}

/**
 * A total order over candidates, so the same inputs always produce the same
 * batch. Ties are broken by id rather than left to input order, because input
 * order is whatever the previous stage happened to emit.
 */
export function compareWorkCandidates(left, right) {
  // Most overdue first. An item with no due time is not urgent, it is unknown,
  // and unknown sorts after everything with a real deadline.
  const leftDue = Number.isFinite(left.dueAt) ? left.dueAt : Number.POSITIVE_INFINITY;
  const rightDue = Number.isFinite(right.dueAt) ? right.dueAt : Number.POSITIVE_INFINITY;
  if (leftDue !== rightDue) return leftDue - rightDue;
  if (impactRank(left.userImpact) !== impactRank(right.userImpact)) {
    return impactRank(left.userImpact) - impactRank(right.userImpact);
  }
  // A row with a known pending change is worth more than one that is merely old.
  if (Boolean(right.pendingChange) !== Boolean(left.pendingChange)) {
    return right.pendingChange ? 1 : -1;
  }
  // Fewer previous failures first: a repeatedly failing item should not hold
  // the front of the queue against work that has never been tried.
  if ((left.retryCount || 0) !== (right.retryCount || 0)) {
    return (left.retryCount || 0) - (right.retryCount || 0);
  }
  return String(left.id).localeCompare(String(right.id));
}

function eligibility(candidate, now) {
  if (Number.isFinite(candidate.retryNotBefore) && candidate.retryNotBefore > now) {
    return NOT_SELECTED.IN_RETRY_BACKOFF;
  }
  if (Number.isFinite(candidate.dueAt) && candidate.dueAt > now && !candidate.pendingChange) {
    // Not due and nothing known to have changed. This is the case that makes a
    // no-work run cheap.
    return NOT_SELECTED.NOT_YET_DUE;
  }
  return null;
}

/**
 * Reserve cost against a shared allowance.
 *
 * `reservedByOthers` is what concurrent runners already hold. A reservation is
 * refused unless the whole batch fits in what is left after them, so two
 * runners reading the same remaining allowance cannot both proceed.
 */
export function reserveAllowance({ limit, spent = 0, reservedByOthers = 0, estimate }) {
  if (!Number.isFinite(limit)) {
    return { granted: false, reason: NOT_SELECTED.ALLOWANCE_EXHAUSTED, detail: "no approved numeric limit" };
  }
  if (!Number.isFinite(estimate)) {
    // Not zero. An unmeasured cost is unavailable, and unavailable work does
    // not get to spend an allowance it cannot account for.
    return { granted: false, reason: NOT_SELECTED.COST_UNAVAILABLE, detail: "no measured cost estimate" };
  }
  const remaining = limit - spent - reservedByOthers;
  if (estimate > remaining) {
    return {
      granted: false,
      reason: NOT_SELECTED.ALLOWANCE_EXHAUSTED,
      detail: `estimate ${estimate} exceeds remaining ${remaining}`,
    };
  }
  return { granted: true, reason: null, reserved: estimate, remainingAfter: remaining - estimate };
}

/**
 * Choose the next batch.
 *
 * `discoveryReserve` is the number of batch slots discovery keeps even when
 * maintenance could fill the batch on its own. Unused discovery slots fall back
 * to maintenance, so reserving does not waste a run when there is no discovery
 * to do.
 */
export function selectFreshnessWork({
  candidates = [],
  now = Date.now(),
  batchSize = 10,
  discoveryReserve = 2,
  allowance = null,
} = {}) {
  const skipped = [];
  const eligible = [];
  for (const candidate of candidates) {
    const reason = eligibility(candidate, now);
    if (reason) skipped.push({ id: candidate.id, reason });
    else eligible.push(candidate);
  }
  eligible.sort(compareWorkCandidates);

  const discovery = eligible.filter((entry) => entry.kind === WORK_KIND.DISCOVERY);
  const maintenance = eligible.filter((entry) => entry.kind !== WORK_KIND.DISCOVERY);
  const discoverySlots = Math.min(discoveryReserve, batchSize, discovery.length);
  const maintenanceSlots = Math.min(maintenance.length, batchSize - discoverySlots);
  // Whatever discovery did not use goes back to maintenance rather than idling.
  const extraDiscovery = Math.min(discovery.length - discoverySlots, batchSize - discoverySlots - maintenanceSlots);

  const chosen = [
    ...discovery.slice(0, discoverySlots + Math.max(0, extraDiscovery)),
    ...maintenance.slice(0, maintenanceSlots),
  ].sort(compareWorkCandidates);

  const selected = [];
  let reservedSoFar = allowance ? (allowance.reservedByOthers || 0) : 0;
  for (const candidate of chosen) {
    if (!allowance) {
      selected.push(candidate);
      continue;
    }
    const reservation = reserveAllowance({
      limit: allowance.limit,
      spent: allowance.spent || 0,
      reservedByOthers: reservedSoFar,
      estimate: candidate.estimatedCost,
    });
    if (!reservation.granted) {
      skipped.push({ id: candidate.id, reason: reservation.reason, detail: reservation.detail });
      continue;
    }
    reservedSoFar += reservation.reserved;
    selected.push(candidate);
  }

  for (const candidate of eligible) {
    if (!chosen.includes(candidate)) skipped.push({ id: candidate.id, reason: NOT_SELECTED.BATCH_FULL });
  }

  return {
    selected,
    selectedIds: selected.map((entry) => entry.id),
    discoverySelected: selected.filter((entry) => entry.kind === WORK_KIND.DISCOVERY).length,
    maintenanceSelected: selected.filter((entry) => entry.kind !== WORK_KIND.DISCOVERY).length,
    reserved: allowance ? reservedSoFar - (allowance.reservedByOthers || 0) : null,
    skipped: skipped.sort((left, right) =>
      String(left.id).localeCompare(String(right.id)) || left.reason.localeCompare(right.reason)),
    // True when nothing was due and nothing had changed: the run can exit
    // without paying for a model invocation to reach the same conclusion.
    noWork: selected.length === 0,
  };
}
