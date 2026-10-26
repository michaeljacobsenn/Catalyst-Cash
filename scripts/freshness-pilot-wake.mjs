#!/usr/bin/env node
// Fixed wake entry: actual civil time and original daily ownership, never a second calendar claim or authority.
import path from "node:path";
import { fileURLToPath } from "node:url";
import { readAnchorRenewalConfiguration } from "./freshness-pilot-anchor-renewal.mjs";
import { pilotInvocationCivilEligibility } from "./freshness-pilot-preclaim-readiness.mjs";
import { readPilotDayState } from "./freshness-pilot-day-state.mjs";
import { runPilotDailyCycleCommand } from "./freshness-pilot-daily-cycle.mjs";

function held(stoppedAt, action, eligibility, dayState = null, cycleReceipt = null) {
  return Object.freeze({ schemaVersion: 1, type: "pilot-wake-invocation", code: 78, counted: false,
    stoppedAt, action, eligibility, dayState, cycleReceipt });
}
/** Root is the only selector. Provider availability/presence/current authority stay with the original daily preclaim. */
export async function runPilotWakeCommand(root) {
  const started = new Date(), monotonic = process.hrtime.bigint();
  const clockCurrent = () => {
    const now = new Date(), elapsed = Number(process.hrtime.bigint() - monotonic) / 1e6;
    return { now, continuous: now >= started && Math.abs(now - started - elapsed) <= 1000 };
  };
  const config = readAnchorRenewalConfiguration(root), eligibility = pilotInvocationCivilEligibility(started);
  if (!eligibility.eligibleToday) return held("PILOT_BEFORE_0900", "Stand down; never execute yesterday's occurrence.", eligibility);
  const dayState = readPilotDayState(config);
  if (!dayState.newDayAllowed) return held("PILOT_DAY_" + dayState.state, dayState.action, eligibility, dayState);
  const beforeDispatch = clockCurrent(), current = pilotInvocationCivilEligibility(beforeDispatch.now);
  if (!beforeDispatch.continuous || !current.eligibleToday || current.civilDate !== eligibility.civilDate
    || readAnchorRenewalConfiguration(root).configSha256 !== config.configSha256)
    return held("PILOT_WAKE_CONTEXT_CHANGED", "Reconcile the original configuration/day; no dispatch occurred.", eligibility, dayState);
  // No injected executor, supervisor label, clock, online/awake flag, claim or credential. The original
  // canonical claim/presence attempt fences concurrent invocations before any irreversible work.
  const cycleReceipt = await runPilotDailyCycleCommand({ root });
  const afterDispatch = clockCurrent(), completed = pilotInvocationCivilEligibility(afterDispatch.now);
  if (!afterDispatch.continuous || !completed.eligibleToday || completed.civilDate !== eligibility.civilDate)
    return held("PILOT_WAKE_CLOCK_OR_DAY_CHANGED_REVIEW_REQUIRED", "Retain the original daily receipt and reconcile; do not backfill or repeat it.", eligibility, dayState, cycleReceipt);
  return Object.freeze({ schemaVersion: 1, type: "pilot-wake-invocation", code: cycleReceipt.code,
    counted: cycleReceipt.counted === true, stoppedAt: cycleReceipt.stoppedAt ?? null,
    eligibility, dayState, cycleReceipt });
}
export async function pilotWakeCLI(args) {
  if (args.length !== 2 || args[0] !== "--root") throw new TypeError("PILOT_WAKE_USAGE_ROOT_ONLY");
  return runPilotWakeCommand(args[1]);
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  pilotWakeCLI(process.argv.slice(2)).then(result => {
    process.stdout.write(JSON.stringify(result, null, 2) + "\n"); process.exitCode = result.code;
  }, () => { process.stderr.write("PILOT_WAKE_REFUSED\n"); process.exitCode = 78; });
}
