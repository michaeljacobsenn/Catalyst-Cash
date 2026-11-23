#!/usr/bin/env node
// Produces the attestation the release preflight consumes.
//
// It runs the real lanes the destination requires — the same lane definitions
// CI runs (`verify:code` plus `verify:catalog-release` for the site, or the
// structural `verify:worker-release` for the Worker) — captures each lane's
// full transcript to disk, and writes nothing unless every lane exits zero. The attestation records each lane's
// command, exit code and a hash of its transcript, so the preflight can check
// that the transcripts still exist and still hash to what was recorded.
//
// That is deliberately short of proof. Recomputable facts (commit, release root,
// content hash, lane set, lane definitions) are checked against reality by the
// preflight, so an attestation that disagrees with the repository is rejected.
// But nothing here is signed, so a determined local forger can still fabricate
// consistent transcripts. The artifact says so in its own `provenanceClass`
// field, and closing that gap needs external credential enforcement.
//
// There is no flag to skip the lanes. An attestation that did not come from a
// passing verification would be worse than none, because the preflight would
// then be enforcing a lie.

import { execFileSync, spawnSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import {
  PROVENANCE_CLASS,
  RELEASE_ATTESTATION_SCHEMA_VERSION,
  RELEASE_ATTESTATION_TYPE,
  RELEASE_DESTINATIONS,
  attestationDirectory,
  evaluateReleasePreflight,
  gatherPreflightFacts,
  laneDefinitionHash,
  parsePorcelainZ,
  validateAttestationShape,
} from "./release-preflight.mjs";
import { resolveDeployableContent } from "./release-bundle.mjs";
import { verifyLane } from "./verify-lanes.mjs";
import { sha256Bytes } from "./catalog-maintenance-adapter-contracts.mjs";
import { WORKER_207_PUBLICATION_HOLD } from "./worker-release-baseline-207.mjs";
import { assertK1PermitCurrent, assertK1WorkerArtifact, exactKeys, readK1PrivateReleaseFile,
  readK1WorkerPermit } from "./worker-k1-release-permit.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const WORKER_LANE_PROOF_TYPE = "k1-worker-release-lane-proof-only";

export function bindPreparedWorkerAttestation({ preparedBytes, permit, facts, now = Date.now() }) {
  assertK1PermitCurrent(permit, now);
  assertK1WorkerArtifact(permit, facts);
  const proof = JSON.parse(preparedBytes);
  if (!exactKeys(proof, ["type", "attestation"]) || proof.type !== WORKER_LANE_PROOF_TYPE
    || proof.attestation?.actor !== permit.actor || Object.hasOwn(proof.attestation, "workerPermitSha256")
    || Date.parse(proof.attestation.verifiedAt) > Date.parse(permit.effectiveAt)
    || !evaluateReleasePreflight({ ...facts, now: new Date(now).toISOString(), attestation: proof.attestation }).ok) {
    throw new Error("K1_WORKER_PREPARED_LANE_PROOF_REFUSED");
  }
  const prepared = proof.attestation;
  // The verification time and exact transcript hashes belong to the original
  // checks. A new release permit binds a new nonce without refreshing them.
  return { ...buildAttestation({
    destination: "worker", commit: prepared.commit, releaseRootCommit: prepared.releaseRootCommit,
    contentHash: prepared.contentHash, actor: prepared.actor, laneResults: prepared.laneResults,
    laneDefinition: prepared.laneDefinitionHash, verifiedAt: prepared.verifiedAt,
  }), workerPermitSha256: permit.sha256, preparedLaneProofSha256: sha256Bytes(preparedBytes) };
}

function writeBoundWorkerAttestation(directory, attestation) {
  const file = path.join(directory, `worker-${attestation.commit}-${attestation.workerPermitSha256}.json`);
  fs.writeFileSync(file, JSON.stringify(attestation, null, 2) + "\n", { mode: 0o600, flag: "wx" });
  console.log(`Wrote permit-bound Worker attestation ${file}`);
}

export function buildAttestation({
  destination,
  commit,
  releaseRootCommit,
  contentHash,
  actor,
  laneResults,
  verifiedAt = new Date().toISOString(),
  nonce = crypto.randomBytes(16).toString("hex"),
  laneDefinition = laneDefinitionHash(),
}) {
  const attestation = {
    schemaVersion: RELEASE_ATTESTATION_SCHEMA_VERSION,
    type: RELEASE_ATTESTATION_TYPE,
    provenanceClass: PROVENANCE_CLASS,
    destination,
    commit,
    releaseRootCommit,
    contentHash,
    laneDefinitionHash: laneDefinition,
    actor,
    laneResults,
    verifiedAt,
    nonce,
  };
  const errors = validateAttestationShape(attestation);
  if (errors.length > 0) {
    throw new Error(`refusing to write a malformed attestation: ${errors.join(", ")}`);
  }
  return attestation;
}

// The attestation binds what will be deployed. For a bundled destination that
// is the bundle's hash, and an unresolvable bundle stops the attestation rather
// than quietly reverting to hashing the declared inputs.
function deployableContentHash(destination) {
  const deployable = resolveDeployableContent(ROOT, destination);
  if (deployable.reason) {
    throw new Error(`cannot attest ${destination}: ${deployable.reason}`);
  }
  return deployable.hash;
}

function git(args) {
  return execFileSync("git", args, { cwd: ROOT, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
}

function runLane(lane, directory) {
  const started = new Date().toISOString();
  const result = spawnSync("node", [path.join(ROOT, "scripts", "run-verify-lane.mjs"), lane], {
    cwd: ROOT,
    encoding: "utf8",
    maxBuffer: 256 * 1024 * 1024,
  });
  const transcript = [
    `lane: ${lane}`,
    `started: ${started}`,
    `finished: ${new Date().toISOString()}`,
    `exitCode: ${result.status}`,
    "--- stdout ---",
    result.stdout || "",
    "--- stderr ---",
    result.stderr || "",
  ].join("\n");
  const transcriptPath = `transcripts/${lane}-${Date.now()}.log`;
  const absolute = path.join(directory, transcriptPath);
  fs.mkdirSync(path.dirname(absolute), { recursive: true });
  fs.writeFileSync(absolute, transcript);
  // Echo the lane output so a human running this sees what CI would see.
  process.stdout.write(result.stdout || "");
  process.stderr.write(result.stderr || "");
  return {
    lane,
    command: `node scripts/run-verify-lane.mjs ${lane}`,
    exitCode: result.status ?? 1,
    transcriptHash: sha256Bytes(Buffer.from(transcript)),
    transcriptPath,
  };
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

  const permitArg = process.argv.find(value => value.startsWith("--worker-permit="));
  const prepareWorker = process.argv.slice(3).includes("--prepare-worker-proof");
  const preparedProofArg = process.argv.find(value => value.startsWith("--prepared-worker-proof="));
  if ((prepareWorker && (permitArg || preparedProofArg)) || (preparedProofArg && !permitArg)
    || ((prepareWorker || preparedProofArg || permitArg) && destination !== "worker")) {
    console.error("K1_WORKER_RELEASE_ARGUMENTS_REFUSED");
    process.exit(2);
  }
  let workerPermit = null;
  if (destination === "worker" && !prepareWorker) {
    if (!permitArg) {
      console.error(WORKER_207_PUBLICATION_HOLD);
      process.exit(1);
    }
    try {
      workerPermit = readK1WorkerPermit(permitArg.slice("--worker-permit=".length));
      assertK1PermitCurrent(workerPermit);
    } catch (error) {
      console.error(error.message === WORKER_207_PUBLICATION_HOLD ? error.message : "K1_WORKER_PERMIT_REFUSED");
      process.exit(1);
    }
  }

  const dirty = parsePorcelainZ(git(["status", "--porcelain", "-z"]));
  if (dirty.length > 0) {
    console.error("Refusing to attest a dirty worktree. Commit or revert first:\n"
      + dirty.map((entry) => `  ${entry.status} ${entry.path}`).join("\n"));
    process.exit(1);
  }
  const commit = git(["rev-parse", "HEAD"]).trim();
  let releaseRootCommit;
  try {
    releaseRootCommit = git(["rev-parse", "--verify", "origin/main^{commit}"]).trim();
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

  if (prepareWorker && commit !== releaseRootCommit) {
    console.error("K1_WORKER_PREPARED_LANE_PROOF_REQUIRES_PROTECTED_HEAD");
    process.exit(1);
  }
  const confirmWorkerPermit = () => {
    if (!workerPermit) return;
    const release = git(["rev-parse", "--verify", "origin/main^{commit}"]).trim();
    assertK1PermitCurrent(workerPermit);
    assertK1WorkerArtifact(workerPermit, { head: commit, releaseRootCommit: release,
      deployableContent: resolveDeployableContent(ROOT, "worker") }, actor);
  };
  confirmWorkerPermit();
  const directory = attestationDirectory(ROOT);
  fs.mkdirSync(directory, { recursive: true });
  if (preparedProofArg) {
    const file = preparedProofArg.slice("--prepared-worker-proof=".length);
    const proof = bindPreparedWorkerAttestation({ preparedBytes: readK1PrivateReleaseFile(file, 64 * 1024),
      permit: workerPermit, facts: gatherPreflightFacts({ root: ROOT, destination: "worker" }) });
    confirmWorkerPermit();
    writeBoundWorkerAttestation(directory, proof);
    return;
  }
  if (workerPermit?.nativeHandoff) {
    console.error("K1_WORKER_NATIVE_HANDOFF_REQUIRES_PREPARED_LANE_PROOF");
    process.exit(1);
  }
  const laneResults = [];
  // The destination names its lanes; each must be a real lane definition.
  for (const lane of RELEASE_DESTINATIONS[destination].requiredLanes.map((id) => verifyLane(id).id)) {
    console.log(`\n=== ${lane} ===`);
    const outcome = runLane(lane, directory);
    if (outcome.exitCode !== 0) {
      console.error(`\nLane ${lane} exited ${outcome.exitCode}. No attestation written.`);
      process.exit(1);
    }
    laneResults.push(outcome);
  }

  // Re-read the tree after verification. A change made while the lanes were
  // running would otherwise be attested as if it had been verified.
  const dirtyAfter = parsePorcelainZ(git(["status", "--porcelain", "-z"]));
  const commitAfter = git(["rev-parse", "HEAD"]).trim();
  if (dirtyAfter.length > 0 || commitAfter !== commit) {
    console.error("The worktree changed while the lanes were running. No attestation written.");
    process.exit(1);
  }

  confirmWorkerPermit();
  const attestation = buildAttestation({
    destination,
    commit,
    releaseRootCommit,
    contentHash: deployableContentHash(destination),
    actor,
    laneResults,
  });
  if (prepareWorker) {
    const releaseAfter = git(["rev-parse", "--verify", "origin/main^{commit}"]).trim();
    const deployable = resolveDeployableContent(ROOT, "worker");
    if (commit !== releaseAfter || deployable.commit !== commit || deployable.hash !== attestation.contentHash) {
      throw new Error("K1_WORKER_PREPARED_LANE_PROOF_SOURCE_DRIFT");
    }
    const file = path.join(directory, `worker-proof-${commit}-${attestation.nonce}.json`);
    fs.writeFileSync(file, JSON.stringify({ type: WORKER_LANE_PROOF_TYPE, attestation }, null, 2) + "\n",
      { mode: 0o600, flag: "wx" });
    console.log(`Wrote non-authorizing Worker lane proof ${file}`);
    return;
  }
  if (workerPermit) {
    writeBoundWorkerAttestation(directory, { ...attestation, workerPermitSha256: workerPermit.sha256 });
    return;
  }
  const filePath = path.join(directory, `${destination}-${commit}.json`);
  fs.writeFileSync(filePath, JSON.stringify(attestation, null, 2) + "\n");
  console.log(`\nWrote ${filePath}`);
  console.log(`Content hash ${attestation.contentHash}`);
  console.log(`Provenance class ${attestation.provenanceClass}: locally self-attested, not signed.`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
