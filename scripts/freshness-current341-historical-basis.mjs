// Explicit historical-basis proof only. Full current usage stays separate and no grant is resolved.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";
import { captureExactInputs } from "./freshness-exact-tuple.mjs";
import { readAcquisitionLedger } from "./acquisition-grant-ledger.mjs";
import { sha256Bytes, sha256Canonical } from "./catalog-maintenance-adapter-contracts.mjs";
import { FROZEN_CURRENT341_PREPARATION as pins } from "./freshness-current341-preparation-consumption.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
export const HISTORICAL_CURRENT341_LEDGER = Object.freeze({
  path: "/Users/michaeljacobsen/Desktop/CatalystCash Docs/Testing and QA/real-source-evidence-20260910/acquisition-ledger.jsonl",
  starts: 884, bytes: 141259, sha256: "05f66c364c09f01a2979220118b5c70ab20e0db82c65b569dbc87fd40f43aecd",
});
const history = HISTORICAL_CURRENT341_LEDGER;
const PRELOAD = "scripts/current341-historical-replay-preload.mjs";
const PRELOAD_HASH = "47a88445181106d942fafddf22e198e8b67341a6e6aa56a6e2f69351c88603d9";
const POLICY = "scripts/readonly-frozen-cli-policy.mjs";
const POLICY_HASH = "9322b14b77eb7438807a160a2d6579f049adf79a664f52730e5f3f0f93d1978c";
const FIXTURE = "scripts/test-fixtures/approved-ledger-prefix-884.jsonl";
const fail = code => { throw new TypeError("historical341 basis: " + code); };

function privateBytes(file, bound) {
  if (typeof file !== "string" || !path.isAbsolute(file) || path.resolve(file) !== file
    || fs.realpathSync(file) !== file) fail("PRIVATE_PATH_UNSAFE");
  const stat = fs.lstatSync(file);
  if (!stat.isFile() || stat.isSymbolicLink() || stat.nlink !== 1 || stat.uid !== process.getuid()
    || (stat.mode & 0o077) !== 0 || stat.size < 1 || stat.size > bound) fail("PRIVATE_FILE_UNSAFE");
  const fd = fs.openSync(file, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW);
  try {
    const opened = fs.fstatSync(fd);
    if (opened.dev !== stat.dev || opened.ino !== stat.ino) fail("PRIVATE_FILE_CHANGED");
    const buffer = Buffer.alloc(bound + 1);
    let length = 0, count;
    while (length < buffer.length && (count = fs.readSync(fd, buffer, length, buffer.length - length, null)) > 0) length += count;
    const after = fs.fstatSync(fd);
    if (length !== stat.size || after.size !== stat.size || after.nlink !== 1
      || after.uid !== stat.uid || (after.mode & 0o077) !== 0) fail("PRIVATE_FILE_CHANGED");
    return buffer.subarray(0, length);
  } finally { fs.closeSync(fd); }
}

/** Continuity only: this does not resolve grants or turn historical consumption into current allowance. */
export function verifyHistorical341LedgerContinuation(bytes) {
  if (!Buffer.isBuffer(bytes) || bytes.length < history.bytes || bytes.at(-1) !== 10
    || sha256Bytes(bytes.subarray(0, history.bytes)) !== history.sha256) fail("ACTUAL_HISTORY_CHANGED");
  const lines = bytes.toString("utf8").split("\n");
  lines.pop();
  if (lines.length < history.starts || lines.some(line => !line.trim())) fail("ACTUAL_HISTORY_CHANGED");
  return Object.freeze({ bytes: bytes.length, sha256: sha256Bytes(bytes), rows: lines.length });
}

function currentUsage() {
  const bytes = privateBytes(history.path, 8 * 1024 * 1024);
  const continuity = verifyHistorical341LedgerContinuation(bytes);
  // Reuse the actual maintained validator; do not fabricate a resolver state or write a lapse.
  const ledger = readAcquisitionLedger(history.path);
  if (ledger.malformed || ledger.starts < history.starts || ledger.records.length !== continuity.rows
    || !privateBytes(history.path, 8 * 1024 * 1024).equals(bytes)) fail("ACTUAL_USAGE_UNKNOWN_OR_CHANGED");
  return { bytes, usage: { domain: "FULL_ACTUAL_LEDGER_READONLY_NO_GRANT_RESOLUTION", ledgerPath: history.path,
    starts: ledger.starts, reportedBrowserSeconds: ledger.reportedBrowserSeconds,
    bytes: continuity.bytes, sha256: continuity.sha256, malformedRows: 0 } };
}
function lapseBytes() {
  const file = history.path + ".grant-lapses.jsonl";
  return fs.existsSync(file) ? privateBytes(file, 256 * 1024) : null;
}
function frozenSnapshot(root) {
  const snapshot = captureExactInputs(root, pins.commit);
  if (snapshot.tree !== pins.tree || snapshot.files[pins.builder]?.sha256 !== pins.builderSha256) fail("FROZEN_SOURCE_MISMATCH");
  return snapshot;
}
function checkedManifest(file) {
  const bytes = privateBytes(file, 256 * 1024);
  if (sha256Bytes(bytes) !== pins.manifestSha256) fail("PREPARATION_MANIFEST_MISMATCH");
  const manifest = JSON.parse(bytes), { manifestDigest, ...body } = manifest;
  if (manifestDigest !== pins.manifestDigest || sha256Canonical(body) !== manifestDigest
    || manifest.authorityStatus !== "INACTIVE_NO_EXECUTION_AUTHORITY" || manifest.accounting?.grantedStarts !== 0
    || manifest.operationallyReady !== false) fail("PREPARATION_MANIFEST_MISMATCH");
  return { bytes, manifest };
}

/** The separate type is not accepted by any existing selection/admission entrypoint. */
export function verifyHistoricalCurrent341Basis(options = {}) {
  if (Object.keys(options).sort().join(",") !== "frozenRoot,manifestPath,sourceCommit") fail("EXACT_OPTIONS_REQUIRED");
  const { frozenRoot, manifestPath, sourceCommit } = options;
  const source = captureExactInputs(ROOT, sourceCommit);
  if (source.files[PRELOAD]?.sha256 !== PRELOAD_HASH || source.files[POLICY]?.sha256 !== POLICY_HASH || source.files[FIXTURE]?.sha256 !== history.sha256) {
    fail("REPLAY_SOURCE_MISMATCH");
  }
  const frozen = frozenSnapshot(frozenRoot), { bytes: manifestBytes, manifest } = checkedManifest(manifestPath);
  const actual = currentUsage(), actualLapse = lapseBytes();
  if (!actualLapse) fail("AUTHENTIC_LAPSE_WITNESS_REQUIRED");
  const historical = fs.readFileSync(path.join(ROOT, FIXTURE));
  if (historical.length !== history.bytes || sha256Bytes(historical) !== history.sha256) fail("HISTORICAL_BYTES_CHANGED");
  const namespace = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "current341-historical-basis-")));
  fs.chmodSync(namespace, 0o700);
  try {
    fs.writeFileSync(path.join(namespace, "historical-full884.jsonl"), historical, { flag: "wx", mode: 0o600 });
    fs.writeFileSync(path.join(namespace, "historical-lapse-witness.jsonl"), actualLapse, { flag: "wx", mode: 0o600 });
    const env = { PATH: "/usr/bin:/bin:/usr/sbin:/sbin", HOME: process.env.HOME,
      TMPDIR: namespace, LANG: "en_US.UTF-8", CC_HISTORICAL341_NAMESPACE: namespace,
      CC_HISTORICAL341_FROZEN_ROOT: frozenRoot, CC_HISTORICAL341_MANIFEST: manifestPath };
    const child = spawnSync(process.execPath, ["--permission", "--allow-fs-read=*",
      "--allow-child-process", "--allow-worker", "--import", path.join(ROOT, PRELOAD),
      path.join(frozenRoot, pins.builder), "--check", "--manifest=" + manifestPath],
      { cwd: frozenRoot, env, encoding: "utf8", timeout: 60_000, maxBuffer: 64 * 1024, killSignal: "SIGKILL" });
    const after = currentUsage(), afterLapse = lapseBytes();
    if (sha256Canonical(captureExactInputs(ROOT, sourceCommit)) !== sha256Canonical(source)
      || sha256Canonical(frozenSnapshot(frozenRoot)) !== sha256Canonical(frozen)
      || !privateBytes(manifestPath, 256 * 1024).equals(manifestBytes)
      || !actual.bytes.equals(after.bytes)
      || Boolean(actualLapse) !== Boolean(afterLapse) || (actualLapse && !actualLapse.equals(afterLapse))) fail("INPUT_CHANGED_DURING_REPLAY");
    if (child.error || child.signal || child.status !== 0) {
      const error = new TypeError("historical341 basis: ORIGINAL_FROZEN_REPLAY_REFUSED: " + String(child.stderr || child.error?.code || child.signal));
      error.replayStatus = child.status;
      throw error;
    }
    let checked;
    try { checked = JSON.parse(child.stdout); } catch { fail("FROZEN_OUTPUT_INVALID"); }
    if (Object.keys(checked).sort().join(",") !== "authorizedStarts,inventory,manifestDigest,operationallyReady"
      || checked.manifestDigest !== pins.manifestDigest || checked.authorizedStarts !== 0
      || checked.operationallyReady !== false
      || sha256Canonical(checked.inventory) !== sha256Canonical(manifest.recordInventory)) fail("FROZEN_OUTPUT_INVALID");
    return Object.freeze({ type: "verified-current341-historical-basis", domain: "HISTORICAL_BASIS_ONLY",
      implementationCommit: sourceCommit, implementationDigest: source.digest,
      sourceCommit: frozen.commit, sourceTree: frozen.tree, sourceDigest: frozen.digest,
      builderSha256: pins.builderSha256, replayPreloadSha256: PRELOAD_HASH,
      manifestSha256: pins.manifestSha256, manifestDigest: pins.manifestDigest,
      recordInventory: Object.freeze({ ...checked.inventory }),
      historicalLedger: history, fullCurrentUsage: Object.freeze(after.usage),
      actualGrantLapseSha256: sha256Bytes(afterLapse), childFilesystemWritesAllowed: false,
      authorizedStarts: 0, operationallyReady: false, operationalAuthorization: false,
      reconstruction: "ORIGINAL_FROZEN_CLI_EXPLICIT_HISTORICAL_LEDGER_VIEW",
      originalOutputSha256: sha256Bytes(Buffer.from(child.stdout)) });
  } finally { fs.rmSync(namespace, { recursive: true, force: true }); }
}
