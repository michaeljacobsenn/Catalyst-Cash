// What each release credential ships, and how to hash it.
//
// Separated from the preflight so the bundle builder and the preflight can
// share these without importing each other.

import fs from "node:fs";
import path from "node:path";

import { sha256Bytes, sha256Canonical } from "./catalog-maintenance-adapter-contracts.mjs";
// What each publishing credential actually ships. The content hash is taken over
// exactly these paths.
//
// The Worker set deliberately includes the dependency manifests: Wrangler builds
// the deployable bundle from source plus installed dependencies, so worker/src
// and wrangler.toml alone do not describe the bytes that will be deployed.
export const RELEASE_DESTINATIONS = Object.freeze({
  worker: Object.freeze({
    id: "worker",
    command: "npx wrangler deploy --keep-vars --config worker/wrangler.release.toml",
    credential: "local Wrangler Cloudflare credentials",
    publishedPaths: Object.freeze([
      "worker/src",
      "worker/wrangler.release.toml",
      "shared",
      "package.json",
      "package-lock.json",
    ]),
    // The one published path the publish tool reads as configuration rather
    // than as build input. Named here so a reservation can pin its bytes out of
    // the same walk that produces the content hash, instead of reading the file
    // a second time and pinning whatever the second read happened to find.
    configPath: "worker/wrangler.release.toml",
    authorizedActors: Object.freeze(["release-writer", "repository-owner"]),
    // The verification lanes an attestation for this destination must have run.
    // The preflight recomputes this set, so an attestation claiming any other
    // set is rejected. The Worker does not publish catalog data, so it attests
    // the code lane plus the structural worker-release guardrails rather than
    // the catalog-truth lane that only a fresh cycle through this very Worker
    // can satisfy.
    requiredLanes: Object.freeze(["code", "worker-release"]),
    // Hashing these paths describes the declared inputs, not the bytes Wrangler
    // uploads. What is attested is the bundle those inputs produce: `bundle`
    // below names the reproducible dry-run build that stands in for it.
    bundle: Object.freeze({
      outDir: ".release-bundle/worker",
      manifest: ".release-bundle/worker.json",
      // Wrangler's bundler is deterministic for the module itself. The
      // sourcemap embeds the output directory, so it is not, and `wrangler.toml`
      // does not set `upload_source_maps`, so it is not deployed either. The
      // README Wrangler writes beside the module carries the build time, so two
      // builds of one commit hashed differently and the deploy-time rebuild
      // could never reproduce the attested hash; it is build-only, never uploaded.
      excludeSuffixes: Object.freeze([".map", ".md"]),
      command: Object.freeze([
        "wrangler", "deploy", "--keep-vars", "--config", "worker/wrangler.release.toml", "--dry-run", "--outdir",
      ]),
    }),
    buildInputsNote: "Wrangler builds from source plus installed dependencies. The attested"
      + " content hash is the hash of the bundle produced from those inputs, verified"
      + " reproducible at the attested commit, not the hash of the inputs themselves.",
  }),
  site: Object.freeze({
    id: "site",
    command: "npx wrangler pages deploy site",
    credential: "local Wrangler Cloudflare credentials",
    publishedPaths: Object.freeze(["site"]),
    // Pages publishes the directory as-is; there is no separate configuration
    // file for a reservation to pin.
    configPath: null,
    authorizedActors: Object.freeze(["release-writer", "repository-owner"]),
    // The site publishes catalog data, so every catalog-truth gate stays.
    requiredLanes: Object.freeze(["code", "catalog-release"]),
    bundle: null,
    buildInputsNote: "Pages publishes the site directory as-is, so the hashed paths are the"
      + " published bytes.",
  }),
});


/**
 * One walk of a destination's published paths, and everything derived from it.
 *
 * `capture` names paths whose bytes are kept alongside their hashes. That is the
 * point of the function: a caller that needs both the aggregate identity and the
 * exact bytes of one file inside it gets them from the same read. Reading the
 * file again afterwards produces bytes that are not provably the ones the
 * aggregate covers, which is the race a second read is supposed to close.
 */
export function computeDestinationContentSnapshot(root, destination, { capture = [] } = {}) {
  const spec = RELEASE_DESTINATIONS[destination];
  if (!spec) throw new Error(`unknown release destination ${destination}`);
  const wanted = new Set(capture.filter(Boolean));
  const entries = [];
  const captured = new Map();
  const walk = (relative) => {
    const absolute = path.join(root, relative);
    let stat;
    try {
      stat = fs.statSync(absolute);
    } catch {
      entries.push([relative, "ABSENT"]);
      return;
    }
    if (stat.isDirectory()) {
      for (const name of fs.readdirSync(absolute).sort()) {
        if (name === "node_modules" || name === ".DS_Store") continue;
        walk(path.join(relative, name));
      }
      return;
    }
    const bytes = fs.readFileSync(absolute);
    entries.push([relative, sha256Bytes(bytes)]);
    if (wanted.has(relative)) captured.set(relative, bytes);
  };
  for (const relative of spec.publishedPaths) walk(relative);
  return { hash: sha256Canonical(entries), entries, captured };
}

export function computeDestinationContentHash(root, destination) {
  return computeDestinationContentSnapshot(root, destination).hash;
}
