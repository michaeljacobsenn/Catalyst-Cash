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
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { sha256Bytes, sha256Canonical } from "./catalog-maintenance-adapter-contracts.mjs";
import { VERIFY_LANES, VERIFY_LANE_IDS } from "./verify-lanes.mjs";

export const RELEASE_ATTESTATION_SCHEMA_VERSION = 2;
export const RELEASE_ATTESTATION_TYPE = "catalyst-release-attestation";
export const PROVENANCE_CLASS = "LOCAL_SELF_ATTESTED";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

// The exact lane set and lane definitions an attestation must claim. Both are
// recomputed, so an attestation naming a lane that does not exist, or omitting
// one that does, is rejected rather than believed.
export function laneDefinitionHash() {
  return sha256Canonical(VERIFY_LANES);
}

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
    buildInputsNote: "Wrangler builds from source plus installed dependencies. The dependency"
      + " manifests are hashed, but the resolved node_modules tree is not, so this binds the"
      + " declared build inputs rather than the final bundle bytes.",
  }),
  site: Object.freeze({
    id: "site",
    command: "npx wrangler pages deploy site",
    credential: "local Wrangler Cloudflare credentials",
    publishedPaths: Object.freeze(["site"]),
    authorizedActors: Object.freeze(["release-writer", "repository-owner"]),
    buildInputsNote: "Pages publishes the site directory as-is, so the hashed paths are the"
      + " published bytes.",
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
  publishedLedger = {},
  consumedNonces = [],
  ledgerReadable = true,
  now = new Date().toISOString(),
  maxAttestationAgeMs = 24 * 60 * 60 * 1000,
  expectedLaneDefinitionHash = laneDefinitionHash(),
  expectedLaneIds = VERIFY_LANE_IDS,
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
  const requiredLaneIds = [...expectedLaneIds].sort();
  const laneSetMatches = JSON.stringify(attestedLaneIds) === JSON.stringify(requiredLaneIds);
  const laneDefinitionMatches = attestation.laneDefinitionHash === expectedLaneDefinitionHash;
  checks.push(laneSetMatches && laneDefinitionMatches
    ? pass("ATTESTED_LANES_ARE_THE_REAL_LANES", requiredLaneIds.join(", "))
    : fail("ATTESTED_LANES_ARE_THE_REAL_LANES",
      !laneSetMatches
        ? `attestation claims lanes [${attestedLaneIds.join(", ")}] but the required lanes are`
          + ` [${requiredLaneIds.join(", ")}]`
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

  const attestationPath = path.join(attestationDir, `${destination}-${head}.json`);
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
  for (const [key, entry] of Object.entries(ledger.published || {})) {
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
    actualContentHash: computeDestinationContentHash(root, destination),
    attestation,
    attestationPath,
    publishedLedger,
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
// Two concurrent publishes must not interleave a read-modify-write on the
// ledger. An exclusive lock directory is the portable primitive here: mkdir is
// atomic on every filesystem this runs on, where a lock file written with
// wx is not reliably so across network mounts.
function withLedgerLock(attestationDir, task, { attempts = 50, waitMs = 100 } = {}) {
  const lockPath = path.join(attestationDir, "published.lock");
  fs.mkdirSync(attestationDir, { recursive: true });
  let held = false;
  for (let attempt = 0; attempt < attempts && !held; attempt += 1) {
    try {
      fs.mkdirSync(lockPath);
      held = true;
    } catch {
      // A lock older than five minutes belonged to a process that died mid
      // publish. Reclaiming it is safer than blocking every future publish.
      try {
        const age = Date.now() - fs.statSync(lockPath).mtimeMs;
        if (age > 5 * 60 * 1000) fs.rmSync(lockPath, { recursive: true, force: true });
      } catch {
        // The lock vanished under us; the next attempt takes it.
      }
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, waitMs);
    }
  }
  if (!held) throw new Error("could not acquire the publish ledger lock");
  try {
    return task();
  } finally {
    fs.rmSync(lockPath, { recursive: true, force: true });
  }
}

function readLedger(ledgerPath) {
  if (!fs.existsSync(ledgerPath)) return { published: {}, consumedNonces: [] };
  const ledger = JSON.parse(fs.readFileSync(ledgerPath, "utf8"));
  ledger.published = ledger.published || {};
  ledger.consumedNonces = ledger.consumedNonces || [];
  return ledger;
}

function writeLedger(ledgerPath, ledger) {
  // Write-then-rename so a crash mid-write cannot leave a truncated ledger,
  // which the preflight would correctly refuse to parse and which would then
  // block every publish.
  const temporary = `${ledgerPath}.tmp`;
  fs.writeFileSync(temporary, JSON.stringify(ledger, null, 2) + "\n");
  fs.renameSync(temporary, ledgerPath);
}

export function reserveAttestation({
  root = ROOT,
  destination,
  facts,
  attestationDir = attestationDirectory(root),
  now = new Date().toISOString(),
  maxAttestationAgeMs = 24 * 60 * 60 * 1000,
} = {}) {
  const ledgerPath = path.join(attestationDir, "published.json");
  return withLedgerLock(attestationDir, () => {
    const ledger = readLedger(ledgerPath);
    // The nonce check happens inside the lock. Checking it during evaluation
    // and burning it later leaves a window where two publishes both pass.
    if (ledger.consumedNonces.some((entry) => entry.nonce === facts.attestation.nonce)) {
      throw new Error(`attestation nonce ${facts.attestation.nonce} was already consumed`);
    }
    // An attempt id, so confirmation targets this exact attempt rather than
    // whatever happens to be the newest reservation for the destination.
    const attemptId = `${destination}-${facts.head.slice(0, 12)}-${Date.now().toString(36)}`;
    ledger.published[destination] = {
      attemptId,
      commit: facts.head,
      contentHash: facts.actualContentHash,
      attestedAt: facts.attestation.verifiedAt,
      reservedAt: now,
      confirmedAt: null,
      state: "PENDING_RECONCILIATION",
      actor: facts.attestation.actor,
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

export function confirmPublish({
  root = ROOT,
  destination,
  attemptId = null,
  attestationDir = attestationDirectory(root),
  now = new Date().toISOString(),
} = {}) {
  const ledgerPath = path.join(attestationDir, "published.json");
  return withLedgerLock(attestationDir, () => {
    const ledger = readLedger(ledgerPath);
    const entry = ledger.published[destination];
    if (!entry) throw new Error(`no reserved publish to confirm for ${destination}`);
    // Confirming by destination alone would let a later attempt's reservation
    // be marked confirmed by an earlier attempt's success.
    if (attemptId && entry.attemptId !== attemptId) {
      throw new Error(
        `attempt ${attemptId} does not match the reserved attempt ${entry.attemptId}`,
      );
    }
    entry.confirmedAt = now;
    entry.state = "CONFIRMED";
    writeLedger(ledgerPath, ledger);
    return { ledgerPath, attemptId: entry.attemptId };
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
  if (!result.ok) {
    lines.push("");
    lines.push(`Refusing to publish. Blockers: ${result.blockers.join(", ")}`);
    lines.push(`Attestation looked for at ${facts.attestationPath}`);
    lines.push("This gate has no override. Produce a real attestation instead of bypassing it.");
  }
  return lines.join("\n");
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const mode = ["check", "reserve", "confirm"].includes(process.argv[2]) ? process.argv[2] : "check";
  const destination = ["check", "reserve", "confirm"].includes(process.argv[2])
    ? process.argv[3]
    : process.argv[2];
  if (!Object.hasOwn(RELEASE_DESTINATIONS, destination || "")) {
    console.error(`Usage: release-preflight.mjs [check|reserve|confirm] <${Object.keys(RELEASE_DESTINATIONS).join("|")}>`);
    process.exit(2);
  }
  if (mode === "confirm") {
    let attemptId = null;
    try {
      attemptId = fs.readFileSync(
        path.join(attestationDirectory(ROOT), `${destination}.attempt`), "utf8",
      ).trim();
    } catch {
      throw new Error(`no recorded attempt id for ${destination}; reserve before confirming`);
    }
    const confirmed = confirmPublish({ destination, attemptId });
    console.log(`Publish confirmed in ${confirmed.ledgerPath} for attempt ${confirmed.attemptId}`);
  } else {
    const facts = gatherPreflightFacts({ destination });
    const result = evaluateReleasePreflight(facts);
    console.log(renderResult(result, facts));
    if (!result.ok) process.exit(1);
    if (mode === "reserve") {
      const reservation = reserveAttestation({ destination, facts });
      console.log(`Attestation reserved in ${reservation.ledgerPath}.`);
      console.log(`Attempt ${reservation.attemptId}. State is PENDING_RECONCILIATION until confirm.`);
      fs.writeFileSync(
        path.join(attestationDirectory(ROOT), `${destination}.attempt`),
        `${reservation.attemptId}\n`,
      );
    }
  }
}
