// Michael's approvals of an exact fresh-capture diagnostic plan, recorded only here, in reviewed code —
// never an argument, an environment variable or a file a caller writes. It is kept apart from the
// diagnostic module because the plan pins that module's bytes: recording an approval must not change
// what was approved.
//
// Each entry: { planHash, approvalReference, approvedAt, notAfter }. `planHash` is what
// `node scripts/freshness-fresh-capture-diagnostic.mjs --plan-hash` prints: the pinned inputs, limits,
// ledger baseline, measurement exclusions and the eighteen fetches. The runner accepts exactly one entry naming the prepared
// plan, inside its window, and nothing else. None is recorded.
export const DIAGNOSTIC_AUTHORIZATIONS = Object.freeze([]);
