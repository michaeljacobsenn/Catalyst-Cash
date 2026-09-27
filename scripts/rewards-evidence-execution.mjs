import crypto from "node:crypto";
import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { REWARDS_EVIDENCE_ALGORITHM_VERSION } from "./catalog-rewards-evidence-security.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const ACTIVE_ALGORITHM_VERSION = REWARDS_EVIDENCE_ALGORITHM_VERSION;
const EVALUATOR_SOURCE_PATHS = Object.freeze([
  "scripts/catalog-rewards-evidence-audit.mjs",
  "scripts/catalog-rewards-evidence-security.mjs",
  // Decides the restricted-denomination family (v6 D5).
  "shared/restrictedRewardPrograms.js",
]);

// The parser execution identity, by schema (S3h). Schema 3 named the three evaluator source files.
// Schema 4 adds the HTML parser's complete locked dependency closure: jsdom is the only package in
// the evaluator import closure, and any package it pulls in can change parsing, CSS visibility or
// URL handling. A lineage written under an earlier schema is refused with that diagnosis, never
// re-blessed. The algorithm version (evaluation semantics) is unchanged.
export const PARSER_EXECUTION_IDENTITY_SCHEMAS = Object.freeze([
  Object.freeze({ schemaVersion: 3, basis: "the three evaluator source files" }),
  Object.freeze({ schemaVersion: 4, basis: "the three evaluator source files and the locked dependency closure of jsdom",
    introducedIn: "S3h", reason: "the HTML parser (jsdom and its dependencies) interprets evidence but was not part of the identity" }),
]);
const CURRENT_SCHEMA = 4;
const PARSER_PACKAGE = "jsdom";

function sha256(bytes) {
  return crypto.createHash("sha256").update(bytes).digest("hex");
}

function canonical(value) {
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === "object") {
    return Object.fromEntries(Object.entries(value)
      .sort(([left], [right]) => left.localeCompare(right))
      .map(([key, nested]) => [key, canonical(nested)]));
  }
  return value;
}

/**
 * The locked dependency closure of the HTML parser: every package reachable from jsdom in
 * `package-lock.json` (lockfileVersion 3), resolved the way Node resolves it (the dependent's own
 * nested `node_modules` first, then each enclosing one, then the hoisted copy), each with its
 * resolved path, locked version and integrity, and each checked against the installed
 * `package.json` version. An optional peer or optional dependency is included when it is installed
 * and recorded as absent otherwise; one installed but not locked is a mismatch.
 *
 * What this does NOT establish: the installed files' contents. The check compares versions, so a
 * `patch-package` edit or a local modification of an installed file under the same version is not
 * detected, and the lock's integrity values are recorded, not re-verified against the installed tree.
 *
 * Returns { closure } or { mismatch: [path...] } (the lock is unreadable, a dependency unresolved, or
 * an installed version differs from the lock).
 */
function parserDependencyClosure(root) {
  let lock;
  try { lock = JSON.parse(fs.readFileSync(path.join(root, "package-lock.json"), "utf8")); } catch { return { mismatch: ["package-lock.json"] }; }
  const packages = lock?.packages;
  if (lock?.lockfileVersion !== 3 || !packages || !packages["node_modules/" + PARSER_PACKAGE]) return { mismatch: ["package-lock.json"] };
  const installedVersion = (lockPath) => {
    try { return JSON.parse(fs.readFileSync(path.join(root, lockPath, "package.json"), "utf8")).version ?? null; } catch { return null; }
  };
  // Node's lookup from a package directory: its own node_modules, then each enclosing one, then the root.
  const candidates = (from, name) => {
    const found = [];
    let base = from;
    for (;;) {
      found.push((base ? base + "/" : "") + "node_modules/" + name);
      if (base === "") return found;
      const index = base.lastIndexOf("/node_modules/");
      base = index < 0 ? "" : base.slice(0, index);
    }
  };
  const mismatch = new Set();
  const optionalAbsent = new Set();
  const seen = new Map();
  const pending = ["node_modules/" + PARSER_PACKAGE];
  while (pending.length > 0) {
    const lockPath = pending.pop();
    if (seen.has(lockPath)) continue;
    const entry = packages[lockPath];
    if (!entry || typeof entry.version !== "string" || typeof entry.integrity !== "string") {
      mismatch.add(lockPath);
      continue;
    }
    if (installedVersion(lockPath) !== entry.version) mismatch.add(lockPath);
    seen.set(lockPath, { path: lockPath, version: entry.version, integrity: entry.integrity });
    const optionalPeers = new Set(Object.entries(entry.peerDependenciesMeta || {})
      .filter(([, meta]) => meta?.optional === true).map(([name]) => name));
    const dependencies = [
      ...Object.keys(entry.dependencies || {}).map((name) => [name, false]),
      ...Object.keys(entry.optionalDependencies || {}).map((name) => [name, true]),
      ...Object.keys(entry.peerDependencies || {}).map((name) => [name, optionalPeers.has(name)]),
    ];
    for (const [name, optional] of dependencies) {
      const lookup = candidates(lockPath, name);
      // The first directory Node would load, installed or locked.
      const onDisk = lookup.find((candidate) => installedVersion(candidate) !== null) ?? null;
      const locked = lookup.find((candidate) => packages[candidate]) ?? null;
      if (onDisk !== null && onDisk !== locked) {
        mismatch.add(onDisk);
        continue;
      }
      if (locked === null || (optional && onDisk === null)) {
        // Absent only if Node itself cannot load it from this package either: Node also searches
        // every node_modules above the root and the global folders (review L-3).
        if (optional && !nodeCanResolve(path.join(root, lockPath), name)) optionalAbsent.add(lockPath + " -> " + name);
        else mismatch.add(lockPath + " -> " + name);
        continue;
      }
      pending.push(locked);
    }
  }
  if (mismatch.size > 0) return { mismatch: [...mismatch].sort(compareText) };
  const packagesList = [...seen.values()].sort((left, right) => compareText(left.path, right.path));
  const optionalDependenciesAbsent = [...optionalAbsent].sort(compareText);
  return { closure: { lockfile: "package-lock.json", root: PARSER_PACKAGE, packages: packagesList, optionalDependenciesAbsent,
    closureHash: sha256(JSON.stringify(canonical({ packages: packagesList, optionalDependenciesAbsent }))) } };
}

/** Whether Node's own resolution from `packageDirectory` finds `name` anywhere (its exports aside). */
function nodeCanResolve(packageDirectory, name) {
  let from;
  try { from = fs.realpathSync(packageDirectory); } catch { return false; }
  const require = createRequire(path.join(from, "package.json"));
  for (const request of [name + "/package.json", name]) {
    try {
      require.resolve(request);
      return true;
    } catch (error) {
      if (error?.code === "ERR_PACKAGE_PATH_NOT_EXPORTED") return true;
    }
  }
  return false;
}

function compareText(left, right) {
  return left < right ? -1 : left > right ? 1 : 0;
}

// The closure is read once per process and root: package files do not change under a running evaluator.
const closureByRoot = new Map();
function closureFor(root) {
  if (!closureByRoot.has(root)) closureByRoot.set(root, parserDependencyClosure(root));
  return closureByRoot.get(root);
}

/**
 * Observes the bounded local sources that construct and evaluate the active identity's claims, and
 * the HTML parser's locked dependency closure. It is identity only, not policy authority; governed
 * semantic profiles decide replacement eligibility. Null (fail closed) when any part is unreadable
 * or the installed parser dependencies differ from the lock.
 */
export function currentRewardsParserExecution({ root = ROOT } = {}) {
  try {
    const sourceFiles = EVALUATOR_SOURCE_PATHS.map((dependencyPath) => {
      const file = path.join(root, dependencyPath);
      const stat = fs.lstatSync(file);
      if (!stat.isFile() || stat.isSymbolicLink()) throw new TypeError("invalid evaluator source");
      return { dependencyPath, dependencyHash: sha256(fs.readFileSync(file)) };
    });
    const { closure: dependencyClosure } = closureFor(root);
    if (!dependencyClosure) return null;
    return Object.freeze({
      schemaVersion: CURRENT_SCHEMA,
      algorithmVersion: ACTIVE_ALGORITHM_VERSION,
      sourceFiles,
      dependencyClosure,
      sourceHash: sha256(JSON.stringify(canonical({ sourceFiles, dependencyClosureHash: dependencyClosure.closureHash }))),
    });
  } catch {
    return null;
  }
}

/**
 * Why no parser execution identity can be established, as one diagnostic (C-5 iv), or null when it
 * can: `PARSER_DEPENDENCY_CLOSURE_MISMATCH:<paths>` or `PARSER_EXECUTION_UNAVAILABLE`.
 */
export function rewardsParserExecutionUnavailable({ root = ROOT } = {}) {
  if (currentRewardsParserExecution({ root })) return null;
  const { mismatch } = closureFor(root);
  return mismatch ? "PARSER_DEPENDENCY_CLOSURE_MISMATCH:" + mismatch.join(",") : "PARSER_EXECUTION_UNAVAILABLE";
}

export function hasCurrentRewardsParserExecution(value) {
  const current = currentRewardsParserExecution();
  return Boolean(current
    && value?.schemaVersion === current.schemaVersion
    && value?.algorithmVersion === current.algorithmVersion
    && value?.sourceHash === current.sourceHash
    && JSON.stringify(canonical(value?.sourceFiles)) === JSON.stringify(canonical(current.sourceFiles))
    && JSON.stringify(canonical(value?.dependencyClosure)) === JSON.stringify(canonical(current.dependencyClosure)));
}
