// Deterministic work selection for the freshness runner.
//
// The current arrangement spends six unconditional model runs to discover
// whether there is anything to do. Making the choice deterministic is what lets
// invocation become due-driven instead: given the same inputs, the same batch
// comes out, and a run with nothing due can say so without paying to find out.
//
// What this module is not: a reservation. `calculateAffordability` is pure
// arithmetic over a snapshot the caller supplied, so two runners holding the
// same snapshot will both be told they can afford the same money. Holding it
// is freshness-budget-ledger.mjs's job. Selection decides what is worth doing
// and what it would cost; the ledger decides who actually gets to spend.
//
// Pure and side-effect free. Nothing here schedules, invokes, spends or
// activates.

export const WORK_KIND = Object.freeze({ MAINTENANCE: "MAINTENANCE", DISCOVERY: "DISCOVERY" });

export const NOT_SELECTED = Object.freeze({
  IN_RETRY_BACKOFF: "IN_RETRY_BACKOFF",
  NOT_YET_DUE: "NOT_YET_DUE",
  BATCH_FULL: "BATCH_FULL",
  COST_UNAVAILABLE: "COST_UNAVAILABLE",
  ALLOWANCE_EXHAUSTED: "ALLOWANCE_EXHAUSTED",
});

// Due work that could not run is not the same as nothing being due. These
// reasons mean there is real work waiting on money or a measurement, and a run
// that reports them has something for an operator to act on.
export const BLOCKED_REASONS = Object.freeze([
  NOT_SELECTED.COST_UNAVAILABLE,
  NOT_SELECTED.ALLOWANCE_EXHAUSTED,
]);

const IMPACT_RANK = Object.freeze({ HIGH: 0, MEDIUM: 1, LOW: 2 });

function impactRank(value) {
  return IMPACT_RANK[value] ?? IMPACT_RANK.LOW;
}

function isNonNegativeFinite(value) {
  return Number.isFinite(value) && value >= 0;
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
 * Whether a batch of this size fits in what is left of an allowance.
 *
 * **This is an affordability calculation, not a reservation.** It reads a
 * snapshot the caller passed in and returns arithmetic. It issues no token,
 * writes nothing, takes no lock and performs no compare-and-swap, so two
 * runners holding the same snapshot will both be told yes. Use
 * freshness-budget-ledger.mjs to actually hold the money.
 */
export function calculateAffordability({ limit, spent = 0, reservedByOthers = 0, estimate }) {
  // Invalid inputs must not create budget. A negative estimate previously
  // returned granted with a *larger* remaining allowance than before.
  for (const [name, value] of [["limit", limit], ["spent", spent], ["reservedByOthers", reservedByOthers]]) {
    if (!isNonNegativeFinite(value)) {
      return { affordable: false, reason: NOT_SELECTED.ALLOWANCE_EXHAUSTED, detail: `${name} is not a non-negative finite number` };
    }
  }
  if (!isNonNegativeFinite(estimate)) {
    // Not zero. An unmeasured or nonsensical cost is unavailable, and
    // unavailable work does not get to spend an allowance it cannot account for.
    return { affordable: false, reason: NOT_SELECTED.COST_UNAVAILABLE, detail: "no non-negative finite cost estimate" };
  }
  const remaining = limit - spent - reservedByOthers;
  if (estimate > remaining) {
    return {
      affordable: false,
      reason: NOT_SELECTED.ALLOWANCE_EXHAUSTED,
      detail: `estimate ${estimate} exceeds remaining ${Math.max(0, remaining)}`,
    };
  }
  return { affordable: true, reason: null, cost: estimate, remainingAfter: remaining - estimate };
}

function validateInputs({ candidates, batchSize, discoveryReserve }) {
  if (!Number.isInteger(batchSize) || batchSize <= 0) throw new Error("batchSize must be a positive integer");
  if (!Number.isInteger(discoveryReserve) || discoveryReserve < 0) {
    throw new Error("discoveryReserve must be a non-negative integer");
  }
  const seen = new Set();
  for (const candidate of candidates) {
    const id = String(candidate?.id ?? "");
    if (!id) throw new Error("every candidate needs an id");
    // Two rows with the same id would be charged twice and reported once.
    if (seen.has(id)) throw new Error(`duplicate candidate id ${id}`);
    seen.add(id);
  }
}

/**
 * Take candidates from `pool` until the slots or the money run out.
 * Non-affordable candidates are skipped and the next one is tried, so one
 * expensive item cannot strand the slots behind it.
 */
function allocate(pool, slots, state, skipped) {
  const taken = [];
  for (const candidate of pool) {
    if (taken.length >= slots) break;
    if (!state.allowance) {
      taken.push(candidate);
      continue;
    }
    const affordability = calculateAffordability({
      limit: state.allowance.limit,
      spent: state.allowance.spent || 0,
      reservedByOthers: state.committed,
      estimate: candidate.estimatedCost,
    });
    if (!affordability.affordable) {
      skipped.push({ id: candidate.id, reason: affordability.reason, detail: affordability.detail });
      continue;
    }
    state.committed += affordability.cost;
    taken.push(candidate);
  }
  return taken;
}

/**
 * Choose the next batch.
 *
 * Allocation order is the policy, and it is deliberate:
 *
 *  1. Work explicitly flagged `urgent` — the documented exception, because a
 *     genuine incident should not wait behind a fairness reserve.
 *  2. The discovery reserve — charged against the allowance *before*
 *     maintenance competes for it. Reserving list positions alone did nothing:
 *     maintenance was allocated first and consumed the entire budget, so the
 *     reserved discovery slot was skipped as unaffordable on every cycle.
 *  3. Maintenance, from what is left.
 *  4. Backfill from whatever remains, so a reserve never wastes a slot.
 */
export function selectFreshnessWork({
  candidates = [],
  now = Date.now(),
  batchSize = 10,
  discoveryReserve = 2,
  allowance = null,
} = {}) {
  validateInputs({ candidates, batchSize, discoveryReserve });
  const skipped = [];
  const eligible = [];
  for (const candidate of candidates) {
    const reason = eligibility(candidate, now);
    if (reason) skipped.push({ id: candidate.id, reason });
    else eligible.push(candidate);
  }
  eligible.sort(compareWorkCandidates);

  const state = { allowance, committed: allowance ? (allowance.reservedByOthers || 0) : 0 };
  const startingCommitment = state.committed;
  const urgent = eligible.filter((entry) => entry.urgent);
  const discovery = eligible.filter((entry) => !entry.urgent && entry.kind === WORK_KIND.DISCOVERY);
  const maintenance = eligible.filter((entry) => !entry.urgent && entry.kind !== WORK_KIND.DISCOVERY);

  const selected = [];
  selected.push(...allocate(urgent, batchSize, state, skipped));
  const afterUrgent = batchSize - selected.length;
  selected.push(...allocate(discovery, Math.min(discoveryReserve, afterUrgent), state, skipped));
  selected.push(...allocate(maintenance, batchSize - selected.length, state, skipped));

  const chosen = new Set(selected.map((entry) => entry.id));
  const remainder = eligible
    .filter((entry) => !chosen.has(entry.id) && !skipped.some((entry2) => entry2.id === entry.id))
    .sort(compareWorkCandidates);
  selected.push(...allocate(remainder, batchSize - selected.length, state, skipped));

  const finalChosen = new Set(selected.map((entry) => entry.id));
  for (const candidate of eligible) {
    if (!finalChosen.has(candidate.id) && !skipped.some((entry) => entry.id === candidate.id)) {
      skipped.push({ id: candidate.id, reason: NOT_SELECTED.BATCH_FULL });
    }
  }

  const blocked = skipped.filter((entry) => BLOCKED_REASONS.includes(entry.reason));
  const discoveryIds = new Set(discovery.map((entry) => entry.id));
  return {
    selected: [...selected].sort(compareWorkCandidates),
    selectedIds: [...selected].sort(compareWorkCandidates).map((entry) => entry.id),
    discoverySelected: selected.filter((entry) => entry.kind === WORK_KIND.DISCOVERY).length,
    maintenanceSelected: selected.filter((entry) => entry.kind !== WORK_KIND.DISCOVERY).length,
    // What this batch would cost, if something durable grants it.
    estimatedCost: allowance ? state.committed - startingCommitment : null,
    skipped: skipped.sort((left, right) =>
      String(left.id).localeCompare(String(right.id)) || left.reason.localeCompare(right.reason)),
    // Named so a deferred discovery cycle is visible rather than inferred from
    // a reserve that silently did nothing.
    discoveryDeferred: skipped.filter((entry) => discoveryIds.has(entry.id)),
    // Due work waiting on money or a measurement. Distinct from nothing due:
    // this is an operator-actionable state, and a run reporting it has not
    // finished the queue.
    blocked,
    dueButBlockedCount: blocked.length,
    // True only when nothing was due at all. Work that was due and could not be
    // afforded is emphatically not "no work".
    noWork: selected.length === 0 && blocked.length === 0,
  };
}
