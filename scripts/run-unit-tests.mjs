import { spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const VITEST = path.join(ROOT, "node_modules/vitest/vitest.mjs");

// Run 37166806345 measured contention timeouts in these files. Give each its
// own process and worker, preserving its existing assertions and time limits.
export const ISOLATED_UNIT_FILES = Object.freeze([
  "scripts/catalog-picker-editorial-migration.test.mjs",
  // Run 38143460625 measured two 120-second timeouts under ordinary-worker contention.
  "scripts/catalog-census-role-migration-supersession.test.mjs",
  // Historical v38 replay passed in isolation after exceeding its existing limit under contention.
  "scripts/catalog-census-v38-capture-liveness.test.mjs",
  // PR #63 Verify (45105741605) exposed contention in these census and floor checks.
  // They pass in isolation with their original assertions and time limits.
  "scripts/catalog-census-v33-a6-standing-policy.test.mjs",
  "scripts/catalog-census-v35-evaluator-identity.test.mjs",
  "scripts/catalog-floor-migration-history.test.mjs",
  "scripts/catalog-surface-floors.test.mjs",
  "scripts/rewards-evidence-audit-real-parent.integration.test.mjs",
  "scripts/source-group-release-integration.test.mjs",
  "src/modules/ota/optionBRecordConsumer.test.js",
]);

export function verifyUnitPartition(allFiles, groups) {
  const expected = [...allFiles].sort();
  const actual = groups.flat().sort();
  if (new Set(expected).size !== expected.length || new Set(actual).size !== actual.length
    || JSON.stringify(expected) !== JSON.stringify(actual)) {
    throw new Error("Unit partition must cover every discovered file exactly once");
  }
  for (const file of ISOLATED_UNIT_FILES) {
    if (!groups.some((group) => group.length === 1 && group[0] === file)) {
      throw new Error("Measured unit file must run alone: " + file);
    }
  }
}

export function runUnitTests(args = [], execute = spawnSync) {
  const invoke = (commandArgs, options = {}) => execute(process.execPath, [VITEST, ...commandArgs], {
    cwd: ROOT, env: { ...process.env, CI: "1" }, ...options,
  });
  // Focused invocations, including the native host proof, keep their exact args.
  if (args.length) return invoke(["run", "--reporter=dot", ...args], { stdio: "inherit" }).status ?? 1;
  const discover = (filters) => {
    const result = invoke(["list", ...filters, "--filesOnly", "--json"], { encoding: "utf8" });
    if (result.status !== 0) throw new Error("Unit discovery failed: " + result.stderr);
    return JSON.parse(result.stdout).map(({ file }) => path.relative(ROOT, file));
  };
  const exclusions = ISOLATED_UNIT_FILES.flatMap((file) => ["--exclude", file]);
  const all = discover([]);
  const isolated = ISOLATED_UNIT_FILES.map((file) => discover([file]));
  const remainder = discover(exclusions);
  verifyUnitPartition(all, [...isolated, remainder]);
  console.log(`Unit partition: ${all.length} files, ${isolated.length} serial files, ${remainder.length} ordinary files`);
  let failed = false;
  for (const file of ISOLATED_UNIT_FILES) {
    const result = invoke(["run", file, "--maxWorkers=1", "--no-file-parallelism", "--reporter=verbose"], { stdio: "inherit" });
    failed ||= result.status !== 0;
  }
  const result = invoke(["run", ...exclusions, "--reporter=verbose"], { stdio: "inherit" });
  return failed || result.status !== 0 ? 1 : 0;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { process.exitCode = runUnitTests(process.argv.slice(2)); }
  catch (error) { console.error(error.message); process.exitCode = 1; }
}
