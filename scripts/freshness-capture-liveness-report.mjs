#!/usr/bin/env node
// Scoped capture liveness: the report the Mac posts after each supervised anchor renewal of the
// approved two-card pilot (the rehearsal anchor and every daily cycle), so that the next A6 issue
// or supersede can use it (shared/a6ScopedCaptureLiveness.js says what it attests and what the
// Worker verifies). It is built only from what the renewal durably wrote — the day's immutable
// outcome and the promoted release's receipt bridge, whose judge acknowledgements and receipt
// bindings are the ones the record judge signed — never from this process's own assertions.
// It is verified locally with the same verifier the Worker runs before anything is sent, and
// sent only to the pinned production origin. It sends nothing that a renewal did not produce:
// a day with no outcome has nothing to report.
//
//   node scripts/freshness-capture-liveness-report.mjs --renewal-root <root> --policy <issuance policy>
//     --manifest <pilot manifest> --credential-ref keychain:<service> [--civil-date YYYY-MM-DD] [--dry-run]
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { a6IssuancePolicyHash, validateA6IssuancePolicy } from "../shared/a6BoundedPilotAuthority.js";
import { scopedCaptureLivenessAllowed, validateScopedCaptureLivenessReport,
  verifyScopedCaptureLiveness } from "../shared/a6ScopedCaptureLiveness.js";
import { civilDateOf, readAnchorRenewalConfiguration, RENEWAL_JOURNAL_DIRECTORY } from "./freshness-pilot-anchor-renewal.mjs";
import { readPilotEnvironmentDescriptor } from "./freshness-pilot-environment.mjs";
import { readCredentialReference } from "./freshness-notification-credential.mjs";
import { readK1PrivateReleaseFile } from "./worker-k1-release-permit.mjs";
import { assertC341IsolatedRole, readC341IsolatedMacContext } from "./freshness-c341-isolated-context.mjs";

export const CAPTURE_LIVENESS_ENDPOINT = "https://api.catalystcash.app/api/admin/catalog-control/capture-liveness";
const TOKEN = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,159}$/;
const CIVIL_DAY = /^\d{4}-\d{2}-\d{2}$/u;
const TOKEN_VALUE = /^[^\s]{43,512}$/;
const digest = (value) => createHash("sha256").update(value).digest("hex");
function livenessEndpoint(stateRoot, fetchImpl) {
  const isolated = readC341IsolatedMacContext({ stateRoot });
  if (!isolated) return CAPTURE_LIVENESS_ENDPOINT;
  if (fetchImpl !== globalThis.fetch) fail("ISOLATED_TRANSPORT_OVERRIDE_REFUSED");
  return isolated.target.origin + new URL(CAPTURE_LIVENESS_ENDPOINT).pathname;
}

const fail = (code, detail = "") => {
  const error = new Error("capture liveness report: " + code + (detail ? " — " + detail : ""));
  error.code = code;
  throw error;
};

// Private inputs (the outcome, claim and policy) must be 0600-style; the release's receipt bridge is
// written world-readable by the release writer and is trusted for its signatures, not its mode.
function readProtectedJson(file, label, { private: privateFile = true } = {}) {
  if (privateFile) {
    try { return JSON.parse(readK1PrivateReleaseFile(file, 4 * 1024 * 1024)); }
    catch (error) { return fail(error?.code === "ENOENT" ? "INPUT_MISSING" : "INPUT_UNPROTECTED", label); }
  }
  let stat;
  try { stat = fs.lstatSync(file); } catch { fail("INPUT_MISSING", label); }
  if (!stat.isFile() || stat.isSymbolicLink() || stat.size < 2 || stat.size > 4 * 1024 * 1024) {
    fail("INPUT_UNPROTECTED", label + " must be a regular file");
  }
  try { return JSON.parse(fs.readFileSync(file, "utf8")); } catch { fail("INPUT_INVALID", label); }
}

function embeddedArtifact(bridge, name) {
  const artifact = Array.isArray(bridge?.artifacts) ? bridge.artifacts.find((entry) => entry?.name === name) : null;
  if (!artifact || artifact.encoding !== "base64" || typeof artifact.bytesBase64 !== "string") fail("RECEIPT_BRIDGE_INCOMPLETE", name);
  try { return JSON.parse(Buffer.from(artifact.bytesBase64, "base64").toString("utf8")); } catch { return fail("RECEIPT_BRIDGE_INCOMPLETE", name); }
}

// Exactly the object the record judge's signer hashed into `semanticProofHash`.
function semanticProofOf(binding) {
  return { schemaVersion: 1, type: "catalog-record-semantic-proof", adapterId: binding.adapterId, adapterContractHash: binding.adapterContractHash,
    surfaceId: binding.surfaceId, recordId: binding.recordId, recordValueHash: binding.recordValueHash, proofTargetHash: binding.proofTargetHash,
    sourceAuthority: binding.sourceAuthority,
    sources: binding.sources.map((source) => ({ sourceId: source.sourceId, sourceRole: source.sourceRole, registryEntryHash: source.registryEntryHash,
      url: source.url, contentHash: source.contentHash, extractionAlgorithm: source.extractionAlgorithm,
      extractionContractHash: source.extractionContractHash, officialHostApprovalHash: source.officialHostApprovalHash })),
    assertions: structuredClone(binding.assertions) };
}

// The day's release, found by identity: after registration it is moved from staging into the
// directory the scoped run reads, and a later day's promotion renames it aside. Only a directory
// whose manifest names the receipt's own release id and bundle hash is accepted.
function locateRelease(receipt, searchDirectories) {
  const candidates = [receipt.directory];
  for (const directory of searchDirectories) {
    candidates.push(directory);
    const parent = path.dirname(directory);
    const prefix = path.basename(directory) + ".superseded-";
    try { for (const name of fs.readdirSync(parent)) if (name.startsWith(prefix)) candidates.push(path.join(parent, name)); } catch { /* absent parent: nothing to search */ }
  }
  for (const candidate of candidates) {
    let manifest = null;
    try { manifest = JSON.parse(fs.readFileSync(path.join(candidate, "manifest.json"), "utf8")); } catch { continue; }
    if (manifest?.releaseId === receipt.releaseId && manifest?.bundleCanonicalHash === receipt.bundleCanonicalHash) return candidate;
  }
  return fail("RELEASE_NOT_FOUND", `release ${receipt.releaseId} is in none of ${candidates.length} candidate directories`);
}

function succeededCaptureLiveness(common, attemptId, receipt, sourceGroups, releaseDirectories) {
  if (typeof receipt?.directory !== "string" || !path.isAbsolute(receipt.directory) || typeof receipt.releaseId !== "string"
    || typeof receipt.bundleCanonicalHash !== "string") fail("OUTCOME_RECEIPT_INVALID");
  const directory = locateRelease(receipt, releaseDirectories);
  const bridge = readProtectedJson(path.join(directory, "receipt-bridge.json"), "receipt bridge", { private: false });
  const acknowledgements = embeddedArtifact(bridge, "judge-acknowledgements.json");
  const bindings = embeddedArtifact(bridge, "receipt-bindings.json");
  if (!Array.isArray(acknowledgements) || !Array.isArray(bindings) || acknowledgements.length !== bindings.length) fail("RECEIPT_BRIDGE_INCOMPLETE");
  const records = bindings.map((binding, index) => ({ recordId: binding.recordId, acknowledgement: acknowledgements[index],
    semanticProof: semanticProofOf(binding) }));
  return { ...common, attemptId, outcome: "SUCCEEDED", completedAt: receipt.generatedAt,
    sourceGroups: structuredClone(sourceGroups), records, failure: null };
}

/** An initial signed anchor has no ordinary daily claim or daily outcome file. */
export async function buildWindowZeroScopedCaptureLiveness({ attemptId, receipt, policy: policyInput, sourceGroups }) {
  const { assertOriginalPilotAnchorReceipt } = await import("./freshness-pilot-anchor-build.mjs");
  assertOriginalPilotAnchorReceipt(receipt);
  const policy = validateA6IssuancePolicy(policyInput);
  if (!scopedCaptureLivenessAllowed(policy) || receipt.stateRoot !== policy.stateRoot
    || receipt.appSnapshotCommit !== policy.appSnapshotCommit || !TOKEN.test(attemptId || "") || receipt.bindingCount !== 2)
    fail("WINDOW_ZERO_CAPTURE_CONTEXT_INVALID");
  const common = { schemaVersion: 1, type: "a6-scoped-capture-liveness-report", scope: policy.scope,
    policyHash: await a6IssuancePolicyHash(policy), releaseBindingHash: policy.releaseBindingHash,
    appSnapshotCommit: policy.appSnapshotCommit, stateRoot: policy.stateRoot };
  return succeededCaptureLiveness(common, attemptId, receipt, sourceGroups, []);
}

/**
 * The report for one civil day's renewal outcome. `policy` is the issuance policy the Worker is
 * configured with; `sourceGroups` the pilot manifest's (they must hash to the policy's).
 */
export async function buildScopedCaptureLivenessReport({ stateRoot, civilDate, policy: policyInput, sourceGroups, releaseDirectories = [] }) {
  const policy = validateA6IssuancePolicy(policyInput);
  if (!scopedCaptureLivenessAllowed(policy)) fail("SCOPE_NOT_APPROVED");
  if (stateRoot !== policy.stateRoot || !CIVIL_DAY.test(civilDate || "")) fail("JOURNAL_CONTEXT_INVALID");
  const days = path.join(stateRoot, RENEWAL_JOURNAL_DIRECTORY, "anchor-days");
  const outcome = readProtectedJson(path.join(days, civilDate + ".outcome.json"), "renewal outcome");
  const claim = readProtectedJson(path.join(days, civilDate + ".claim.json"), "renewal claim");
  const common = { schemaVersion: 1, type: "a6-scoped-capture-liveness-report", scope: policy.scope, policyHash: await a6IssuancePolicyHash(policy),
    releaseBindingHash: policy.releaseBindingHash, appSnapshotCommit: policy.appSnapshotCommit, stateRoot: policy.stateRoot };
  if (outcome?.type !== "pilot-anchor-renewal-report" || outcome.civilDate !== civilDate) fail("OUTCOME_INVALID");
  if (outcome.status !== "RENEWED") {
    const stoppedAt = TOKEN.test(outcome.stoppedAt || "") ? outcome.stoppedAt : "RENEWAL_FAILED";
    const attemptId = TOKEN.test(outcome.meteredAttemptId || "") ? outcome.meteredAttemptId : `anchor-failed-${civilDate}`;
    return { ...common, attemptId, outcome: "FAILED", completedAt: claim.claimedAt, sourceGroups: null, records: [], failure: { stoppedAt } };
  }
  return succeededCaptureLiveness(common, outcome.meteredAttemptId, outcome.receipt, sourceGroups, releaseDirectories);
}

/** Verify locally with the Worker's own verifier, then POST. `fetchImpl` is injected only by tests. */
export async function postScopedCaptureLivenessReport({ report, policy, token, fetchImpl = globalThis.fetch, endpoint,
  now = new Date(), beforeDispatch = null }) {
  const fixedEndpoint = livenessEndpoint(policy?.stateRoot, fetchImpl);
  endpoint ??= fixedEndpoint;
  if (endpoint !== fixedEndpoint && fetchImpl === globalThis.fetch) fail("ENDPOINT_NOT_PINNED");
  if (!TOKEN_VALUE.test(token || "")) fail("CREDENTIAL_INVALID");
  if (report.outcome === "SUCCEEDED") {
    try { await verifyScopedCaptureLiveness(report, { policy, now }); }
    catch (error) { fail("LOCAL_VERIFICATION_FAILED", error?.code || String(error)); }
  }
  let response;
  beforeDispatch?.();
  try {
    response = await fetchImpl(endpoint, { method: "POST", redirect: "error", signal: AbortSignal.timeout(15_000),
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" }, body: JSON.stringify(report) });
  } catch { return { status: "UNKNOWN", detail: "POST_RESPONSE_UNAVAILABLE" }; }
  let body = null;
  try { body = await response.json(); } catch { body = null; }
  if ([200, 201].includes(response.status) && body?.ok === true && body.attemptId === report.attemptId
    && body.outcome === report.outcome && body.duplicate === (response.status === 200)) {
    return { status: "ACCEPTED", httpStatus: response.status, duplicate: response.status === 200, attemptId: report.attemptId };
  }
  if (response.ok) return { status: "UNKNOWN", detail: "POST_RESPONSE_MISMATCH" };
  return { status: "REFUSED", httpStatus: response.status, error: typeof body?.error === "string" ? body.error.slice(0, 120) : null };
}

function ensureDeliveryDirectory(directory) {
  const stat = fs.lstatSync(directory);
  if (!path.isAbsolute(directory) || fs.realpathSync(directory) !== directory || !stat.isDirectory()
    || stat.uid !== process.getuid() || (stat.mode & 0o077)) fail("DELIVERY_DIRECTORY_UNPROTECTED");
}

function ownedDeliveryDirectory(stateRoot, create = true) {
  ensureDeliveryDirectory(stateRoot);
  // Both the normal owner and the recovery command use this same journal.
  // Keep writes outside the owner's sealed native-state inventory.
  const directory = path.join(path.dirname(stateRoot), ".k1-capture-liveness-" + digest(stateRoot).slice(0, 24));
  if (create) {
    try { fs.mkdirSync(directory, { mode: 0o700 }); }
    catch (error) { if (error.code !== "EEXIST") throw error; }
  }
  return directory;
}

function writeDeliveryEvidence(file, data) {
  const fd = fs.openSync(file, "wx", 0o600);
  try { fs.writeFileSync(fd, JSON.stringify(data) + "\n"); fs.fsyncSync(fd); }
  finally { fs.closeSync(fd); }
  const directory = fs.openSync(path.dirname(file), fs.constants.O_RDONLY);
  try { fs.fsyncSync(directory); } finally { fs.closeSync(directory); }
}

/** Exact confirmation without resending a POST or reading the signed payload. */
async function readScopedCaptureLivenessReceipt({ expected, token, fetchImpl, stateRoot, beforeDispatch = null }) {
  const url = new URL(livenessEndpoint(stateRoot, fetchImpl));
  url.searchParams.set("attemptId", expected.attemptId);
  let response, receipt;
  beforeDispatch?.();
  try {
    response = await fetchImpl(url.href, { method: "GET", redirect: "error", cache: "no-store",
      signal: AbortSignal.timeout(15_000), headers: { Authorization: `Bearer ${token}` } });
    if (response.status !== 200) return { status: "HOLD", reason: "READBACK_UNAVAILABLE", httpStatus: response.status };
    receipt = await response.json();
  } catch { return { status: "HOLD", reason: "READBACK_UNAVAILABLE" }; }
  if (typeof receipt?.usable !== "boolean" || Object.keys(receipt).length !== Object.keys(expected).length + 1
    || Object.entries(expected).some(([key, value]) => receipt[key] !== value))
    return { status: "HOLD", reason: "READBACK_MISMATCH" };
  return { status: receipt.usable && receipt.outcome === "SUCCEEDED" ? "MATCHED" : "HOLD",
    reason: receipt.usable && receipt.outcome === "SUCCEEDED" ? null : "READBACK_RETAINED_NOT_USABLE", receipt };
}

function deliveryIntent(report) {
  return { type: "scoped-capture-liveness-delivery-intent", attemptId: report.attemptId, policyHash: report.policyHash,
    completedAt: report.completedAt, outcome: report.outcome, payloadSha256: digest(JSON.stringify(report)) };
}

/** Reconcile only an already consumed POST intent. This route cannot create or resend it. */
export async function reconcileScopedCaptureLivenessReport({ report: reportInput, policy, token, fetchImpl = globalThis.fetch, beforeDispatch = null }) {
  if (!TOKEN_VALUE.test(token || "")) fail("CREDENTIAL_INVALID");
  const report = validateScopedCaptureLivenessReport(structuredClone(reportInput));
  if (policy.stateRoot !== report.stateRoot || policy.releaseBindingHash !== report.releaseBindingHash
    || policy.scope !== report.scope || await a6IssuancePolicyHash(policy) !== report.policyHash) fail("DELIVERY_POLICY_MISMATCH");
  const directory = ownedDeliveryDirectory(report.stateRoot, false);
  ensureDeliveryDirectory(directory);
  const intent = deliveryIntent(report), { type: _type, ...expected } = intent;
  const file = path.join(directory, `capture-liveness-${report.attemptId}.intent.json`);
  const check = () => {
    if (JSON.stringify(readProtectedJson(file, "liveness delivery intent")) !== JSON.stringify(intent)) fail("DELIVERY_INTENT_MISMATCH");
  };
  check();
  const result = await readScopedCaptureLivenessReceipt({ expected, token, fetchImpl, stateRoot: report.stateRoot, beforeDispatch });
  check();
  return result;
}

/**
 * Post one journalled payload and read it back. An existing intent, including
 * a process interruption before POST returned, can only read the exact result.
 */
export async function deliverScopedCaptureLivenessReport({ report: reportInput, policy, token, directory,
  fetchImpl = globalThis.fetch, now = new Date(), beforeDispatch = null }) {
  if (!TOKEN_VALUE.test(token || "")) fail("CREDENTIAL_INVALID");
  const report = validateScopedCaptureLivenessReport(structuredClone(reportInput));
  const intent = deliveryIntent(report), { type: _type, ...expected } = intent;
  if (policy.stateRoot !== report.stateRoot || policy.releaseBindingHash !== report.releaseBindingHash
    || policy.scope !== report.scope || await a6IssuancePolicyHash(policy) !== report.policyHash) fail("DELIVERY_POLICY_MISMATCH");
  directory ??= ownedDeliveryDirectory(report.stateRoot);
  ensureDeliveryDirectory(directory);
  const intentFile = path.join(directory, `capture-liveness-${report.attemptId}.intent.json`);
  const receiptFile = path.join(directory, `capture-liveness-${report.attemptId}.confirmed.json`);
  let existing = fs.existsSync(intentFile);
  if (!existing) {
    try { await verifyScopedCaptureLiveness(report, { policy, now }); }
    catch (error) {
      if (error?.code !== "a6_capture_liveness_latest_attempt_failed") fail("LOCAL_VERIFICATION_FAILED", error?.code);
    }
    try { writeDeliveryEvidence(intentFile, intent); }
    catch (error) { if (error.code !== "EEXIST") throw error; existing = true; }
  }
  const saved = readProtectedJson(intentFile, "liveness delivery intent");
  if (JSON.stringify(saved) !== JSON.stringify(intent)) fail("DELIVERY_INTENT_MISMATCH");
  const post = existing ? null : await postScopedCaptureLivenessReport({ report, policy, token, fetchImpl, now, beforeDispatch });
  if (post?.status === "REFUSED") return { status: "HOLD", reason: "POST_REFUSED", httpStatus: post.httpStatus };
  const readback = await readScopedCaptureLivenessReceipt({ expected, token, fetchImpl, stateRoot: report.stateRoot, beforeDispatch });
  if (readback.receipt) {
    const evidence = { type: "scoped-capture-liveness-delivery-confirmation", observedAt: new Date().toISOString(), ...readback.receipt };
    try { writeDeliveryEvidence(receiptFile, evidence); }
    catch (error) {
      if (error.code !== "EEXIST") throw error;
      const prior = readProtectedJson(receiptFile, "liveness confirmation");
      if (prior?.type !== evidence.type || Object.entries(expected).some(([key, value]) => prior[key] !== value))
        fail("DELIVERY_CONFIRMATION_MISMATCH");
    }
  }
  return { ...readback, postStatus: post?.status ?? null, recovered: existing };
}

async function main(argv) {
  const values = {};
  for (let index = 0; index < argv.length; index += 1) {
    if (argv[index] === "--dry-run") { values["--dry-run"] = true; continue; }
    if (!argv[index].startsWith("--") || index + 1 >= argv.length) fail("USAGE");
    values[argv[index]] = argv[index + 1];
    index += 1;
  }
  for (const flag of ["--renewal-root", "--policy", "--manifest"]) if (!values[flag]) fail("USAGE", "missing " + flag);
  const config = readAnchorRenewalConfiguration(path.resolve(values["--renewal-root"]));
  const policy = validateA6IssuancePolicy(readProtectedJson(path.resolve(values["--policy"]), "issuance policy"));
  const manifest = JSON.parse(fs.readFileSync(path.resolve(values["--manifest"]), "utf8"));
  const descriptor = readPilotEnvironmentDescriptor(path.resolve(values["--renewal-root"]));
  const report = await buildScopedCaptureLivenessReport({ stateRoot: config.stateRoot, civilDate: values["--civil-date"] || civilDateOf(new Date()),
    policy, sourceGroups: manifest.sourceGroups, releaseDirectories: [descriptor.anchors.currentDirectory] });
  if (values["--dry-run"]) {
    if (report.outcome === "SUCCEEDED") await verifyScopedCaptureLiveness(report, { policy });
    return { dryRun: true, outcome: report.outcome, attemptId: report.attemptId, completedAt: report.completedAt };
  }
  if (!values["--credential-ref"]) fail("USAGE", "missing --credential-ref");
  const isolated = readC341IsolatedMacContext({ stateRoot: policy.stateRoot, renewalRoot: path.resolve(values["--renewal-root"]) });
  assertC341IsolatedRole(isolated?.target, values["--credential-ref"], "c341-isolated-k1-capture-liveness-token", "file:");
  return deliverScopedCaptureLivenessReport({ report, policy, token: readCredentialReference(values["--credential-ref"]) });
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2))
    .then((result) => { process.stdout.write(JSON.stringify(result, null, 2) + "\n"); if (result.status && result.status !== "MATCHED") process.exitCode = 1; })
    .catch((error) => { process.stderr.write(String(error?.message || error) + "\n"); process.exitCode = 1; });
}
