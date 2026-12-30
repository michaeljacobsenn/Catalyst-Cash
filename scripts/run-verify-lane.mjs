#!/usr/bin/env node
import { spawnSync } from "node:child_process";

import { CODE_LANE_PARTS, VERIFY_LANE_IDS, verifyLane } from "./verify-lanes.mjs";
import { writeReceipt } from "./verify-shards.mjs";

function parseArguments(argv) {
  const positional = argv.filter((argument) => !argument.startsWith("--"));
  const value = (name) => argv.find((argument) => argument.startsWith(name))?.slice(name.length);
  const valued = ["--part=", "--receipt="];
  const flags = new Set(argv.filter((argument) => argument.startsWith("--")
    && !valued.some((name) => argument.startsWith(name))));
  const unknown = [...flags].filter((flag) => !["--report-only", "--json", "--list"].includes(flag));
  return { laneId: positional[0], flags, unknown, part: value("--part="), receipt: value("--receipt=") };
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

const { laneId, flags, unknown, part, receipt } = parseArguments(process.argv.slice(2));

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

if (part !== undefined) {
  if (lane.id !== "code" || !Object.hasOwn(CODE_LANE_PARTS, part)) {
    console.error(`Unknown part ${JSON.stringify(part)} of the ${lane.id} lane`);
    process.exit(1);
  }
  lane = { ...lane, title: `${lane.title}, ${part} part only`, steps: CODE_LANE_PARTS[part] };
}

const reportOnly = flags.has("--report-only");
if (reportOnly && receipt !== undefined) {
  console.error("A report-only run cannot produce a receipt");
  process.exit(1);
}
console.log(`\n=== ${lane.title}${reportOnly ? " (report-only)" : ""}: ${lane.steps.length} step(s) ===\n`);

// Both modes run every gate. Stopping at the first failure hid the rest of the
// lane from CI, so a single stale gate could mask an unrelated regression behind
// it and the structural gates were never demonstrated at all.
const results = [];
for (const step of lane.steps) {
  results.push(runStep(step));
}

const failures = results.filter((result) => !result.ok);
if (receipt !== undefined && failures.length === 0) {
  writeReceipt(receipt, { kind: "lane", lane: lane.id, part: part ?? null,
    base: process.env.SCORECARD_BASE_REF ?? null, passed: results.map((result) => result.step) });
}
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
