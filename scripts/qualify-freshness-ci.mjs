#!/usr/bin/env node
// Small supported-platform lane, not another full application suite.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { launchNetworkDenied } from "./runtime-patches/network-denial-launcher.mjs";

const root = fs.realpathSync(path.resolve(path.dirname(fileURLToPath(import.meta.url)), ".."));
const entry = path.join(root, "node_modules/vitest/vitest.mjs");
if (!process.env.CC_QUALIFIED_RUNTIME || !process.env.CC_WATCHER_RUNTIME) {
  throw new Error("Prepared runtime environment is required; personal QA fallback is forbidden in CI qualification");
}
const tests = fs.readdirSync(path.join(root, "scripts")).filter((name) =>
  /^(?:apple-card-|freshness-).*\.test\.mjs$/.test(name)).sort().map((name) => `scripts/${name}`);
const result = await launchNetworkDenied({
  candidate: root, entry, cwd: root,
  command: fs.realpathSync(process.execPath),
  commandArgs: [entry, "run", "--reporter=default", ...tests],
});
console.log(JSON.stringify(result, null, 2));
for (const output of [result.stdoutPath, result.stderrPath]) {
  if (fs.existsSync(output)) process.stdout.write(fs.readFileSync(output));
}
process.exitCode = result.exitCode;
