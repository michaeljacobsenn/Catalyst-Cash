// Stage the attested Worker bundle for an attempt, and make the publish path
// consume exactly those bytes.
//
// `wrangler deploy` bundles from source. So the old path built a bundle,
// attested it, and then handed Wrangler the source again — two reproducible
// builds, which is evidence about a compiler and not about an upload. Anything
// that changed between the attestation and the deploy, or any way the second
// build differed from the first, was outside the binding.
//
// The installed Wrangler supports `--no-bundle`, which uploads the module it is
// given instead of building one. That turns the artifact into the thing being
// published, so the question becomes checkable: are the bytes handed to the
// tool the bytes that were attested?
//
// Three parts to that.
//
//   Staged, not rebuilt. The attempt's artifact is copied from the bundle the
//   attestation already verified. Nothing re-enters worker/src after that.
//
//   Frozen to one attempt. Staging lives under the attempt id and refuses to
//   overwrite an existing one, so a second local build cannot replace the
//   artifact a publish is about to consume.
//
//   Verified at the consumption boundary. Immediately before the tool is
//   invoked, the whole staged set is rehashed against the manifest — every
//   file, no extras, no omissions — and the staged configuration is re-derived
//   from the attested one and compared byte for byte. Checking the command line
//   would only say what we asked for, not what is there.
//
// The configuration binding is by derivation rather than by parsing: the staged
// config is the attested `worker/wrangler.toml` with its single `main` line
// pointed at the staged entrypoint, and verification reproduces that
// transformation and compares bytes. No TOML is interpreted, so no
// interpretation can drift from Wrangler's.
//
// Reproducing that transformation is not on its own a binding, though, because
// both of its ends were editable here. The manifest said which source bytes were
// attested and the working tree supplied them, so rewriting `worker/wrangler.toml`
// after staging, restaging its derivation, and correcting the manifest's own
// config hashes produced a set that agreed with itself perfectly: a staged
// configuration naming a different Worker and a different compatibility date
// verified clean, because nothing outside the staging directory had an opinion
// about which configuration belonged to this attempt. The content hash could not
// object either — it excludes the generated configuration by construction.
//
// So the configuration is pinned where the attempt is pinned. The reservation
// records the source configuration's digest and the digest of the staged form it
// derives, both taken from the same walk whose aggregate hash it reserves, and
// consumption compares the bytes the tool will load against the ledger rather
// than against the manifest. An attempt reserved before that pin existed is
// refused rather than granted the guarantee by default.
//
// What this still does not establish: that the bytes leaving the machine over
// the network are these bytes. That needs a real invocation against Cloudflare,
// which is not authorized here. What is established offline is that the tool
// consumes the attested artifact and emits it unchanged.

import { spawnSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { sha256Canonical } from "./catalog-maintenance-adapter-contracts.mjs";
import {
  allowedArtifactFiles,
  classifyBuildOutput,
  configuredEntrypoint,
  describeConfig,
  stagedConfigFrom,
  workerArtifactContract,
} from "./release-artifact-contract.mjs";
import { resolveDeployableContent } from "./release-bundle.mjs";
import { computeDestinationContentHash } from "./release-destinations.mjs";
import { RESERVED_CONFIG_PIN_VERSION, activeReleaseAttempt } from "./release-preflight.mjs";
import { validateWorker207ReleaseBinding } from "./worker-release-binding.mjs";

export { classifyBuildOutput, describeConfig, stagedConfigFrom, workerArtifactContract };

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const CONTRACT = workerArtifactContract();
const ENTRYPOINT = CONTRACT.entrypoint;
const CONFIG_NAME = CONTRACT.configName;
const SOURCE_CONFIG = CONTRACT.sourceConfigPath;
const STAGING_STATE = { CLAIMING: "CLAIMING", COMPLETE: "COMPLETE" };

export const STAGED_ARTIFACT_SCHEMA_VERSION = 4;
export const ARTIFACT_TRANSPORT_LIMITATION =
  "offline consumption binding only: the tool is proven to consume and emit the attested"
  + " bytes, which is not proof of what a real upload transmits";

const sha256 = (bytes) => crypto.createHash("sha256").update(bytes).digest("hex");

export function stagingDirFor(root, attemptId) {
  if (typeof attemptId !== "string" || !/^[A-Za-z0-9._-]{8,80}$/.test(attemptId)) {
    throw new Error(`INVALID_ATTEMPT_ID: ${JSON.stringify(attemptId)}`);
  }
  return path.join(root, ".release-bundle", "attempts", attemptId);
}

function fileEntries(directory) {
  const entries = [];
  const walk = (relative) => {
    const absolute = path.join(directory, relative);
    const stat = fs.statSync(absolute);
    if (stat.isDirectory()) {
      for (const name of fs.readdirSync(absolute).sort()) walk(path.join(relative, name));
      return;
    }
    entries.push([relative, sha256(fs.readFileSync(absolute))]);
  };
  if (!fs.existsSync(directory)) return entries;
  for (const name of fs.readdirSync(directory).sort()) walk(name);
  return entries;
}

function wranglerVersion(root) {
  const result = spawnSync(path.join(root, "node_modules", ".bin", "wrangler"), ["--version"], {
    cwd: root, encoding: "utf8", env: { ...process.env, WRANGLER_SEND_METRICS: "false", CI: "1" },
  });
  return String(result.stdout || "").trim().split("\n").pop()?.trim() || null;
}

function statePath(stagingDir) {
  return path.join(stagingDir, "staging-state.json");
}

function readStagingState(stagingDir) {
  try {
    return JSON.parse(fs.readFileSync(statePath(stagingDir), "utf8"));
  } catch {
    return null;
  }
}

function writeJsonAtomically(target, value) {
  const temporary = `${target}.${process.pid}.tmp`;
  fs.writeFileSync(temporary, `${JSON.stringify(value, null, 2)}\n`);
  fs.renameSync(temporary, target);
}

/**
 * Hash a copied build output the way the attestation hashed the original.
 *
 * Same exclusion rules, same flat names, so the result is directly comparable
 * with the attested content hash rather than being a second opinion about it.
 */
function copiedBundleHash(stagingDir, excludeSuffixes) {
  const entries = [];
  for (const directory of ["artifact", "excluded"]) {
    const absolute = path.join(stagingDir, directory);
    if (!fs.existsSync(absolute)) continue;
    for (const name of fs.readdirSync(absolute).sort()) {
      // The staged configuration is written here, not produced by the build.
      if (directory === "artifact" && name === CONFIG_NAME) continue;
      if (excludeSuffixes.some((suffix) => name.endsWith(suffix))) continue;
      entries.push([name, sha256(fs.readFileSync(path.join(absolute, name)))]);
    }
  }
  return entries.length === 0 ? null : sha256Canonical(entries.sort());
}

/**
 * Claim this attempt's staging directory, exclusively.
 *
 * `mkdir` without `recursive` is the claim: it either creates the directory or
 * fails because someone else already did. Checking for absence and then
 * creating recursively is not a claim at all — two callers both see absence,
 * both create, and both believe they own it.
 */
function claimStaging(root, attemptId, owner, now) {
  const stagingDir = stagingDirFor(root, attemptId);
  fs.mkdirSync(path.dirname(stagingDir), { recursive: true });
  try {
    fs.mkdirSync(stagingDir);
  } catch (error) {
    if (error.code !== "EEXIST") throw error;
    const held = readStagingState(stagingDir);
    throw new Error(`ATTEMPT_STAGING_EXISTS: ${path.relative(root, stagingDir)} is held by`
      + ` ${held?.owner ?? "an unrecorded owner"} in state ${held?.state ?? "UNKNOWN"};`
      + " reconcile or abandon that attempt before staging another", { cause: error });
  }
  // Written before anything is copied, so an interrupted staging leaves a state
  // that says so rather than a directory that merely looks unfinished.
  writeJsonAtomically(statePath(stagingDir), { state: STAGING_STATE.CLAIMING, attemptId, owner, claimedAt: now });
  return stagingDir;
}

/**
 * The configuration pin a reservation carries, or the reason it cannot be used.
 *
 * Missing is a refusal, not a pass. An attempt reserved before the pin existed
 * has never had its configuration bound to anything, and reading the absent
 * field as consent would hand exactly those attempts the guarantee they lack.
 * The way forward for one of them is to reconcile it and reserve again, which
 * is what the message says.
 */
export function reservedConfigPin(attempt) {
  const pin = attempt?.config ?? null;
  if (!pin) {
    return { pin: null, problem: `attempt ${attempt?.attemptId} was reserved without a configuration`
      + ` pin; reconcile that attempt and reserve again so its ${SOURCE_CONFIG} is bound` };
  }
  if (pin.pinVersion !== RESERVED_CONFIG_PIN_VERSION) {
    return { pin: null, problem: `the reserved configuration pin is version ${pin.pinVersion},`
      + ` not ${RESERVED_CONFIG_PIN_VERSION}; reconcile that attempt and reserve again` };
  }
  if (pin.path !== SOURCE_CONFIG || pin.name !== CONFIG_NAME || pin.entrypoint !== ENTRYPOINT) {
    return { pin: null, problem: `the reserved configuration pin describes ${pin.path} as ${pin.name}`
      + ` entering at ${pin.entrypoint}, and this build reads ${SOURCE_CONFIG} as ${CONFIG_NAME}`
      + ` entering at ${ENTRYPOINT}` };
  }
  for (const field of ["sourceBytesHash", "stagedBytesHash"]) {
    if (typeof pin[field] !== "string" || !/^[0-9a-f]{64}$/.test(pin[field])) {
      return { pin: null, problem: `the reserved configuration pin has no usable ${field}` };
    }
  }
  return { pin, problem: null };
}

/**
 * Copy the attested bundle into this attempt's staging directory.
 *
 * Bound at both ends. The build being copied is re-resolved against its own
 * attestation, and that attestation is required to be the one the active
 * release attempt reserved — a manifest agreeing with its own files proves only
 * that somebody wrote both. The copy is then rehashed against the same pinned
 * identity, so a shared build replaced mid-copy is caught rather than staged.
 */
export function stageWorkerArtifact({
  root = ROOT,
  attemptId,
  now = new Date().toISOString(),
  owner = `${process.pid}@${crypto.randomUUID()}`,
  beforeClaim = null,
} = {}) {
  // Recomputes the built bundle and refuses a manifest that no longer describes
  // it, rather than reading the manifest's claims.
  const content = resolveDeployableContent(root, "worker");
  if (content.reason !== null || content.kind !== "BUNDLE" || !content.hash) {
    throw new Error(`NO_ATTESTED_BUNDLE: ${content.reason || "the worker bundle is not verifiable"}`);
  }
  const attempt = activeReleaseAttempt({ root, destination: "worker" });
  if (!attempt) throw new Error(`NO_ACTIVE_ATTEMPT: nothing is reserved for worker; reserve before staging`);
  if (attempt.attemptId !== attemptId) {
    throw new Error(`ATTEMPT_MISMATCH: worker has ${attempt.attemptId} reserved, not ${attemptId}`);
  }
  if (attempt.state !== "PENDING_RECONCILIATION") {
    throw new Error(`ATTEMPT_NOT_PENDING: attempt ${attemptId} is ${attempt.state}`);
  }
  // Read once, here, and used for the rest of staging. Re-reading the working
  // tree after the claim let a configuration change land between the check and
  // the copy: resolved against the approved config, staged with a different one.
  const sourceConfig = fs.readFileSync(path.join(root, SOURCE_CONFIG), "utf8");
  const stagedConfig = stagedConfigFrom(sourceConfig, CONTRACT);
  const releaseBinding = validateWorker207ReleaseBinding({
    root,
    sourceSha256: content.sourceHash, bundleSha256: content.hash,
    configToml: stagedConfig,
    argv: workerPublishArgv({ mode: "publish" }),
  });
  if (!releaseBinding.ok) {
    throw new Error(`RELEASE_BINDING_INVALID: ${releaseBinding.problems.join(", ")}`);
  }
  if (attempt.sourceHash != null && attempt.sourceHash !== content.sourceHash) {
    throw new Error(`RESERVED_SOURCE_MISMATCH: attempt ${attemptId} reserved inputs`
      + ` ${attempt.sourceHash}, the working tree resolves ${content.sourceHash}`);
  }
  // The aggregate above covers the configuration but cannot be opened for it, so
  // the configuration is checked against its own pin. Both ends: the bytes that
  // were read, and the bytes that are about to be written into the artifact.
  const { pin: configPin, problem: configPinProblem } = reservedConfigPin(attempt);
  if (!configPin) throw new Error(`UNBOUND_RESERVED_CONFIG: ${configPinProblem}`);
  if (sha256(sourceConfig) !== configPin.sourceBytesHash) {
    throw new Error(`RESERVED_CONFIG_MISMATCH: attempt ${attemptId} reserved ${SOURCE_CONFIG}`
      + ` ${configPin.sourceBytesHash}, staging read ${sha256(sourceConfig)}`);
  }
  if (sha256(stagedConfig) !== configPin.stagedBytesHash) {
    throw new Error(`RESERVED_CONFIG_MISMATCH: the configuration derived for ${attemptId} hashes`
      + ` ${sha256(stagedConfig)}, and the reservation pins ${configPin.stagedBytesHash}`);
  }
  if (attempt.contentHash !== content.hash) {
    // The bytes moved between the reservation and here.
    throw new Error(`ATTESTED_CONTENT_CHANGED: attempt ${attemptId} reserved ${attempt.contentHash},`
      + ` the built bundle is now ${content.hash}`);
  }

  const built = path.join(root, ".release-bundle/worker");
  const outputs = fs.readdirSync(built).sort();
  const unsupported = outputs.filter((name) => classifyBuildOutput(name, CONTRACT) === "UNSUPPORTED");
  if (unsupported.length > 0) {
    throw new Error(`UNSUPPORTED_BUILD_OUTPUT: ${unsupported.join(", ")};`
      + " extend the module contract deliberately rather than shipping an unclassified set");
  }
  const missing = CONTRACT.requiredModules.filter((name) => !outputs.includes(name));
  if (missing.length > 0) throw new Error(`MISSING_REQUIRED_MODULE: ${missing.join(", ")}`);

  if (beforeClaim) beforeClaim({ attemptId, owner });
  const stagingDir = claimStaging(root, attemptId, owner, now);
  const artifactDir = path.join(stagingDir, "artifact");
  const excludedDir = path.join(stagingDir, "excluded");
  fs.mkdirSync(artifactDir);
  fs.mkdirSync(excludedDir);
  for (const name of outputs) {
    const uploaded = classifyBuildOutput(name, CONTRACT) === "UPLOAD";
    fs.copyFileSync(path.join(built, name), path.join(uploaded ? artifactDir : excludedDir, name));
  }
  fs.writeFileSync(path.join(artifactDir, CONFIG_NAME), stagedConfig);

  // The inputs, re-resolved after the copy. Anything that moved the
  // configuration or the sources during staging shows up here rather than being
  // staged as if it had been approved.
  const sourceAfterCopy = computeDestinationContentHash(root, "worker");
  if (sourceAfterCopy !== content.sourceHash) {
    throw new Error(`SOURCE_CHANGED_DURING_STAGING: inputs were ${content.sourceHash} and are now`
      + ` ${sourceAfterCopy}; ${path.relative(root, stagingDir)} is left for reconciliation`);
  }
  // The copy, hashed the way the attestation hashed the original. A build
  // replaced while this was copying does not survive this comparison.
  const copyHash = copiedBundleHash(stagingDir, CONTRACT.excludeSuffixes);
  if (copyHash !== content.hash) {
    throw new Error(`INCOMPLETE_COPY: the staged copy hashes ${copyHash}, not the attested ${content.hash};`
      + ` ${path.relative(root, stagingDir)} is left for reconciliation`);
  }

  const files = fileEntries(artifactDir);
  const staged = {
    schemaVersion: STAGED_ARTIFACT_SCHEMA_VERSION,
    destination: "worker",
    attemptId,
    owner,
    stagedAt: now,
    entrypoint: ENTRYPOINT,
    files,
    artifactHash: sha256Canonical(files),
    // The identity this artifact is pinned to. Checked against the ledger, not
    // against itself.
    attempt: {
      attemptId: attempt.attemptId,
      commit: attempt.commit,
      contentHash: attempt.contentHash,
      sourceHash: attempt.sourceHash ?? null,
      reservedAt: attempt.reservedAt,
      nonce: attempt.nonce,
      // Recorded so a reader can see the binding. Never read back as the
      // binding: consumption takes the pin from the ledger.
      config: { ...configPin },
    },
    attested: { contentHash: content.hash, sourceHash: content.sourceHash, commit: content.commit ?? null },
    copyHash,
    moduleContract: {
      required: [...CONTRACT.requiredModules],
      buildOnly: outputs.filter((name) => classifyBuildOutput(name, CONTRACT) === "BUILD_ONLY"),
      excludeSuffixes: [...CONTRACT.excludeSuffixes],
    },
    config: {
      name: CONFIG_NAME,
      sourcePath: SOURCE_CONFIG,
      sourceBytesHash: sha256(sourceConfig),
      stagedBytesHash: sha256(stagedConfig),
      settings: describeConfig(stagedConfig),
      releaseBindingFingerprint: releaseBinding.baselineFingerprint,
    },
    tooling: { wrangler: wranglerVersion(root), node: process.version },
    sourceMapPolicy: {
      uploadSourceMaps: false,
      excludedFromArtifact: fs.readdirSync(excludedDir).sort(),
    },
    limitation: ARTIFACT_TRANSPORT_LIMITATION,
  };
  writeJsonAtomically(path.join(stagingDir, "manifest.json"), staged);
  // Last, and atomically: until this lands, the directory says CLAIMING and no
  // consumer will touch it.
  writeJsonAtomically(statePath(stagingDir), { state: STAGING_STATE.COMPLETE, attemptId, owner, claimedAt: now, completedAt: now });
  return staged;
}

/**
 * Everything that must still be true at the moment the tool is invoked.
 *
 * Rehashed here rather than trusted from staging time: a manifest is a claim
 * about a directory, and only re-reading the directory makes it evidence.
 */
export function verifyStagedArtifact({ root = ROOT, attemptId, now = null } = {}) {
  const stagingDir = stagingDirFor(root, attemptId);
  const problems = [];
  const add = (problem) => problems.push(problem);
  const state = readStagingState(stagingDir);
  if (!state) {
    return { ok: false, problems: [`no staging state in ${path.relative(root, stagingDir)}`], manifest: null, stagingDir };
  }
  if (state.state !== STAGING_STATE.COMPLETE) {
    // Claimed and not finished. Partly written bytes are never consumed, and
    // never overwritten either: this needs a person.
    return {
      ok: false,
      problems: [`staging is ${state.state}, not ${STAGING_STATE.COMPLETE};`
        + ` ${path.relative(root, stagingDir)} was interrupted and needs reconciliation`],
      manifest: null,
      stagingDir,
    };
  }
  let manifest = null;
  try {
    manifest = JSON.parse(fs.readFileSync(path.join(stagingDir, "manifest.json"), "utf8"));
  } catch {
    return { ok: false, problems: [`no readable staged manifest in ${path.relative(root, stagingDir)}`], manifest: null };
  }
  if (manifest.schemaVersion !== STAGED_ARTIFACT_SCHEMA_VERSION) {
    add(`staged manifest schema ${manifest.schemaVersion} is not ${STAGED_ARTIFACT_SCHEMA_VERSION}`);
  }
  if (manifest.attemptId !== attemptId) add(`staged manifest names attempt ${manifest.attemptId}, not ${attemptId}`);

  const artifactDir = path.join(stagingDir, "artifact");
  const actual = fileEntries(artifactDir);
  const actualByPath = new Map(actual);
  const copyHash = copiedBundleHash(stagingDir, CONTRACT.excludeSuffixes);
  const attempt = activeReleaseAttempt({ root, destination: "worker" });
  const expectedByPath = new Map(manifest.files || []);
  // The allowed set comes from the contract, not from the manifest. A caller
  // that chooses its own exclusions can otherwise hide an executable file from
  // every hash that follows.
  for (const [relative] of actualByPath) {
    if (!allowedArtifactFiles(CONTRACT).includes(relative)) {
      add(`${relative} is in the artifact and the contract does not allow it`);
    }
  }
  for (const required of CONTRACT.requiredModules) {
    if (!actualByPath.has(required)) add(`the contract requires ${required}, which is not staged`);
  }
  for (const [relative, hash] of expectedByPath) {
    if (!actualByPath.has(relative)) add(`${relative} is attested and missing from the artifact`);
    else if (actualByPath.get(relative) !== hash) add(`${relative} holds ${actualByPath.get(relative)}, not ${hash}`);
  }
  for (const [relative] of actualByPath) {
    if (!expectedByPath.has(relative)) add(`${relative} is in the artifact and not in the manifest`);
  }
  if (sha256Canonical(actual) !== manifest.artifactHash) add("the artifact does not hash to its manifest");
  if (!actualByPath.has(manifest.entrypoint)) add(`the entrypoint ${manifest.entrypoint} is not in the artifact`);

  // The configuration checked here is the one the invocation passes, by name,
  // from the same constant. A manifest that nominates a different file would
  // otherwise have the verifier read one config while Wrangler reads another.
  // Held for the reservation comparison below. `consumedConfig` is the file
  // Wrangler is about to load, read from the artifact directory it will run in.
  let consumedConfig = null;
  let currentSourceConfig = null;
  try {
    const sourceConfig = fs.readFileSync(path.join(root, SOURCE_CONFIG), "utf8");
    const stagedConfig = fs.readFileSync(path.join(artifactDir, CONFIG_NAME), "utf8");
    currentSourceConfig = sourceConfig;
    consumedConfig = stagedConfig;
    if (sha256(sourceConfig) !== manifest.config?.sourceBytesHash) {
      add(`${SOURCE_CONFIG} has changed since the artifact was staged`);
    }
    if (sha256(stagedConfig) !== manifest.config?.stagedBytesHash) add(`${CONFIG_NAME} has changed since staging`);
    if (stagedConfig !== stagedConfigFrom(sourceConfig, CONTRACT)) {
      add(`${CONFIG_NAME} is not the attested configuration with its entrypoint restaged`);
    }
    // The entrypoint the tool will actually load, read out of the configuration
    // it will actually read.
    if (configuredEntrypoint(stagedConfig) !== CONTRACT.entrypoint) {
      add(`${CONFIG_NAME} names ${configuredEntrypoint(stagedConfig)} as its entrypoint, not ${CONTRACT.entrypoint}`);
    }
    if (describeConfig(stagedConfig).upload_source_maps !== null) {
      add("the staged configuration enables source-map upload, which the artifact does not carry");
    }
    const releaseBinding = validateWorker207ReleaseBinding({
      root,
      sourceSha256: attempt?.sourceHash, bundleSha256: copyHash,
      configToml: stagedConfig,
      argv: workerPublishArgv({ mode: "publish" }),
    });
    if (!releaseBinding.ok) add(`release binding is invalid: ${releaseBinding.problems.join(", ")}`);
    else if (manifest.config?.releaseBindingFingerprint !== releaseBinding.baselineFingerprint) {
      add("the staged release binding fingerprint does not match the pinned production baseline");
    }
    // Claims in the manifest are compared against the contract, never trusted
    // in place of it.
    if (manifest.config?.name !== CONFIG_NAME || manifest.config?.sourcePath !== SOURCE_CONFIG) {
      add(`the manifest nominates ${manifest.config?.name} from ${manifest.config?.sourcePath},`
        + ` and the invocation reads ${CONFIG_NAME} from ${SOURCE_CONFIG}`);
    }
    const claimed = manifest.moduleContract || {};
    if ((claimed.required || []).join() !== CONTRACT.requiredModules.join()
      || (claimed.excludeSuffixes || []).join() !== CONTRACT.excludeSuffixes.join()) {
      add("the manifest claims a module contract this build does not implement");
    }
  } catch (error) {
    add(`configuration could not be verified: ${error?.message || error}`);
  }

  const installed = wranglerVersion(root);
  if (installed !== manifest.tooling?.wrangler) {
    add(`wrangler is ${installed}, not the ${manifest.tooling?.wrangler} this artifact was staged for`);
  }

  // Continuity, not self-consistency. A rewritten manifest with matching
  // replacement files agrees with itself perfectly; what it cannot do is agree
  // with the reservation recorded outside this directory.
  if (!attempt) add("no attempt is reserved for worker; this artifact is not the active release");
  else if (attempt.attemptId !== attemptId) add(`worker has ${attempt.attemptId} reserved, not ${attemptId}`);
  else if (attempt.state !== "PENDING_RECONCILIATION") add(`attempt ${attemptId} is ${attempt.state}`);
  else {
    if (attempt.contentHash !== manifest.attested?.contentHash) {
      add(`the reserved attempt attests ${attempt.contentHash}, the artifact claims ${manifest.attested?.contentHash}`);
    } else if (attempt.sourceHash != null && attempt.sourceHash !== manifest.attested?.sourceHash) {
      add(`the reserved attempt pins inputs ${attempt.sourceHash}, the artifact claims ${manifest.attested?.sourceHash}`);
    }
    // The configuration, against the ledger. Every other configuration check
    // above compares the staged bytes to a derivation of the working tree and
    // to the manifest's own record of it — all three of which were writable by
    // whoever last edited the staging directory. This one is not: the digest it
    // compares against was fixed when the attempt was reserved.
    const { pin, problem } = reservedConfigPin(attempt);
    if (!pin) add(problem);
    else if (consumedConfig === null) {
      add(`${CONFIG_NAME} could not be read, so it cannot be compared with the reservation`);
    } else {
      if (sha256(consumedConfig) !== pin.stagedBytesHash) {
        add(`the ${CONFIG_NAME} the tool will load hashes ${sha256(consumedConfig)}, and attempt`
          + ` ${attemptId} reserved ${pin.stagedBytesHash}`);
      }
      if (currentSourceConfig !== null && sha256(currentSourceConfig) !== pin.sourceBytesHash) {
        add(`${SOURCE_CONFIG} hashes ${sha256(currentSourceConfig)}, and attempt ${attemptId}`
          + ` reserved ${pin.sourceBytesHash}`);
      }
    }
  }
  if (copyHash !== manifest.attested?.contentHash) {
    add(`the staged copy hashes ${copyHash}, not the attested ${manifest.attested?.contentHash}`);
  }
  // Everything the build produced, classified by the contract. An unclassified
  // file anywhere in the staging set is a refusal wherever it was put.
  for (const directory of ["artifact", "excluded"]) {
    const absolute = path.join(stagingDir, directory);
    if (!fs.existsSync(absolute)) continue;
    for (const name of fs.readdirSync(absolute)) {
      if (directory === "artifact" && name === CONFIG_NAME) continue;
      const classification = classifyBuildOutput(name, CONTRACT);
      if (classification === "UNSUPPORTED") add(`${directory}/${name} is not classified by the module contract`);
      else if (directory === "excluded" && classification === "UPLOAD") add(`${name} is required and was set aside`);
      else if (directory === "artifact" && classification === "BUILD_ONLY") add(`${name} is build-only and was staged for upload`);
    }
  }
  return { ok: problems.length === 0, problems, manifest, stagingDir, verifiedAt: now };
}

/** The exact invocation, so a caller cannot quietly deploy something else. */
export function workerPublishArgv({ mode = "dry-run", outDir = null } = {}) {
  const argv = ["deploy", "--no-bundle", "--config", CONFIG_NAME, "--keep-vars"];
  if (mode === "dry-run") argv.push("--dry-run", "--outdir", outDir || "emitted");
  else if (mode !== "publish") throw new Error(`INVALID_PUBLISH_MODE: ${mode}`);
  return argv;
}

/**
 * Verify, then hand the artifact to the tool.
 *
 * In dry-run mode the emitted module is compared to the staged one, which is
 * the closest an offline check can come to watching the upload: it shows the
 * tool consumed these bytes and produced them unchanged rather than building
 * its own.
 */
export function consumeStagedArtifact({
  root = ROOT,
  attemptId,
  mode = "dry-run",
  run = spawnSync,
} = {}) {
  if (mode === "publish" && activeReleaseAttempt({ root, destination: "worker" })?.workerPermitSha256) {
    return { ok: false, consumed: false, stage: "VERIFICATION", problems: ["K1_WORKER_GUARDED_TRANSPORT_REQUIRED"] };
  }
  const verification = verifyStagedArtifact({ root, attemptId });
  if (!verification.ok) {
    return { ok: false, consumed: false, stage: "VERIFICATION", problems: verification.problems };
  }
  const stagingDir = verification.stagingDir;
  const artifactDir = path.join(stagingDir, "artifact");
  const emittedDir = path.join(stagingDir, "emitted");
  fs.rmSync(emittedDir, { recursive: true, force: true });
  const argv = workerPublishArgv({ mode, outDir: emittedDir });
  const result = run(path.join(root, "node_modules", ".bin", "wrangler"), argv, {
    cwd: artifactDir,
    encoding: "utf8",
    env: { ...process.env, WRANGLER_SEND_METRICS: "false", CI: "1" },
  });
  if (result.status !== 0) {
    // Invoked and did not succeed. Whether anything was published is unknown,
    // so the attempt stays unreconciled rather than being confirmed or dropped.
    return {
      ok: false, consumed: false, stage: "INVOCATION", pendingReconciliation: true,
      problems: [`wrangler exited ${result.status}`, String(result.stderr || result.stdout || "").trim().slice(0, 400)],
    };
  }
  if (mode !== "dry-run") {
    return { ok: true, consumed: true, stage: "PUBLISHED", emittedMatchesStaged: null,
      limitation: ARTIFACT_TRANSPORT_LIMITATION, manifest: verification.manifest };
  }
  const stagedEntry = fs.readFileSync(path.join(artifactDir, verification.manifest.entrypoint));
  const emittedPath = path.join(emittedDir, verification.manifest.entrypoint);
  if (!fs.existsSync(emittedPath)) {
    return { ok: false, consumed: false, stage: "EMISSION", problems: ["the tool emitted no module"] };
  }
  const emittedMatchesStaged = sha256(fs.readFileSync(emittedPath)) === sha256(stagedEntry);
  return {
    ok: emittedMatchesStaged,
    consumed: emittedMatchesStaged,
    stage: "DRY_RUN",
    emittedMatchesStaged,
    problems: emittedMatchesStaged ? [] : ["the emitted module is not the staged module"],
    limitation: ARTIFACT_TRANSPORT_LIMITATION,
    manifest: verification.manifest,
  };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [mode, destination, ...flags] = process.argv.slice(2);
  const attemptFlag = flags.find((value) => value.startsWith("--attempt="));
  const attemptId = attemptFlag ? attemptFlag.slice("--attempt=".length) : process.env.RELEASE_ATTEMPT_ID;
  if (destination !== "worker" || !["stage", "verify", "consume"].includes(mode) || !attemptId) {
    console.error("Usage: release-artifact.mjs <stage|verify|consume> worker --attempt=<id>");
    process.exit(2);
  }
  if (mode === "stage") {
    const staged = stageWorkerArtifact({ attemptId });
    console.error(`Staged ${staged.files.length} file(s) for ${attemptId}: ${staged.artifactHash}`);
  } else if (mode === "verify") {
    const verification = verifyStagedArtifact({ attemptId });
    for (const problem of verification.problems) console.error(`  ${problem}`);
    console.error(verification.ok ? `Staged artifact for ${attemptId} verified.` : "Staged artifact refused.");
    process.exit(verification.ok ? 0 : 1);
  } else {
    // Real publication is deliberately opt-in and is not what this repository
    // runs; the default proves consumption without contacting Cloudflare.
    const publishMode = flags.includes("--publish") ? "publish" : "dry-run";
    const outcome = consumeStagedArtifact({ attemptId, mode: publishMode });
    for (const problem of outcome.problems || []) console.error(`  ${problem}`);
    console.error(outcome.ok
      ? `Artifact consumed (${outcome.stage}). ${ARTIFACT_TRANSPORT_LIMITATION}.`
      : `Artifact not consumed (${outcome.stage}).`);
    process.exit(outcome.ok ? 0 : 1);
  }
}
