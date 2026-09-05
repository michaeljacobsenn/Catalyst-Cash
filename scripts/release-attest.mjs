#!/usr/bin/env node
// Produces the attestation the release preflight consumes.
//
// The attestation is only worth what the verification behind it is worth, so
// this runs the real lanes — the same `verify:code` and `verify:catalog-release`
// definitions CI runs — and writes nothing unless both succeed. It records the
// exact commit and a hash of the exact bytes that destination publishes, which
// is what makes "verified" mean something more than a role name.
//
// There is no flag to skip the lanes. An attestation that did not come from a
// passing verification would be worse than none, because the preflight would
// then be enforcing a lie.

import { execFileSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import {
  RELEASE_ATTESTATION_SCHEMA_VERSION,
  RELEASE_ATTESTATION_TYPE,
  RELEASE_DESTINATIONS,
  computeDestinationContentHash,
  validateAttestationShape,
} from "./release-preflight.mjs";
import { VERIFY_LANE_IDS } from "./verify-lanes.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

export function buildAttestation({
  destination,
  commit,
  releaseRootCommit,
  contentHash,
  actor,
  lanes,
  verifiedAt = new Date().toISOString(),
  nonce = crypto.randomBytes(16).toString("hex"),
}) {
  const attestation = {
    schemaVersion: RELEASE_ATTESTATION_SCHEMA_VERSION,
    type: RELEASE_ATTESTATION_TYPE,
    destination,
    commit,
    releaseRootCommit,
    contentHash,
    actor,
    lanes,
    verifiedAt,
    nonce,
  };
  const errors = validateAttestationShape(attestation);
  if (errors.length > 0) {
    throw new Error(`refusing to write a malformed attestation: ${errors.join(", ")}`);
  }
  return attestation;
}

function git(args) {
  return execFileSync("git", args, { cwd: ROOT, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
}

function main() {
  const destination = process.argv[2];
  if (!Object.hasOwn(RELEASE_DESTINATIONS, destination || "")) {
    console.error(`Usage: release-attest.mjs <${Object.keys(RELEASE_DESTINATIONS).join("|")}> [--actor=<actor>]`);
    process.exit(2);
  }
  const actorArg = process.argv.find((argument) => argument.startsWith("--actor="));
  const actor = actorArg ? actorArg.slice("--actor=".length) : "repository-owner";
  if (!RELEASE_DESTINATIONS[destination].authorizedActors.includes(actor)) {
    console.error(`${actor} is not authorized to publish ${destination}.`);
    process.exit(2);
  }

  const dirty = git(["status", "--porcelain"]);
  if (dirty) {
    console.error("Refusing to attest a dirty worktree. Commit or revert first:\n" + dirty);
    process.exit(1);
  }
  const commit = git(["rev-parse", "HEAD"]);
  let releaseRootCommit;
  try {
    releaseRootCommit = git(["rev-parse", "--verify", "origin/main^{commit}"]);
  } catch {
    console.error("Cannot resolve origin/main. Fetch it before attesting a release.");
    process.exit(1);
  }
  try {
    git(["merge-base", "--is-ancestor", releaseRootCommit, commit]);
  } catch {
    console.error(`${commit} does not contain origin/main (${releaseRootCommit}).`
      + " Rebase before attesting, so an older snapshot cannot publish over newer live bytes.");
    process.exit(1);
  }

  for (const lane of VERIFY_LANE_IDS) {
    console.log(`\n=== ${lane} ===`);
    try {
      execFileSync("node", [path.join(ROOT, "scripts", "run-verify-lane.mjs"), lane], {
        cwd: ROOT,
        stdio: "inherit",
      });
    } catch {
      console.error(`\nLane ${lane} failed. No attestation written.`);
      process.exit(1);
    }
  }

  const attestation = buildAttestation({
    destination,
    commit,
    releaseRootCommit,
    contentHash: computeDestinationContentHash(ROOT, destination),
    actor,
    lanes: [...VERIFY_LANE_IDS],
  });
  const directory = path.join(ROOT, ".release-attestations");
  fs.mkdirSync(directory, { recursive: true });
  const filePath = path.join(directory, `${destination}-${commit}.json`);
  fs.writeFileSync(filePath, JSON.stringify(attestation, null, 2) + "\n");
  console.log(`\nWrote ${filePath}`);
  console.log(`Content hash ${attestation.contentHash}`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
