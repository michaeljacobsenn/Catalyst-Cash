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
import { bundleSpecOf, resolveDeployableContent } from "./release-bundle.mjs";
import { activeReleaseAttempt } from "./release-preflight.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const ENTRYPOINT = "index.js";
const CONFIG_NAME = "wrangler.toml";
const SOURCE_CONFIG = "worker/wrangler.toml";
const MAIN_LINE = /^main\s*=.*$/gm;
// The upload set, named rather than inferred. Anything the build emits that is
// neither uploaded nor a known artefact of building is unsupported output, and
// staging refuses it: quietly setting it aside would be a module contract that
// says whatever the build happens to say.
const REQUIRED_MODULES = ["index.js"];
const NON_UPLOAD_OUTPUT = [/^index\.js\.map$/, /^README\.md$/];
const STAGING_STATE = { CLAIMING: "CLAIMING", COMPLETE: "COMPLETE" };
// Reported, not enforced: enforcement is the byte comparison below. These are
// named so a reader of the manifest can see what the artifact commits to.
const REPORTED_SETTINGS = ["name", "main", "compatibility_date", "compatibility_flags",
  "workers_dev", "preview_urls", "upload_source_maps"];

export const STAGED_ARTIFACT_SCHEMA_VERSION = 2;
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

/**
 * The staged configuration: the attested one, with its entrypoint pointed at
 * the staged module. Exactly one `main` key may exist, or the transformation is
 * ambiguous and refuses.
 */
export function stagedConfigFrom(sourceToml) {
  const matches = String(sourceToml).match(MAIN_LINE) || [];
  if (matches.length !== 1) {
    throw new Error(`CONFIG_MAIN_AMBIGUOUS: expected exactly one top-level main key, found ${matches.length}`);
  }
  return String(sourceToml).replace(MAIN_LINE, `main = "${ENTRYPOINT}"`);
}

/** Named settings, for the manifest to show what was bound. */
export function describeConfig(toml) {
  const described = {};
  for (const key of REPORTED_SETTINGS) {
    const found = new RegExp(`^${key}\\s*=\\s*(.+)$`, "m").exec(String(toml));
    described[key] = found ? found[1].trim() : null;
  }
  return described;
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

/** Classify one build output. Unsupported output is a refusal, not a shrug. */
export function classifyBuildOutput(name) {
  if (REQUIRED_MODULES.includes(name)) return "UPLOAD";
  if (NON_UPLOAD_OUTPUT.some((pattern) => pattern.test(name))) return "BUILD_ONLY";
  return "UNSUPPORTED";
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
  const bundle = bundleSpecOf("worker");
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
  if (attempt.contentHash !== content.hash) {
    // The bytes moved between the reservation and here.
    throw new Error(`ATTESTED_CONTENT_CHANGED: attempt ${attemptId} reserved ${attempt.contentHash},`
      + ` the built bundle is now ${content.hash}`);
  }

  const built = path.join(root, bundle.outDir);
  const outputs = fs.readdirSync(built).sort();
  const unsupported = outputs.filter((name) => classifyBuildOutput(name) === "UNSUPPORTED");
  if (unsupported.length > 0) {
    throw new Error(`UNSUPPORTED_BUILD_OUTPUT: ${unsupported.join(", ")};`
      + " extend the module contract deliberately rather than shipping an unclassified set");
  }
  const missing = REQUIRED_MODULES.filter((name) => !outputs.includes(name));
  if (missing.length > 0) throw new Error(`MISSING_REQUIRED_MODULE: ${missing.join(", ")}`);

  if (beforeClaim) beforeClaim({ attemptId, owner });
  const stagingDir = claimStaging(root, attemptId, owner, now);
  const artifactDir = path.join(stagingDir, "artifact");
  const excludedDir = path.join(stagingDir, "excluded");
  fs.mkdirSync(artifactDir);
  fs.mkdirSync(excludedDir);
  for (const name of outputs) {
    const uploaded = classifyBuildOutput(name) === "UPLOAD";
    fs.copyFileSync(path.join(built, name), path.join(uploaded ? artifactDir : excludedDir, name));
  }
  const sourceConfig = fs.readFileSync(path.join(root, SOURCE_CONFIG), "utf8");
  const stagedConfig = stagedConfigFrom(sourceConfig);
  fs.writeFileSync(path.join(artifactDir, CONFIG_NAME), stagedConfig);

  // The copy, hashed the way the attestation hashed the original. A build
  // replaced while this was copying does not survive this comparison.
  const copyHash = copiedBundleHash(stagingDir, bundle.excludeSuffixes);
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
      reservedAt: attempt.reservedAt,
      nonce: attempt.nonce,
    },
    attested: { contentHash: content.hash, sourceHash: content.sourceHash, commit: content.commit ?? null },
    copyHash,
    moduleContract: {
      required: [...REQUIRED_MODULES],
      buildOnly: outputs.filter((name) => classifyBuildOutput(name) === "BUILD_ONLY"),
      excludeSuffixes: [...bundle.excludeSuffixes],
    },
    config: {
      name: CONFIG_NAME,
      sourcePath: SOURCE_CONFIG,
      sourceBytesHash: sha256(sourceConfig),
      stagedBytesHash: sha256(stagedConfig),
      settings: describeConfig(stagedConfig),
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
  const expectedByPath = new Map(manifest.files || []);
  for (const [relative, hash] of expectedByPath) {
    if (!actualByPath.has(relative)) add(`${relative} is attested and missing from the artifact`);
    else if (actualByPath.get(relative) !== hash) add(`${relative} holds ${actualByPath.get(relative)}, not ${hash}`);
  }
  for (const [relative] of actualByPath) {
    if (!expectedByPath.has(relative)) add(`${relative} is in the artifact and not in the manifest`);
  }
  if (sha256Canonical(actual) !== manifest.artifactHash) add("the artifact does not hash to its manifest");
  if (!actualByPath.has(manifest.entrypoint)) add(`the entrypoint ${manifest.entrypoint} is not in the artifact`);

  // The configuration Wrangler will read has to be the attested one with only
  // its entrypoint moved. Re-deriving and comparing bytes binds every setting
  // at once, including compatibility date and flags.
  try {
    const sourceConfig = fs.readFileSync(path.join(root, manifest.config.sourcePath), "utf8");
    if (sha256(sourceConfig) !== manifest.config.sourceBytesHash) {
      add(`${manifest.config.sourcePath} has changed since the artifact was staged`);
    }
    const stagedPath = path.join(artifactDir, manifest.config.name);
    const stagedConfig = fs.readFileSync(stagedPath, "utf8");
    if (sha256(stagedConfig) !== manifest.config.stagedBytesHash) add(`${manifest.config.name} has changed since staging`);
    if (stagedConfig !== stagedConfigFrom(sourceConfig)) {
      add(`${manifest.config.name} is not the attested configuration with its entrypoint restaged`);
    }
    if (describeConfig(stagedConfig).upload_source_maps !== null) {
      add("the staged configuration enables source-map upload, which the artifact does not carry");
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
  const attempt = activeReleaseAttempt({ root, destination: "worker" });
  if (!attempt) add("no attempt is reserved for worker; this artifact is not the active release");
  else if (attempt.attemptId !== attemptId) add(`worker has ${attempt.attemptId} reserved, not ${attemptId}`);
  else if (attempt.state !== "PENDING_RECONCILIATION") add(`attempt ${attemptId} is ${attempt.state}`);
  else if (attempt.contentHash !== manifest.attested?.contentHash) {
    add(`the reserved attempt attests ${attempt.contentHash}, the artifact claims ${manifest.attested?.contentHash}`);
  }
  const bundle = bundleSpecOf("worker");
  const copyHash = copiedBundleHash(stagingDir, manifest.moduleContract?.excludeSuffixes ?? bundle.excludeSuffixes);
  if (copyHash !== manifest.attested?.contentHash) {
    add(`the staged copy hashes ${copyHash}, not the attested ${manifest.attested?.contentHash}`);
  }
  for (const required of manifest.moduleContract?.required ?? REQUIRED_MODULES) {
    if (!actualByPath.has(required)) add(`the module contract requires ${required}, which is not staged`);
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
