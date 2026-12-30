#!/usr/bin/env node
// Runs the governed bounded qualification unchanged and leaves a receipt with
// the results its three suites printed, so an empty run cannot pass.
import { spawn } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { stripVTControlCharacters } from "node:util";

import { writeReceipt } from "./verify-shards.mjs";

// Measured in Verify run 52342784216. Adding tests is fine; losing them is not.
const VITEST_FILES = Object.freeze([4, 3]);
const MINIMUM_VITEST_TESTS = Object.freeze([27, 24]);
// One pilot test needs a retained census that hosted machines do not have.
const MAXIMUM_VITEST_SKIPS = Object.freeze([0, 1]);
const MINIMUM_NODE_TESTS = 83;
const MAXIMUM_NODE_SKIPS = 2;

export function governedSummary(output) {
  const text = stripVTControlCharacters(output);
  const node = (name) => {
    const found = [...text.matchAll(new RegExp(`^ℹ ${name} (\\d+)$`, "gm"))];
    return found.length === 1 ? Number(found[0][1]) : null;
  };
  const tests = [...text.matchAll(/^\s*Tests\s+(\d+) passed(?: \| (\d+) skipped)? \((\d+)\)$/gm)]
    .map(([, passed, skipped = 0, all]) => [passed, skipped, all].map(Number));
  const tuple = /^\{"disposableTuple":.*\}$/m.exec(text);
  return {
    sourceCommit: tuple ? JSON.parse(tuple[0]).disposableTuple.sourceCommit : null,
    // Any failed test, or failed or skipped file, changes these lines, so they stop matching.
    vitestFiles: [...text.matchAll(/^\s*Test Files\s+(\d+) passed \((\d+)\)$/gm)].map(([, passed, all]) => (passed === all ? Number(passed) : null)),
    vitestTests: tests.map(([passed, skipped, all]) => (passed + skipped === all ? all : null)),
    vitestSkipped: tests.map(([, skipped]) => skipped),
    node: Object.fromEntries(["tests", "pass", "fail", "cancelled", "skipped", "todo"].map((name) => [name, node(name)])),
  };
}

export function governedProblems(summary, commit) {
  const { sourceCommit, vitestFiles, vitestTests, vitestSkipped, node } = summary ?? {};
  const count = (value) => Number.isSafeInteger(value) && value >= 0;
  const problems = [];
  if (!commit || sourceCommit !== commit) problems.push("Governed qualification: did not run on this commit");
  if (JSON.stringify(vitestFiles) !== JSON.stringify(VITEST_FILES)
    || !Array.isArray(vitestTests) || vitestTests.length !== VITEST_FILES.length
    || !vitestTests.every((tests, index) => count(tests) && tests >= MINIMUM_VITEST_TESTS[index])
    || !Array.isArray(vitestSkipped) || vitestSkipped.length !== VITEST_FILES.length
    || !vitestSkipped.every((skips, index) => count(skips) && skips <= MAXIMUM_VITEST_SKIPS[index])) {
    problems.push("Governed qualification: the policy or pilot suite did not fully pass");
  }
  if (!([node?.tests, node?.pass, node?.skipped].every(count) && node.tests >= MINIMUM_NODE_TESTS && node.fail === 0 && node.cancelled === 0 && node.todo === 0
    && node.skipped <= MAXIMUM_NODE_SKIPS && node.pass + node.skipped === node.tests)) {
    problems.push("Governed qualification: the exact-tuple suite did not fully pass");
  }
  return problems;
}

async function main(argv, env) {
  const receipt = argv.find((value) => value.startsWith("--receipt="))?.slice("--receipt=".length);
  const child = spawn("npm", ["run", "test:bounded-governed"], { stdio: ["ignore", "pipe", "inherit"] });
  const chunks = [];
  child.stdout.on("data", (chunk) => { chunks.push(chunk); process.stdout.write(chunk); });
  const status = await new Promise((resolve, reject) => { child.on("error", reject); child.on("close", resolve); });
  const summary = governedSummary(Buffer.concat(chunks).toString("utf8"));
  const problems = governedProblems(summary, env.GITHUB_SHA);
  for (const problem of problems) console.error(problem);
  if (status !== 0 || problems.length) return 1;
  if (receipt) writeReceipt(receipt, { kind: "governed", ...summary });
  return 0;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { process.exitCode = await main(process.argv.slice(2), process.env); }
  catch (error) { console.error(error.message); process.exitCode = 1; }
}
