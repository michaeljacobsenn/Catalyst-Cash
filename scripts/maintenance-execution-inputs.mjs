// What a bound-test result is actually bound to.
//
// Splitting this out of the binding registry keeps both files inside the
// per-file size rule and puts the whole input-identity question in one place:
// which files a check depends on, whether that set was fully proven, and what
// digest stands for it.
//
// The rule the rest of the system relies on: the digest changes whenever any
// input's bytes change, and `closureComplete` says whether the set is known to
// be the whole set. Those are different claims and are reported separately.

import fs from "node:fs";
import path from "node:path";

import { sha256Bytes, sha256Canonical } from "./catalog-maintenance-adapter-contracts.mjs";

const CODE_EXTENSIONS = Object.freeze([".ts", ".tsx", ".js", ".jsx", ".mjs", ".cjs"]);

function originPath(origin) {
  return origin.split("#", 1)[0];
}

function isCode(relativePath) {
  return CODE_EXTENSIONS.some((extension) => relativePath.endsWith(extension));
}

function hashPaths(root, relativePaths) {
  return [...new Set(relativePaths)].sort().map((relative) => {
    try {
      return [relative, sha256Bytes(fs.readFileSync(path.join(root, relative)))];
    } catch {
      return [relative, "ABSENT"];
    }
  });
}

// Static import and require specifiers. Deliberately syntactic: a resolver that
// executed the module to find its dependencies would be running the code it is
// supposed to be describing.
const IMPORT_SPECIFIER_PATTERN =
  /(?:\bfrom\s*|\bimport\s*\(\s*|\brequire\s*\(\s*|\bimport\s+)["']([^"']+)["']/g;

/**
 * Byte ranges occupied by comments.
 *
 * Used for one purpose only: deciding whether a specifier that does **not**
 * resolve is a real dangling dependency or a stale path in a doc comment. A
 * specifier that resolves is an input either way and is always included, so a
 * mistake in this scanner can never drop a real file from the identity — the
 * one direction that would matter.
 */
function commentRanges(source) {
  const ranges = [];
  let index = 0;
  let quote = null;
  while (index < source.length) {
    const character = source[index];
    if (quote) {
      if (character === "\\") index += 1;
      else if (character === quote) quote = null;
      index += 1;
      continue;
    }
    if (character === '"' || character === "'" || character === "`") {
      quote = character;
      index += 1;
      continue;
    }
    if (character === "/" && source[index + 1] === "/") {
      const end = source.indexOf("\n", index);
      ranges.push([index, end === -1 ? source.length : end]);
      index = end === -1 ? source.length : end;
      continue;
    }
    if (character === "/" && source[index + 1] === "*") {
      const end = source.indexOf("*/", index + 2);
      ranges.push([index, end === -1 ? source.length : end + 2]);
      index = end === -1 ? source.length : end + 2;
      continue;
    }
    index += 1;
  }
  return ranges;
}

function importSpecifiers(source) {
  const ranges = commentRanges(source);
  const found = new Map();
  for (const match of source.matchAll(IMPORT_SPECIFIER_PATTERN)) {
    const at = match.index ?? 0;
    const inComment = ranges.some(([start, end]) => at >= start && at < end);
    // A specifier seen anywhere in executable position stays executable.
    found.set(match[1], (found.get(match[1]) ?? true) && inComment);
  }
  return [...found].map(([specifier, inComment]) => ({ specifier, inComment }));
}

function resolveRelativeImport(root, fromRelative, specifier) {
  const base = path.join(path.dirname(path.join(root, fromRelative)), specifier);
  const candidates = [base, ...CODE_EXTENSIONS.map((extension) => base + extension)];
  // TypeScript sources are imported through their emitted ".js" specifier
  // throughout this codebase, so the extension has to be tried both ways.
  const stripped = base.replace(/\.(js|jsx|mjs|cjs)$/, "");
  if (stripped !== base) candidates.push(...CODE_EXTENSIONS.map((extension) => stripped + extension));
  candidates.push(...CODE_EXTENSIONS.map((extension) => path.join(base, `index${extension}`)));
  for (const candidate of candidates) {
    try {
      if (fs.statSync(candidate).isFile()) return path.relative(root, candidate);
    } catch {
      // Not this candidate.
    }
  }
  return null;
}

/**
 * Every repository file the given seeds actually load, followed to a fixed
 * point.
 *
 * Every resolved file is part of the identity, including imported JSON and
 * other data. Skipping non-executable files before adding them meant an
 * imported fixture could change from 1 to 999 with no change to the hash, so
 * the before/after comparison could not see it. Recursion still only enters
 * executable files: a JSON file has no imports to follow.
 *
 * Bare specifiers are dependencies rather than repository inputs and are
 * covered by the lockfile in `configPaths`. A relative import that cannot be
 * resolved is recorded rather than dropped, split by whether it sits in
 * executable position or in a comment, because only the former means the
 * dependency closure is unproven.
 */
export function transitiveLocalInputs(root, seeds, { maxFiles = 5_000 } = {}) {
  const files = new Set();
  const unresolved = new Set();
  const unresolvedInComments = new Set();
  const queue = [...new Set(seeds)].sort();
  const seen = new Set(queue);
  let truncated = false;
  while (queue.length > 0) {
    if (files.size >= maxFiles) {
      truncated = true;
      break;
    }
    const current = queue.shift();
    let source = null;
    try {
      // Existence is what qualifies a file as an input; only executable files
      // are read for further imports.
      if (fs.statSync(path.join(root, current)).isFile()) files.add(current);
      if (!isCode(current)) continue;
      source = fs.readFileSync(path.join(root, current), "utf8");
    } catch {
      continue;
    }
    for (const { specifier, inComment } of importSpecifiers(source)) {
      if (!specifier.startsWith(".")) continue;
      const next = resolveRelativeImport(root, current, specifier);
      if (!next) {
        (inComment ? unresolvedInComments : unresolved).add(`${current} -> ${specifier}`);
        continue;
      }
      if (seen.has(next)) continue;
      seen.add(next);
      queue.push(next);
    }
  }
  return {
    files: [...files].sort(),
    unresolved: [...unresolved].sort(),
    unresolvedInComments: [...unresolvedInComments].sort(),
    truncated,
  };
}

// vite.config.js is both hashed as configuration and walked as a seed, so a
// fixture the runner configuration loads is an input like any other.
const DEFAULT_CONFIG_PATHS = Object.freeze(["vite.config.js", "package.json", "package-lock.json"]);

/**
 * Everything a bound-test result actually depends on: the surface's origins,
 * the mapped test files, the runner configuration, and the transitive closure
 * of what all of those load.
 *
 * `closureComplete` is reported separately from the hash. A digest that merely
 * contains the text of a warning is not a complete input binding: an unproven
 * dependency closure must not certify one.
 */
export function executionInputs(root, {
  origins = [],
  testFiles = [],
  configPaths = DEFAULT_CONFIG_PATHS,
} = {}) {
  const seeds = [...origins.map(originPath), ...testFiles, ...configPaths.filter(isCode)];
  const transitive = transitiveLocalInputs(root, seeds);
  const hash = sha256Canonical({
    origins: hashPaths(root, origins.map(originPath)),
    testFiles: hashPaths(root, testFiles),
    config: hashPaths(root, configPaths),
    transitive: hashPaths(root, transitive.files),
    // Part of the identity, not a footnote: a hash computed over a set that
    // could not be fully resolved must not equal one computed over a set that
    // could. Being in the digest is not the same as being proven, which is what
    // `closureComplete` reports.
    unresolvedImports: transitive.unresolved,
    unresolvedInComments: transitive.unresolvedInComments,
    truncated: transitive.truncated,
  });
  return {
    hash,
    transitiveCount: transitive.files.length,
    unresolvedCount: transitive.unresolved.length,
    unresolvedInCommentCount: transitive.unresolvedInComments.length,
    truncated: transitive.truncated,
    closureComplete: transitive.unresolved.length === 0 && !transitive.truncated,
    unresolved: transitive.unresolved,
  };
}

export function executionInputHash(root, options = {}) {
  return executionInputs(root, options).hash;
}

export function inputSetHash(root, origins) {
  return executionInputHash(root, { origins });
}
