// The Worker runs on workerd with no `nodejs_compat` flag (worker/wrangler.toml declares only a
// compatibility_date), so a single `node:` import anywhere in its reachable graph is a runtime
// failure, not a lint preference. It is easy to introduce by accident: importing one helper from
// `scripts/` pulls that lane's file locks and durable writes in behind it, the bundle still
// builds, and nothing says so until the Worker is deployed.
//
// This walks the real import graph from the real entrypoint and refuses both.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const workerSrc = path.resolve(path.dirname(fileURLToPath(import.meta.url)));
const repoRoot = path.resolve(workerSrc, "..", "..");
const ENTRY = path.join(workerSrc, "index.js");
const IMPORT = /(?:^|[\s;}])(?:import|export)\s+(?:[^'"]*?\bfrom\s*)?["']([^"']+)["']|\bimport\s*\(\s*["']([^"']+)["']\s*\)/g;
// A specifier the walk cannot resolve statically is not "no import" — it is an import this
// test cannot follow, and treating it as absent would make the whole guard quietly optional.
const OPAQUE = /\bimport\s*\(\s*(?!["'])/g;
const REQUIRE = /\b(?:require|createRequire)\s*\(/g;
const COMPUTED_IMPORT_EXEMPTION = "shared/nativeRewardsAuthority.js";

function resolveSpecifier(specifier, fromFile) {
  if (!specifier.startsWith(".")) return { bare: specifier };
  const target = path.resolve(path.dirname(fromFile), specifier);
  for (const candidate of [target, `${target}.js`, `${target}.mjs`, path.join(target, "index.js")]) {
    if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) return { file: candidate };
  }
  return { missing: target };
}

// Everything the Worker can actually reach at runtime, entrypoint first. Test files are not
// part of that graph and are excluded by never being imported from one.
function reachableGraph() {
  const seen = new Set();
  const nodeImports = [];
  const outsideImports = [];
  const unresolved = [];
  let exempted = 0;
  const queue = [ENTRY];
  while (queue.length) {
    const file = queue.shift();
    if (seen.has(file)) continue;
    seen.add(file);
    const source = fs.readFileSync(file, "utf8");
    for (const _opaque of source.matchAll(OPAQUE)) {
      // One computed import is allowed, and only this one. It is marked @vite-ignore so the
      // bundler never follows it, and it is guarded by a Node-host check that cannot be true
      // on workerd — so it is unreachable from the Worker in both senses. A NEW computed
      // import anywhere in the graph still fails here, because it would have neither property.
      const relative = path.relative(repoRoot, file);
      // Exempt by SITE, not by file: the allowed occurrence is the one whose specifier is
      // built from import.meta.url and carries the @vite-ignore marker inline. A second
      // computed import added to the same file would not match and would still fail.
      if (relative === COMPUTED_IMPORT_EXEMPTION
        && exempted < 1
        && /await import\(\s*\/\* @vite-ignore \*\/\s*compilerUrl\.href\s*\)/.test(source)
        && source.includes("globalThis.process?.versions?.node")) { exempted += 1; continue; }
      unresolved.push({ file: relative, specifier: "<computed dynamic import>" });
    }
    for (const _required of source.matchAll(REQUIRE)) unresolved.push({ file: path.relative(repoRoot, file), specifier: "<require()>" });
    for (const match of source.matchAll(IMPORT)) {
      const specifier = match[1] || match[2];
      if (!specifier) continue;
      const resolved = resolveSpecifier(specifier, file);
      if (resolved.bare) {
        if (specifier.startsWith("node:")) nodeImports.push({ file: path.relative(repoRoot, file), specifier });
        continue;
      }
      if (resolved.missing) { unresolved.push({ file: path.relative(repoRoot, file), specifier }); continue; }
      const relative = path.relative(repoRoot, resolved.file);
      // `shared/` is the sanctioned place for code both runtimes use, and it is held to the
      // same no-`node:` rule by being walked here like any other reachable file.
      // A .json import is data. It carries no imports of its own, so it cannot drag a
      // runtime dependency in behind it, and the catalog is read this way today.
      if (resolved.file.endsWith(".json")) continue;
      if (!relative.startsWith("worker/") && !relative.startsWith("shared/")) {
        outsideImports.push({ file: path.relative(repoRoot, file), specifier, resolved: relative });
        continue;
      }
      queue.push(resolved.file);
    }
  }
  return { files: [...seen].map((file) => path.relative(repoRoot, file)), nodeImports, outsideImports, unresolved };
}

describe("the Worker's runtime boundary", () => {
  const graph = reachableGraph();

  it("declares no nodejs_compat flag, which is what makes the rest of this file binding", () => {
    const wrangler = fs.readFileSync(path.join(repoRoot, "worker", "wrangler.toml"), "utf8");
    expect(wrangler).not.toMatch(/nodejs_compat|node_compat/);
  });

  it("imports no node: builtin anywhere it can reach from the entrypoint", () => {
    expect(graph.nodeImports).toEqual([]);
  });

  it("reaches nothing outside worker/ and shared/", () => {
    // In particular not scripts/: those modules use node:fs and node:os for file locks and
    // durable writes, and importing one helper from there pulls all of it into the bundle.
    expect(graph.outsideImports).toEqual([]);
  });

  it("resolves every import it walks, and refuses any it cannot follow statically", () => {
    // A computed specifier or a require() would let a node: dependency in behind the guard's
    // back, so they are failures here rather than blind spots.
    expect(graph.unresolved).toEqual([]);
    expect(graph.files.length).toBeGreaterThan(50);
    expect(graph.files).toContain("worker/src/routes/catalogControlScopedNotice.js");
    expect(graph.files).toContain("shared/catalogEmailNotice.js");
  });

  // The exemption above rests on the bundler not following that import, which is a property of
  // the built artifact. `.release-bundle/` only exists after a bundle build, and an `if
  // (!exists) return` would make this silently pass everywhere else — the exact shape of
  // assertion this file exists to eliminate. So it is explicitly skipped instead, which shows
  // up in the run as a skip rather than as a pass that proved nothing.
  const bundleMap = path.join(repoRoot, ".release-bundle", "worker", "index.js.map");
  const bundled = fs.existsSync(bundleMap);
  it.skipIf(!bundled)("keeps the one exempted computed import out of the shipped bundle", () => {
    const sources = JSON.parse(fs.readFileSync(bundleMap, "utf8")).sources;
    expect(sources.filter((source) => source.includes("/scripts/"))).toEqual([]);
    expect(sources.filter((source) => source.includes("rewards-native-record-consumer-compiler"))).toEqual([]);
  });
});
