import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { sha256Canonical } from "./catalog-maintenance-adapter-contracts.mjs";
import { selectVerifiedScopedProvenance } from "./bounded-scoped-provenance.mjs";

const hash = (bytes) => crypto.createHash("sha256").update(bytes).digest("hex");
const canonical = (value) => JSON.stringify(sort(value));
function sort(value) { return Array.isArray(value) ? value.map(sort) : value && typeof value === "object" ? Object.fromEntries(Object.keys(value).sort().map((key) => [key, sort(value[key])])) : value; }
function signed(core, domain, key) { const signatureBase64 = crypto.sign(null, Buffer.from(domain + "\n" + canonical(core)), key).toString("base64"); return { ...core, signatureBase64, bindingCanonicalHash: sha256Canonical({ ...core, signatureBase64 }) }; }
function fixture(t) { const root = fs.mkdtempSync(path.join(os.tmpdir(), "scoped-provenance-")); t.after(() => fs.rmSync(root, { recursive: true, force: true })); const pair = crypto.generateKeyPairSync("ed25519"), expected = { occurrence: "daily:2026-09-20", claimToken: "claim-token", owner: "owner", ownerEpoch: 1, authorityHash: "a".repeat(64), authorityEpoch: 1, cohortHash: "b".repeat(64), selectionHash: "c".repeat(64) }, attemptId = "scoped-attempt", manifestDigest = "d".repeat(64), appSnapshotCommit = "e".repeat(40); const attempt = signed({ schemaVersion: 1, type: "bounded-scoped-attempt-binding", attemptId, manifestDigest, appSnapshotCommit, scopedOccurrence: expected }, "bounded-scoped-attempt-binding-v1", pair.privateKey); const bindings = Array.from({ length: 10 }, (_item, index) => signed({ schemaVersion: 1, type: "bounded-watcher-dispatch-binding", attemptId, manifestDigest, appSnapshotCommit, scopedOccurrence: expected, sourceId: `source-${index}` }, "bounded-watcher-dispatch-binding-v1", pair.privateKey)); const write = (name, value) => { const bytes = Buffer.from(JSON.stringify(value)); fs.writeFileSync(path.join(root, name), bytes); return { name, sha256: hash(bytes) }; }; const attemptRef = write("bounded-scoped-attempt-binding.json", attempt), bindingsRef = write("bounded-dispatch-bindings.json", bindings); const references = write("bounded-scoped-provenance-references.json", { schemaVersion: 1, type: "bounded-scoped-provenance-references", attemptId, manifestDigest, appSnapshotCommit, scopedOccurrence: expected, artifacts: [attemptRef, bindingsRef] }); const artifacts = [attemptRef, bindingsRef, references]; const ledger = { watcherTransportTrustStore: { signer: { publicKey: pair.publicKey } }, verifyPublishedAttempt: (id) => { if (id !== attemptId) throw new Error("wrong attempt"); return { attempt: { attempt_id: attemptId, run_kind: "SCOPED", state: "COMMITTED", published_at: "2026-09-20T13:05:00.000Z", artifact_path: root }, artifacts }; } }; return { ledger, attemptId, expected, root, artifacts }; }
test("returns only authenticated published SCOPED references", (t) => { const f = fixture(t), result = selectVerifiedScopedProvenance({ catalogLedger: f.ledger, attemptId: f.attemptId, expected: f.expected }); assert.equal(result.bindings.length, 10); assert.equal(result.attemptId, f.attemptId); });
test("rejects wrong attempt, replayed context, and missing published reference", (t) => { const f = fixture(t); assert.throws(() => selectVerifiedScopedProvenance({ catalogLedger: f.ledger, attemptId: "other-attempt", expected: f.expected }), /wrong attempt|PUBLISHED/); assert.throws(() => selectVerifiedScopedProvenance({ catalogLedger: f.ledger, attemptId: f.attemptId, expected: { ...f.expected, claimToken: "replayed-token" } }), /REFERENCE_BUNDLE_INVALID/); const missing = { ...f.ledger, verifyPublishedAttempt: () => ({ attempt: { attempt_id: f.attemptId, run_kind: "SCOPED", state: "COMMITTED", published_at: "x", artifact_path: f.root }, artifacts: f.artifacts.filter((row) => row.name !== "bounded-dispatch-bindings.json") }) }; assert.throws(() => selectVerifiedScopedProvenance({ catalogLedger: missing, attemptId: f.attemptId, expected: f.expected }), /MISSING_PUBLISHED_REFERENCE/); });

test("refuses a non-SCOPED published attempt, artifact substitution, and cross-authority context", (t) => {
  const f = fixture(t);
  const published = f.ledger.verifyPublishedAttempt(f.attemptId);
  const wrongRunKind = { ...f.ledger, verifyPublishedAttempt: () => ({ ...published,
    attempt: { ...published.attempt, run_kind: "FULL" } }) };
  assert.throws(() => selectVerifiedScopedProvenance({ catalogLedger: wrongRunKind, attemptId: f.attemptId,
    expected: f.expected }), /PUBLISHED_ATTEMPT_REQUIRED/);
  const substitutedArtifact = { ...f.ledger, verifyPublishedAttempt: () => ({ ...published,
    artifacts: published.artifacts.map((artifact) => artifact.name === "bounded-dispatch-bindings.json"
      ? { ...artifact, sha256: "0".repeat(64) } : artifact) }) };
  assert.throws(() => selectVerifiedScopedProvenance({ catalogLedger: substitutedArtifact, attemptId: f.attemptId,
    expected: f.expected }), /PUBLISHED_REFERENCE_HASH_MISMATCH/);
  assert.throws(() => selectVerifiedScopedProvenance({ catalogLedger: f.ledger, attemptId: f.attemptId,
    expected: { ...f.expected, authorityHash: "f".repeat(64) } }), /REFERENCE_BUNDLE_INVALID/);
});
