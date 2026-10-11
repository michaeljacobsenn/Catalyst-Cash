// Trusted frozen preparation consumption only; reconstruction confers no execution authority.
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { captureExactInputs } from "./freshness-exact-tuple.mjs";
import { sha256Bytes, sha256Canonical } from "./catalog-maintenance-adapter-contracts.mjs";
import { pilotInventoryContract } from "../shared/a6PilotInventory.js";
import { CURRENT_REWARDS_RECORD_INVENTORY } from "../shared/rewardsRecordInventoryContracts.js";

export const FROZEN_CURRENT341_PREPARATION = Object.freeze({
  commit: "70ddcdc320577bc1978443308b5f7a3ef3c6c42a",
  tree: "09f164b4257509a08aa53e072fa60e950b828615",
  builder: "scripts/option-b-current-inventory-package.mjs",
  builderSha256: "083dcb76f6f6f8137c9b4128809488f85c09ad205f191b5f22579b69188e0ce2",
  builderId: "option-b-current-inventory-package/v2",
  manifestSha256: "67e5802d95484918e6470a1737ffc0e6ff08ec130a3059cdbc1395f2668211f3",
  manifestDigest: "2e737de8dd224a3a5a655603a770b633255cea9d4f7c9eaa429d8142d2e53243",
});
const pins = FROZEN_CURRENT341_PREPARATION;
const fail = code => { throw new TypeError("current341 preparation consumption: " + code); };
function snapshot(root) {
  const binding = captureExactInputs(root, pins.commit);
  if (binding.tree !== pins.tree || binding.files[pins.builder]?.sha256 !== pins.builderSha256) fail("FROZEN_SOURCE_MISMATCH");
  return binding;
}
function manifestBytes(file) {
  if (typeof file !== "string" || !path.isAbsolute(file) || path.resolve(file) !== file
    || fs.realpathSync(file) !== file) fail("MANIFEST_PATH_UNSAFE");
  const stat = fs.lstatSync(file);
  if (!stat.isFile() || stat.isSymbolicLink() || stat.nlink !== 1 || stat.uid !== process.getuid()
    || (stat.mode & 0o077) !== 0 || stat.size < 1 || stat.size > 256 * 1024) fail("MANIFEST_FILE_UNSAFE");
  const fd = fs.openSync(file, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW);
  try {
    const opened = fs.fstatSync(fd);
    if (opened.dev !== stat.dev || opened.ino !== stat.ino || opened.size !== stat.size) fail("MANIFEST_CHANGED");
    const buffer = Buffer.alloc(256 * 1024 + 1);
    let length = 0, count;
    while (length < buffer.length && (count = fs.readSync(fd, buffer, length, buffer.length - length, null)) > 0) length += count;
    const after = fs.fstatSync(fd);
    if (length !== stat.size || after.size !== stat.size || after.nlink !== 1
      || after.uid !== stat.uid || (after.mode & 0o077) !== 0) fail("MANIFEST_CHANGED");
    return buffer.subarray(0, length);
  } finally { fs.closeSync(fd); }
}
function preparation(bytes) {
  const manifest = JSON.parse(bytes);
  const { manifestDigest, ...body } = manifest;
  if (manifest.schemaVersion !== 2 || manifest.type !== "option-b-supervised-pilot-package"
    || manifest.preparationQualification?.builder !== pins.builderId
    || manifest.preparationQualification.pilotScope !== "EXACT_TWO_RECORD_CAPTURE_PAYPAL_ONEPAY"
    || manifest.deliveryTarget !== "LOCAL_SUPERVISED_PILOT_PREPARATION"
    || manifest.authorityStatus !== "INACTIVE_NO_EXECUTION_AUTHORITY" || manifest.operationallyReady !== false
    || manifest.evidenceAuthority !== "RETAINED_V5_BASIS" || manifest.accounting?.grantedStarts !== 0
    || manifest.selectedRecords?.some(row => row.currentSemanticEvidence?.test !== false
      || row.retainedPreparation?.operationalAuthorization !== false || row.retainedPreparation?.currentOperationalProof !== false)
    || pilotInventoryContract(manifest) !== CURRENT_REWARDS_RECORD_INVENTORY
    || manifest.applicationSnapshotCommit !== pins.commit || manifest.applicationSnapshot?.sourceTree !== pins.tree
    || manifest.applicationSnapshot.builderSha256 !== pins.builderSha256
    || manifest.inputs?.pilotToolSha256 !== pins.builderSha256
    || manifestDigest !== pins.manifestDigest || manifestDigest !== sha256Canonical(body)
    || sha256Bytes(bytes) !== pins.manifestSha256) fail("PREPARATION_MANIFEST_MISMATCH");
  return manifest;
}

/** No imported or adjacent builder is trusted. Authenticate its complete frozen Git bytes first. */
export function verifyFrozenCurrent341Preparation({ frozenRoot, manifestPath } = {}) {
  const before = snapshot(frozenRoot);
  const bytes = manifestBytes(manifestPath);
  const manifest = preparation(bytes);
  // An allowlisted environment excludes Node preload/module lookup hooks and shell execution hooks.
  const env = { PATH: "/usr/bin:/bin:/usr/sbin:/sbin", HOME: process.env.HOME,
    TMPDIR: process.env.TMPDIR || "/tmp", LANG: "en_US.UTF-8" };
  const result = spawnSync(process.execPath, [path.join(frozenRoot, pins.builder), "--check", "--manifest=" + manifestPath],
    { cwd: frozenRoot, env, encoding: "utf8", timeout: 60_000, maxBuffer: 64 * 1024, killSignal: "SIGKILL" });
  // Even a refused or interrupted rebuild must not hide an intervening source/manifest change.
  if (sha256Canonical(snapshot(frozenRoot)) !== sha256Canonical(before)
    || !manifestBytes(manifestPath).equals(bytes)) fail("PREPARATION_CHANGED_DURING_CHECK");
  if (result.error || result.signal || result.status !== 0) fail("FROZEN_REBUILD_REFUSED");
  let checked;
  try { checked = JSON.parse(result.stdout); } catch { fail("FROZEN_REBUILD_OUTPUT_INVALID"); }
  if (checked.manifestDigest !== manifest.manifestDigest || checked.authorizedStarts !== 0
    || checked.operationallyReady !== false
    || sha256Canonical(checked.inventory) !== sha256Canonical(manifest.recordInventory)) fail("FROZEN_REBUILD_OUTPUT_INVALID");
  return Object.freeze({ type: "verified-frozen-current341-preparation", sourceCommit: before.commit,
    sourceTree: before.tree, sourceDigest: before.digest, builderSha256: pins.builderSha256,
    manifestSha256: sha256Bytes(bytes), manifestDigest: checked.manifestDigest,
    recordInventory: Object.freeze({ ...checked.inventory }), authorizedStarts: 0,
    operationallyReady: false, operationalAuthorization: false, reconstruction: "ORIGINAL_FROZEN_CLI_CHECK" });
}
