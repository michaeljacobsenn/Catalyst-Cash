// Michael's approvals of an exact fresh-capture diagnostic plan, recorded only here, in reviewed code —
// never an argument, an environment variable or a file a caller writes. It is kept apart from the
// diagnostic module because the plan pins that module's bytes: recording an approval must not change
// what was approved.
//
// Each entry: { planHash, approvalReference, approvedAt, notAfter }. `planHash` is what
// `node scripts/freshness-fresh-capture-diagnostic.mjs --plan-hash` prints: the pinned inputs, limits,
// ledger baseline, measurement exclusions and the eighteen fetches. The runner accepts exactly one entry naming the prepared
// plan, inside its window, and nothing else.
export const DIAGNOSTIC_AUTHORIZATIONS = Object.freeze([
  // One run of pilot-fresh-capture-diagnostic-v2 as prepared at 1cc101fb: at most 27 transport starts in
  // total (redirects included), no retries, within the existing 600 ceiling. `approvedAt` is the instant
  // of Michael's grant message; the approval expires seven days later. A changed digest is not covered.
  Object.freeze({
    planHash: "085bf0cf0e724e9a661a9d49ca83e657755543e346fa48774deefeaf7549b0cd",
    approvalReference: "Michael Jacobsen, Claude Code session 4df24768-0ee9-45a3-b941-d77d94cd202d, 2026-09-24T17:23:43.326Z: explicit grant of ONE run of pilot-fresh-capture-diagnostic-v2, plan 085bf0cf…49b0cd, +27 starts maximum",
    approvedAt: "2026-09-24T17:23:43.326Z",
    notAfter: "2026-10-01T17:23:43.326Z",
  }),
]);
