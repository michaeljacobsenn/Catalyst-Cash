#!/usr/bin/env node
// The gate the local publishing paths were missing.
//
// `deploy:worker` and `deploy:site` publish with local Cloudflare credentials.
// No repository gate reaches them: the G1 GitHub Pages workflow constrains only
// its own path, so without this a laptop could push an unverified, stale, or
// rolled-back snapshot over newer live bytes and nothing would object.
//
// WHAT THIS IS. A fail-closed local guardrail against mistakes: stale commits,
// unverified trees, changed bytes, rollbacks, replays, wrong destinations.
//
// WHAT THIS IS NOT. Authorization. Every fact it checks is recomputed locally
// from the repository, which means it can detect an attestation that disagrees
// with reality but cannot prove that the verification behind it ever ran. A
// determined local forger can still hand-write plausible transcripts. Closing
// that gap needs external credential enforcement, which is blocked; until then
// the artifact records `provenanceClass: LOCAL_SELF_ATTESTED` and this gate
// refuses to describe itself as authorization.
//
// A first version of this file accepted a self-authored attestation whose lanes
// were literally `["never-ran-any-verification"]` and whose release root did not
// match the real one, because it validated the attestation's shape without ever
// comparing its claims to recomputable facts. Every check below that recomputes
// something exists because of that failure.

import { execFileSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { sha256Bytes, sha256Canonical } from "./catalog-maintenance-adapter-contracts.mjs";
import { stagedConfigFrom, workerArtifactContract } from "./release-artifact-contract.mjs";
import { resolveDeployableContent } from "./release-bundle.mjs";
import { RELEASE_DESTINATIONS, computeDestinationContentHash } from "./release-destinations.mjs";
import { VERIFY_LANES, VERIFY_LANE_IDS } from "./verify-lanes.mjs";
import { inspectWorker207Preparation, WORKER_207_PUBLICATION_HOLD } from "./worker-release-baseline-207.mjs";

export { RELEASE_DESTINATIONS, computeDestinationContentHash };

// Stated wherever the bundle binding is reported. The publishing path now
// consumes the attested artifact itself, verified at the consumption boundary
// (scripts/release-artifact.mjs), so what remains open is narrower: no offline
// check can watch what a real upload puts on the wire.
export const BUNDLE_BINDING_LIMITATION =
  "offline binding only: the publish path consumes the attested artifact unbundled and is"
  + " verified where the tool receives it, which is not proof of what a real upload transmits";

export const RELEASE_ATTESTATION_SCHEMA_VERSION = 2;
// The shape of the configuration pin a reservation carries. Bumped rather than
// widened: a consumer that requires this version refuses a record written before
// the pin existed instead of reading a missing field as "no objection".
export const RESERVED_CONFIG_PIN_VERSION = 1;
export const RELEASE_ATTESTATION_TYPE = "catalyst-release-attestation";
export const PROVENANCE_CLASS = "LOCAL_SELF_ATTESTED";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

// The exact lane set and lane definitions an attestation must claim. Both are
// recomputed, so an attestation naming a lane that does not exist, or omitting
// one that does, is rejected rather than believed. The lane set is the
// destination's `requiredLanes`; the definition hash covers every lane, so a
// change to any lane's steps invalidates every outstanding attestation.
export function laneDefinitionHash() {
  return sha256Canonical(VERIFY_LANES);
}

export function requiredLaneIds(destination) {
  const lanes = RELEASE_DESTINATIONS[destination]?.requiredLanes;
  if (!Array.isArray(lanes) || lanes.length === 0) throw new Error(`destination ${destination} declares no required lanes`);
  for (const lane of lanes) {
    if (!VERIFY_LANE_IDS.includes(lane)) throw new Error(`destination ${destination} requires unknown lane ${lane}`);
  }
  return [...lanes];
}
export const PREFLIGHT_CHECKS = Object.freeze([
  "DEPLOYABLE_CONTENT_BOUND",
  "BUNDLE_BUILT_FROM_HEAD",
  "ATTESTATION_PRESENT",
  "ATTESTATION_WELL_FORMED",
  "ATTESTATION_MATCHES_HEAD",
  "ATTESTATION_MATCHES_DESTINATION",
  "ATTESTATION_ACTOR_AUTHORIZED",
  "ATTESTATION_NOT_STALE",
  "ATTESTATION_NOT_REPLAYED",
  "ATTESTED_RELEASE_ROOT_MATCHES",
  "ATTESTED_LANES_ARE_THE_REAL_LANES",
  "LANE_TRANSCRIPTS_RESOLVE",
  "WORKTREE_CLEAN",
  "CONTENT_MATCHES_ATTESTATION",
  "BASE_WELL_FORMED",
  "CONTAINS_RELEASE_ROOT",
  "ROLLBACK_STATE_KNOWN",
  "NOT_A_ROLLBACK",
  "LEDGER_READABLE",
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

function isLaneResult(value) {
  return value != null
    && typeof value === "object"
    && !Array.isArray(value)
    && typeof value.lane === "string"
    && typeof value.command === "string"
    && value.exitCode === 0
    && HASH_PATTERN.test(value.transcriptHash || "")
    && typeof value.transcriptPath === "string"
    && value.transcriptPath.length > 0;
}

export function validateAttestationShape(attestation) {
  const errors = [];
  if (attestation == null || typeof attestation !== "object" || Array.isArray(attestation)) {
    return ["ATTESTATION_NOT_AN_OBJECT"];
  }
  if (attestation.schemaVersion !== RELEASE_ATTESTATION_SCHEMA_VERSION) errors.push("SCHEMA_VERSION_UNSUPPORTED");
  if (attestation.type !== RELEASE_ATTESTATION_TYPE) errors.push("TYPE_UNEXPECTED");
  if (attestation.provenanceClass !== PROVENANCE_CLASS) errors.push("PROVENANCE_CLASS_UNEXPECTED");
  if (!SHA_PATTERN.test(attestation.commit || "")) errors.push("COMMIT_NOT_A_FULL_SHA");
  if (!SHA_PATTERN.test(attestation.releaseRootCommit || "")) errors.push("RELEASE_ROOT_NOT_A_FULL_SHA");
  if (!HASH_PATTERN.test(attestation.contentHash || "")) errors.push("CONTENT_HASH_MALFORMED");
  if (!HASH_PATTERN.test(attestation.laneDefinitionHash || "")) errors.push("LANE_DEFINITION_HASH_MALFORMED");
  if (!isCanonicalIso(attestation.verifiedAt)) errors.push("VERIFIED_AT_NOT_CANONICAL_ISO");
  if (typeof attestation.destination !== "string" || attestation.destination.length === 0) {
    errors.push("DESTINATION_MISSING");
  }
  if (typeof attestation.actor !== "string" || attestation.actor.length === 0) errors.push("ACTOR_MISSING");
  if (!Array.isArray(attestation.laneResults)
    || attestation.laneResults.length === 0
    || !attestation.laneResults.every(isLaneResult)) {
    errors.push("LANE_RESULTS_MISSING_OR_MALFORMED");
  }
  if (typeof attestation.nonce !== "string" || attestation.nonce.length < 16) errors.push("NONCE_MISSING");
  return errors;
}

export function attestationBindingHash(attestation) {
  return sha256Canonical({
    commit: attestation.commit,
    contentHash: attestation.contentHash,
    destination: attestation.destination,
    laneDefinitionHash: attestation.laneDefinitionHash,
    nonce: attestation.nonce,
    releaseRootCommit: attestation.releaseRootCommit,
  });
}

/**
 * Pure evaluation. Every fact the decision depends on is an input, so the
 * adversarial cases are ordinary unit tests.
 *
 * `transcriptResolver` returns the on-disk bytes hash for a recorded lane
 * transcript, or null when it cannot be resolved. Injected so tests can exercise
 * a missing or altered transcript without touching the filesystem.
 */
export function evaluateReleasePreflight({
  destination,
  attestation,
  head,
  releaseRootCommit,
  headContainsReleaseRoot,
  worktreeDirtyPaths = [],
  actualContentHash,
  deployableContent = null,
  publishedLedger = {},
  pendingAttempts = {},
  consumedNonces = [],
  ledgerReadable = true,
  now = new Date().toISOString(),
  maxAttestationAgeMs = 24 * 60 * 60 * 1000,
  expectedLaneDefinitionHash = laneDefinitionHash(),
  expectedLaneIds = null,
  transcriptResolver = null,
} = {}) {
  const checks = [];
  const destinationSpec = RELEASE_DESTINATIONS[destination];
  if (!destinationSpec) {
    return {
      ok: false,
      destination,
      provenanceClass: PROVENANCE_CLASS,
      checks: [fail("ATTESTATION_MATCHES_DESTINATION", `unknown destination ${destination}`)],
      blockers: ["UNKNOWN_DESTINATION"],
    };
  }

  // A ledger that will not parse is an error, never an empty ledger. Treating
  // corruption as "nothing published yet" would silently disable both the replay
  // and rollback checks at exactly the moment they matter.
  if (!ledgerReadable) {
    return {
      ok: false,
      destination,
      provenanceClass: PROVENANCE_CLASS,
      checks: [fail("LEDGER_READABLE",
        "the publish ledger exists but could not be parsed; repair it before publishing")],
      blockers: ["LEDGER_READABLE"],
    };
  }
  checks.push(pass("LEDGER_READABLE"));

  if (attestation == null) {
    return {
      ok: false,
      destination,
      provenanceClass: PROVENANCE_CLASS,
      checks: [...checks, fail("ATTESTATION_PRESENT",
        `no release attestation for this commit; run \`npm run release:attest -- ${destination}\``)],
      blockers: ["ATTESTATION_PRESENT"],
    };
  }
  checks.push(pass("ATTESTATION_PRESENT"));

  const shapeErrors = validateAttestationShape(attestation);
  if (shapeErrors.length > 0) {
    // Stop here. Continuing would mean reading fields that just failed
    // validation, which is how a malformed input becomes a permissive one.
    checks.push(fail("ATTESTATION_WELL_FORMED", shapeErrors.join(", ")));
    return { ok: false, destination, provenanceClass: PROVENANCE_CLASS, checks, blockers: ["ATTESTATION_WELL_FORMED"] };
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

  checks.push(consumedNonces.includes(attestation.nonce)
    ? fail("ATTESTATION_NOT_REPLAYED",
      `nonce ${attestation.nonce} was already consumed by a previous publish`)
    : pass("ATTESTATION_NOT_REPLAYED", attestationBindingHash(attestation).slice(0, 12)));

  // The attestation's own claim about the release root is compared to the root
  // resolved from git. Without this, an attestation could name any root at all
  // and the surrounding ancestry checks would still pass against the real one.
  checks.push(attestation.releaseRootCommit === releaseRootCommit
    ? pass("ATTESTED_RELEASE_ROOT_MATCHES", releaseRootCommit)
    : fail("ATTESTED_RELEASE_ROOT_MATCHES",
      `attestation names release root ${attestation.releaseRootCommit} but the resolved root is`
      + ` ${releaseRootCommit}`));

  // The lane set and the lane definitions are both recomputed. An attestation
  // claiming lanes that do not exist, omitting one that does, or verified against
  // a different lane definition, is rejected.
  const attestedLaneIds = [...attestation.laneResults.map((entry) => entry.lane)].sort();
  const requiredLanes = [...(expectedLaneIds ?? requiredLaneIds(destination))].sort();
  const laneSetMatches = JSON.stringify(attestedLaneIds) === JSON.stringify(requiredLanes);
  const laneDefinitionMatches = attestation.laneDefinitionHash === expectedLaneDefinitionHash;
  checks.push(laneSetMatches && laneDefinitionMatches
    ? pass("ATTESTED_LANES_ARE_THE_REAL_LANES", requiredLanes.join(", "))
    : fail("ATTESTED_LANES_ARE_THE_REAL_LANES",
      !laneSetMatches
        ? `attestation claims lanes [${attestedLaneIds.join(", ")}] but the required lanes are`
          + ` [${requiredLanes.join(", ")}]`
        : "attestation was produced against a different lane definition than the current one"));

  // Each recorded lane must resolve a transcript whose bytes still hash to the
  // recorded value. This does not prove the lane passed — only external
  // credential enforcement can — but it raises forgery from editing one JSON
  // field to fabricating consistent transcripts.
  if (typeof transcriptResolver !== "function") {
    checks.push(fail("LANE_TRANSCRIPTS_RESOLVE", "no transcript resolver was supplied"));
  } else {
    const unresolved = [];
    for (const entry of attestation.laneResults) {
      const actual = transcriptResolver(entry);
      if (actual !== entry.transcriptHash) {
        unresolved.push(`${entry.lane}:${actual == null ? "MISSING" : "ALTERED"}`);
      }
    }
    checks.push(unresolved.length === 0
      ? pass("LANE_TRANSCRIPTS_RESOLVE", `${attestation.laneResults.length} transcript(s)`)
      : fail("LANE_TRANSCRIPTS_RESOLVE", unresolved.join(", ")));
  }

  checks.push(worktreeDirtyPaths.length === 0
    ? pass("WORKTREE_CLEAN")
    : fail("WORKTREE_CLEAN",
      `${worktreeDirtyPaths.length} uncommitted path(s): ${worktreeDirtyPaths.slice(0, 5).join(", ")}`));

  checks.push(actualContentHash === attestation.contentHash
    ? pass("CONTENT_MATCHES_ATTESTATION", attestation.contentHash.slice(0, 12))
    : fail("CONTENT_MATCHES_ATTESTATION",
      `published bytes hash ${String(actualContentHash).slice(0, 12)} but the attestation covers `
      + `${attestation.contentHash.slice(0, 12)}`));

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

  // For a destination Wrangler bundles, the attested content hash must be the
  // bundle's, not the declared inputs'. An unresolvable bundle blocks rather
  // than falling back to the weaker hash it exists to replace.
  checks.push(!deployableContent || deployableContent.reason === null
    ? pass("DEPLOYABLE_CONTENT_BOUND", deployableContent
      ? `${deployableContent.kind.toLowerCase()} ${deployableContent.hash}`
        // Say what this does and does not establish, every time it passes. A
        // reproducible build is not an immutable upload: Wrangler bundles again
        // during deploy, so what is attested is the bytes this commit produces,
        // not the bytes that were uploaded.
        + (deployableContent.kind === "BUNDLE" ? ` (${BUNDLE_BINDING_LIMITATION})` : "")
      : "not resolved")
    : fail("DEPLOYABLE_CONTENT_BOUND", deployableContent.reason));
  checks.push(!deployableContent
    || deployableContent.kind !== "BUNDLE"
    || deployableContent.reason !== null
    || deployableContent.commit === head
    ? pass("BUNDLE_BUILT_FROM_HEAD", deployableContent?.commit || "not a bundled destination")
    : fail("BUNDLE_BUILT_FROM_HEAD",
      `the bundle was built at ${deployableContent.commit}, not at ${head}; rebuild it`));

  // An attempt reserved but never confirmed means nobody knows what is live.
  // Publishing over it would bury that question rather than answer it.
  const unreconciled = pendingAttempts[destination] || null;
  checks.push(unreconciled
    ? fail("NO_UNRECONCILED_ATTEMPT",
      `attempt ${unreconciled.attemptId} for ${unreconciled.commit} was reserved at`
      + ` ${unreconciled.reservedAt} and never confirmed; reconcile it against the live`
      + " destination before publishing again")
    : pass("NO_UNRECONCILED_ATTEMPT", "no attempt is awaiting reconciliation"));

  const previous = publishedLedger[destination] || null;
  // An ancestry query that could not be answered leaves rollback safety unknown,
  // and unknown must block. Falling through to "not a rollback" would let a
  // failed or divergent query establish safety it never checked.
  if (previous && previous.containsCandidate == null) {
    checks.push(fail("ROLLBACK_STATE_KNOWN",
      `could not determine whether ${head} is an ancestor of the published ${previous.commit}`));
  } else {
    checks.push(pass("ROLLBACK_STATE_KNOWN",
      previous ? previous.commit : "no previous publish recorded for this destination"));
  }
  const rollback = previous != null
    && previous.commit !== head
    && previous.containsCandidate === true;
  checks.push(rollback
    ? fail("NOT_A_ROLLBACK",
      `${head} is an ancestor of the currently published ${previous.commit}; publishing it would`
      + " roll the destination backward")
    : pass("NOT_A_ROLLBACK",
      previous
        ? previous.commit
        : "no previous publish recorded locally, which is not evidence that nothing is deployed"));

  const blockers = checks.filter((entry) => !entry.ok).map((entry) => entry.check);
  return {
    ok: blockers.length === 0,
    destination,
    provenanceClass: PROVENANCE_CLASS,
    checks,
    blockers,
  };
}

function git(args, { cwd = ROOT } = {}) {
  return execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
}

// `git status --porcelain -z` so a path is never mangled. The previous
// line-based parser trimmed each line before slicing off the two status columns
// and the separator, which silently dropped the first character of any path
// whose status pair began with a space — that is, every ordinary unstaged
// modification.
export function parsePorcelainZ(output) {
  const entries = [];
  const fields = output.split("\0");
  for (let index = 0; index < fields.length; index += 1) {
    const field = fields[index];
    if (!field) continue;
    const status = field.slice(0, 2);
    const filePath = field.slice(3);
    entries.push({ status, path: filePath });
    // A rename or copy is followed by its origin path as a separate NUL field.
    if (status[0] === "R" || status[0] === "C") index += 1;
  }
  return entries;
}

export function attestationDirectory(root = ROOT) {
  return path.join(root, ".release-attestations");
}

function resolveTranscript(root, entry) {
  try {
    return sha256Bytes(fs.readFileSync(path.join(attestationDirectory(root), entry.transcriptPath)));
  } catch {
    return null;
  }
}

export function gatherPreflightFacts({
  root = ROOT,
  destination,
  releaseRef = "origin/main",
  workerPermitSha256 = null,
  attestationDir = attestationDirectory(root),
  runGit = git,
} = {}) {
  const head = runGit(["rev-parse", "HEAD"], { cwd: root }).trim();
  let releaseRootCommit = null;
  let headContainsReleaseRoot = false;
  try {
    const releaseCommit = runGit(["rev-parse", "--verify", `${releaseRef}^{commit}`], { cwd: root }).trim();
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
  const dirty = parsePorcelainZ(runGit(["status", "--porcelain", "-z"], { cwd: root }))
    .map((entry) => entry.path)
    .filter((relative) => !spec
      || spec.publishedPaths.some((published) =>
        relative === published || relative.startsWith(`${published}/`)));

  const deployableContent = resolveDeployableContent(root, destination);
  if (workerPermitSha256 !== null && (destination !== "worker" || !HASH_PATTERN.test(workerPermitSha256))) {
    throw new Error("K1_WORKER_ATTESTATION_SCOPE_INVALID");
  }
  const attestationName = workerPermitSha256 ? `worker-${head}-${workerPermitSha256}.json` : `${destination}-${head}.json`;
  const attestationPath = path.join(attestationDir, attestationName);
  let attestation = null;
  try {
    attestation = JSON.parse(fs.readFileSync(attestationPath, "utf8"));
  } catch {
    attestation = null;
  }

  const ledgerPath = path.join(attestationDir, "published.json");
  let ledger = { published: {}, consumedNonces: [] };
  let ledgerReadable = true;
  if (fs.existsSync(ledgerPath)) {
    try {
      ledger = JSON.parse(fs.readFileSync(ledgerPath, "utf8"));
      if (ledger == null || typeof ledger !== "object") throw new Error("not an object");
    } catch {
      ledgerReadable = false;
    }
  }

  const publishedLedger = {};
  const pendingAttempts = {};
  for (const [key, entry] of Object.entries(ledger.published || {})) {
    if (entry?.pending) pendingAttempts[key] = entry.pending;
    // A destination with only an unresolved attempt has no published commit to
    // compare against. That is not "no rollback risk answered false"; it is a
    // separate condition, reported by its own check.
    if (typeof entry?.commit !== "string" || entry.commit === "") continue;
    // null means the question could not be answered, which is different from
    // false. The evaluator blocks on null and only clears on an actual answer.
    let containsCandidate = null;
    try {
      runGit(["merge-base", "--is-ancestor", head, entry.commit], { cwd: root });
      containsCandidate = true;
    } catch (error) {
      containsCandidate = /^\s*$/.test(String(error?.stderr || "")) && error?.status === 1
        ? false
        : null;
      if (error?.status === 1) containsCandidate = false;
    }
    publishedLedger[key] = { ...entry, containsCandidate };
  }

  return {
    destination,
    head,
    releaseRootCommit,
    headContainsReleaseRoot,
    worktreeDirtyPaths: dirty,
    actualContentHash: deployableContent.hash,
    deployableContent,
    attestation,
    attestationPath,
    publishedLedger,
    pendingAttempts,
    consumedNonces: (ledger.consumedNonces || [])
      .map((entry) => (typeof entry === "string" ? entry : entry?.nonce))
      .filter(Boolean),
    ledgerReadable,
    transcriptResolver: (entry) => resolveTranscript(root, entry),
  };
}

// Reserving before the publish and confirming after are two different events.
// Recording only "published" before Wrangler runs would claim a destination
// state nobody observed; recording nothing until after would let a crashed
// attempt replay its nonce. So the nonce is burned at reservation and the
// destination state stays PENDING_RECONCILIATION until a publish is confirmed.
// mkdir exclusively admits one contender. Never reclaim an existing directory:
// checking a dead PID then removing its path races with another contender that
// has already replaced it. Owner metadata is diagnostic, not deletion authority.
export function withLedgerLock(attestationDir, task, { attempts = 50, waitMs = 100, lockName = "published.lock" } = {}) {
  const lockPath = path.join(attestationDir, lockName);
  fs.mkdirSync(attestationDir, { recursive: true });
  let held = false;
  for (let attempt = 0; attempt < attempts && !held; attempt += 1) {
    try {
      fs.mkdirSync(lockPath);
      held = true;
    } catch (error) {
      if (error.code !== "EEXIST") throw error;
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, waitMs);
    }
  }
  if (!held) {
    throw new Error(
      "could not acquire the publish ledger lock; never clear it while publishers may run."
      + " Quiesce publishers and reconcile the pending ledger and lock before manual recovery",
    );
  }
  const ownerPath = path.join(lockPath, "owner.json");
  try {
    fs.writeFileSync(
      ownerPath,
      JSON.stringify({ pid: process.pid, host: os.hostname(), startedAt: new Date().toISOString() }),
    );
    return task();
  } finally {
    // Only remove our known metadata and empty directory. Unexpected contents
    // stay intact and block recovery rather than being recursively discarded.
    fs.rmSync(ownerPath, { force: true });
    fs.rmdirSync(lockPath);
  }
}

function readLedger(ledgerPath) {
  if (!fs.existsSync(ledgerPath)) return { published: {}, consumedNonces: [] };
  const ledger = JSON.parse(fs.readFileSync(ledgerPath, "utf8"));
  ledger.published = ledger.published || {};
  ledger.consumedNonces = ledger.consumedNonces || [];
  return ledger;
}

function writeLedger(ledgerPath, ledger, { durable = false } = {}) {
  // Write-then-rename so a crash mid-write cannot leave a truncated ledger,
  // which the preflight would correctly refuse to parse and which would then
  // block every publish.
  const temporary = `${ledgerPath}.tmp`;
  fs.writeFileSync(temporary, JSON.stringify(ledger, null, 2) + "\n");
  if (durable) {
    const fd = fs.openSync(temporary, "r");
    try { fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
  }
  fs.renameSync(temporary, ledgerPath);
  if (durable) {
    const fd = fs.openSync(path.dirname(ledgerPath), "r");
    try { fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
  }
}

/**
 * The configuration identity a reservation pins, derived from the snapshot whose
 * aggregate hash is the reservation's `sourceHash`.
 *
 * Both digests come from bytes that walk proved belong to the attested inputs.
 * Hashing `worker/wrangler.toml` again here would pin whatever the second read
 * found, which moves the window rather than closing it — the pin has to be a
 * projection of the identity already being reserved, not a fresh opinion.
 *
 * `stagedBytesHash` is the deterministic transformation the artifact path will
 * apply, computed now. That is what makes the pin checkable at consumption
 * without re-reading the working tree: the bytes the tool loads are compared
 * against a digest fixed at reservation.
 */
export function reservedConfigPinFrom(destination, deployableContent) {
  const spec = RELEASE_DESTINATIONS[destination];
  if (!spec?.configPath) return null;
  const sourceConfig = deployableContent?.sourceConfig ?? null;
  if (!sourceConfig || sourceConfig.path !== spec.configPath || typeof sourceConfig.bytes !== "string") {
    throw new Error(
      `NO_RESERVABLE_CONFIG: ${destination} publishes ${spec.configPath} as configuration and the`
      + " resolved content did not carry its bytes; re-resolve the deployable content before reserving",
    );
  }
  const contract = workerArtifactContract();
  if (contract.sourceConfigPath !== spec.configPath) {
    // Two constants naming the same file is one too many to trust silently.
    throw new Error(
      `CONFIG_PATH_DISAGREEMENT: the destination publishes ${spec.configPath} and the artifact`
      + ` contract reads ${contract.sourceConfigPath}`,
    );
  }
  return {
    pinVersion: RESERVED_CONFIG_PIN_VERSION,
    path: spec.configPath,
    name: contract.configName,
    entrypoint: contract.entrypoint,
    sourceBytesHash: sha256Bytes(Buffer.from(sourceConfig.bytes, "utf8")),
    // The staged form is a pure function of the source form and the contract, so
    // it can be pinned before anything is staged.
    stagedBytesHash: sha256Bytes(Buffer.from(stagedConfigFrom(sourceConfig.bytes, contract), "utf8")),
  };
}

export function reserveAttestation({
  root = ROOT,
  destination,
  facts,
  attestationDir = attestationDirectory(root),
  now = new Date().toISOString(),
  maxAttestationAgeMs = 24 * 60 * 60 * 1000,
  workerPermitSha256 = null,
  // Injected so a test can observe what the lock sees rather than what the
  // caller measured before waiting for it.
  currentFacts = () => gatherPreflightFacts({ root, destination, attestationDir }),
} = {}) {
  if (workerPermitSha256 !== null && (destination !== "worker" || !HASH_PATTERN.test(workerPermitSha256)
    || facts.attestation?.workerPermitSha256 !== workerPermitSha256)) {
    throw new Error("K1_WORKER_RESERVATION_SCOPE_INVALID");
  }
  const ledgerPath = path.join(attestationDir, "published.json");
  return withLedgerLock(attestationDir, () => {
    const ledger = readLedger(ledgerPath);
    const existing = ledger.published[destination] || null;
    // An unresolved attempt is not something to overwrite. Whatever it did or
    // did not publish is unknown until someone reconciles it, and replacing it
    // would erase the only record that the question is open.
    if (existing?.pending) {
      throw new Error(
        `destination ${destination} has an unreconciled attempt ${existing.pending.attemptId}`
        + ` reserved at ${existing.pending.reservedAt}; reconcile it before reserving again`,
      );
    }
    // The facts the caller evaluated were gathered before the lock existed.
    // Anything that could have changed while waiting is rechecked here against
    // current state, not trusted from before.
    const live = currentFacts();
    for (const [field, label] of [["head", "HEAD"], ["actualContentHash", "content hash"]]) {
      if (live[field] !== facts[field]) {
        throw new Error(
          `${label} changed while waiting for the publish ledger lock`
          + ` (${facts[field]} -> ${live[field]}); re-run the preflight`,
        );
      }
    }
    // Checked explicitly because the pin below is taken from the live snapshot.
    // A bundle can hash the same while its declared inputs do not.
    if (live.deployableContent?.sourceHash !== facts.deployableContent?.sourceHash) {
      throw new Error(
        "declared inputs changed while waiting for the publish ledger lock"
        + ` (${facts.deployableContent?.sourceHash} -> ${live.deployableContent?.sourceHash});`
        + " re-run the preflight",
      );
    }
    if ((live.worktreeDirtyPaths || []).length > 0) {
      throw new Error(
        `published paths are dirty at reservation time: ${live.worktreeDirtyPaths.join(", ")}`,
      );
    }
    // The nonce check happens inside the lock. Checking it during evaluation
    // and burning it later leaves a window where two publishes both pass.
    if (ledger.consumedNonces.some((entry) => entry.nonce === facts.attestation.nonce)) {
      throw new Error(`attestation nonce ${facts.attestation.nonce} was already consumed`);
    }
    // A UUID, because destination plus short SHA plus millisecond collides:
    // two publishes of the same commit inside one millisecond are exactly the
    // case the attempt id exists to tell apart.
    const attemptId = `${destination}-${crypto.randomUUID()}`;
    ledger.published[destination] = {
      // The prior confirmed publish is preserved untouched. Reserving is not
      // publishing, and overwriting `commit` here made the ledger claim a
      // destination state nobody observed.
      ...(existing || {}),
      pending: {
        attemptId,
        commit: facts.head,
        contentHash: facts.actualContentHash,
        // The inputs that content was built from, pinned here so a later step
        // can prove it is still staging the configuration that was reserved.
        sourceHash: facts.deployableContent?.sourceHash ?? null,
        // The aggregate above cannot be opened for one file, so the
        // configuration the publish tool will read is pinned separately — out of
        // the same walk, under this lock, from the snapshot that was just
        // revalidated.
        config: reservedConfigPinFrom(destination, live.deployableContent),
        attestedAt: facts.attestation.verifiedAt,
        reservedAt: now,
        state: "PENDING_RECONCILIATION",
        actor: facts.attestation.actor,
        nonce: facts.attestation.nonce,
        ...(workerPermitSha256 && { workerPermitSha256 }),
      },
    };
    // Replay protection lasts the attestation's validity window rather than a
    // fixed number of entries. Truncating at 200 silently un-burned a nonce
    // that was still replayable.
    const expiresAt = new Date(Date.parse(facts.attestation.verifiedAt) + maxAttestationAgeMs).toISOString();
    ledger.consumedNonces = [
      ...ledger.consumedNonces.filter((entry) => Date.parse(entry.expiresAt) > Date.parse(now)),
      { nonce: facts.attestation.nonce, consumedAt: now, expiresAt },
    ];
    writeLedger(ledgerPath, ledger);
    return { ledgerPath, attemptId };
  });
}

/**
 * The attempt a destination currently has reserved, or null.
 *
 * A narrow locked read, so a caller that must bind its own work to the active
 * reservation reads the ledger through the module that owns it rather than
 * parsing the file itself.
 */
export function activeReleaseAttempt({ root = ROOT, destination, attestationDir = attestationDirectory(root) } = {}) {
  const ledgerPath = path.join(attestationDir, "published.json");
  return withLedgerLock(attestationDir, () => {
    const pending = readLedger(ledgerPath).published[destination]?.pending || null;
    return pending ? { ...pending } : null;
  });
}

// Recovery uploads occupy the ordinary Worker reservation until the version
// has been read back with traffic still on its original predecessor.
export function settleC341WorkerRecoveryStage({ root = ROOT, permit, receipt = null, readOnly = false }) {
  const attestationDir = attestationDirectory(root);
  const ledgerPath = path.join(attestationDir, "published.json");
  const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/u;
  if (!uuid.test(permit.approvalId) || !HASH_PATTERN.test(permit.sha256)
    || !readOnly && (permit.c341?.mode !== "RECOVERY_READ_ONLY" || permit.operations?.join() !== "upload"
      || typeof receipt?.attemptId !== "string" || receipt.permitSha256 !== permit.sha256
      || !uuid.test(receipt.versionId) || !HASH_PATTERN.test(receipt.moduleSha256)
      || receipt.moduleSha256 !== permit.moduleSha256 || !HASH_PATTERN.test(receipt.bindingsSha256)
      || receipt.servingDeploymentId !== permit.predecessor?.deploymentId
      || receipt.servingVersionId !== permit.predecessor?.versionId || receipt.versionId === receipt.servingVersionId)) {
    throw new Error("K1_WORKER_C341_RECOVERY_SETTLEMENT_REFUSED");
  }
  return withLedgerLock(attestationDir, () => {
    const ledger = readLedger(ledgerPath);
    const existing = ledger.c341RecoveryStages?.[permit.approvalId];
    if (existing) {
      if (existing.receipt.permitSha256 !== permit.sha256
        || (receipt && Object.keys(receipt).some(key => existing.receipt[key] !== receipt[key]))) {
        throw new Error("K1_WORKER_C341_RECOVERY_SETTLEMENT_CONFLICT");
      }
      return structuredClone(existing.receipt);
    }
    if (readOnly) return null;
    const worker = ledger.published.worker;
    const pending = worker?.pending;
    if (!pending || pending.attemptId !== receipt.attemptId || pending.workerPermitSha256 !== permit.sha256
      || pending.commit !== permit.commit || pending.contentHash !== permit.bundleSha256 || pending.actor !== permit.actor
      || !ledger.consumedNonces.some(entry => entry.nonce === pending.nonce)) {
      throw new Error("K1_WORKER_C341_RECOVERY_RESERVATION_CHANGED");
    }
    ledger.c341RecoveryStages ??= {};
    ledger.c341RecoveryStages[permit.approvalId] = { pending, receipt };
    delete worker.pending;
    writeLedger(ledgerPath, ledger, { durable: true });
    return structuredClone(receipt);
  });
}

export function confirmPublish({
  root = ROOT,
  destination,
  attemptId,
  attestationDir = attestationDirectory(root),
  now = new Date().toISOString(),
  workerPermitSha256 = null,
  currentFacts = () => gatherPreflightFacts({ root, destination, attestationDir }),
} = {}) {
  // Not optional, and not defaulted. Confirming without one meant "confirm
  // whatever is pending", which is precisely how an earlier deployment marks a
  // later reservation published.
  if (typeof attemptId !== "string" || attemptId.trim() === "") {
    throw new Error(
      `confirming a publish for ${destination} requires the attempt id returned by the`
      + " reservation in this same invocation",
    );
  }
  const ledgerPath = path.join(attestationDir, "published.json");
  return withLedgerLock(attestationDir, () => {
    const ledger = readLedger(ledgerPath);
    const entry = ledger.published[destination];
    const pending = entry?.pending || null;
    if (!pending) throw new Error(`no reserved publish to confirm for ${destination}`);
    if (pending.attemptId !== attemptId) {
      throw new Error(
        `attempt ${attemptId} does not match the reserved attempt ${pending.attemptId}`,
      );
    }
    if ((pending.workerPermitSha256 ?? null) !== workerPermitSha256) {
      throw new Error("K1_WORKER_CONFIRM_REQUIRES_EXACT_PERMIT");
    }
    // Rechecked inside the lock against current state: a deploy that published
    // one commit must not be recorded against another.
    const live = currentFacts();
    if (live.head !== pending.commit) {
      throw new Error(
        `HEAD moved from the reserved ${pending.commit} to ${live.head} before confirmation;`
        + " the attempt stays unreconciled",
      );
    }
    if (live.actualContentHash !== pending.contentHash) {
      throw new Error(
        `published content changed since reservation (${pending.contentHash} ->`
        + ` ${live.actualContentHash}); the attempt stays unreconciled`,
      );
    }
    ledger.published[destination] = {
      attemptId: pending.attemptId,
      commit: pending.commit,
      contentHash: pending.contentHash,
      attestedAt: pending.attestedAt,
      reservedAt: pending.reservedAt,
      confirmedAt: now,
      state: "CONFIRMED",
      actor: pending.actor,
      ...(pending.workerPermitSha256 && { workerPermitSha256: pending.workerPermitSha256 }),
    };
    writeLedger(ledgerPath, ledger);
    return { ledgerPath, attemptId: pending.attemptId };
  });
}

/**
 * Abandon an unresolved attempt without claiming it published. Reconciliation
 * is a decision a person makes after looking at the live destination; this only
 * records it, and it keeps the prior confirmed publish exactly as it was.
 */
export function abandonAttempt({
  root = ROOT,
  destination,
  attemptId,
  attestationDir = attestationDirectory(root),
  now = new Date().toISOString(),
} = {}) {
  const ledgerPath = path.join(attestationDir, "published.json");
  return withLedgerLock(attestationDir, () => {
    const ledger = readLedger(ledgerPath);
    const entry = ledger.published[destination];
    const pending = entry?.pending || null;
    if (!pending) throw new Error(`no unreconciled attempt for ${destination}`);
    if (pending.attemptId !== attemptId) {
      throw new Error(`attempt ${attemptId} does not match the unreconciled ${pending.attemptId}`);
    }
    if (pending.workerPermitSha256) throw new Error("K1_WORKER_ABORT_REQUIRES_RECONCILIATION");
    const { pending: _dropped, ...confirmed } = entry;
    ledger.published[destination] = {
      ...confirmed,
      abandonedAttempts: [
        ...(entry.abandonedAttempts || []),
        { ...pending, state: "ABANDONED", abandonedAt: now },
      ],
    };
    writeLedger(ledgerPath, ledger);
    return { ledgerPath, attemptId };
  });
}

function renderResult(result, facts) {
  const lines = [
    `Release preflight for ${result.destination} at ${facts.head}`,
    `Provenance class: ${result.provenanceClass} — this gate is a guardrail, not authorization.`,
  ];
  for (const check of result.checks) {
    lines.push(`  ${check.ok ? "PASS" : "FAIL"}  ${check.check}${check.detail ? ` — ${check.detail}` : ""}`);
  }
  const bundled = RELEASE_DESTINATIONS[result.destination]?.bundle;
  if (bundled) {
    lines.push("");
    lines.push(`Release-acceptance limitation: ${BUNDLE_BINDING_LIMITATION}.`);
  }
  if (!result.ok) {
    lines.push("");
    lines.push(`Refusing to publish. Blockers: ${result.blockers.join(", ")}`);
    lines.push(`Attestation looked for at ${facts.attestationPath}`);
    lines.push("This gate has no override. Produce a real attestation instead of bypassing it.");
  }
  return lines.join("\n");
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const flags = args.filter((value) => value.startsWith("--"));
  const positional = args.filter((value) => !value.startsWith("--"));
  const modes = ["readiness", "check", "reserve", "confirm", "abandon"];
  const mode = modes.includes(positional[0]) ? positional[0] : "check";
  const destination = modes.includes(positional[0]) ? positional[1] : positional[0];
  const attemptFlag = flags.find((value) => value.startsWith("--attempt="));
  const attemptId = attemptFlag ? attemptFlag.slice("--attempt=".length) : process.env.RELEASE_ATTEMPT_ID;
  if (!Object.hasOwn(RELEASE_DESTINATIONS, destination || "")) {
    console.error(`Usage: release-preflight.mjs [${modes.join("|")}] <${Object.keys(RELEASE_DESTINATIONS).join("|")}> [--attempt=<id>]`);
    process.exit(2);
  }
  if (mode === "readiness") {
    if (destination !== "worker") {
      console.error("The receipt-bound preparation check is available only for worker.");
      process.exit(2);
    }
    const readiness = inspectWorker207Preparation(ROOT);
    console.log(JSON.stringify(readiness));
    process.exit(readiness.ok ? 0 : 1);
  }
  if (mode === "reserve" && destination === "worker") {
    console.error(WORKER_207_PUBLICATION_HOLD);
    process.exit(1);
  }
  // The attempt id is never read back from a shared file. It is returned by the
  // reservation on stdout and must be carried through the same shell invocation
  // that performs the deploy, so a confirmation can only ever apply to the
  // attempt its own invocation reserved.
  if (mode === "confirm" || mode === "abandon") {
    if (!attemptId) {
      console.error(
        `${mode} requires --attempt=<id> (or RELEASE_ATTEMPT_ID) from the reservation in this`
        + " same invocation. There is deliberately no way to look up the newest attempt.",
      );
      process.exit(2);
    }
    const settled = mode === "confirm"
      ? confirmPublish({ destination, attemptId })
      : abandonAttempt({ destination, attemptId });
    console.error(`Publish ${mode === "confirm" ? "confirmed" : "abandoned"} in ${settled.ledgerPath} for attempt ${settled.attemptId}`);
  } else {
    const facts = gatherPreflightFacts({ destination });
    const result = evaluateReleasePreflight(facts);
    // The report goes to stderr so `reserve` can emit the attempt id, and
    // nothing else, on stdout for the caller to capture.
    console.error(renderResult(result, facts));
    if (!result.ok) process.exit(1);
    if (mode === "reserve") {
      const reservation = reserveAttestation({ destination, facts });
      console.error(`Attestation reserved in ${reservation.ledgerPath}. PENDING_RECONCILIATION until confirm.`);
      process.stdout.write(`${reservation.attemptId}\n`);
    }
  }
}
