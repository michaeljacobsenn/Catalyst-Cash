#!/usr/bin/env node
// Builds and hashes the bytes a release credential actually deploys.
//
// Hashing worker/src, wrangler.toml and the dependency manifests describes the
// declared build inputs. It does not describe what Wrangler uploads: the same
// inputs plus a different resolved dependency tree produce a different bundle,
// and the attestation would not notice. This builds the bundle with Wrangler's
// own `--dry-run` — which never contacts Cloudflare and never deploys — and
// hashes the result.
//
// What that binds, precisely: the bytes Wrangler's bundler produces from this
// working tree, verified reproducible at the attested commit. What it does not
// bind: the upload itself. `wrangler deploy` re-bundles rather than uploading
// this artifact, so the guarantee rests on the build being deterministic, which
// the preflight rechecks rather than assumes.

import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { sha256Bytes, sha256Canonical } from "./catalog-maintenance-adapter-contracts.mjs";
import {
  RELEASE_DESTINATIONS,
  computeDestinationContentHash,
  computeDestinationContentSnapshot,
} from "./release-destinations.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

export const BUNDLE_MANIFEST_SCHEMA_VERSION = 1;

export function bundleSpecOf(destination) {
  const spec = RELEASE_DESTINATIONS[destination];
  if (!spec) throw new Error(`unknown release destination ${destination}`);
  return spec.bundle || null;
}

/** Hash the built bundle: sorted [relative path, sha256] pairs, one canonical digest. */
export function computeBundleHash(root, destination) {
  const bundle = bundleSpecOf(destination);
  if (!bundle) return null;
  const outDir = path.join(root, bundle.outDir);
  if (!fs.existsSync(outDir)) return null;
  const entries = [];
  const walk = (relative) => {
    const absolute = path.join(outDir, relative);
    const stat = fs.statSync(absolute);
    if (stat.isDirectory()) {
      for (const name of fs.readdirSync(absolute).sort()) walk(path.join(relative, name));
      return;
    }
    if (bundle.excludeSuffixes.some((suffix) => relative.endsWith(suffix))) return;
    entries.push([relative, sha256Bytes(fs.readFileSync(absolute))]);
  };
  for (const name of fs.readdirSync(outDir).sort()) walk(name);
  return entries.length === 0 ? null : sha256Canonical(entries);
}

export function readBundleManifest(root, destination) {
  const bundle = bundleSpecOf(destination);
  if (!bundle) return null;
  try {
    const manifest = JSON.parse(fs.readFileSync(path.join(root, bundle.manifest), "utf8"));
    return manifest && typeof manifest === "object" ? manifest : null;
  } catch {
    return null;
  }
}

/**
 * What the attestation should bind for this destination, and why it can or
 * cannot be established right now.
 *
 * Fails closed: a bundled destination with no verifiable bundle yields a null
 * hash and a reason, never a fallback to the input hash. Falling back would
 * quietly restore the weaker binding the bundle exists to replace.
 */
export function resolveDeployableContent(root, destination) {
  const spec = RELEASE_DESTINATIONS[destination];
  // One walk. The configuration bytes come back from the same read that produced
  // the aggregate hash, so a reservation can pin them without a second read that
  // could see a different file.
  const snapshot = computeDestinationContentSnapshot(root, destination, {
    capture: spec?.configPath ? [spec.configPath] : [],
  });
  const sourceHash = snapshot.hash;
  const captured = spec?.configPath ? snapshot.captured.get(spec.configPath) ?? null : null;
  const sourceConfig = captured === null
    ? null
    : { path: spec.configPath, bytes: captured.toString("utf8") };
  const bundle = bundleSpecOf(destination);
  if (!bundle) {
    return { hash: sourceHash, kind: "PUBLISHED_PATHS", sourceHash, sourceConfig, reason: null };
  }
  const base = { hash: null, kind: "BUNDLE", sourceHash, sourceConfig };
  const manifest = readBundleManifest(root, destination);
  if (!manifest) {
    return { ...base, reason: `no bundle manifest at ${bundle.manifest}; run \`npm run release:bundle -- ${destination}\`` };
  }
  if (manifest.schemaVersion !== BUNDLE_MANIFEST_SCHEMA_VERSION) {
    return { ...base, reason: `bundle manifest schema ${manifest.schemaVersion} is not ${BUNDLE_MANIFEST_SCHEMA_VERSION}` };
  }
  if (manifest.sourceHash !== sourceHash) {
    return { ...base, reason: `bundle was built from different inputs (${manifest.sourceHash} != ${sourceHash}); rebuild it` };
  }
  // The manifest is a claim about a directory. Rehashing that directory is what
  // makes it evidence: an edited bundle with an untouched manifest is caught
  // here rather than deployed.
  const actual = computeBundleHash(root, destination);
  if (!actual) return { ...base, reason: `no built bundle at ${bundle.outDir}` };
  if (actual !== manifest.bundleHash) {
    return { ...base, reason: `built bundle changed since the manifest was written (${manifest.bundleHash} != ${actual})` };
  }
  return { hash: actual, kind: "BUNDLE", sourceHash, sourceConfig, reason: null, commit: manifest.commit ?? null };
}

/** Build the bundle and record what it was built from. Never deploys. */
export function buildReleaseBundle({ root = ROOT, destination, commit, now = new Date().toISOString() }) {
  const bundle = bundleSpecOf(destination);
  if (!bundle) throw new Error(`destination ${destination} publishes its paths as-is; there is nothing to bundle`);
  const outDir = path.join(root, bundle.outDir);
  // A stale file left in the output directory would be hashed as if the build
  // had produced it.
  fs.rmSync(outDir, { recursive: true, force: true });
  fs.mkdirSync(path.dirname(outDir), { recursive: true });

  const [command, ...rest] = bundle.command;
  const binary = path.join(root, "node_modules", ".bin", command);
  const result = spawnSync(binary, [...rest, outDir], {
    cwd: root,
    encoding: "utf8",
    // No metrics call-home from a build that is meant to be an offline,
    // reproducible step.
    env: { ...process.env, WRANGLER_SEND_METRICS: "false", CI: "1" },
  });
  if (result.status !== 0) {
    throw new Error(`bundling ${destination} failed (${result.status}): ${result.stderr || result.stdout}`);
  }

  const bundleHash = computeBundleHash(root, destination);
  if (!bundleHash) throw new Error(`bundling ${destination} produced no hashable output in ${bundle.outDir}`);
  const manifest = {
    schemaVersion: BUNDLE_MANIFEST_SCHEMA_VERSION,
    destination,
    commit,
    builtAt: now,
    bundleHash,
    sourceHash: computeDestinationContentHash(root, destination),
    excludedSuffixes: [...bundle.excludeSuffixes],
    outDir: bundle.outDir,
  };
  fs.writeFileSync(path.join(root, bundle.manifest), `${JSON.stringify(manifest, null, 2)}\n`);
  return manifest;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const destination = process.argv[2];
  if (!Object.hasOwn(RELEASE_DESTINATIONS, destination || "")) {
    console.error(`Usage: release-bundle.mjs <${Object.keys(RELEASE_DESTINATIONS).join("|")}>`);
    process.exit(2);
  }
  if (!bundleSpecOf(destination)) {
    console.error(`${destination} publishes its paths as-is; nothing to bundle.`);
    process.exit(0);
  }
  const commit = spawnSync("git", ["rev-parse", "HEAD"], { cwd: ROOT, encoding: "utf8" }).stdout.trim();
  const manifest = buildReleaseBundle({ destination, commit });
  console.error(`Bundled ${destination} at ${manifest.commit}: ${manifest.bundleHash}`);
}
