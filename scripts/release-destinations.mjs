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
    command: "npx wrangler deploy --config worker/wrangler.toml",
    credential: "local Wrangler Cloudflare credentials",
    publishedPaths: Object.freeze([
      "worker/src",
      "worker/wrangler.toml",
      "shared",
      "package.json",
      "package-lock.json",
    ]),
    authorizedActors: Object.freeze(["release-writer", "repository-owner"]),
    // Hashing these paths describes the declared inputs, not the bytes Wrangler
    // uploads. What is attested is the bundle those inputs produce: `bundle`
    // below names the reproducible dry-run build that stands in for it.
    bundle: Object.freeze({
      outDir: ".release-bundle/worker",
      manifest: ".release-bundle/worker.json",
      // Wrangler's bundler is deterministic for the module itself. The
      // sourcemap embeds the output directory, so it is not, and `wrangler.toml`
      // does not set `upload_source_maps`, so it is not deployed either.
      excludeSuffixes: Object.freeze([".map"]),
      command: Object.freeze([
        "wrangler", "deploy", "--config", "worker/wrangler.toml", "--dry-run", "--outdir",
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
    authorizedActors: Object.freeze(["release-writer", "repository-owner"]),
    bundle: null,
    buildInputsNote: "Pages publishes the site directory as-is, so the hashed paths are the"
      + " published bytes.",
  }),
});


export function computeDestinationContentHash(root, destination) {
  const spec = RELEASE_DESTINATIONS[destination];
  if (!spec) throw new Error(`unknown release destination ${destination}`);
  const entries = [];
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
    entries.push([relative, sha256Bytes(fs.readFileSync(absolute))]);
  };
  for (const relative of spec.publishedPaths) walk(relative);
  return sha256Canonical(entries);
}

