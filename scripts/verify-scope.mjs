#!/usr/bin/env node
// Classifies a change as code-only or catalog/release-affecting.
//
// Classification derives only from an immutable base commit and the exact set of
// changed paths. It never consults a label, branch name, actor, or any other
// mutable assertion, so a change cannot be re-scoped by metadata.
//
// What this does NOT guarantee: Verify runs the change's own copy of this file, so
// a change that edits this classifier, the lane definition, the runner, the
// scorecard or the workflows is editing its own gate. Those paths are themselves
// classified catalog-release blocking, which makes such a change visible and
// blocking rather than silent, but visibility is the guarantee, not prevention.
// Actual enforcement is branch protection: require Verify on main, disallow
// bypass, and put CODEOWNERS on the gate files.
import { execFileSync } from "node:child_process";
import { appendFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

// Any changed path matching one of these makes catalog-release blocking.
export const CATALOG_RELEASE_PATH_PATTERNS = Object.freeze([
  /^catalog\//,
  /^scripts\/catalog-/,
  /^scripts\/sync-catalog-/,
  /^scripts\/check-catalog/,
  /^scripts\/rewards-/,
  // The gate's own machinery. Editing any of it must run the full release lane.
  /^scripts\/verify-lanes\.mjs$/,
  /^scripts\/run-verify-lane\.mjs$/,
  /^scripts\/verify-scope\.mjs$/,
  /^scripts\/quality-scorecard\.cjs$/,
  /^scripts\/run-lint\.cjs$/,
  /^(?:eslint|biome)\.config\.[cm]?js$/,
  /^\.eslintrc(?:\.[a-z]+)?$/,
  /^tsconfig(?:\.[a-z]+)?\.json$/,
  /^public\/data\//,
  /^site\/data\//,
  /^shared\//,
  /^worker\//,
  /^package\.json$/,
  /^package-lock\.json$/,
  /^\.github\/workflows\//,
  /(?:evidence|receipt|census|signing|control|migration|attestation)/i,
]);

export function classifyChangedPaths(changedPaths) {
  const triggering = changedPaths.filter((changedPath) =>
    CATALOG_RELEASE_PATH_PATTERNS.some((pattern) => pattern.test(changedPath)));
  return {
    changedPathCount: changedPaths.length,
    catalogReleaseBlocking: triggering.length > 0,
    triggeringPaths: triggering,
  };
}

function git(args) {
  return execFileSync("git", args, { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
}

function main() {
  const baseArgument = process.argv.find((argument) => argument.startsWith("--base="));
  const headArgument = process.argv.find((argument) => argument.startsWith("--head="));
  if (!baseArgument) {
    console.error("verify-scope requires --base=<immutable base commit>");
    process.exit(1);
  }
  const base = baseArgument.slice("--base=".length);
  const head = headArgument ? headArgument.slice("--head=".length) : "HEAD";
  let mergeBase;
  try {
    mergeBase = git(["merge-base", base, head]);
  } catch {
    console.error(`verify-scope could not resolve a merge base for ${base}..${head}`);
    process.exit(1);
  }
  const changedPaths = git(["diff", "--name-only", mergeBase, head]).split("\n").filter(Boolean);
  const classification = { base: mergeBase, head: git(["rev-parse", head]), ...classifyChangedPaths(changedPaths) };

  if (process.argv.includes("--json")) console.log(JSON.stringify(classification, null, 2));
  else {
    console.log(`base ${classification.base}`);
    console.log(`head ${classification.head}`);
    console.log(`changed paths: ${classification.changedPathCount}`);
    console.log(`catalog-release blocking: ${classification.catalogReleaseBlocking}`);
    for (const triggeringPath of classification.triggeringPaths.slice(0, 20)) console.log(`  ${triggeringPath}`);
  }

  if (process.argv.includes("--github-output") && process.env.GITHUB_OUTPUT) {
    appendFileSync(process.env.GITHUB_OUTPUT, `catalog_release_blocking=${classification.catalogReleaseBlocking}\n`);
  }
}

function isMainModule() {
  return Boolean(process.argv[1]) && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
}

if (isMainModule()) main();
