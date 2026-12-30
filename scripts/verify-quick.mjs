#!/usr/bin/env node
// Fast feedback while working. NOT a replacement for the full check: it follows
// imports and file mentions, so it can miss tests that a change really affects.
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { SHARD_WEIGHTS } from "./verify-shards.mjs";
import { CODE_LANE_PARTS } from "./verify-lanes.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
// These need a production build or a browser and are left to the full check.
const LEFT_OUT = Object.freeze(["perf:check", "test:e2e:smoke", "test:e2e:critical"]);
const TEST_FILE = /\.(?:test|spec)\.[cm]?[jt]sx?$/;
const CODE_FILE = /\.[cm]?[jt]sx?$/;

// Tests that read a file by name, rather than importing it, mention that name.
export function testsMentioning(changed, tests, read) {
  const names = [...new Set(changed.map((file) => path.basename(file)))];
  return tests.filter((test) => {
    const source = read(test);
    return names.some((name) => source.includes(name));
  });
}

function main() {
  const git = (...args) => execFileSync("git", args, { cwd: ROOT, encoding: "utf8", maxBuffer: 1 << 26 });
  const lines = (text) => text.split("\n").filter(Boolean);
  const base = git("merge-base", "HEAD", "origin/main").trim();
  const changed = [...new Set([
    ...lines(git("diff", "--name-only", base)),
    ...lines(git("ls-files", "--others", "--exclude-standard")),
  ])];
  const env = { ...process.env, SCORECARD_BASE_REF: process.env.SCORECARD_BASE_REF || base };
  const banner = "QUICK CHECK ONLY. This does not replace the full check: run `npm run verify:code` before a merge.";
  console.log(`\n${banner}\n${changed.length} changed file(s) since origin/main\n`);

  const failures = [];
  for (const step of CODE_LANE_PARTS.checks.filter((name) => !LEFT_OUT.includes(name))) {
    const result = spawnSync("npm", ["run", "--silent", step], { cwd: ROOT, env, stdio: "inherit" });
    if (result.status !== 0) failures.push(step);
  }

  const vitest = (args, options) => spawnSync(process.execPath,
    [path.join(ROOT, "node_modules/vitest/vitest.mjs"), ...args], { cwd: ROOT, env: { ...env, CI: "1" }, ...options });
  const list = (args) => {
    const result = vitest(["list", ...args, "--filesOnly", "--json"], { encoding: "utf8", maxBuffer: 1 << 26 });
    if (result.status !== 0) throw new Error("Test discovery failed: " + result.stderr);
    return JSON.parse(result.stdout).map(({ file }) => path.relative(ROOT, file));
  };
  const existing = changed.filter((file) => fs.existsSync(path.join(ROOT, file)));
  // Vitest answers "everything" for these; say so instead of running it all.
  const global = existing.filter((file) => /^(?:package\.json|vite(?:st)?\.config\.[cm]?[jt]s)$/.test(file));
  const sources = existing.filter((file) => CODE_FILE.test(file) && !global.includes(file));
  const all = list([]);
  const mentioned = testsMentioning(changed.filter((file) => !global.includes(file)), all,
    (file) => fs.readFileSync(path.join(ROOT, file), "utf8"));
  const related = sources.length ? listRelated(sources, all) : [];
  const affected = [...new Set([...existing.filter((file) => TEST_FILE.test(file) && all.includes(file)), ...mentioned, ...related])];
  const slow = affected.filter((file) => (SHARD_WEIGHTS.linuxUnit[file] ?? 0) >= 30);
  const selected = affected.filter((file) => !slow.includes(file)).sort();
  console.log(`\nAffected tests found: ${affected.length} of ${all.length} files; running ${selected.length}`);
  if (selected.length && vitest(["run", ...selected, "--reporter=dot"], { stdio: "inherit" }).status !== 0) failures.push("affected tests");

  console.log("\nNot run by this command:");
  for (const step of LEFT_OUT) console.log(`  ${step}`);
  for (const file of slow.sort()) console.log(`  ${file} (affected, but slow)`);
  if (global.length) console.log(`  ${global.join(", ")} changed, which can affect every test`);
  console.log(`  ${all.length - affected.length} test files with no link found to this change`);
  console.log(failures.length ? `\nQUICK CHECK FAILED: ${failures.join(", ")}` : "\nQuick check passed.");
  console.log(`${banner}\n`);
  return failures.length ? 1 : 0;
}

// `vitest list` cannot follow imports, so Vitest's own dependency graph is asked
// through its API.
function listRelated(sources, all) {
  const script = `import { createVitest } from "vitest/node";
const vitest = await createVitest("test", { watch: false, related: ${JSON.stringify(sources.map((file) => path.join(ROOT, file)))} });
const found = await vitest.getRelevantTestSpecifications();
console.log("\\nRELATED " + JSON.stringify(found.map((spec) => spec.moduleId)));
await vitest.close();
process.exit(0);`;
  const result = spawnSync(process.execPath, ["--input-type=module", "-e", script],
    { cwd: ROOT, encoding: "utf8", maxBuffer: 1 << 26, env: { ...process.env, CI: "1" } });
  const line = result.stdout.split("\n").find((text) => text.startsWith("RELATED "));
  if (!line) throw new Error("Could not find related tests: " + result.stderr);
  return JSON.parse(line.slice("RELATED ".length)).map((file) => path.relative(ROOT, file)).filter((file) => all.includes(file));
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { process.exitCode = main(); }
  catch (error) { console.error(error.message); process.exitCode = 1; }
}
