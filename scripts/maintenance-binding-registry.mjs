// Derived bindings from a maintenance surface to the tests that prove it and
// the artifacts that deliver it.
//
// D2 called these registries implementation work rather than something to wait
// for a human to declare, and that is right: both mappings are recoverable from
// what the repository already knows. Tests are found by co-location with the
// surface's census origins. Delivery is resolved from the generators that
// actually produce each destination and from the census import graph, which
// already records 3,669 edges.
//
// Two rules keep this from becoming a rubber stamp:
//
//  1. A registry entry is not a proof. Nothing here reports PASS; it reports
//     what is bound and what a check found. The producers decide.
//  2. Local bundle parity is not deployed delivery. A destination this checkout
//     cannot observe stays unresolved no matter how healthy the local tree is.

import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

import { sha256Bytes, sha256Canonical } from "./catalog-maintenance-adapter-contracts.mjs";

const TEST_SUFFIXES = Object.freeze([".test.ts", ".test.tsx", ".test.js", ".test.jsx", ".test.mjs"]);
const CODE_EXTENSIONS = Object.freeze([".ts", ".tsx", ".js", ".jsx", ".mjs", ".cjs"]);

// Where each destination's bytes actually come from, and whether this checkout
// can see them at all.
// `generatedArtifactRoot` names the committed output a local parity assertion can
// actually read. A destination whose build output is not committed has none, and
// import reachability does not substitute for one: reachability says a module
// could be bundled, not that a build emitted the required identities and values.
export const DESTINATION_RESOLUTION = Object.freeze({
  "app-bundle": {
    observability: "local",
    entry: "src/main.tsx",
    roots: ["src", "shared"],
    generatedArtifactRoot: null,
    noArtifactReason: "the app bundle is built at release time and is not committed",
  },
  worker: {
    observability: "local",
    entry: "worker/src/index.js",
    roots: ["worker", "shared"],
    generatedArtifactRoot: null,
    noArtifactReason: "the Worker bundle is built by Wrangler and is not committed",
  },
  pages: {
    observability: "local",
    entry: null,
    roots: ["site"],
    generatedArtifactRoot: "site",
    noArtifactReason: null,
  },
  d1: { observability: "remote", reason: "D1 contents are deployed database state" },
  "runtime-config": { observability: "remote", reason: "runtime config is served, not committed" },
  "app-store-metadata": { observability: "remote", reason: "store metadata lives in App Store Connect" },
  "derived-runtime": { observability: "remote", reason: "derived at runtime, not present as an artifact" },
});

// public/data is the canonical copy; sync-site mirrors it into site/data. That
// mirror is a real, checkable delivery obligation rather than an assumption.
const MIRROR_PAIRS = Object.freeze([
  ["public/data/catalog.json", "site/data/catalog.json"],
  ["public/data/merchants.json", "site/data/merchants.json"],
]);

function originPath(origin) {
  return origin.split("#", 1)[0];
}

function isCode(relativePath) {
  return CODE_EXTENSIONS.some((extension) => relativePath.endsWith(extension));
}

/**
 * Test files bound to a surface, derived from co-location with its census
 * origins. A surface with no derivable test is left unbound; the producer turns
 * that into a blocker rather than a pass.
 */
export function deriveTestBindings({ root, surfaceId, origins }) {
  const testFiles = new Set();
  for (const origin of origins) {
    const relative = originPath(origin);
    if (!isCode(relative)) continue;
    const base = relative.replace(/\.(ts|tsx|js|jsx|mjs|cjs)$/, "");
    for (const suffix of TEST_SUFFIXES) {
      const candidate = `${base}${suffix}`;
      if (fs.existsSync(path.join(root, candidate))) testFiles.add(candidate);
    }
  }
  return {
    surfaceId,
    testFiles: [...testFiles].sort(),
    // Co-location is a candidate mapping, not evidence that these tests exercise
    // the surface's required derivation. Executing them proves they pass; it
    // does not prove they cover the obligation. That distinction is carried
    // through to the producer summary.
    derivation: "candidate mapping: co-located test files for the surface's census origins",
    evidenceStrength: "CANDIDATE_MAPPING",
    bound: testFiles.size > 0,
  };
}

function reachableFrom(imports, entry) {
  const adjacency = new Map();
  for (const edge of imports) {
    if (!adjacency.has(edge.from)) adjacency.set(edge.from, []);
    adjacency.get(edge.from).push(edge.to);
  }
  const seen = new Set([entry]);
  const queue = [entry];
  while (queue.length > 0) {
    const current = queue.shift();
    for (const next of adjacency.get(current) || []) {
      if (seen.has(next)) continue;
      seen.add(next);
      queue.push(next);
    }
  }
  return seen;
}

// Keyed on the graph snapshot as well as the entry. A process-global entry-only
// key can hand back a reachable set computed from a different graph, which is a
// silently wrong answer rather than a slow one.
const reachabilityCache = new Map();

function graphKey(imports) {
  return sha256Canonical(imports.map((edge) => `${edge.from}\u0000${edge.to}`).sort());
}

function reachableSet(imports, entry) {
  const key = `${graphKey(imports)}::${entry}`;
  if (!reachabilityCache.has(key)) reachabilityCache.set(key, reachableFrom(imports, entry));
  return reachabilityCache.get(key);
}

// Reachability from a real entry, reported as analysis rather than as proof.
// The census import graph only covers catalog-relevant components and records
// no outgoing edges at all for the Worker entry, so an entry it does not cover
// yields "unavailable" instead of a false "unreachable" verdict.
function supportingReachability(spec, relevant, imports) {
  if (!spec.entry) return { kind: "NOT_APPLICABLE" };
  if (!imports.some((edge) => edge.from === spec.entry)) {
    return { kind: "UNAVAILABLE", entry: spec.entry, reason: "graph records no edges from the entry" };
  }
  const reachable = reachableSet(imports, spec.entry);
  const unreachable = relevant
    .filter(isCode)
    .filter((relative) => relative !== spec.entry && !reachable.has(relative));
  return { kind: "CHECKED", entry: spec.entry, unreachable };
}

/**
 * Resolve one destination for one surface into an actual finding.
 * `resolved: false` means the destination could not be checked here, which is
 * different from checking it and finding a problem.
 */
export function resolveDestination({ root, destination, origins, imports }) {
  const spec = DESTINATION_RESOLUTION[destination];
  if (!spec) {
    return { destination, resolved: false, reason: "UNKNOWN_DESTINATION" };
  }
  if (spec.observability === "remote") {
    return {
      destination,
      resolved: false,
      observability: "remote",
      reason: `NOT_LOCALLY_OBSERVABLE: ${spec.reason}`,
    };
  }
  const relevant = origins
    .map(originPath)
    .filter((relative) => spec.roots.some((rootDir) =>
      relative === rootDir || relative.startsWith(`${rootDir}/`)));

  // Filtering every origin away is not a destination binding. Without this, a
  // surface whose origins all live in src/ certified `pages` delivery with
  // checkedPathCount 0 and ok true, which is a vacuous pass wearing a check's
  // clothing.
  if (relevant.length === 0) {
    return {
      destination,
      resolved: false,
      observability: "local",
      reason: "NO_ARTIFACT_MAPPING: no origin of this surface maps to "
        + `${spec.roots.join(" or ")}, so nothing at this destination was inspected`,
    };
  }

  // Reachability is supporting analysis. A destination with no committed
  // generated artifact cannot be proven from source presence alone.
  if (!spec.generatedArtifactRoot) {
    return {
      destination,
      resolved: false,
      observability: "local",
      reason: `NO_INSPECTABLE_GENERATED_ARTIFACT: ${spec.noArtifactReason}`,
      supportingAnalysis: supportingReachability(spec, relevant, imports),
    };
  }

  const problems = [];
  for (const relative of relevant) {
    if (!fs.existsSync(path.join(root, relative))) {
      problems.push(`${relative}:ABSENT`);
    }
  }

  // Presence is not delivery for a code module: an unimported module ships
  // nowhere. Reachability from the destination's real entry point is the
  // difference between "the file exists" and "the bundle carries it".
  //
  // But the census import graph only covers catalog-relevant components, and it
  // records no outgoing edges at all for the Worker entry. Running reachability
  // against an entry with no edges makes every module look undelivered, which is
  // a false negative dressed up as a finding. So an entry the graph does not
  // cover leaves reachability unresolved rather than failing.
  const supportingAnalysis = supportingReachability(spec, relevant, imports);

  // The generated mirror must equal its canonical source, or the published copy
  // is stale relative to what the app serves.
  const mirrorFindings = [];
  for (const [canonical, mirror] of MIRROR_PAIRS) {
    if (!relevant.includes(mirror) && !relevant.includes(canonical)) continue;
    const canonicalPath = path.join(root, canonical);
    const mirrorPath = path.join(root, mirror);
    if (!fs.existsSync(canonicalPath) || !fs.existsSync(mirrorPath)) {
      problems.push(`${mirror}:MIRROR_MISSING`);
      continue;
    }
    const canonicalHash = sha256Bytes(fs.readFileSync(canonicalPath));
    const mirrorHash = sha256Bytes(fs.readFileSync(mirrorPath));
    if (canonicalHash !== mirrorHash) problems.push(`${mirror}:MIRROR_DIVERGED`);
    else mirrorFindings.push(`${mirror} matches ${canonical}`);
  }

  return {
    destination,
    resolved: true,
    observability: "local",
    checkedPathCount: relevant.length,
    generatedArtifactRoot: spec.generatedArtifactRoot,
    supportingAnalysis,
    mirrorFindings,
    problems,
    ok: problems.length === 0,
  };
}

export function deriveDeliveryBindings({ root, surfaceId, deliveryTargets, origins, imports }) {
  const destinations = deliveryTargets.map((destination) =>
    resolveDestination({ root, destination, origins, imports }));
  return {
    surfaceId,
    destinations,
    // Every destination must be both checkable here and clean. One remote
    // destination is enough to leave the whole obligation unresolved, which is
    // the honest answer rather than a partial pass.
    allResolved: destinations.every((entry) => entry.resolved),
    allOk: destinations.every((entry) => entry.resolved && entry.ok),
    unresolved: destinations.filter((entry) => !entry.resolved).map((entry) => entry.destination),
    problems: destinations.flatMap((entry) => entry.problems || []),
  };
}

/**
 * Execute the union of bound test files in one vitest run and return a per-file
 * verdict. Running them is the point: a registry entry that nobody executes
 * proves nothing, which is exactly what D2 warns against.
 */
export function runBoundTests({ root, testFiles, timeoutMs = 900_000 }) {
  if (testFiles.length === 0) return { ran: false, reason: "NO_BOUND_TESTS", byFile: new Map() };
  const outputPath = path.join(root, "tmp", `maintenance-test-run-${process.pid}.json`);
  fs.mkdirSync(path.dirname(outputPath), { recursive: true });
  let exitCode = 0;
  try {
    execFileSync("node", [
      "./node_modules/vitest/vitest.mjs",
      "run",
      "--reporter=json",
      `--outputFile=${outputPath}`,
      ...testFiles,
    ], { cwd: root, env: { ...process.env, CI: "1" }, stdio: "ignore", timeout: timeoutMs });
  } catch (error) {
    exitCode = error?.status ?? 1;
  }
  let report = null;
  try {
    report = JSON.parse(fs.readFileSync(outputPath, "utf8"));
  } catch {
    return { ran: false, reason: "TEST_REPORT_UNREADABLE", exitCode, byFile: new Map() };
  } finally {
    try {
      fs.unlinkSync(outputPath);
    } catch {
      // A leftover report is harmless; failing to clean it up is not a finding.
    }
  }
  const byFile = new Map();
  for (const suite of report.testResults || []) {
    const relative = path.relative(root, suite.name);
    const assertions = suite.assertionResults || [];
    byFile.set(relative, {
      status: suite.status,
      passed: suite.status === "passed" && assertions.every((entry) => entry.status === "passed"),
      testCount: assertions.length,
    });
  }
  return { ran: true, exitCode, byFile, suiteCount: byFile.size };
}

export function testBindingProofSummary({ binding, results, inputHash, inputHashAfterRun = null }) {
  // The inputs are hashed again once the run finishes. Without this, a result
  // is attributed to the input set as it stood when the run started, and any
  // edit made while the suite was executing is attributed to a pass that never
  // saw it.
  if (inputHashAfterRun !== null && inputHashAfterRun !== inputHash) {
    return {
      ok: false,
      detail: `the bound inputs changed while the tests were running`
        + ` (${String(inputHash).slice(0, 12)} -> ${String(inputHashAfterRun).slice(0, 12)});`
        + " this result is not attributable to either state",
    };
  }
  if (!results || results.ran !== true) {
    return { ok: false, detail: `bound tests did not run: ${results?.reason || "NO_RESULTS"}` };
  }
  if (!(results.byFile instanceof Map) || results.byFile.size === 0) {
    return { ok: false, detail: "the test run produced no per-file results to attribute" };
  }
  if (!Array.isArray(binding.testFiles) || binding.testFiles.length === 0) {
    return { ok: false, detail: "no test files are bound to this surface" };
  }
  const empty = binding.testFiles.filter((file) => (results.byFile.get(file)?.testCount ?? 0) === 0);
  if (empty.length > 0) {
    // A suite that ran but asserted nothing is not evidence of anything.
    return { ok: false, detail: `${empty.length} bound test file(s) ran with no assertions: ${empty.slice(0, 3).join(", ")}` };
  }
  const missing = binding.testFiles.filter((file) => !results.byFile.has(file));
  const failed = binding.testFiles.filter((file) => results.byFile.get(file)?.passed === false);
  if (missing.length > 0) {
    return { ok: false, detail: `no result for ${missing.length} bound test file(s): ${missing.slice(0, 3).join(", ")}` };
  }
  if (failed.length > 0) {
    return { ok: false, detail: `${failed.length} bound test file(s) failed: ${failed.slice(0, 3).join(", ")}` };
  }
  const testCount = binding.testFiles
    .reduce((total, file) => total + (results.byFile.get(file)?.testCount || 0), 0);
  return {
    ok: true,
    detail: `${binding.testFiles.length} bound test file(s), ${testCount} assertions, all passing`
      + `, bound to input set ${inputHash.slice(0, 12)}`,
  };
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

function importSpecifiers(source) {
  const found = new Set();
  for (const match of source.matchAll(IMPORT_SPECIFIER_PATTERN)) found.add(match[1]);
  return found;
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
 * Hashing only the origins and the test files described the entry points, not
 * the code under test: a change in a module they import kept claiming an older
 * pass. Bare specifiers are dependencies rather than repository inputs and are
 * covered by the lockfile in `configPaths`; a relative import this cannot
 * resolve is recorded rather than dropped, so the input set can never silently
 * narrow. Specifiers inside comments — JSDoc `import("...")` types, mostly —
 * are scanned along with the rest, so one that does not resolve is reported as
 * unresolved. That is accurate: the specifier really is dangling.
 */
export function transitiveLocalInputs(root, seeds, { maxFiles = 5_000 } = {}) {
  const files = new Set();
  const unresolved = new Set();
  const queue = [...new Set(seeds)].sort();
  const seen = new Set(queue);
  let truncated = false;
  while (queue.length > 0) {
    if (files.size >= maxFiles) {
      truncated = true;
      break;
    }
    const current = queue.shift();
    if (!isCode(current)) continue;
    let source;
    try {
      source = fs.readFileSync(path.join(root, current), "utf8");
    } catch {
      continue;
    }
    files.add(current);
    for (const specifier of importSpecifiers(source)) {
      if (!specifier.startsWith(".")) continue;
      const next = resolveRelativeImport(root, current, specifier);
      if (!next) {
        unresolved.add(`${current} -> ${specifier}`);
        continue;
      }
      if (seen.has(next)) continue;
      seen.add(next);
      queue.push(next);
    }
  }
  return { files: [...files].sort(), unresolved: [...unresolved].sort(), truncated };
}

/**
 * Everything a bound-test result actually depends on: the surface's origins,
 * the mapped test files, the test configuration, and the transitive closure of
 * what those load.
 */
export function executionInputs(root, {
  origins = [],
  testFiles = [],
  configPaths = ["vite.config.js", "package.json", "package-lock.json"],
} = {}) {
  const seeds = [...origins.map(originPath), ...testFiles];
  const transitive = transitiveLocalInputs(root, seeds);
  const hash = sha256Canonical({
    origins: hashPaths(root, origins.map(originPath)),
    testFiles: hashPaths(root, testFiles),
    config: hashPaths(root, configPaths),
    transitive: hashPaths(root, transitive.files),
    // Part of the identity, not a footnote: a hash computed over a set that
    // could not be fully resolved must not equal one computed over a set that
    // could.
    unresolvedImports: transitive.unresolved,
    truncated: transitive.truncated,
  });
  return {
    hash,
    transitiveCount: transitive.files.length,
    unresolvedCount: transitive.unresolved.length,
    truncated: transitive.truncated,
  };
}

export function executionInputHash(root, options = {}) {
  return executionInputs(root, options).hash;
}

export function inputSetHash(root, origins) {
  return executionInputHash(root, { origins });
}
