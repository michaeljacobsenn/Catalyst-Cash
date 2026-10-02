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
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { a6IssuancePolicyHash, validateA6IssuancePolicy } from "../shared/a6BoundedPilotAuthority.js";
import { scopedCaptureLivenessAllowed, verifyScopedCaptureLiveness } from "../shared/a6ScopedCaptureLiveness.js";
import { civilDateOf, readAnchorRenewalConfiguration, RENEWAL_JOURNAL_DIRECTORY } from "./freshness-pilot-anchor-renewal.mjs";
import { readPilotEnvironmentDescriptor } from "./freshness-pilot-environment.mjs";
import { readCredentialReference } from "./freshness-notification-credential.mjs";

export const CAPTURE_LIVENESS_ENDPOINT = "https://api.catalystcash.app/api/admin/catalog-control/capture-liveness";
const TOKEN = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,159}$/;

const fail = (code, detail = "") => {
  const error = new Error("capture liveness report: " + code + (detail ? " — " + detail : ""));
  error.code = code;
  throw error;
};

// Private inputs (the outcome, claim and policy) must be 0600-style; the release's receipt bridge is
// written world-readable by the release writer and is trusted for its signatures, not its mode.
function readProtectedJson(file, label, { private: privateFile = true } = {}) {
  let stat;
  try { stat = fs.lstatSync(file); } catch { fail("INPUT_MISSING", label); }
  if (!stat.isFile() || stat.isSymbolicLink() || (privateFile && (stat.mode & 0o077) !== 0) || stat.size < 2 || stat.size > 4 * 1024 * 1024) {
    fail("INPUT_UNPROTECTED", label + (privateFile ? " must be a private regular file" : " must be a regular file"));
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

/**
 * The report for one civil day's renewal outcome. `policy` is the issuance policy the Worker is
 * configured with; `sourceGroups` the pilot manifest's (they must hash to the policy's).
 */
export async function buildScopedCaptureLivenessReport({ stateRoot, civilDate, policy: policyInput, sourceGroups, releaseDirectories = [] }) {
  const policy = validateA6IssuancePolicy(policyInput);
  if (!scopedCaptureLivenessAllowed(policy)) fail("SCOPE_NOT_APPROVED");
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
  const receipt = outcome.receipt;
  if (typeof receipt?.directory !== "string" || !path.isAbsolute(receipt.directory) || typeof receipt.releaseId !== "string"
    || typeof receipt.bundleCanonicalHash !== "string") fail("OUTCOME_RECEIPT_INVALID");
  const directory = locateRelease(receipt, releaseDirectories);
  const bridge = readProtectedJson(path.join(directory, "receipt-bridge.json"), "receipt bridge", { private: false });
  const acknowledgements = embeddedArtifact(bridge, "judge-acknowledgements.json");
  const bindings = embeddedArtifact(bridge, "receipt-bindings.json");
  if (!Array.isArray(acknowledgements) || !Array.isArray(bindings) || acknowledgements.length !== bindings.length) fail("RECEIPT_BRIDGE_INCOMPLETE");
  const records = bindings.map((binding, index) => ({ recordId: binding.recordId, acknowledgement: acknowledgements[index],
    semanticProof: semanticProofOf(binding) }));
  return { ...common, attemptId: outcome.meteredAttemptId, outcome: "SUCCEEDED", completedAt: outcome.receipt.generatedAt,
    sourceGroups: structuredClone(sourceGroups), records, failure: null };
}

/** Verify locally with the Worker's own verifier, then POST. `fetchImpl` is injected only by tests. */
export async function postScopedCaptureLivenessReport({ report, policy, token, fetchImpl = globalThis.fetch, endpoint = CAPTURE_LIVENESS_ENDPOINT,
  now = new Date() }) {
  if (endpoint !== CAPTURE_LIVENESS_ENDPOINT && fetchImpl === globalThis.fetch) fail("ENDPOINT_NOT_PINNED");
  if (!/^[^\s]{43,512}$/.test(token || "")) fail("CREDENTIAL_INVALID");
  if (report.outcome === "SUCCEEDED") {
    try { await verifyScopedCaptureLiveness(report, { policy, now }); }
    catch (error) { fail("LOCAL_VERIFICATION_FAILED", error?.code || String(error)); }
  }
  let response;
  try {
    response = await fetchImpl(endpoint, { method: "POST", redirect: "error", signal: AbortSignal.timeout(15_000),
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" }, body: JSON.stringify(report) });
  } catch (error) { return { status: "UNKNOWN", detail: String(error?.message || error).slice(0, 200) }; }
  let body = null;
  try { body = await response.json(); } catch { body = null; }
  if (response.status === 201 || (response.status === 200 && body?.duplicate === true)) {
    return { status: "ACCEPTED", httpStatus: response.status, duplicate: response.status === 200, attemptId: report.attemptId };
  }
  return { status: "REFUSED", httpStatus: response.status, error: typeof body?.error === "string" ? body.error.slice(0, 120) : null };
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
  return postScopedCaptureLivenessReport({ report, policy, token: readCredentialReference(values["--credential-ref"]) });
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2))
    .then((result) => { process.stdout.write(JSON.stringify(result, null, 2) + "\n"); if (result.status && result.status !== "ACCEPTED") process.exitCode = 1; })
    .catch((error) => { process.stderr.write(String(error?.message || error) + "\n"); process.exitCode = 1; });
}
