#!/usr/bin/env node
// Small supported-platform lane, not another full application suite.
// Without arguments it runs every phase. CI passes --ci-shard=N/2 to split the
// large denied phase over two machines; verify-gate.mjs proves nothing is lost.
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { kernelSuite, LOOPBACK_FIXTURES, OTHER_PHASES, planKernelShards, SEMANTIC_SANDBOX_PROOFS,
  SIGNED_DAY_FIXTURE as signedDayFixture } from "./qualify-freshness-plan.mjs";
import { launchNetworkDenied } from "./runtime-patches/network-denial-launcher.mjs";
import { KERNEL_SHARD_COUNT, parseShard, writeReceipt } from "./verify-shards.mjs";

const root = fs.realpathSync(path.resolve(path.dirname(fileURLToPath(import.meta.url)), ".."));
const entry = path.join(root, "node_modules/vitest/vitest.mjs");
if (!process.env.CC_QUALIFIED_RUNTIME || !process.env.CC_WATCHER_RUNTIME) {
  throw new Error("Prepared runtime environment is required; personal QA fallback is forbidden in CI qualification");
}
const argument = (name) => process.argv.find((value) => value.startsWith(name))?.slice(name.length);
const shardValue = argument("--ci-shard=");
const receipt = argument("--receipt=");
if (receipt !== undefined && shardValue === undefined) throw new Error("--receipt needs --ci-shard");
const suite = kernelSuite(root);
const shard = shardValue === undefined ? null : parseShard(shardValue, KERNEL_SHARD_COUNT);
const units = shard === null ? suite.units : planKernelShards(root)[shard - 1];
const sandboxTests = units.filter((unit) => unit !== OTHER_PHASES);
const runOtherPhases = units.includes(OTHER_PHASES);
const signedDayLoopback = "two original accounted loopback STARTs|foreign attempt and a later real counted append|unrelated accounting campaign";
const signedDayDenied = String.raw`^(?![\s\S]*(?:${signedDayLoopback}))[\s\S]*$`;
const preparedEnv = { ...process.env,
  CC_QUALIFIED_RUNTIME: fs.realpathSync(process.env.CC_QUALIFIED_RUNTIME),
  CC_WATCHER_RUNTIME: fs.realpathSync(process.env.CC_WATCHER_RUNTIME) };
Object.assign(process.env, preparedEnv);

const ordinaryPhases = [
  [...suite.tests.filter((name) => LOOPBACK_FIXTURES.includes(name))],
  [signedDayFixture, "--testNamePattern", signedDayLoopback],
  [...SEMANTIC_SANDBOX_PROOFS],
];
if (shard !== null) {
  // Vitest ignores a name that selects nothing, so ask what it really selects.
  const wanted = [...sandboxTests, ...(runOtherPhases ? [signedDayFixture, ...LOOPBACK_FIXTURES, ...SEMANTIC_SANDBOX_PROOFS] : [])].sort();
  const listed = spawnSync(process.execPath, [entry, "list", ...wanted, "--filesOnly", "--json"],
    { cwd: root, env: preparedEnv, encoding: "utf8" });
  const selected = listed.status === 0
    ? JSON.parse(listed.stdout).map(({ file }) => path.relative(root, file)).sort() : null;
  if (JSON.stringify(selected) !== JSON.stringify(wanted)) {
    throw new Error("Vitest does not select exactly the planned qualification files");
  }
  console.log(`Kernel shard ${shardValue}: ${sandboxTests.length} of ${suite.sandboxTests.length} denied files, other phases: ${runOtherPhases}`);
}

const deniedResults = [];
for (const [files, selection] of [[sandboxTests, []],
  ...(runOtherPhases ? [[[signedDayFixture], ["--testNamePattern", signedDayDenied]]] : [])]) {
  const result = await launchNetworkDenied({
    candidate: root, entry, cwd: root,
    command: fs.realpathSync(process.execPath),
    commandArgs: [entry, "run", "--reporter=default", ...files, ...selection],
  });
  deniedResults.push(result);
  console.log(JSON.stringify(result, null, 2));
  for (const output of [result.stdoutPath, result.stderrPath]) {
    if (fs.existsSync(output)) process.stdout.write(fs.readFileSync(output));
  }
}
// Every phase runs even after a failure, so one run reports all of them.
const ordinaryResults = (runOtherPhases ? ordinaryPhases : []).map((selection) => spawnSync(process.execPath,
  [entry, "run", "--reporter=default", ...selection],
  { cwd: root, env: preparedEnv, stdio: "inherit" }));
const passed = deniedResults.every((result) => result.exitCode === 0)
  && ordinaryResults.every((result) => result.status === 0);
if (passed && receipt !== undefined) writeReceipt(receipt, { kind: "kernel", shard, units });
process.exitCode = passed ? 0 : 1;
