#!/usr/bin/env node
// The last word for a required check whose work runs on several machines.
//
// GitHub treats a skipped required check as passed, so the workflow runs this
// job with `if: always()` and this script accepts exactly one thing: every part
// succeeded AND left a receipt, for this commit and run, that together cover the
// whole suite. Failed, cancelled, skipped, unknown and missing are all failures.
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { kernelSuite } from "./qualify-freshness-plan.mjs";
import { CODE_LANE_PARTS, VERIFY_LANES } from "./verify-lanes.mjs";
import { assertExactCover, KERNEL_SHARD_COUNT, UNIT_SHARD_COUNT } from "./verify-shards.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

export const GATES = Object.freeze({
  verify: Object.freeze({ needs: Object.freeze(["verify-checks", "verify-unit"]) }),
  "freshness-kernel-qualification": Object.freeze({ needs: Object.freeze(["kernel-governed", "kernel-denied"]) }),
});

const same = (left, right) => JSON.stringify(left) === JSON.stringify(right);
const range = (count) => Array.from({ length: count }, (_, index) => index + 1);

export function jobProblems(expected, needs) {
  if (!needs || typeof needs !== "object" || Array.isArray(needs)) return ["No job results were provided"];
  const problems = [];
  for (const job of expected) {
    const result = Object.hasOwn(needs, job) ? needs[job]?.result : undefined;
    if (result !== "success") problems.push(`${job}: ${result ?? "never reported"}`);
  }
  for (const job of Object.keys(needs)) if (!expected.includes(job)) problems.push(`${job}: not a known part`);
  return problems;
}

function originProblems(receipts, { commit, runId }) {
  if (!commit || !runId) return ["The gate does not know which commit and run it is judging"];
  return receipts.filter((receipt) => receipt?.schemaVersion !== 1 || receipt.commit !== commit || receipt.runId !== runId)
    .map((receipt) => `A receipt belongs to another commit or run: ${JSON.stringify({ kind: receipt?.kind, commit: receipt?.commit, runId: receipt?.runId })}`);
}

function shardProblems(receipts, count, label) {
  const shards = receipts.map((receipt) => receipt.shard).sort((a, b) => a - b);
  return same(shards, range(count)) ? [] : [`${label}: expected one receipt for each of ${count} shards, got ${JSON.stringify(shards)}`];
}

function coverProblems(expected, groups, label) {
  try {
    assertExactCover(expected, groups, label);
    return [];
  } catch (error) {
    return [error.message];
  }
}

export function verifyReceiptProblems(receipts, { unitFiles, commit, runId }) {
  const problems = originProblems(receipts, { commit, runId });
  const lanes = receipts.filter((receipt) => receipt?.kind === "lane");
  const units = receipts.filter((receipt) => receipt?.kind === "unit");
  if (lanes.length + units.length !== receipts.length) problems.push("A receipt of an unknown kind is present");
  for (const [lane, part, steps] of [["code", "checks", CODE_LANE_PARTS.checks],
    ["catalog-integration", null, VERIFY_LANES["catalog-integration"].steps]]) {
    const found = lanes.filter((receipt) => receipt.lane === lane && receipt.part === part);
    if (found.length !== 1 || !same(found[0].passed, steps)) problems.push(`${lane}: not every step has a passing receipt`);
  }
  if (lanes.length !== 2) problems.push(`Expected 2 lane receipts, got ${lanes.length}`);
  // The two code parts must still add up to the complete lane.
  problems.push(...coverProblems(VERIFY_LANES.code.steps, Object.values(CODE_LANE_PARTS), "Code lane parts"));
  problems.push(...shardProblems(units, UNIT_SHARD_COUNT, "Unit tests"));
  problems.push(...coverProblems(unitFiles, units.map((receipt) => receipt.files.map(({ file }) => file)), "Unit tests"));
  for (const { file, passed, failed, skipped } of units.flatMap((receipt) => receipt.files)) {
    if (failed !== 0) problems.push(`${file}: ${failed} failed`);
    else if (!(passed + skipped > 0)) problems.push(`${file}: reported no tests`);
  }
  return problems;
}

export function kernelReceiptProblems(receipts, { units, commit, runId }) {
  const problems = originProblems(receipts, { commit, runId });
  if (receipts.some((receipt) => receipt?.kind !== "kernel")) problems.push("A receipt of an unknown kind is present");
  const kernels = receipts.filter((receipt) => receipt?.kind === "kernel");
  problems.push(...shardProblems(kernels, KERNEL_SHARD_COUNT, "Kernel qualification"));
  problems.push(...coverProblems(units, kernels.map((receipt) => receipt.units), "Kernel qualification"));
  return problems;
}

export function readReceipts(directory) {
  if (!fs.existsSync(directory)) return [];
  return fs.readdirSync(directory, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => JSON.parse(fs.readFileSync(path.join(entry.parentPath, entry.name), "utf8")));
}

function discoverUnitFiles() {
  const result = spawnSync(process.execPath,
    [path.join(ROOT, "node_modules/vitest/vitest.mjs"), "list", "--filesOnly", "--json"],
    { cwd: ROOT, encoding: "utf8", env: { ...process.env, CI: "1" } });
  if (result.status !== 0) throw new Error("Unit discovery failed: " + result.stderr);
  return JSON.parse(result.stdout).map(({ file }) => path.relative(ROOT, file).split(path.sep).join("/"));
}

function main(argv, env) {
  const [gate] = argv;
  const directory = argv.find((value) => value.startsWith("--receipts="))?.slice("--receipts=".length);
  if (!Object.hasOwn(GATES, gate ?? "") || !directory) throw new Error("usage: verify-gate.mjs GATE --receipts=DIR");
  const problems = jobProblems(GATES[gate].needs, JSON.parse(env.NEEDS_JSON || "null"));
  // A failed part leaves no receipt; naming the part is the useful message then.
  if (problems.length === 0) {
    const receipts = readReceipts(directory);
    const origin = { commit: env.GITHUB_SHA, runId: env.GITHUB_RUN_ID };
    if (gate === "verify") {
      problems.push(...verifyReceiptProblems(receipts, { unitFiles: discoverUnitFiles(), ...origin }));
      const files = receipts.filter((receipt) => receipt.kind === "unit").flatMap((receipt) => receipt.files);
      const total = (key) => files.reduce((sum, entry) => sum + entry[key], 0);
      console.log(`Unit tests: ${files.length} files, ${total("passed")} passed, ${total("skipped")} skipped, ${total("failed")} failed`);
    } else {
      problems.push(...kernelReceiptProblems(receipts, { units: kernelSuite(ROOT).units, ...origin }));
    }
  }
  for (const problem of problems) console.error(`NOT PASSED  ${problem}`);
  console.log(problems.length === 0 ? `${gate}: every part passed and is accounted for` : `${gate}: ${problems.length} problem(s)`);
  return problems.length === 0 ? 0 : 1;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { process.exitCode = main(process.argv.slice(2), process.env); }
  catch (error) { console.error(error.message); process.exitCode = 1; }
}
