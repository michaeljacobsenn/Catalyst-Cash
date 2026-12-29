#!/usr/bin/env node
// Production dependency audit that leaves a receipt for verify-gate.mjs.
import { spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { writeReceipt } from "./verify-shards.mjs";

export const AUDIT_ARGUMENTS = Object.freeze(["audit", "--omit=dev", "--audit-level=high", "--json"]);

export function auditProblems({ high, critical, dependencies } = {}) {
  const valid = [high, critical, dependencies].every((value) => Number.isSafeInteger(value) && value >= 0);
  if (!valid || dependencies === 0) return ["Dependency audit: no usable result"];
  return high + critical === 0 ? [] : [`Dependency audit: ${high} high and ${critical} critical`];
}

function main(argv) {
  const receipt = argv.find((value) => value.startsWith("--receipt="))?.slice("--receipt=".length);
  const result = spawnSync("npm", AUDIT_ARGUMENTS, { encoding: "utf8", maxBuffer: 1 << 26 });
  process.stdout.write(result.stdout ?? "");
  process.stderr.write(result.stderr ?? "");
  const metadata = JSON.parse(result.stdout).metadata;
  const summary = { high: metadata?.vulnerabilities?.high, critical: metadata?.vulnerabilities?.critical,
    dependencies: metadata?.dependencies?.prod };
  const problems = auditProblems(summary);
  for (const problem of problems) console.error(problem);
  if (result.status !== 0 || problems.length) return 1;
  if (receipt) writeReceipt(receipt, { kind: "audit", ...summary });
  return 0;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { process.exitCode = main(process.argv.slice(2)); }
  catch (error) { console.error(error.message); process.exitCode = 1; }
}
