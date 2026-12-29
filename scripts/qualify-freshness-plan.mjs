// What the macOS network-denial qualification runs, and how it is split across
// machines. Kept apart from the runner so the final gate can recompute it.
import fs from "node:fs";
import path from "node:path";

import { evidenceProblems, EXPECTED_SKIPS } from "./verify-evidence.mjs";
import { KERNEL_SHARD_COUNT, planShards, SHARD_WEIGHTS } from "./verify-shards.mjs";

// Real-stack transport guard proofs need an admitted localhost fixture. Keep
// every assertion, in a separate phase; never relax the kernel denial profile.
export const LOOPBACK_FIXTURES = Object.freeze([
  "scripts/freshness-anchor-launcher.test.mjs",
  "scripts/freshness-daily-cycle.test.mjs",
  "scripts/freshness-pilot-anchor-renewal.test.mjs",
  "scripts/freshness-pilot-registration-capture.test.mjs",
]);
// This mixed file has three real HTTP accounting cases. Keep its remaining
// assertions under the original kernel denial instead of moving the whole file.
export const SIGNED_DAY_FIXTURE = "scripts/freshness-k1-day-claim.test.mjs";
const SIGNED_DAY_LOOPBACK_CASES = 3;
// Proves on each host that the denial really holds before anything relies on it.
export const HOST_BOUNDARY_PROOF = "scripts/runtime-patches/network-denial-launcher.test.mjs";
// Its plist-backed cases are physical-macOS proofs. They remain mandatory here
// when the portable Linux unit lane visibly skips those individual cases.
const NATIVE_PREPARATION = "scripts/option-b-protected-selection-preparation.test.mjs";
// These tests launch their own native sandbox and also prove refusal outside it.
export const SEMANTIC_SANDBOX_PROOFS = Object.freeze([
  "scripts/rewards-semantic-evidence-v6-completion.test.mjs",
  "scripts/rewards-semantic-evidence-v6-derivation.test.mjs",
  "scripts/rewards-semantic-evidence-v6-preservation.test.mjs",
]);

// Stands for every phase other than the large denied one. One shard runs all of
// them, together, in the original order.
export const OTHER_PHASES = "phases:signed-day,loopback,semantic";

export function kernelSuite(root) {
  const tests = fs.readdirSync(path.join(root, "scripts")).filter((name) =>
    /^(?:apple-card-|freshness-).*\.test\.mjs$/.test(name)).sort().map((name) => `scripts/${name}`);
  const sandboxTests = [...tests.filter((name) => !LOOPBACK_FIXTURES.includes(name) && name !== SIGNED_DAY_FIXTURE),
    NATIVE_PREPARATION];
  if (new Set(sandboxTests).size !== sandboxTests.length || !fs.lstatSync(path.join(root, NATIVE_PREPARATION)).isFile()) {
    throw new Error("Required native test partition is incomplete or duplicated");
  }
  return { tests, sandboxTests, units: [...sandboxTests, OTHER_PHASES] };
}

export function planKernelShards(root) {
  const { units } = kernelSuite(root);
  // The denied files share two workers; the other phases took about 195 seconds.
  return planShards(units, KERNEL_SHARD_COUNT, {
    weights: SHARD_WEIGHTS.macosKernel,
    cost: (unit, seconds) => (unit === OTHER_PHASES ? 195 : (seconds + 0.6) / 2),
  });
}

// The phases one hosted shard must execute, with the files each must report.
export function shardPhases(units) {
  return {
    "host-boundary": [HOST_BOUNDARY_PROOF],
    denied: units.filter((unit) => unit !== OTHER_PHASES),
    ...(units.includes(OTHER_PHASES) ? {
      "signed-day-denied": [SIGNED_DAY_FIXTURE],
      loopback: [...LOOPBACK_FIXTURES],
      "signed-day-loopback": [SIGNED_DAY_FIXTURE],
      semantic: [...SEMANTIC_SANDBOX_PROOFS],
    } : {}),
  };
}

// Each signed-day case must pass in exactly one of its two phases.
function signedDayProblems(denied, loopback) {
  const [inside, outside] = [denied, loopback].map((phase) => phase?.cases);
  if (![inside, outside].every((cases) => Array.isArray(cases?.passed) && Array.isArray(cases?.skipped))) {
    return ["signed-day: no execution report"];
  }
  const sorted = (names) => JSON.stringify([...names].sort());
  const complete = outside.passed.length === SIGNED_DAY_LOOPBACK_CASES && inside.passed.length > 0
    && [denied, loopback].every(({ files }) => files?.length === 1 && files[0].file === SIGNED_DAY_FIXTURE
      && files[0].failed === 0 && files[0].other === 0)
    && sorted(inside.skipped) === sorted(outside.passed) && sorted(outside.skipped) === sorted(inside.passed);
  return complete ? [] : ["signed-day: the two phases do not run every case exactly once"];
}

export function phaseProblems(expected, phases) {
  const problems = [];
  for (const name of Object.keys(phases ?? {})) if (!Object.hasOwn(expected, name)) problems.push(`${name}: not planned here`);
  for (const [name, files] of Object.entries(expected)) {
    if (!phases?.[name]) problems.push(`${name}: never reported`);
    else if (!name.startsWith("signed-day")) {
      problems.push(...evidenceProblems(files, phases[name].files, EXPECTED_SKIPS.macosKernel).map((problem) => `${name}: ${problem}`));
    }
  }
  if (Object.hasOwn(expected, "signed-day-denied")) {
    problems.push(...signedDayProblems(phases?.["signed-day-denied"], phases?.["signed-day-loopback"]));
  }
  return problems;
}
