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
export const DESTINATION_RESOLUTION = Object.freeze({
  "app-bundle": { observability: "local", entry: "src/main.tsx", roots: ["src", "shared"] },
  worker: { observability: "local", entry: "worker/src/index.js", roots: ["worker", "shared"] },
  pages: { observability: "local", entry: null, roots: ["site"] },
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
    derivation: "co-located test files for the surface's census origins",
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

const reachabilityCache = new Map();

function reachableSet(imports, entry) {
  if (!reachabilityCache.has(entry)) reachabilityCache.set(entry, reachableFrom(imports, entry));
  return reachabilityCache.get(entry);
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
  let reachabilityChecked = false;
  if (spec.entry) {
    const entryHasEdges = imports.some((edge) => edge.from === spec.entry);
    if (!entryHasEdges) {
      const codeOrigins = relevant.filter(isCode);
      if (codeOrigins.length > 0) {
        return {
          destination,
          resolved: false,
          observability: "local",
          reason: `REACHABILITY_UNAVAILABLE: the census import graph records no edges from`
            + ` ${spec.entry}, so bundle inclusion cannot be established here`,
        };
      }
    } else {
      reachabilityChecked = true;
      const reachable = reachableSet(imports, spec.entry);
      for (const relative of relevant) {
        if (!isCode(relative)) continue;
        if (relative === spec.entry) continue;
        if (!reachable.has(relative)) problems.push(`${relative}:UNREACHABLE_FROM_${spec.entry}`);
      }
    }
  }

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
    reachabilityEntry: reachabilityChecked ? spec.entry : null,
    reachabilityChecked,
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

export function testBindingProofSummary({ binding, results, inputHash }) {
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

export function inputSetHash(root, origins) {
  const entries = [...new Set(origins.map(originPath))].sort().map((relative) => {
    try {
      return [relative, sha256Bytes(fs.readFileSync(path.join(root, relative)))];
    } catch {
      return [relative, "ABSENT"];
    }
  });
  return sha256Canonical(entries);
}
