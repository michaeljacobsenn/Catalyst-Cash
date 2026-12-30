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
//
// The base a pull request declares is NOT a safe base to verify against. A PR may
// target an unmerged stacked branch, in which case its declared base hides every
// change the stack already carries. Verification therefore derives a release-root
// base: the merge base between the checked-out commit and the release branch, which
// is what would actually land. The declared PR base is kept for diagnostics only.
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
  /^scripts\/(?:verify-gate|verify-shards|verify-evidence|ci-dependency-audit|qualify-governed-ci|run-unit-tests|qualify-freshness-ci|qualify-freshness-plan)\.mjs$/,
  /^scripts\/(?:verify-shard-weights|verify-expected-skips|signed-day-cases)\.json$/,
  /^vitest\.config\.js$/,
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

function argumentValue(name) {
  const found = process.argv.find((argument) => argument.startsWith(`--${name}=`));
  return found ? found.slice(name.length + 3) : null;
}

// The base that verification must use: what this head adds on top of the release
// branch, regardless of which branch the pull request happens to target. Fails
// closed, because guessing a base is how cumulative changes get hidden.
export function resolveReleaseRootBase(head, releaseRef) {
  let releaseCommit;
  try {
    releaseCommit = git(["rev-parse", "--verify", `${releaseRef}^{commit}`]);
  } catch {
    return { ok: false, error: `RELEASE_REF_UNRESOLVED ${releaseRef}` };
  }
  try {
    return { ok: true, base: git(["merge-base", head, releaseCommit]), releaseCommit };
  } catch {
    return { ok: false, error: `RELEASE_MERGE_BASE_UNRESOLVED ${releaseRef}..${head}` };
  }
}

function main() {
  const head = argumentValue("head") || "HEAD";
  const declaredPrBase = argumentValue("pr-base");
  const releaseRef = argumentValue("release-ref") || "origin/main";
  const explicitBase = argumentValue("base");
  const useReleaseRoot = process.argv.includes("--release-root");

  if (!explicitBase && !useReleaseRoot) {
    console.error("verify-scope requires --base=<immutable base commit> or --release-root");
    process.exit(1);
  }
  if (explicitBase && useReleaseRoot) {
    console.error("verify-scope accepts --base or --release-root, not both");
    process.exit(1);
  }

  let headSha;
  try {
    headSha = git(["rev-parse", `${head}^{commit}`]);
  } catch {
    console.error(`verify-scope could not resolve head ${head}`);
    process.exit(1);
  }

  let base;
  let releaseCommit = null;
  if (useReleaseRoot) {
    const resolved = resolveReleaseRootBase(headSha, releaseRef);
    if (!resolved.ok) {
      console.error(`verify-scope could not resolve a release-root base: ${resolved.error}`);
      process.exit(1);
    }
    base = resolved.base;
    releaseCommit = resolved.releaseCommit;
  } else {
    try {
      base = git(["merge-base", explicitBase, headSha]);
    } catch {
      console.error(`verify-scope could not resolve a merge base for ${explicitBase}..${head}`);
      process.exit(1);
    }
  }

  const changedPaths = git(["diff", "--name-only", base, headSha]).split("\n").filter(Boolean);
  const classification = {
    base,
    head: headSha,
    baseKind: useReleaseRoot ? "release-root" : "explicit",
    ...(releaseCommit ? { releaseRef, releaseCommit } : {}),
    // Diagnostics only. A declared PR base is never used to scope verification.
    ...(declaredPrBase ? { declaredPrBase } : {}),
    ...classifyChangedPaths(changedPaths),
  };

  if (process.argv.includes("--json")) console.log(JSON.stringify(classification, null, 2));
  else {
    console.log(`base ${classification.base} (${classification.baseKind})`);
    if (releaseCommit) console.log(`release ref ${releaseRef} @ ${releaseCommit}`);
    if (declaredPrBase) {
      console.log(`declared pull request base ${declaredPrBase} (diagnostic only, not used for scope)`);
      if (declaredPrBase !== classification.base) {
        console.log("NOTE: the declared base differs from the release root, so this "
          + "change is stacked; verification uses the release root so nothing the "
          + "stack already carries is hidden.");
      }
    }
    console.log(`head ${classification.head}`);
    console.log(`changed paths: ${classification.changedPathCount}`);
    console.log(`catalog-release blocking: ${classification.catalogReleaseBlocking}`);
    for (const triggeringPath of classification.triggeringPaths.slice(0, 20)) console.log(`  ${triggeringPath}`);
  }

  if (process.argv.includes("--github-output") && process.env.GITHUB_OUTPUT) {
    appendFileSync(
      process.env.GITHUB_OUTPUT,
      `catalog_release_blocking=${classification.catalogReleaseBlocking}\n`
      + `verification_base=${classification.base}\n`
      + `base_kind=${classification.baseKind}\n`,
    );
  }
}

function isMainModule() {
  return Boolean(process.argv[1]) && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
}

if (isMainModule()) main();
