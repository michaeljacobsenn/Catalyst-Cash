#!/usr/bin/env node
// The gate the local publishing paths were missing.
//
// `deploy:worker` and `deploy:site` publish with local Cloudflare credentials.
// No repository gate reaches them: the G1 GitHub Pages workflow constrains only
// its own path, so until now a laptop could push an unverified, stale, or
// rolled-back snapshot over newer live bytes and nothing would object.
//
// This preflight makes each publishing path consume a verified release, or
// refuse. It is deliberately fail-closed and has no override flag: an escape
// hatch here would restore exactly the hole it exists to close. When it blocks,
// the fix is to produce a real attestation, not to skip the check.
//
// The trusted mechanism is a content-bound attestation, not a role name and not
// an `approvedBy` string. An attestation is only accepted when it names the
// exact commit, the exact destination, and the exact bytes that will publish.

import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { sha256Bytes, sha256Canonical } from "./catalog-maintenance-adapter-contracts.mjs";

export const RELEASE_ATTESTATION_SCHEMA_VERSION = 1;
export const RELEASE_ATTESTATION_TYPE = "catalyst-release-attestation";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

// What each publishing credential actually ships. The content hash is taken
// over exactly these paths, so a change to shipped bytes after verification
// invalidates the attestation even though the commit is unchanged.
export const RELEASE_DESTINATIONS = Object.freeze({
  worker: Object.freeze({
    id: "worker",
    command: "npx wrangler deploy --config worker/wrangler.toml",
    credential: "local Wrangler Cloudflare credentials",
    publishedPaths: Object.freeze(["worker/src", "worker/wrangler.toml", "shared"]),
    authorizedActors: Object.freeze(["release-writer", "repository-owner"]),
  }),
  site: Object.freeze({
    id: "site",
    command: "npx wrangler pages deploy site",
    credential: "local Wrangler Cloudflare credentials",
    publishedPaths: Object.freeze(["site"]),
    authorizedActors: Object.freeze(["release-writer", "repository-owner"]),
  }),
});

export const PREFLIGHT_CHECKS = Object.freeze([
  "ATTESTATION_PRESENT",
  "ATTESTATION_WELL_FORMED",
  "ATTESTATION_MATCHES_HEAD",
  "ATTESTATION_MATCHES_DESTINATION",
  "ATTESTATION_ACTOR_AUTHORIZED",
  "ATTESTATION_NOT_STALE",
  "ATTESTATION_NOT_REPLAYED",
  "WORKTREE_CLEAN",
  "CONTENT_MATCHES_ATTESTATION",
  "BASE_WELL_FORMED",
  "CONTAINS_RELEASE_ROOT",
  "NOT_A_ROLLBACK",
]);

const SHA_PATTERN = /^[0-9a-f]{40}$/;
const HASH_PATTERN = /^[0-9a-f]{64}$/;

function fail(check, detail) {
  return { check, ok: false, detail };
}

function pass(check, detail = null) {
  return { check, ok: true, detail };
}

function isCanonicalIso(value) {
  return typeof value === "string"
    && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value)
    && new Date(value).toISOString() === value;
}

// The attestation is the whole trust anchor, so it is validated structurally
// before any field of it is believed. A malformed attestation is a blocker, not
// a warning, and never falls through to a laxer path.
export function validateAttestationShape(attestation) {
  const errors = [];
  if (attestation == null || typeof attestation !== "object" || Array.isArray(attestation)) {
    return ["ATTESTATION_NOT_AN_OBJECT"];
  }
  if (attestation.schemaVersion !== RELEASE_ATTESTATION_SCHEMA_VERSION) errors.push("SCHEMA_VERSION_UNSUPPORTED");
  if (attestation.type !== RELEASE_ATTESTATION_TYPE) errors.push("TYPE_UNEXPECTED");
  if (!SHA_PATTERN.test(attestation.commit || "")) errors.push("COMMIT_NOT_A_FULL_SHA");
  if (!SHA_PATTERN.test(attestation.releaseRootCommit || "")) errors.push("RELEASE_ROOT_NOT_A_FULL_SHA");
  if (!HASH_PATTERN.test(attestation.contentHash || "")) errors.push("CONTENT_HASH_MALFORMED");
  if (!isCanonicalIso(attestation.verifiedAt)) errors.push("VERIFIED_AT_NOT_CANONICAL_ISO");
  if (typeof attestation.destination !== "string" || attestation.destination.length === 0) {
    errors.push("DESTINATION_MISSING");
  }
  if (typeof attestation.actor !== "string" || attestation.actor.length === 0) errors.push("ACTOR_MISSING");
  if (!Array.isArray(attestation.lanes) || attestation.lanes.length === 0) errors.push("LANES_MISSING");
  if (typeof attestation.nonce !== "string" || attestation.nonce.length < 16) errors.push("NONCE_MISSING");
  return errors;
}

export function attestationBindingHash(attestation) {
  return sha256Canonical({
    commit: attestation.commit,
    contentHash: attestation.contentHash,
    destination: attestation.destination,
    nonce: attestation.nonce,
    releaseRootCommit: attestation.releaseRootCommit,
  });
}

// Pure evaluation. Every fact the decision depends on is an input, so the
// adversarial cases are ordinary unit tests rather than something that needs a
// live Cloudflare account to exercise.
export function evaluateReleasePreflight({
  destination,
  attestation,
  head,
  releaseRootCommit,
  headContainsReleaseRoot,
  worktreeDirtyPaths = [],
  actualContentHash,
  publishedLedger = {},
  consumedNonces = [],
  now = new Date().toISOString(),
  maxAttestationAgeMs = 24 * 60 * 60 * 1000,
} = {}) {
  const checks = [];
  const destinationSpec = RELEASE_DESTINATIONS[destination];
  if (!destinationSpec) {
    return {
      ok: false,
      destination,
      checks: [fail("ATTESTATION_MATCHES_DESTINATION", `unknown destination ${destination}`)],
      blockers: ["UNKNOWN_DESTINATION"],
    };
  }

  if (attestation == null) {
    return {
      ok: false,
      destination,
      checks: [fail("ATTESTATION_PRESENT",
        "no release attestation for this commit; run `npm run release:attest -- " + destination + "`")],
      blockers: ["ATTESTATION_PRESENT"],
    };
  }
  checks.push(pass("ATTESTATION_PRESENT"));

  const shapeErrors = validateAttestationShape(attestation);
  if (shapeErrors.length > 0) {
    // A malformed attestation stops evaluation. Continuing would mean reading
    // fields that just failed validation, which is how a malformed base gets
    // treated as a permissive one.
    checks.push(fail("ATTESTATION_WELL_FORMED", shapeErrors.join(", ")));
    return { ok: false, destination, checks, blockers: ["ATTESTATION_WELL_FORMED"] };
  }
  checks.push(pass("ATTESTATION_WELL_FORMED"));

  checks.push(attestation.commit === head
    ? pass("ATTESTATION_MATCHES_HEAD", head)
    : fail("ATTESTATION_MATCHES_HEAD",
      `attestation covers ${attestation.commit} but HEAD is ${head}`));

  checks.push(attestation.destination === destination
    ? pass("ATTESTATION_MATCHES_DESTINATION", destination)
    : fail("ATTESTATION_MATCHES_DESTINATION",
      `attestation is for ${attestation.destination}, not ${destination}`));

  checks.push(destinationSpec.authorizedActors.includes(attestation.actor)
    ? pass("ATTESTATION_ACTOR_AUTHORIZED", attestation.actor)
    : fail("ATTESTATION_ACTOR_AUTHORIZED",
      `${attestation.actor} is not authorized to publish ${destination}`));

  const ageMs = Date.parse(now) - Date.parse(attestation.verifiedAt);
  checks.push(ageMs >= 0 && ageMs <= maxAttestationAgeMs
    ? pass("ATTESTATION_NOT_STALE", `${Math.round(ageMs / 1000)}s old`)
    : fail("ATTESTATION_NOT_STALE",
      ageMs < 0
        ? `attestation is dated ${attestation.verifiedAt}, in the future relative to ${now}`
        : `attestation is ${Math.round(ageMs / 3_600_000)}h old; re-verify before publishing`));

  const binding = attestationBindingHash(attestation);
  checks.push(consumedNonces.includes(attestation.nonce)
    ? fail("ATTESTATION_NOT_REPLAYED",
      `nonce ${attestation.nonce} was already consumed by a previous publish`)
    : pass("ATTESTATION_NOT_REPLAYED", binding.slice(0, 12)));

  checks.push(worktreeDirtyPaths.length === 0
    ? pass("WORKTREE_CLEAN")
    : fail("WORKTREE_CLEAN",
      `${worktreeDirtyPaths.length} uncommitted path(s): ${worktreeDirtyPaths.slice(0, 5).join(", ")}`));

  checks.push(actualContentHash === attestation.contentHash
    ? pass("CONTENT_MATCHES_ATTESTATION", attestation.contentHash.slice(0, 12))
    : fail("CONTENT_MATCHES_ATTESTATION",
      `published bytes hash ${String(actualContentHash).slice(0, 12)} but the attestation covers `
      + `${attestation.contentHash.slice(0, 12)}`));

  // A base that could not be resolved is a blocker in its own right. Treating an
  // unresolvable or malformed base as "nothing to compare" is precisely how a
  // stacked branch hides everything it already carries.
  const baseWellFormed = SHA_PATTERN.test(releaseRootCommit || "");
  checks.push(baseWellFormed
    ? pass("BASE_WELL_FORMED", releaseRootCommit)
    : fail("BASE_WELL_FORMED", `release root ${JSON.stringify(releaseRootCommit)} is not a full SHA`));

  checks.push(baseWellFormed && headContainsReleaseRoot === true
    ? pass("CONTAINS_RELEASE_ROOT", releaseRootCommit)
    : fail("CONTAINS_RELEASE_ROOT",
      headContainsReleaseRoot === true
        ? "release root did not resolve"
        : `${head} does not contain the current release root ${releaseRootCommit};`
          + " rebase before publishing so an older snapshot cannot overwrite newer live bytes"));

  const previous = publishedLedger[destination] || null;
  const rollback = previous != null
    && previous.commit !== head
    && previous.containsCandidate === true;
  checks.push(rollback
    ? fail("NOT_A_ROLLBACK",
      `${head} is an ancestor of the currently published ${previous.commit}; publishing it would`
      + " roll the destination backward")
    : pass("NOT_A_ROLLBACK", previous ? previous.commit : "no previous publish recorded"));

  const blockers = checks.filter((entry) => !entry.ok).map((entry) => entry.check);
  return { ok: blockers.length === 0, destination, checks, blockers };
}

function git(args, { cwd = ROOT } = {}) {
  return execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
}

// Hash exactly the bytes a destination publishes, walking committed and
// working-tree content alike so an uncommitted edit changes the hash.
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

export function gatherPreflightFacts({
  root = ROOT,
  destination,
  releaseRef = "origin/main",
  attestationDir = path.join(root, ".release-attestations"),
  runGit = git,
} = {}) {
  const head = runGit(["rev-parse", "HEAD"], { cwd: root });
  let releaseRootCommit = null;
  let headContainsReleaseRoot = false;
  try {
    const releaseCommit = runGit(["rev-parse", "--verify", `${releaseRef}^{commit}`], { cwd: root });
    releaseRootCommit = releaseCommit;
    try {
      runGit(["merge-base", "--is-ancestor", releaseCommit, head], { cwd: root });
      headContainsReleaseRoot = true;
    } catch {
      headContainsReleaseRoot = false;
    }
  } catch {
    releaseRootCommit = null;
  }
  const spec = RELEASE_DESTINATIONS[destination];
  const dirty = runGit(["status", "--porcelain"], { cwd: root })
    .split("\n")
    .map((line) => line.slice(3).trim())
    .filter(Boolean)
    .filter((relative) => !spec
      || spec.publishedPaths.some((published) =>
        relative === published || relative.startsWith(`${published}/`)));
  const attestationPath = path.join(attestationDir, `${destination}-${head}.json`);
  let attestation = null;
  try {
    attestation = JSON.parse(fs.readFileSync(attestationPath, "utf8"));
  } catch {
    attestation = null;
  }
  let ledger = { published: {}, consumedNonces: [] };
  try {
    ledger = JSON.parse(fs.readFileSync(path.join(attestationDir, "published.json"), "utf8"));
  } catch {
    // An absent ledger means nothing has been published through this guard yet.
    // That is a legitimate first run, not a reason to relax any other check.
  }
  const publishedLedger = {};
  for (const [key, entry] of Object.entries(ledger.published || {})) {
    let containsCandidate = false;
    try {
      runGit(["merge-base", "--is-ancestor", head, entry.commit], { cwd: root });
      containsCandidate = true;
    } catch {
      containsCandidate = false;
    }
    publishedLedger[key] = { ...entry, containsCandidate };
  }
  return {
    destination,
    head,
    releaseRootCommit,
    headContainsReleaseRoot,
    worktreeDirtyPaths: dirty,
    actualContentHash: computeDestinationContentHash(root, destination),
    attestation,
    attestationPath,
    publishedLedger,
    consumedNonces: ledger.consumedNonces || [],
  };
}

function renderResult(result, facts) {
  const lines = [`Release preflight for ${result.destination} at ${facts.head}`];
  for (const check of result.checks) {
    lines.push(`  ${check.ok ? "PASS" : "FAIL"}  ${check.check}${check.detail ? ` — ${check.detail}` : ""}`);
  }
  if (!result.ok) {
    lines.push("");
    lines.push(`Refusing to publish. Blockers: ${result.blockers.join(", ")}`);
    lines.push(`Attestation looked for at ${facts.attestationPath}`);
    lines.push("This gate has no override. Produce a real attestation instead of bypassing it.");
  }
  return lines.join("\n");
}

// Recording consumption before the publish, not after, is deliberate. An
// interrupted publish then forces a fresh verification rather than letting the
// same attestation be replayed against a destination whose state is unknown.
export function consumeAttestation({
  root = ROOT,
  destination,
  facts,
  attestationDir = path.join(root, ".release-attestations"),
} = {}) {
  const ledgerPath = path.join(attestationDir, "published.json");
  let ledger = { published: {}, consumedNonces: [] };
  try {
    ledger = JSON.parse(fs.readFileSync(ledgerPath, "utf8"));
  } catch {
    // First publish through this guard.
  }
  ledger.published = ledger.published || {};
  ledger.consumedNonces = ledger.consumedNonces || [];
  ledger.published[destination] = {
    commit: facts.head,
    contentHash: facts.actualContentHash,
    attestedAt: facts.attestation.verifiedAt,
    consumedAt: new Date().toISOString(),
    actor: facts.attestation.actor,
  };
  ledger.consumedNonces = [...new Set([...ledger.consumedNonces, facts.attestation.nonce])].slice(-200);
  fs.mkdirSync(attestationDir, { recursive: true });
  fs.writeFileSync(ledgerPath, JSON.stringify(ledger, null, 2) + "\n");
  return ledgerPath;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const mode = process.argv[2] === "consume" ? "consume" : "check";
  const destination = process.argv[2] === "consume" || process.argv[2] === "check"
    ? process.argv[3]
    : process.argv[2];
  if (!Object.hasOwn(RELEASE_DESTINATIONS, destination || "")) {
    console.error(`Usage: release-preflight.mjs [check|consume] <${Object.keys(RELEASE_DESTINATIONS).join("|")}>`);
    process.exit(2);
  }
  const facts = gatherPreflightFacts({ destination });
  const result = evaluateReleasePreflight(facts);
  console.log(renderResult(result, facts));
  if (!result.ok) process.exit(1);
  if (mode === "consume") {
    const ledgerPath = consumeAttestation({ destination, facts });
    console.log(`Attestation consumed and recorded in ${ledgerPath}.`);
  }
}
