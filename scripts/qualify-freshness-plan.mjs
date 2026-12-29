// What the macOS network-denial qualification runs, and how it is split across
// machines. Kept apart from the runner so the final gate can recompute it.
import fs from "node:fs";
import path from "node:path";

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
