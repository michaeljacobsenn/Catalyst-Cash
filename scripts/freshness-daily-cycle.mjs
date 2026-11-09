// One day of the pilot, composed.
//
// The pieces existed separately: renew the anchor (metered capture, assemble, verify), run the
// scoped occurrence (admit, claim, execute, compile against that anchor, report, notify), and
// judge whether the day counted. Nothing joined them, so the ordering that makes the day
// coherent — the anchor must exist and be registered *before* the run reads it, the verdict must
// be computed from the run that actually happened, the ledger prefix must be snapshotted before
// the first acquisition of either half — lived only in prose.
//
// This module is that ordering, and it is deliberately thin: it owns no accounting, no compiler
// and no signing. It calls `renewPilotAnchor` (which refuses an unmetered capture before
// assembling), the production scoped-run bridge (which holds the real compiler), and
// `evaluateCountedCycle` (which reads the ledger from disk). A failure at any step stops the day
// and is reported as that step's failure rather than as a generic one.
//
// It performs no acquisition of its own, signs nothing, and registers nothing: registration is
// the runtime's own tool, invoked through the caller's `registerAnchor`.
import { createHash } from "node:crypto";
import fs from "node:fs";
import { evaluateCountedCycle } from "./freshness-cycle-acceptance.mjs";

export const CYCLE_STEPS = Object.freeze([
  "LEDGER_PREFIX", "RENEW_ANCHOR", "REGISTER_ANCHOR", "SCOPED_RUN", "ACCEPTANCE",
]);

const fail = (code, detail) => {
  throw Object.assign(new TypeError("daily cycle: " + code + (detail ? ": " + detail : "")), { code });
};
const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");

/**
 * Snapshot the ledger before anything acquires.
 *
 * This is the one value the acceptance check cannot derive for itself, and taking it at the wrong
 * moment silently changes what the day is judged against: taken after the anchor renewal, the
 * anchor's own spend disappears and a correct day looks like it acquired half of what it did.
 */
export function snapshotLedgerPrefix(ledgerPath) {
  if (typeof ledgerPath !== "string" || !ledgerPath) fail("LEDGER_PATH_REQUIRED");
  return sha256(fs.readFileSync(fs.realpathSync(ledgerPath)));
}

/**
 * Run one cycle.
 *
 * `renewAnchor`, `registerAnchor` and `runScoped` are the environment's own bound steps — the
 * metered launcher, the runtime's registration tool and the production bridge. They are passed in
 * rather than constructed here so that this module never decides which runtime, which credential
 * or which endpoint is authoritative; it decides only what happens in what order, and what a
 * failure means.
 */
export async function runDailyPilotCycle({
  ledgerPath, allocation, renewAnchor, registerAnchor, runScoped,
  workerStatus = null, tick = null, asOf = new Date(), civilDate = null, recordProgress = null,
}) {
  for (const [name, value] of [["renewAnchor", renewAnchor], ["registerAnchor", registerAnchor],
    ["runScoped", runScoped]]) {
    if (typeof value !== "function") fail("CYCLE_STEP_REQUIRED", name);
  }
  if (recordProgress !== null && typeof recordProgress !== "function") fail("CYCLE_PROGRESS_WRITER_INVALID");
  const preserve = async (step, evidence) => {
    if (recordProgress) await recordProgress({ step, evidence });
  };
  const completed = [];
  const step = (name) => {
    const expected = CYCLE_STEPS[completed.length];
    if (name !== expected) fail("CYCLE_ORDER_VIOLATED", `${name} before ${expected}`);
    completed.push(name);
  };
  // `code` is set on every stopped path. Without it the field was `undefined`, and
  // `process.exit(undefined)` exits **0** — a scheduler reading this receipt would have recorded
  // every failure as a clean day. It is spread last so no caller-supplied extra can unset it.
  const stopped = (code, detail, extra = {}) => Object.freeze({
    schemaVersion: 1, type: "scoped-pilot-daily-cycle-receipt",
    completedSteps: Object.freeze([...completed]), stoppedAt: code, detail: detail ?? null,
    counted: false, verdict: null, ...extra, code: 78,
  });

  // 1 — the prefix, before either half acquires anything.
  step("LEDGER_PREFIX");
  const ledgerPrefixSha256 = snapshotLedgerPrefix(ledgerPath);
  try { await preserve("LEDGER_PREFIX", { ledgerPrefixSha256 }); }
  catch { return stopped("CYCLE_EVIDENCE_WRITE_FAILED", "ledger prefix was not preserved; nothing was captured", { ledgerPrefixSha256 }); }

  // 2 — the anchor. `renewPilotAnchor` proves the capture was metered before it assembles, so a
  // failure here is either a failed capture or an unaccounted one, and neither may continue.
  step("RENEW_ANCHOR");
  let anchor;
  try { anchor = await renewAnchor({ ledgerPrefixSha256 }); }
  catch (error) { return stopped(error?.code || "ANCHOR_RENEWAL_FAILED", String(error?.message || error), { ledgerPrefixSha256 }); }
  if (!anchor?.receipt) return stopped("ANCHOR_RECEIPT_MISSING", null, { ledgerPrefixSha256 });
  try { await preserve("RENEW_ANCHOR", { anchorReceipt: anchor.receipt }); }
  catch { return stopped("CYCLE_EVIDENCE_WRITE_FAILED", "anchor receipt was not preserved; inspect its renewal journal", { ledgerPrefixSha256, anchorReceipt: anchor.receipt }); }

  // 3 — registration, which is what makes the child able to read the anchor at all. An
  // unregistered anchor fails the run at e1 with a stale-release refusal, much further from its
  // cause.
  step("REGISTER_ANCHOR");
  try {
    const registered = await registerAnchor({ anchor });
    // An absent status is not success: registration that reports nothing has proven nothing.
    if (!registered || registered.status !== 0) {
      return stopped("ANCHOR_REGISTRATION_FAILED", String(registered?.stderr || "no registration status").trim().slice(0, 400),
        { ledgerPrefixSha256, anchorReceipt: anchor.receipt });
    }
  } catch (error) {
    return stopped(error?.code || "ANCHOR_REGISTRATION_FAILED", String(error?.message || error),
      { ledgerPrefixSha256, anchorReceipt: anchor.receipt });
  }

  try { await preserve("REGISTER_ANCHOR", { status: 0, anchorReceipt: anchor.receipt }); }
  catch { return stopped("CYCLE_EVIDENCE_WRITE_FAILED", "registration succeeded but its receipt was not preserved; do not repeat it", { ledgerPrefixSha256, anchorReceipt: anchor.receipt }); }

  // 4 — the occurrence itself. The bridge owns admission, the claim, the real compiler, the
  // report and the notice; a non-zero exit is a day that did not complete, not an exception.
  step("SCOPED_RUN");
  let receipt;
  try { receipt = await runScoped({ anchor }); }
  catch (error) {
    return stopped(error?.code || "SCOPED_RUN_FAILED", String(error?.message || error),
      { ledgerPrefixSha256, anchorReceipt: anchor.receipt });
  }

  try { await preserve("SCOPED_RUN", { runReceipt: receipt }); }
  catch { return stopped("CYCLE_EVIDENCE_WRITE_FAILED", "scoped run returned but its receipt was not preserved; reconcile its existing occurrence", { ledgerPrefixSha256, anchorReceipt: anchor.receipt }); }

  // 5 — the verdict, over the run that actually happened and the ledger as it now stands.
  step("ACCEPTANCE");
  let verdict;
  try {
    verdict = evaluateCountedCycle({ receipt, allocation, ledgerPath, ledgerPrefixSha256,
      anchorReceipt: anchor.receipt, asOf, workerStatus, tick });
  } catch (error) {
    return stopped(error?.code || "ACCEPTANCE_FAILED", String(error?.message || error),
      { ledgerPrefixSha256, anchorReceipt: anchor.receipt, runReceipt: receipt });
  }
  if (civilDate && verdict.civilDate !== civilDate) {
    return stopped("CYCLE_CIVIL_DATE_MISMATCH", `${verdict.civilDate} is not ${civilDate}`,
      { ledgerPrefixSha256, anchorReceipt: anchor.receipt, runReceipt: receipt, verdict });
  }

  try { await preserve("ACCEPTANCE", { verdict }); }
  catch { return stopped("CYCLE_EVIDENCE_WRITE_FAILED", "acceptance receipt was not preserved; no counted credit", { ledgerPrefixSha256, anchorReceipt: anchor.receipt, runReceipt: receipt }); }

  return Object.freeze({
    schemaVersion: 1, type: "scoped-pilot-daily-cycle-receipt",
    completedSteps: Object.freeze([...completed]), stoppedAt: null, detail: null,
    ledgerPrefixSha256, anchorReceipt: anchor.receipt, runReceipt: receipt,
    verdict, counted: verdict.counted,
    // Zero only when the day counted; a scheduler reads this, and a day that did not count must
    // never look like one that did.
    code: verdict.counted ? 0 : 78,
  });
}
