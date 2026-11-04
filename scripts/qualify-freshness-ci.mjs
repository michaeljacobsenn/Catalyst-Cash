#!/usr/bin/env node
// Small supported-platform lane, not another full application suite.
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { launchNetworkDenied } from "./runtime-patches/network-denial-launcher.mjs";

const root = fs.realpathSync(path.resolve(path.dirname(fileURLToPath(import.meta.url)), ".."));
const entry = path.join(root, "node_modules/vitest/vitest.mjs");
if (!process.env.CC_QUALIFIED_RUNTIME || !process.env.CC_WATCHER_RUNTIME) {
  throw new Error("Prepared runtime environment is required; personal QA fallback is forbidden in CI qualification");
}
const tests = fs.readdirSync(path.join(root, "scripts")).filter((name) =>
  /^(?:apple-card-|freshness-).*\.test\.mjs$/.test(name)).sort().map((name) => `scripts/${name}`);
// Real-stack transport guard proofs need an admitted localhost fixture. Keep
// every assertion, in a separate phase; never relax the kernel denial profile.
const loopbackFixtures = new Set([
  "scripts/freshness-anchor-launcher.test.mjs",
  "scripts/freshness-daily-cycle.test.mjs",
  "scripts/freshness-pilot-anchor-renewal.test.mjs",
  "scripts/freshness-pilot-registration-capture.test.mjs",
]);
// This mixed file has three real HTTP accounting cases. Keep its remaining
// assertions under the original kernel denial instead of moving the whole file.
const signedDayFixture = "scripts/freshness-k1-day-claim.test.mjs";
const signedDayLoopback = "two original accounted loopback STARTs|foreign attempt and a later real counted append|unrelated accounting campaign";
const signedDayDenied = String.raw`^(?![\s\S]*(?:${signedDayLoopback}))[\s\S]*$`;
// Its plist-backed cases are physical-macOS proofs. They remain mandatory here
// when the portable Linux unit lane visibly skips those individual cases.
const nativePreparation = "scripts/option-b-protected-selection-preparation.test.mjs";
const sandboxTests = [...tests.filter((name) => !loopbackFixtures.has(name) && name !== signedDayFixture), nativePreparation];
if (new Set(sandboxTests).size !== sandboxTests.length || !fs.lstatSync(path.join(root, nativePreparation)).isFile()) {
  throw new Error("Required native test partition is incomplete or duplicated");
}
// These tests launch their own native sandbox and also prove refusal outside it.
const semanticSandboxProofs = ["scripts/rewards-semantic-evidence-v6-completion.test.mjs",
  "scripts/rewards-semantic-evidence-v6-derivation.test.mjs",
  "scripts/rewards-semantic-evidence-v6-preservation.test.mjs"];
const preparedEnv = { ...process.env,
  CC_QUALIFIED_RUNTIME: fs.realpathSync(process.env.CC_QUALIFIED_RUNTIME),
  CC_WATCHER_RUNTIME: fs.realpathSync(process.env.CC_WATCHER_RUNTIME) };
Object.assign(process.env, preparedEnv);
const deniedResults = [];
for (const [files, selection] of [[sandboxTests, []], [[signedDayFixture], ["--testNamePattern", signedDayDenied]]]) {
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
const loopback = spawnSync(process.execPath,
  [entry, "run", "--reporter=default", ...tests.filter((name) => loopbackFixtures.has(name))],
  { cwd: root, env: preparedEnv, stdio: "inherit" });
const signedDay = spawnSync(process.execPath,
  [entry, "run", "--reporter=default", signedDayFixture, "--testNamePattern", signedDayLoopback],
  { cwd: root, env: preparedEnv, stdio: "inherit" });
const semantic = spawnSync(process.execPath,
  [entry, "run", "--reporter=default", ...semanticSandboxProofs],
  { cwd: root, env: preparedEnv, stdio: "inherit" });
process.exitCode = deniedResults.every(result => result.exitCode === 0)
  && loopback.status === 0 && signedDay.status === 0 && semantic.status === 0 ? 0 : 1;
