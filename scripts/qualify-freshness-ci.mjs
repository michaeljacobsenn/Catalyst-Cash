#!/usr/bin/env node
// Small supported-platform lane, not another full application suite.
// Without arguments it runs every phase. CI passes --ci-shard=N/2 to split the
// large denied phase over two machines; verify-gate.mjs proves nothing is lost.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { kernelSuite, phaseProblems, planKernelShards, shardPhases } from "./qualify-freshness-plan.mjs";
import { launchNetworkDenied } from "./runtime-patches/network-denial-launcher.mjs";
import { summarizeReport } from "./verify-evidence.mjs";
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
const signedDayLoopback = "two original accounted loopback STARTs|foreign attempt and a later real counted append|unrelated accounting campaign";
const signedDayDenied = String.raw`^(?![\s\S]*(?:${signedDayLoopback}))[\s\S]*$`;
const preparedEnv = { ...process.env,
  CC_QUALIFIED_RUNTIME: fs.realpathSync(process.env.CC_QUALIFIED_RUNTIME),
  CC_WATCHER_RUNTIME: fs.realpathSync(process.env.CC_WATCHER_RUNTIME) };
Object.assign(process.env, preparedEnv);

// Without a shard this is the original five phases. A hosted shard also proves
// its own machine's kernel boundary first.
const expected = shardPhases(units);
if (shard === null) delete expected["host-boundary"];
const selections = {
  "signed-day-denied": ["--testNamePattern", signedDayDenied],
  "signed-day-loopback": ["--testNamePattern", signedDayLoopback],
};
const underDenial = new Set(["denied", "signed-day-denied"]);
if (shard !== null) {
  console.log(`Kernel shard ${shardValue}: ${expected.denied.length} of ${suite.sandboxTests.length} denied files; phases: ${Object.keys(expected).join(", ")}`);
}

const reports = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), "kernel-reports-"));
const phases = {};
let passed = true;
// Every phase runs even after a failure, so one run reports all of them.
for (const [name, files] of Object.entries(expected)) {
  const report = path.join(reports, `${name}.json`);
  const commandArgs = [entry, "run", "--reporter=default", "--reporter=json", `--outputFile.json=${report}`,
    ...files, ...(selections[name] ?? [])];
  if (underDenial.has(name)) {
    const result = await launchNetworkDenied({
      candidate: root, entry, cwd: root, command: fs.realpathSync(process.execPath), commandArgs,
    });
    passed &&= result.exitCode === 0;
    console.log(JSON.stringify(result, null, 2));
    for (const output of [result.stdoutPath, result.stderrPath]) {
      if (fs.existsSync(output)) process.stdout.write(fs.readFileSync(output));
    }
  } else {
    passed = spawnSync(process.execPath, commandArgs, { cwd: root, env: preparedEnv, stdio: "inherit" }).status === 0 && passed;
  }
  if (fs.existsSync(report)) {
    const executed = JSON.parse(fs.readFileSync(report, "utf8"));
    phases[name] = { files: summarizeReport(executed, root) };
    if (Object.hasOwn(selections, name)) {
      const names = (status) => executed.testResults.flatMap(({ assertionResults }) => assertionResults)
        .filter((test) => test.status === status).map((test) => test.fullName);
      phases[name].cases = { passed: names("passed"), skipped: names("skipped") };
    }
  }
}
fs.rmSync(reports, { recursive: true, force: true });
// Exit codes alone are not proof: a selection that matches nothing exits 0.
const problems = phaseProblems(expected, phases);
for (const problem of problems) console.error(`NOT PROVEN  ${problem}`);
passed &&= problems.length === 0;
if (passed && receipt !== undefined) writeReceipt(receipt, { kind: "kernel", shard, phases });
process.exitCode = passed ? 0 : 1;
