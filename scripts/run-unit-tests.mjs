import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { parseShard, planShards, SHARD_WEIGHTS, UNIT_SHARD_COUNT, writeReceipt } from "./verify-shards.mjs";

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

const isHistoryReplay = (file) => file.startsWith("scripts/catalog-census-");
const isIsolated = (file) => ISOLATED_UNIT_FILES.includes(file);

// Isolated files run one at a time. The others share the two configured workers,
// so each costs half its time, plus about 0.4s to load.
export function planUnitShards(allFiles) {
  return planShards(allFiles, UNIT_SHARD_COUNT, {
    weights: SHARD_WEIGHTS.linuxUnit,
    cost: (file, seconds) => (isIsolated(file) ? seconds + 2 : (seconds + 0.4) / 2),
  });
}

// Hosted machines keep the configured two workers: more caused timeouts there.
// On a 15-core Mac every slow file passed on five workers, but one history replay
// used 82% of its time limit, so replays keep the configured two workers there.
export function localFastWorkers({ platform = process.platform, env = process.env,
  cpus = os.availableParallelism(), memory = os.totalmem() } = {}) {
  if (platform !== "darwin" || env.GITHUB_ACTIONS || env.CI) return null;
  return cpus >= 10 && memory >= 20 * 1024 ** 3 ? 5 : null;
}

// Counts come from Vitest's own report, not from the list it was asked to run.
export function summarizeReport(report, root = ROOT) {
  return report.testResults.map(({ name, status, assertionResults }) => {
    const count = (...wanted) => assertionResults.filter((test) => wanted.includes(test.status)).length;
    const passed = count("passed");
    const failed = count("failed") + (status === "failed" && count("failed") === 0 ? 1 : 0);
    return { file: path.relative(root, name).split(path.sep).join("/"), passed, failed,
      skipped: assertionResults.length - passed - count("failed") };
  });
}

export function runUnitTests(args = [], execute = spawnSync, { fastWorkers = localFastWorkers() } = {}) {
  const invoke = (commandArgs, options = {}) => execute(process.execPath, [VITEST, ...commandArgs], {
    cwd: ROOT, env: { ...process.env, CI: "1" }, ...options,
  });
  const value = (name) => args.find((argument) => argument.startsWith(name))?.slice(name.length);
  const shardValue = value("--ci-shard=");
  const receipt = value("--receipt=");
  if (shardValue === undefined && receipt !== undefined) throw new Error("--receipt needs --ci-shard");
  // Focused invocations, including the native host proof, keep their exact args.
  if (args.length && shardValue === undefined) {
    return invoke(["run", "--reporter=dot", ...args], { stdio: "inherit" }).status ?? 1;
  }
  if (args.length > (receipt === undefined ? 1 : 2)) throw new Error("A CI shard accepts no other arguments");
  const discover = (filters) => {
    const result = invoke(["list", ...filters, "--filesOnly", "--json"], { encoding: "utf8" });
    if (result.status !== 0) throw new Error("Unit discovery failed: " + result.stderr);
    return JSON.parse(result.stdout).map(({ file }) => path.relative(ROOT, file));
  };
  const all = discover([]);
  if (shardValue !== undefined) return runShard({ all, shardValue, receipt, invoke, discover });

  const exclusions = ISOLATED_UNIT_FILES.flatMap((file) => ["--exclude", file]);
  const isolated = ISOLATED_UNIT_FILES.map((file) => discover([file]));
  const remainder = discover(exclusions);
  verifyUnitPartition(all, [...isolated, remainder]);
  // Excluding by exact path cannot drag in a similarly named file.
  const replays = remainder.filter(isHistoryReplay);
  const others = remainder.filter((file) => !isHistoryReplay(file));
  const without = (files) => files.flatMap((file) => ["--exclude", file]);
  const phases = fastWorkers && replays.length && others.length
    ? [[...exclusions, ...without(others)], [...exclusions, ...without(replays), `--maxWorkers=${fastWorkers}`]]
    : [exclusions];
  if (phases.length === 2) {
    verifyUnitPartition(all, [...isolated, discover(phases[0]), discover(phases[1].slice(0, -1))]);
    console.log(`History replays: ${replays.length} files on 2 workers; other files: ${others.length} on ${fastWorkers} workers`);
  }
  console.log(`Unit partition: ${all.length} files, ${isolated.length} serial files, ${remainder.length} ordinary files`);
  let failed = false;
  for (const file of ISOLATED_UNIT_FILES) {
    const result = invoke(["run", file, "--maxWorkers=1", "--no-file-parallelism", "--reporter=verbose"], { stdio: "inherit" });
    failed ||= result.status !== 0;
  }
  for (const phase of phases) {
    const result = invoke(["run", ...phase, "--reporter=verbose"], { stdio: "inherit" });
    failed ||= result.status !== 0;
  }
  return failed ? 1 : 0;
}

function runShard({ all, shardValue, receipt, invoke, discover }) {
  const shard = parseShard(shardValue, UNIT_SHARD_COUNT);
  const planned = planUnitShards(all)[shard - 1];
  const serial = planned.filter(isIsolated);
  const ordinary = planned.filter((file) => !isIsolated(file));
  const groups = [...serial.map((file) => [file]), ...(ordinary.length ? [ordinary] : [])];
  // Ask Vitest what each selection really matches before trusting it.
  for (const group of groups) {
    if (JSON.stringify(discover(group).sort()) !== JSON.stringify([...group].sort())) {
      throw new Error(`Unit shard ${shard}: Vitest does not select exactly the planned files`);
    }
  }
  console.log(`Unit shard ${shardValue}: ${planned.length} of ${all.length} files, ${serial.length} serial`);
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "unit-shard-"));
  let failed = false;
  const files = [];
  try {
    for (const [index, group] of groups.entries()) {
      const output = path.join(directory, `${index}.json`);
      const alone = group.length === 1 && isIsolated(group[0]) ? ["--maxWorkers=1", "--no-file-parallelism"] : [];
      const result = invoke(["run", ...group, ...alone, "--reporter=verbose", "--reporter=json",
        `--outputFile.json=${output}`], { stdio: "inherit" });
      failed ||= result.status !== 0;
      // A crash can leave no report; the later groups must still run.
      if (fs.existsSync(output)) files.push(...summarizeReport(JSON.parse(fs.readFileSync(output, "utf8"))));
    }
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
  if (JSON.stringify(files.map(({ file }) => file).sort()) !== JSON.stringify(planned)) {
    console.error(`Unit shard ${shardValue}: Vitest did not report every planned file exactly once`);
    failed = true;
  }
  if (files.some((entry) => entry.failed > 0 || entry.passed + entry.skipped === 0)) failed = true;
  if (!failed && receipt !== undefined) writeReceipt(receipt, { kind: "unit", shard, files });
  return failed ? 1 : 0;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { process.exitCode = runUnitTests(process.argv.slice(2)); }
  catch (error) { console.error(error.message); process.exitCode = 1; }
}
