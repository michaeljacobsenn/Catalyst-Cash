import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { sha256Canonical } from "./catalog-maintenance-adapter-contracts.mjs";
import { buildCatalogSurfaceCensus, summarizeCatalogSurfaceCensus } from "./catalog-surface-census.mjs";

const SNAPSHOTS = new WeakMap();
const CURRENT_CENSUS_PROOFS = new WeakMap();
const sha = bytes => crypto.createHash("sha256").update(bytes).digest("hex");

function fileManifest(root) {
  const names = execFileSync("git", ["ls-files", "-z", "--cached", "--others", "--exclude-standard"], {
    cwd: root, encoding: "utf8", timeout: 30000,
  }).split("\0").filter(Boolean);
  const records = new Map();
  const describe = relative => {
    if (path.isAbsolute(relative) || relative.split("/").includes("..")) throw new Error("FLOOR_INPUT_PATH_INVALID");
    const absolute = path.join(root, relative);
    const stat = fs.lstatSync(absolute);
    const record = stat.isFile() ? [relative, "file", sha(fs.readFileSync(absolute))]
      : stat.isDirectory() ? [relative, "directory", null]
        : stat.isSymbolicLink() ? [relative, "symlink", sha(Buffer.from(fs.readlinkSync(absolute)))]
          : [relative, "unsupported", null];
    records.set(relative, record);
    return stat;
  };
  for (const relative of new Set(names)) describe(relative);
  // Discovery reads physical trees even when Git ignores their contents.
  // Include file kinds as discovery walks regular entries and skips symlinks.
  const visit = (relative, sourcesOnly = false) => {
    const absolute = path.join(root, relative);
    if (!fs.existsSync(absolute)) {
      records.set(relative, [relative, "missing", null]);
      return;
    }
    const stat = fs.lstatSync(absolute);
    if (stat.isSymbolicLink()) throw new Error("FLOOR_PHYSICAL_DISCOVERY_SYMLINK_FORBIDDEN " + relative);
    if (stat.isDirectory()) {
      describe(relative);
      for (const entry of fs.readdirSync(absolute, { withFileTypes: true })) {
        const child = path.posix.join(relative, entry.name);
        if (entry.isDirectory() || entry.isSymbolicLink() || !sourcesOnly || entry.name === "sources.json") {
          visit(child, sourcesOnly);
        }
      }
    } else if (stat.isSymbolicLink() || !sourcesOnly || path.basename(relative) === "sources.json") {
      describe(relative);
    }
  };
  const registryPath = path.join(root, "catalog/non-ast-maintained-assets.json");
  const nonAstRoots = fs.existsSync(registryPath) ? JSON.parse(fs.readFileSync(registryPath, "utf8")).scanRoots : [];
  if (!Array.isArray(nonAstRoots) || nonAstRoots.some(relative => typeof relative !== "string"
    || !relative || path.isAbsolute(relative) || relative.includes("\\") || relative.split("/").includes(".."))) {
    throw new Error("FLOOR_PHYSICAL_DISCOVERY_ROOTS_INVALID");
  }
  for (const relative of new Set(["src", "worker/src", "shared", "catalog/sections",
    "public/data", "site/data", ...nonAstRoots])) visit(relative);
  visit("scripts", true);
  for (const relative of ["scripts/asc_update.js", "scripts/asc_privacy_audit.js"]) visit(relative);
  return [...records.values()].sort((left, right) => left[0].localeCompare(right[0]));
}

function dependencyManifest(root) {
  // Historical census and the literal identity reader have one external runtime
  // dependency: TypeScript. Bind its complete installed package and the actual
  // Node executable, in addition to package/lock bytes in the project manifest.
  const directory = fs.realpathSync(path.join(root, "node_modules/typescript"));
  const files = [];
  const visit = relative => {
    for (const entry of fs.readdirSync(path.join(directory, relative), { withFileTypes: true })) {
      const name = path.posix.join(relative, entry.name);
      if (entry.isDirectory()) visit(name);
      else files.push([name, sha(fs.readFileSync(path.join(directory, name)))]);
    }
  };
  visit("");
  return { directory, files: files.sort((left, right) => left[0].localeCompare(right[0])),
    nodePath: fs.realpathSync(process.execPath), nodeSha256: sha(fs.readFileSync(process.execPath)) };
}

export function captureCatalogFloorInputs({ root }) {
  const absoluteRoot = path.resolve(root);
  const files = fileManifest(absoluteRoot);
  const dependencies = dependencyManifest(absoluteRoot);
  const snapshot = Object.freeze({ projectFileCount: files.length, dependencyFileCount: dependencies.files.length });
  SNAPSHOTS.set(snapshot, { root: absoluteRoot, files, dependencies, sealed: null });
  return snapshot;
}

export function verifyCatalogFloorInputs(snapshot, { root = null, summary = null, baseline = null } = {}) {
  const state = SNAPSHOTS.get(snapshot);
  if (!state) return ["FLOOR_INPUT_SNAPSHOT_UNVERIFIED"];
  const errors = [];
  try {
    if (root != null && path.resolve(root) !== state.root) errors.push("FLOOR_INPUT_ROOT_MISMATCH");
    if (sha256Canonical(fileManifest(state.root)) !== sha256Canonical(state.files)) errors.push("FLOOR_PHYSICAL_INPUT_DRIFT");
    if (sha256Canonical(dependencyManifest(state.root)) !== sha256Canonical(state.dependencies)) errors.push("FLOOR_DEPENDENCY_INPUT_DRIFT");
    if (state.sealed) {
      if (sha256Canonical(state.sealed.summary) !== state.sealed.summarySha256
        || (summary != null && sha256Canonical(summary) !== state.sealed.summarySha256)) errors.push("FLOOR_SUMMARY_INPUT_DRIFT");
      if (baseline != null && sha256Canonical(baseline) !== state.sealed.baselineCanonicalHash) errors.push("FLOOR_BASELINE_INPUT_DRIFT");
      if (sha(fs.readFileSync(path.join(state.root, "catalog/surface-inventory-floors.json"))) !== state.sealed.baselineRawSha256) {
        errors.push("FLOOR_BASELINE_BYTES_DRIFT");
      }
    }
  } catch {
    errors.push("FLOOR_INPUT_RECHECK_FAILED");
  }
  return errors;
}

export function sealCatalogFloorInputs(snapshot, { root, summary, baselineRawBytes }) {
  const state = SNAPSHOTS.get(snapshot);
  const errors = verifyCatalogFloorInputs(snapshot, { root, summary });
  if (errors.length || !state) return errors;
  try {
    if (state.sealed) return ["FLOOR_INPUT_SNAPSHOT_ALREADY_SEALED"];
    if (!Array.isArray(summary.inventoryComponents) || summary.inventoryComponents.length === 0) {
      return ["FLOOR_SUMMARY_INPUT_COMPONENTS_REQUIRED"];
    }
    const manifest = new Map(state.files.filter(record => record[1] === "file").map(record => [record[0], record[2]]));
    const seen = new Set();
    for (const component of summary.inventoryComponents) {
      if (seen.has(component.path) || !/^[a-f0-9]{64}$/.test(component.sha256 || "")
        || manifest.get(component.path) !== component.sha256) return ["FLOOR_SUMMARY_PHYSICAL_INPUT_MISMATCH"];
      seen.add(component.path);
    }
    if (sha(fs.readFileSync(path.join(state.root, "catalog/surface-inventory-floors.json"))) !== sha(baselineRawBytes)) {
      return ["FLOOR_BASELINE_BYTES_MISMATCH"];
    }
    state.sealed = { summary, summarySha256: sha256Canonical(summary),
      baselineCanonicalHash: sha256Canonical(JSON.parse(baselineRawBytes.toString("utf8"))),
      baselineRawSha256: sha(baselineRawBytes) };
    return [];
  } catch {
    return ["FLOOR_INPUT_SEAL_FAILED"];
  }
}

// Initial sealing alone is diagnostic. Authority requires this actual physical
// capture -> census -> sealed proof path; arbitrary caller-supplied summaries
// and publicly captured or sealed tokens cannot establish currentness.
export function captureCatalogFloorCurrentCensus({ root }) {
  const inputSnapshot = captureCatalogFloorInputs({ root });
  const baselineRawBytes = fs.readFileSync(path.join(root, "catalog/surface-inventory-floors.json"));
  const census = buildCatalogSurfaceCensus({ root });
  if (census.errors.length) throw new Error("FLOOR_CURRENT_CENSUS_FAILED " + census.errors.join(" | "));
  const summary = summarizeCatalogSurfaceCensus(census.contract, census.discovery, census.graph);
  const errors = sealCatalogFloorInputs(inputSnapshot, { root, summary, baselineRawBytes });
  if (errors.length) throw new Error(errors.join(" | "));
  CURRENT_CENSUS_PROOFS.set(inputSnapshot, {
    root: path.resolve(root), summarySha256: sha256Canonical(summary), baselineRawSha256: sha(baselineRawBytes),
  });
  return { inputSnapshot, summary, baselineRawBytes };
}

export function verifyCatalogFloorCurrentCensus(inputSnapshot, { root, summary, baselineRawBytes }) {
  const proof = CURRENT_CENSUS_PROOFS.get(inputSnapshot);
  if (!proof || proof.root !== path.resolve(root)
    || proof.summarySha256 !== sha256Canonical(summary)
    || proof.baselineRawSha256 !== sha(baselineRawBytes)) return ["FLOOR_CURRENT_CENSUS_PROVENANCE_REQUIRED"];
  return verifyCatalogFloorInputs(inputSnapshot, { root, summary });
}
