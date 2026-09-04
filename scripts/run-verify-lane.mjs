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

const results = [];
for (const step of lane.steps) {
  const result = runStep(step);
  results.push(result);
  if (!result.ok && !reportOnly) break;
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
process.exit(1);
