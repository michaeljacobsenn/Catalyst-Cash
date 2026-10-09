#!/usr/bin/env node
import { spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const tests = [
  "scripts/rewards-record-consumer-preparation.test.mjs",
  "scripts/catalog-record-receipt-bridge.test.mjs",
  "scripts/catalog-record-watch-manifest.test.mjs",
  "scripts/catalog-typed-record-adapters.test.mjs",
  "scripts/catalog-record-currentness-payload.test.mjs",
  "scripts/generate-rewards-evidence-receipt.test.mjs",
  "shared/recordCurrentness.test.js",
  "shared/catalogEnvelopeSignature.test.js",
];
const child = spawnSync(process.execPath, [path.join(root, "node_modules/vitest/vitest.mjs"), "run", ...tests], {
  cwd: root, env: { ...process.env, CI: "1" }, stdio: "inherit",
});
if (child.error) throw child.error;
process.exitCode = child.status ?? 1;
