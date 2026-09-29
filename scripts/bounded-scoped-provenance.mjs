// Read-only SCOPED provenance selector. Published artifacts and existing watcher keys are authoritative.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { sha256Canonical } from "./catalog-maintenance-adapter-contracts.mjs";
import { A6_PILOT_SCOPES } from "../shared/a6PilotScopes.js";

// One binding per source group of an approved scope. Which records, exactly, is enforced where the bindings meet the
// scope-validated manifest (`verifyBoundedDispatchIntake`: complete exact source-group coverage).
const SCOPE_SIZES = new Set(Object.values(A6_PILOT_SCOPES).map((scope) => scope.recordIds.length));

const HASH = /^[a-f0-9]{64}$/;
const ATTEMPT = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,159}$/;
const OCCURRENCE = /^daily:\d{4}-\d\d-\d\d$/;
const TOKEN = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,159}$/;
const canonical = (value) => JSON.stringify(sort(value));
function sort(value) { return Array.isArray(value) ? value.map(sort) : value && typeof value === "object" ? Object.fromEntries(Object.keys(value).sort().map((key) => [key, sort(value[key])])) : value; }
function fail(code) { throw new TypeError("bounded scoped provenance: " + code); }
function artifact(published, name) {
  const row = published?.artifacts?.find((item) => item.name === name);
  if (!row || !HASH.test(row.sha256 || "") || !published?.attempt?.artifact_path) fail("MISSING_PUBLISHED_REFERENCE");
  const file = path.join(published.attempt.artifact_path, name), bytes = fs.readFileSync(file);
  if (crypto.createHash("sha256").update(bytes).digest("hex") !== row.sha256) fail("PUBLISHED_REFERENCE_HASH_MISMATCH");
  try { return { row, value: JSON.parse(bytes) }; } catch { fail("PUBLISHED_REFERENCE_JSON_INVALID"); }
}
function verifyScopedSignature(value, domain, publicKey) {
  const { bindingCanonicalHash, signatureBase64, ...core } = value || {};
  if (!HASH.test(bindingCanonicalHash || "") || typeof signatureBase64 !== "string" || !crypto.verify(null, Buffer.from(domain + "\n" + canonical(core)), publicKey, Buffer.from(signatureBase64, "base64")) || sha256Canonical({ ...core, signatureBase64 }) !== bindingCanonicalHash) fail("WATCHER_SIGNATURE_INVALID");
  return core;
}
export function selectVerifiedScopedProvenance({ catalogLedger, attemptId, expected }) {
  if (!catalogLedger || typeof catalogLedger.verifyPublishedAttempt !== "function" || !ATTEMPT.test(attemptId || "") || !expected || !OCCURRENCE.test(expected.occurrence || "") || !TOKEN.test(expected.claimToken || "") || !TOKEN.test(expected.owner || "") || !Number.isSafeInteger(expected.ownerEpoch) || expected.ownerEpoch < 1 || !Number.isSafeInteger(expected.authorityEpoch) || expected.authorityEpoch < 1 || !HASH.test(expected.authorityHash || "") || !HASH.test(expected.cohortHash || "") || !HASH.test(expected.selectionHash || "")) fail("SELECTOR_INPUT_INVALID");
  const published = catalogLedger.verifyPublishedAttempt(attemptId);
  if (published?.attempt?.attempt_id !== attemptId || published.attempt.run_kind !== "SCOPED" || published.attempt.state !== "COMMITTED" || !published.attempt.published_at || !catalogLedger.watcherTransportTrustStore?.signer?.publicKey) fail("PUBLISHED_ATTEMPT_REQUIRED");
  const references = artifact(published, "bounded-scoped-provenance-references.json").value;
  if (references?.schemaVersion !== 1 || references.type !== "bounded-scoped-provenance-references" || references.attemptId !== attemptId || !HASH.test(references.manifestDigest || "") || !/^[a-f0-9]{40}$/.test(references.appSnapshotCommit || "") || canonical(references.scopedOccurrence) !== canonical(expected) || !Array.isArray(references.artifacts) || references.artifacts.length !== 2) fail("REFERENCE_BUNDLE_INVALID");
  const descriptors = new Map(references.artifacts.map((row) => [row?.name, row?.sha256]));
  if (descriptors.size !== 2 || descriptors.get("bounded-scoped-attempt-binding.json") === undefined || descriptors.get("bounded-dispatch-bindings.json") === undefined || [...descriptors.values()].some((value) => !HASH.test(value || ""))) fail("REFERENCE_BUNDLE_INVALID");
  const attempt = artifact(published, "bounded-scoped-attempt-binding.json");
  const bindings = artifact(published, "bounded-dispatch-bindings.json");
  if (attempt.row.sha256 !== descriptors.get(attempt.row.name) || bindings.row.sha256 !== descriptors.get(bindings.row.name)) fail("REFERENCE_DESCRIPTOR_MISMATCH");
  const attemptCore = verifyScopedSignature(attempt.value, "bounded-scoped-attempt-binding-v1", catalogLedger.watcherTransportTrustStore.signer.publicKey);
  if (attemptCore.type !== "bounded-scoped-attempt-binding" || attemptCore.schemaVersion !== 1 || attemptCore.attemptId !== attemptId || attemptCore.manifestDigest !== references.manifestDigest || attemptCore.appSnapshotCommit !== references.appSnapshotCommit || canonical(attemptCore.scopedOccurrence) !== canonical(expected)) fail("ATTEMPT_BINDING_MISMATCH");
  if (!Array.isArray(bindings.value) || !SCOPE_SIZES.has(bindings.value.length)) fail("DISPATCH_BINDING_CLOSURE_INCOMPLETE");
  for (const entry of bindings.value) {
    const binding = entry?.binding || entry;
    const core = verifyScopedSignature(binding, "bounded-watcher-dispatch-binding-v1", catalogLedger.watcherTransportTrustStore.signer.publicKey);
    if (core.type !== "bounded-watcher-dispatch-binding" || core.schemaVersion !== 1 || core.attemptId !== attemptId || core.manifestDigest !== references.manifestDigest || core.appSnapshotCommit !== references.appSnapshotCommit || canonical(core.scopedOccurrence) !== canonical(expected)) fail("DISPATCH_BINDING_MISMATCH");
  }
  return Object.freeze({ attemptId, manifestDigest: references.manifestDigest, appSnapshotCommit: references.appSnapshotCommit, scopedOccurrence: structuredClone(expected), bindings: structuredClone(bindings.value), artifactReferences: Object.freeze({ attemptBindingSha256: attempt.row.sha256, dispatchBindingsSha256: bindings.row.sha256 }) });
}
