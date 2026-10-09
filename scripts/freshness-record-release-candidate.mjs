#!/usr/bin/env node
// Consumer-side handling of the FULL catalog record release the scoped pilot depends on.
// The scoped lane never produces that release — it is the FULL lane's artifact — but every
// cycle reads it three times through the accepted runtime bytes: at registration into the
// pilot state root, at the child's start (registered release age) and at compilation
// (`nativeReleaseDirectory`). This tool verifies a candidate with the same fixed reader the
// compile step uses, states how long it stays admissible, installs it into an isolated
// destination that is never the FULL runtime's own `record-release/current`, and writes a
// receipt. It never registers, promotes, signs or reaches a network.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createHash } from "node:crypto";
import { fileURLToPath, pathToFileURL } from "node:url";
import { verifyAcceptedNativeRuntimeRoot } from "./rewards-native-record-consumer-compiler.mjs";

export const RELEASE_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;
export const DEFAULT_PRIOR_RUNTIME = path.join(os.homedir(), ".codex/automations/catalyst-cash-catalog-refresh/source-watcher-v19");
// The FULL runtime's own release custody. Adoption into it would be a promotion, which is the
// FULL lane's act, not this tool's.
export const FULL_RECORD_RELEASE_CUSTODY = path.join(os.homedir(), ".codex/automations/catalyst-cash-catalog-refresh/trust/catalog/control-v19/record-release");
const COMMIT = /^[a-f0-9]{40}$/;
const CIVIL = /^\d{4}-\d\d-\d\d$/;
const fail = (code) => { throw Object.assign(new Error(code), { code }); };
const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");
const instant = (value) => { const at = Date.parse(value); if (!Number.isFinite(at)) fail("INVALID_INSTANT"); return new Date(at); };

function realDirectory(value) {
  const resolved = path.resolve(value);
  if (!fs.existsSync(resolved) || !fs.lstatSync(resolved).isDirectory()) fail("RELEASE_DIRECTORY_REQUIRED");
  return fs.realpathSync(resolved);
}
function under(child, parent) { const relative = path.relative(parent, child); return relative === "" || (!relative.startsWith("..") && !path.isAbsolute(relative)); }
// Real path of the longest existing prefix, so a custody that does not exist yet (or sits
// behind a symlinked parent) still compares against the same physical tree.
function realPrefix(value) {
  let probe = path.resolve(value); const tail = [];
  while (!fs.existsSync(probe)) { tail.unshift(path.basename(probe)); const parent = path.dirname(probe); if (parent === probe) break; probe = parent; }
  return path.join(fs.existsSync(probe) ? fs.realpathSync(probe) : probe, ...tail);
}

// Read a candidate exactly as the compile step's intake does: accepted prior runtime bytes,
// the runtime's own reader, the expected application snapshot, the 7-day age, no ledger.
// Without a ledger the runtime refuses any release whose receipt bridge carries raw evidence
// (`RECORD_RELEASE_INVALID`: nonzero raw evidence needs a live ledger with pinned trust), so
// this verifies empty-closure releases only — the class the FULL lane has actually promoted.
// An evidence-bearing release can only be authenticated by registration into the pilot ledger.
export async function verifyRecordReleaseCandidate({ candidate, appSnapshotCommit, now = new Date().toISOString(), priorRuntime = DEFAULT_PRIOR_RUNTIME }) {
  if (!COMMIT.test(appSnapshotCommit || "")) fail("APP_SNAPSHOT_COMMIT_REQUIRED");
  const directory = realDirectory(candidate);
  const at = instant(now);
  const runtimeRoot = verifyAcceptedNativeRuntimeRoot(priorRuntime);
  const { readCatalogRecordRelease } = await import(pathToFileURL(path.join(runtimeRoot, "lib/record-control.mjs")).href);
  const release = readCatalogRecordRelease({ ledger: null, directory, expectedAppCommit: appSnapshotCommit, now: at, maxAgeMs: RELEASE_MAX_AGE_MS });
  const generatedAt = instant(release.manifest.generatedAt);
  const validUntil = new Date(generatedAt.getTime() + RELEASE_MAX_AGE_MS);
  return Object.freeze({ ok: true, directory, releaseId: release.manifest.releaseId, appSnapshotCommit: release.manifest.appSnapshotCommit,
    schemaVersion: release.manifest.schemaVersion, generatedAt: generatedAt.toISOString(), verifiedAt: at.toISOString(),
    ageSeconds: Math.floor((at.getTime() - generatedAt.getTime()) / 1000), validUntil: validUntil.toISOString(),
    remainingSeconds: Math.floor((validUntil.getTime() - at.getTime()) / 1000),
    bundleCanonicalHash: release.manifest.bundleCanonicalHash, manifestBytesSha256: sha256(release.manifestBytes),
    receiptBridgeBundleCanonicalHash: release.manifest.receiptBridgeBundleCanonicalHash,
    rawEvidence: structuredClone(release.manifest.rawEvidenceBreadth), bindingCount: release.receiptBridge.bindings.length,
    proofAuthentication: "EMPTY_CLOSURE_VERIFIED", priorRuntime: runtimeRoot });
}

// How the seven-day limit meets a cycle window. Cycles run at 09:00 America/New_York, which
// is 13:00Z in EDT and 14:00Z in EST; a release must be in hand before the earliest run
// (13:00Z) and still inside its seven days at the latest one (14:00Z). `renewalsRequired`
// is a minimum: it assumes each renewal is generated on the day it is first needed, so it
// serves that day and the six after it.
export function releaseRenewalHorizon({ verified, firstCycle, cycles = 7, observationDays = 30 }) {
  if (!CIVIL.test(firstCycle || "")) fail("FIRST_CYCLE_DATE_REQUIRED");
  if (!Number.isSafeInteger(cycles) || cycles < 1 || !Number.isSafeInteger(observationDays) || observationDays < 0) fail("HORIZON_INVALID");
  const day = 86_400_000, earliestRun = 13 * 3_600_000, latestRun = 14 * 3_600_000;
  const first = Date.parse(`${firstCycle}T00:00:00.000Z`);
  const lastCycle = first + (cycles - 1) * day;
  const windowEnd = lastCycle + observationDays * day;
  const validUntil = Date.parse(verified.validUntil), generatedAt = Date.parse(verified.generatedAt);
  const days = [];
  for (let at = first; at <= windowEnd; at += day) days.push(at);
  const servedBy = (releaseValidUntil) => (at) => at + latestRun <= releaseValidUntil;
  const covered = days.filter(servedBy(validUntil)).length;
  const renewals = [];
  let coveredUntil = validUntil;
  for (const at of days) {
    if (at + latestRun <= coveredUntil) continue;
    renewals.push({ dayNeedingRelease: new Date(at).toISOString().slice(0, 10),
      generatedNoEarlierThan: new Date(at + latestRun - RELEASE_MAX_AGE_MS).toISOString(), inHandBy: new Date(at + earliestRun).toISOString() });
    coveredUntil = at + earliestRun + RELEASE_MAX_AGE_MS;
  }
  return Object.freeze({ firstCycle, cycles, observationDays, windowEnd: new Date(windowEnd).toISOString().slice(0, 10), daysInWindow: days.length,
    daysCoveredByThisRelease: covered, firstUncoveredDay: renewals.length ? renewals[0].dayNeedingRelease : null,
    renewalsRequired: renewals.length, renewalsRequiredIs: "MINIMUM_EACH_GENERATED_ON_ITS_DAY", renewals,
    coversFirstCycle: generatedAt <= first + earliestRun && first + latestRun <= validUntil });
}

// Atomic install into an isolated destination: stage a copy beside it, retain any prior
// release under a hashed name, rename, write a receipt naming what was verified. Refuses the
// FULL runtime's own custody and any destination that contains or is contained by the
// candidate. Registration into the pilot ledger is the runtime's own tool; the receipt states
// the exact command so that step is bounded too.
export async function adoptRecordReleaseCandidate({ candidate, appSnapshotCommit, destination, now = new Date().toISOString(), priorRuntime = DEFAULT_PRIOR_RUNTIME, fullCustody = FULL_RECORD_RELEASE_CUSTODY }) {
  const verified = await verifyRecordReleaseCandidate({ candidate, appSnapshotCommit, now, priorRuntime });
  const target = path.resolve(destination);
  if (!path.isAbsolute(destination) || path.basename(target) !== "current") fail("ISOLATED_DESTINATION_REQUIRED");
  const parent = path.dirname(target);
  if (!fs.existsSync(parent)) fs.mkdirSync(parent, { recursive: true, mode: 0o700 });
  const parentReal = fs.realpathSync(parent), custodyReal = realPrefix(fullCustody);
  if (under(parentReal, custodyReal) || under(custodyReal, parentReal)) fail("FULL_CUSTODY_IS_NOT_A_DESTINATION");
  if (under(verified.directory, parentReal) || under(parentReal, verified.directory)) fail("CANDIDATE_OVERLAPS_DESTINATION");
  // One adoption at a time, and never over the remains of one that died between its renames:
  // the journal is written before the first rename and removed after the receipt.
  const journalFile = path.join(parentReal, ".adopt-journal.json");
  if (fs.existsSync(journalFile)) fail("ADOPTION_JOURNAL_PRESENT");
  const stamp = now.replace(/[-:.]/g, "").slice(0, 15) + "Z";
  const stage = path.join(parentReal, `.stage-${verified.bundleCanonicalHash.slice(0, 16)}-${stamp}`);
  const receiptFile = path.join(parentReal, `adoption-${stamp}-${verified.bundleCanonicalHash.slice(0, 16)}.json`);
  if (fs.existsSync(stage) || fs.existsSync(receiptFile)) fail("STAGE_EXISTS");
  fs.mkdirSync(stage, { mode: 0o700 });
  let staged;
  try {
    for (const name of fs.readdirSync(verified.directory)) {
      const source = path.join(verified.directory, name);
      if (!fs.lstatSync(source).isFile()) fail("RELEASE_DIRECTORY_INVALID");
      fs.copyFileSync(source, path.join(stage, name));
      fs.chmodSync(path.join(stage, name), 0o400);
    }
    // The staged copy must read back identically before it can become current.
    staged = await verifyRecordReleaseCandidate({ candidate: stage, appSnapshotCommit, now, priorRuntime });
    if (staged.bundleCanonicalHash !== verified.bundleCanonicalHash || staged.manifestBytesSha256 !== verified.manifestBytesSha256) fail("STAGED_COPY_DIFFERS");
  } catch (error) { fs.rmSync(stage, { recursive: true, force: true }); throw error; }
  let retained = null;
  if (fs.existsSync(target)) {
    const priorManifest = path.join(target, "manifest.json");
    const priorHash = fs.existsSync(priorManifest) ? sha256(fs.readFileSync(priorManifest)).slice(0, 16) : "unreadable";
    retained = path.join(parentReal, `.previous-${priorHash}-${stamp}`);
  }
  fs.writeFileSync(journalFile, JSON.stringify({ schemaVersion: 1, type: "scoped-record-release-adoption-journal", startedAt: now, stage, target, retained, bundleCanonicalHash: verified.bundleCanonicalHash }) + "\n", { mode: 0o600, flag: "wx" });
  if (retained) fs.renameSync(target, retained);
  fs.renameSync(stage, target);
  const receipt = { schemaVersion: 1, type: "scoped-record-release-adoption-receipt", adoptedAt: now, destination: target, retained,
    candidate: verified.directory, release: { releaseId: verified.releaseId, appSnapshotCommit: verified.appSnapshotCommit, generatedAt: verified.generatedAt,
      validUntil: verified.validUntil, bundleCanonicalHash: verified.bundleCanonicalHash, manifestBytesSha256: verified.manifestBytesSha256,
      rawEvidence: verified.rawEvidence, bindingCount: verified.bindingCount, proofAuthentication: verified.proofAuthentication },
    priorRuntime: verified.priorRuntime,
    // Registration is the candidate runtime's own tool over the pilot state root, with the
    // trust environment the issuance policy names; nothing here runs it.
    registration: { command: ["node", "<candidate runtime>/tools/sync-record-release.mjs", "--release", target, "--expected-app-commit", appSnapshotCommit, "--max-age-seconds", "604800"],
      environment: ["WATCHER_STATE_DIR=<pilot state root>", "CATALOG_OFFICIAL_HOST_TRUST_STORE_PATH", "CATALOG_OFFICIAL_HOST_TRUST_STORE_SHA256", "CATALOG_WATCHER_TRANSPORT_TRUST_STORE_PATH", "CATALOG_WATCHER_TRANSPORT_TRUST_STORE_SHA256"],
      note: "run from the policy's watcherEnvironment; the registered release is re-read for age at every SCOPED start" } };
  fs.writeFileSync(receiptFile, JSON.stringify(receipt, null, 2) + "\n", { mode: 0o400, flag: "wx" });
  fs.unlinkSync(journalFile);
  return Object.freeze({ ...receipt, receiptFile });
}

function parse(argv) {
  const [command, ...rest] = argv;
  if (rest.length % 2) fail("FLAG_VALUE_PAIRS_REQUIRED");
  const values = {};
  for (let index = 0; index < rest.length; index += 2) {
    if (!rest[index].startsWith("--") || values[rest[index]] !== undefined) fail("INVALID_FLAG");
    values[rest[index]] = rest[index + 1];
  }
  return { command, values };
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const { command, values } = parse(process.argv.slice(2));
    const common = { candidate: values["--candidate"], appSnapshotCommit: values["--app-snapshot-commit"], now: values["--now"] || new Date().toISOString(), ...(values["--prior-runtime"] ? { priorRuntime: values["--prior-runtime"] } : {}) };
    if (!common.candidate) fail("CANDIDATE_REQUIRED");
    let result;
    if (command === "verify") result = await verifyRecordReleaseCandidate(common);
    else if (command === "horizon") result = releaseRenewalHorizon({ verified: await verifyRecordReleaseCandidate(common), firstCycle: values["--first-cycle"],
      cycles: Number(values["--cycles"] || 7), observationDays: Number(values["--observation-days"] || 30) });
    else if (command === "adopt") result = await adoptRecordReleaseCandidate({ ...common, destination: values["--destination"] });
    else fail("COMMAND_REQUIRED");
    process.stdout.write(JSON.stringify(result, null, 2) + "\n");
  } catch (error) {
    process.stdout.write(JSON.stringify({ ok: false, code: error?.code || "RECORD_RELEASE_CANDIDATE_ERROR", message: String(error?.message || error) }, null, 2) + "\n");
    process.exitCode = 78;
  }
}
