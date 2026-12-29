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

import { auditProblems } from "./ci-dependency-audit.mjs";
import { phaseProblems, planKernelShards, shardPhases } from "./qualify-freshness-plan.mjs";
import { governedProblems } from "./qualify-governed-ci.mjs";
import { planUnitShards } from "./run-unit-tests.mjs";
import { evidenceProblems, EXPECTED_SKIPS } from "./verify-evidence.mjs";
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

const ofKind = (receipts, kind) => receipts.filter((receipt) => receipt?.kind === kind);

function kindProblems(receipts, counts) {
  const known = Object.entries(counts).flatMap(([kind, count]) => {
    const found = ofKind(receipts, kind).length;
    return found === count ? [] : [`Expected ${count} ${kind} receipt(s), got ${found}`];
  });
  return receipts.every((receipt) => Object.hasOwn(counts, receipt?.kind ?? "")) ? known : [...known, "A receipt of an unknown kind is present"];
}

export function verifyReceiptProblems(receipts, { unitFiles, commit, runId }) {
  const units = ofKind(receipts, "unit");
  const problems = [...originProblems(receipts, { commit, runId }),
    ...kindProblems(receipts, { lane: 2, audit: 1, unit: UNIT_SHARD_COUNT }),
    ...auditProblems(ofKind(receipts, "audit")[0]),
    ...shardProblems(units, UNIT_SHARD_COUNT, "Unit tests"),
    // The two code parts must still add up to the complete lane.
    ...coverProblems(VERIFY_LANES.code.steps, Object.values(CODE_LANE_PARTS), "Code lane parts")];
  for (const [lane, part, steps] of [["code", "checks", CODE_LANE_PARTS.checks],
    ["catalog-integration", null, VERIFY_LANES["catalog-integration"].steps]]) {
    const found = ofKind(receipts, "lane").filter((receipt) => receipt.lane === lane && receipt.part === part);
    if (found.length !== 1 || !same(found[0].passed, steps)) problems.push(`${lane}: not every step has a passing receipt`);
  }
  // Every job resolves the base itself; they must have measured the same one.
  const bases = new Set([...units, ...ofKind(receipts, "lane").filter((receipt) => receipt.lane === "code")].map((receipt) => receipt.base));
  if (bases.size !== 1 || !/^[a-f0-9]{40}$/.test([...bases][0] ?? "")) problems.push("The jobs did not resolve one verification base");
  let plan;
  try { plan = planUnitShards(unitFiles); } catch (error) { return [...problems, error.message]; }
  for (const receipt of units) {
    problems.push(...evidenceProblems(plan[receipt.shard - 1] ?? [], receipt.files, EXPECTED_SKIPS.linuxUnit));
  }
  return problems;
}

export function kernelReceiptProblems(receipts, { plan, commit, runId }) {
  const kernels = ofKind(receipts, "kernel");
  return [...originProblems(receipts, { commit, runId }),
    ...kindProblems(receipts, { governed: 1, kernel: KERNEL_SHARD_COUNT }),
    ...governedProblems(ofKind(receipts, "governed")[0], commit),
    ...shardProblems(kernels, KERNEL_SHARD_COUNT, "Kernel qualification"),
    ...kernels.flatMap((receipt) => phaseProblems(shardPhases(plan[receipt.shard - 1] ?? []), receipt.phases)
      .map((problem) => `Kernel shard ${receipt.shard}: ${problem}`))];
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
      problems.push(...kernelReceiptProblems(receipts, { plan: planKernelShards(ROOT), ...origin }));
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
