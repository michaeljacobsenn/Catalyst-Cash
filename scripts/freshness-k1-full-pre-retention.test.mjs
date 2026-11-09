// Historical witnesses exercise a new conditional reducer with declared synthetic recordArtifact clocks.
// These three times are fixtures, not reconstructed C149 inputs; the original C149 run stays incomplete.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { beforeAll, describe, it } from "vitest";
import { verifyRetainedC149Witnesses } from "./test-helpers/current884-retained-c149-witnesses.mjs";
import { predictOriginalFullPreRetentionSql as predict, compareOriginalFullPreRetentionSql as compare,
  derivePartialOriginalFullPreRetentionSql as partial } from "./freshness-k1-full-pre-retention.mjs";
const evidenceRoot = process.env.CURRENT884_C149_EVIDENCE_ROOT, runtimeRoot = process.env.CURRENT884_C149_RUNTIME_ROOT;
const SYNTHETIC_CLOCKS = ["2026-10-22T16:26:23.151Z", "2026-10-22T16:26:23.152Z", "2026-10-22T16:26:23.153Z"];
const cell = value => ["text", Buffer.from(value).toString("hex").toUpperCase()];
it("refuses caller-created full models", () => assert.throws(() => compare({ expected: {} }, {}), /REFUSED/));
describe.runIf(Boolean(evidenceRoot && runtimeRoot))("complete first-FULL pre-retention conditional SQL", () => {
  let input, model, actual, original;
  beforeAll(async () => {
    const diagnostic = JSON.parse(fs.readFileSync(path.join(evidenceRoot, "C149-original-full-public-diagnostic-v8.json"))).diagnostic;
    const verified = await verifyRetainedC149Witnesses({ evidenceRoot, runtimeRoot });
    const governed = await import(pathToFileURL(path.join(runtimeRoot, "lib/governed-release.mjs")).href);
    const release = governed.readGovernedReleaseBundle({ bundleRoot: path.join(evidenceRoot, "C149-public-witnesses-v8/governed/bundle"),
      bindingReceiptPath: path.join(evidenceRoot, "C149-public-witnesses-v8/governed/binding.json"),
      expectedAppCommit: "9c344bf93cc6e9bd0c1e6bf2f7045dce48d576c8", maxBundleAgeMs: 86400000, trustedNow: new Date("2026-10-22T16:26:23.150Z") });
    original = { before: diagnostic.logicalBefore, verified, release, stateRoot: diagnostic.request.stateRoot, trace: diagnostic.frame.trace };
    input = structuredClone(original); let n = 0;
    input.trace = input.trace.flatMap(row => {
      if (row.method !== "writeArtifact" || n >= 3) return [row];
      const value = row.returned, record = { method: "recordArtifact", arguments: [verified.attempt.attemptId,
        { name: value.name, sha256: value.sha256, byteLength: value.byteLength, mediaType: "application/json", stagedPath: value.path }],
        clocks: [SYNTHETIC_CLOCKS[n++]], uuids: [], returned: null, completed: true };
      return [row, record];
    });
    input.trace.forEach((row, i) => { row.index = i; });
    model = predict(input);
    // Only now load the target. Historical typed SQL is an independent native target except for the explicitly synthetic clocks.
    actual = structuredClone(diagnostic.logicalAtRetention.logicalState);
    const artifacts = actual.tables.find(t => t.name === "artifacts"), at = artifacts.columns.findIndex(c => c.name === "created_at");
    artifacts.rows.forEach((row, i) => { row[1][at] = cell(SYNTHETIC_CLOCKS[i]); });
    artifacts.rows.sort((a, b) => JSON.stringify(a) < JSON.stringify(b) ? -1 : JSON.stringify(a) > JSON.stringify(b) ? 1 : 0);
  });
  it("matches all 23 complete typed tables, schema, pragmas and three derived artifact texts", () => {
    const result = compare(model, actual); assert.equal(result.comparedTables, 23); assert.deepEqual(result.excludedTables, []);
    assert.equal(model.artifacts.length, 3); assert.equal(Object.isFrozen(model.expected.tables[0].rows), true);
    for (const key of ["completeSqlAndFiles", "inputProvenanceQualified", "zeroPruningQualified", "ownerContinuationAllowed", "executionAuthority", "captureAllowed", "counted"])
      assert.equal(result[key], false);
  });
  it("preserves the historical exclusion and prevents partial output or a clone from passing the full comparator", () => {
    const historical = partial(original); assert.equal(historical.expected.tables.length, 22);
    assert.deepEqual(historical.excludedTables, ["artifacts"]);
    assert.throws(() => compare(historical, actual), /REFUSED/); assert.throws(() => compare(structuredClone(model), actual), /REFUSED/);
    assert.throws(() => predict(original), /REFUSED/);
  });
  it.each(["artifacts", "attempts", "candidate_capture_receipts", "capture_objects", "census_checks", "events", "manifest_mutation_receipts",
    "observation_documents", "observation_fetch_passes", "observation_transport_provenance", "observations", "remote_deliveries", "schema_meta",
    "source_facts", "source_probation_attempts", "source_urls", "sources", "surface_checks", "surface_maintenance", "surface_slow_review_cycles",
    "surfaces", "verified_packet_evidence", "verified_packets"])("refuses any row delta in %s", name => {
    const changed = structuredClone(actual), table = changed.tables.find(t => t.name === name);
    if (table.rows.length) table.rows[0][0] = "999999999"; else table.rows.push(["1", table.columns.map(() => ["null"])]);
    assert.throws(() => compare(model, changed), /REFUSED/);
  });
  it.each(["clock-missing", "clock-extra", "clock-backwards", "clock-invalid", "record-uuid", "record-return", "record-path", "record-hash", "record-length",
    "write-uuid", "write-clock", "write-hash", "write-length", "write-name", "sequence", "duplicate-record", "unknown-call", "release", "source-order", "observation", "extra-input"])("refuses %s input", fault => {
    const changed = structuredClone(input), record = changed.trace.find(r => r.method === "recordArtifact"), write = changed.trace.find(r => r.method === "writeArtifact");
    if (fault === "clock-missing") record.clocks = [];
    if (fault === "clock-extra") record.clocks.push(record.clocks[0]);
    if (fault === "clock-backwards") record.clocks[0] = "2026-10-22T16:26:22.000Z";
    if (fault === "clock-invalid") record.clocks[0] = "bad";
    if (fault === "record-uuid") record.uuids.push("00000000-0000-4000-8000-000000000001");
    if (fault === "record-return") record.returned = {};
    if (fault === "record-path") record.arguments[1].stagedPath += ".other";
    if (fault === "record-hash") record.arguments[1].sha256 = "0".repeat(64);
    if (fault === "record-length") record.arguments[1].byteLength++;
    if (fault === "write-uuid") write.uuids = [];
    if (fault === "write-clock") write.clocks = [SYNTHETIC_CLOCKS[0]];
    if (fault === "write-hash") write.returned.sha256 = "0".repeat(64);
    if (fault === "write-length") write.returned.byteLength++;
    if (fault === "write-name") write.arguments[1] += ".extra";
    if (fault === "sequence") [changed.trace[5], changed.trace[6]] = [changed.trace[6], changed.trace[5]];
    if (fault === "duplicate-record") changed.trace.splice(6, 0, structuredClone(record));
    if (fault === "unknown-call") changed.trace[2].method = "unrecognizedMutation";
    if (fault === "release") changed.release.releaseId += "different";
    if (fault === "source-order") changed.verified.observations.reverse();
    if (fault === "observation") changed.verified.observations[0].observation.status = "UNCHANGED";
    if (fault === "extra-input") changed.target = actual;
    assert.throws(() => predict(changed), /REFUSED/);
  });
  it.each(["schema", "pragma", "column", "missing-table", "duplicate-table", "artifact-clock"])("refuses %s target", fault => {
    const changed = structuredClone(actual), table = changed.tables[0];
    if (fault === "schema") changed.schema[0].sql += " ";
    if (fault === "pragma") changed.pragmas.user_version++;
    if (fault === "column") table.columns[0].type = "BLOB";
    if (fault === "missing-table") changed.tables.pop();
    if (fault === "duplicate-table") changed.tables.push(structuredClone(table));
    if (fault === "artifact-clock") table.rows[0][1][7] = cell("2026-10-22T16:26:23.154Z");
    assert.throws(() => compare(model, changed), /REFUSED/);
  });
  it.each(["extra-document", "extra-pass", "extra-binding", "extra-queue", "eligible-document", "raw-reference", "extract-reference", "receipt-reference", "one-surface", "duplicate-surface", "wrong-surface-count", "missing-schema", "missing-pragmas"])("refuses unsupported native profile: %s", fault => {
    const changed = structuredClone(input), observation = changed.verified.observations[0], e = observation.observation.evidence;
    if (fault === "extra-document") e.documents.push({ ...e.documents[0], role: "TERMS" });
    if (fault === "extra-pass") e.passes.push({ ...e.passes[0], phase: "CONFIRMATION_PASS" });
    if (fault === "extra-binding") e.bindings.push({ ...e.bindings[0], factId: "other-fact" });
    if (fault === "extra-queue") observation.observation.queueItems.push({ ...observation.observation.queueItems[0], category: "AUDIT_DUE" });
    if (fault === "eligible-document") e.documents[0].automaticBindingEligible = true;
    if (fault === "raw-reference") observation.raw.objectHash = "0".repeat(64);
    if (fault === "extract-reference") observation.extract.objectHash = "0".repeat(64);
    if (fault === "receipt-reference") observation.receipt.objectHash = "0".repeat(64);
    // Update the original call consistently, so the regression exercises profile checks rather than a trace mismatch.
    changed.trace.find(r => r.method === "recordObservation").arguments[1] = structuredClone(observation.observation);
    if (fault === "one-surface") { changed.release.surfaces.pop(); changed.release.surfaceCount = 1; }
    if (fault === "duplicate-surface") changed.release.surfaces[1] = structuredClone(changed.release.surfaces[0]);
    if (fault === "wrong-surface-count") changed.release.surfaceCount = 3;
    if (fault === "missing-schema") delete changed.before.schema;
    if (fault === "missing-pragmas") delete changed.before.pragmas;
    assert.throws(() => predict(changed), /REFUSED/);
  });
  it("refuses getters and proxies before invoking caller code", () => {
    let calls = 0; const getter = { get before() { calls++; return input.before; } };
    assert.throws(() => predict(getter), /REFUSED/);
    assert.throws(() => predict(new Proxy(input, { getPrototypeOf() { calls++; return Object.prototype; } })), /REFUSED/);
    assert.equal(calls, 0);
  });
});
