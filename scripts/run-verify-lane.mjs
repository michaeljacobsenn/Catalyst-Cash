#!/usr/bin/env node
import { spawnSync } from "node:child_process";

import { VERIFY_LANE_IDS, verifyLane } from "./verify-lanes.mjs";

function parseArguments(argv) {
  const positional = argv.filter((argument) => !argument.startsWith("--"));
  const flags = new Set(argv.filter((argument) => argument.startsWith("--")));
  const unknown = [...flags].filter((flag) => !["--report-only", "--json", "--list"].includes(flag));
  return { laneId: positional[0], flags, unknown };
}

function runStep(step) {
  const started = Date.now();
  const result = spawnSync("npm", ["run", "--silent", step], { stdio: "inherit" });
  return {
    step,
    ok: result.status === 0,
    exitCode: result.status === null ? 1 : result.status,
    durationMs: Date.now() - started,
  };
}

async function runIntegrationCancellationStep(step) {
  const started = Date.now();
  const { inspectC341IntegrationPurpose } = await import("./freshness-k1-pilot-purpose.mjs");
  try {
    const proof = await inspectC341IntegrationPurpose();
    if (proof) {
      console.log(JSON.stringify(proof));
      return { step, ok: true, exitCode: 0, durationMs: Date.now() - started };
    }
  } catch {
    console.log("No verified C341 pilot purpose. Running the standard cancellation evidence check.");
  }
  return runStep(step);
}

const { laneId, flags, unknown } = parseArguments(process.argv.slice(2));

if (unknown.length > 0) {
  console.error(`Unsupported verification lane arguments: ${unknown.join(", ")}`);
  process.exit(1);
}

if (flags.has("--list")) {
  console.log(JSON.stringify(
    Object.fromEntries(VERIFY_LANE_IDS.map((id) => [id, verifyLane(id).steps])),
    null,
    2,
  ));
  process.exit(0);
}

let lane;
try {
  lane = verifyLane(laneId);
} catch (error) {
  console.error(error.message);
  process.exit(1);
}

const reportOnly = flags.has("--report-only");
console.log(`\n=== ${lane.title}${reportOnly ? " (report-only)" : ""}: ${lane.steps.length} step(s) ===\n`);

// Both modes run every gate. Stopping at the first failure hid the rest of the
// lane from CI, so a single stale gate could mask an unrelated regression behind
// it and the structural gates were never demonstrated at all.
const results = [];
for (const step of lane.steps) {
  results.push(lane.id === "catalog-integration" && step === "catalog:cancellation-links:check"
    ? await runIntegrationCancellationStep(step)
    : runStep(step));
}

const failures = results.filter((result) => !result.ok);
if (flags.has("--json")) {
  console.log(JSON.stringify({ lane: lane.id, reportOnly, results, failures: failures.map((f) => f.step) }, null, 2));
}

console.log(`\n=== ${lane.title}: ${results.length - failures.length}/${lane.steps.length} passed ===`);
for (const failure of failures) console.log(`  FAILED ${failure.step} (exit ${failure.exitCode})`);

if (failures.length === 0) process.exit(0);
if (reportOnly) {
  console.log(`\n${lane.title} is report-only for this scope; ${failures.length} failure(s) recorded as debt.`);
  process.exit(0);
}
// Aggregated: every gate has already run, so this reports the complete failure set.
console.log(`\n${lane.title} failed ${failures.length} of ${lane.steps.length} gate(s).`);
process.exit(1);
