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
const IMPORT = /(?:^|[\s;}])(?:import|export)\s+(?:[^'"]*?\sfrom\s+)?["']([^"']+)["']|import\s*\(\s*["']([^"']+)["']\s*\)/g;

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
  const queue = [ENTRY];
  while (queue.length) {
    const file = queue.shift();
    if (seen.has(file)) continue;
    seen.add(file);
    const source = fs.readFileSync(file, "utf8");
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

  it("resolves every relative import it walks, so the walk is not silently short", () => {
    expect(graph.unresolved).toEqual([]);
    expect(graph.files.length).toBeGreaterThan(50);
    expect(graph.files).toContain("worker/src/routes/catalogControlScopedNotice.js");
    expect(graph.files).toContain("shared/catalogEmailNotice.js");
  });
});
