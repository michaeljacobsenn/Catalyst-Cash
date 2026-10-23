// Closed export projection only; no native replay, acquisition or SQL/files acceptance.
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import { it } from "vitest";
import { current884FullPublicDiagnostic as project } from "./test-helpers/current884-full-public-diagnostic.mjs";
const lock = "12345678-1234-4234-8234-123456789abc";
const digest = bytes => crypto.createHash("sha256").update(bytes).digest("hex");
function fixture() {
  return { type: "original-full-TEST-diagnostics", status: "DIAGNOSTIC_RETAINED_HELD", ownerClosed: true,
    sqlAndFilesExact: false, executionAuthority: false, captureAllowed: false, counted: false,
    diagnostic: { logicalBefore: { sentinel: "UNCHANGED_TYPED_SQL" }, frame: { type: "K1_ORIGINAL_FULL_DIAGNOSTIC_TEST",
      ledgerClosed: true, released: true, executionAuthority: false, captureAllowed: false, counted: false,
      accounting: { phase: "CLOSED" }, trace: [{ index: 0, method: "acquire", completed: true,
        uuids: [lock, "22345678-1234-4234-8234-123456789abc"], returned: { token: lock, acquiredAt: "2026-10-22T12:00:00.000Z" } }] } } };
}
const bytes = value => Buffer.from(JSON.stringify(value));
it("projects only the released lock capability, retains all other data and binds unchanged private bytes", () => {
  const input = bytes(fixture()), retained = Buffer.from(input), output = project(input), value = JSON.parse(output);
  assert.deepEqual(input, retained); assert.equal(output.includes(Buffer.from(lock)), false);
  assert.equal(value.publicExport.privateDiagnosticSha256, digest(input));
  assert.deepEqual(value.diagnostic.logicalBefore, fixture().diagnostic.logicalBefore);
  assert.equal(value.publicExport.rawPrivateDiagnosticRequiredForCompleteComparison, true);
  assert.equal(value.diagnostic.frame.trace[0].returned.releasedLockOwnerSha256, digest(lock));
  assert.equal(value.sqlAndFilesExact, false); assert.equal(value.executionAuthority, false);
});
it.each(["released", "closed", "accounting", "authority", "counted", "duplicate", "index", "mismatch", "shape", "uuid", "temporary-uuid", "already-projected"])(
  "%s refuses without mutating source bytes", fault => {
    const value = fixture(), frame = value.diagnostic.frame, row = frame.trace[0];
    if (fault === "released") frame.released = false;
    if (fault === "closed") value.ownerClosed = false;
    if (fault === "accounting") frame.accounting.phase = "BOUND";
    if (fault === "authority") value.executionAuthority = true;
    if (fault === "counted") value.counted = true;
    if (fault === "duplicate") frame.trace.push(structuredClone(row));
    if (fault === "index") row.index = 1;
    if (fault === "mismatch") row.uuids[0] = "foreign";
    if (fault === "shape") row.returned.extra = true;
    if (fault === "uuid") row.returned.token = row.uuids[0] = "not-a-uuid";
    if (fault === "temporary-uuid") row.uuids[1] = "not-a-uuid";
    if (fault === "already-projected") value.publicExport = {};
    const input = bytes(value), retained = Buffer.from(input);
    assert.throws(() => project(input), /ORIGINAL_FULL_PUBLIC_EXPORT_REFUSED/); assert.deepEqual(input, retained);
  });
it("does not redact arbitrary unknown fields or suppress the required whole-result scanner", () => {
  const value = fixture(); value.extra = { protectedField: "MUST_REMAIN_FOR_SCANNER" };
  assert.deepEqual(JSON.parse(project(bytes(value))).extra, value.extra);
});
it.runIf(Boolean(process.env.CURRENT884_RETAINED_FULL_DIAGNOSTIC))("projects genuine retained original diagnostic without a native rerun", () => {
  const input = fs.readFileSync(process.env.CURRENT884_RETAINED_FULL_DIAGNOSTIC);
  const output = project(input), raw = JSON.parse(input), value = JSON.parse(output);
  assert.equal(value.publicExport.privateDiagnosticSha256, digest(input));
  assert.deepEqual(value.diagnostic.logicalBefore, raw.diagnostic.logicalBefore);
  assert.deepEqual(value.diagnostic.logicalAtRetention, raw.diagnostic.logicalAtRetention);
  assert.deepEqual(value.diagnostic.logicalAfter, raw.diagnostic.logicalAfter);
  assert.deepEqual(value.diagnostic.filesAfter, raw.diagnostic.filesAfter);
  assert.deepEqual(value.diagnostic.frame.trace.filter(row => row.method !== "acquire"),
    raw.diagnostic.frame.trace.filter(row => row.method !== "acquire"));
  assert.equal(value.attemptId, raw.attemptId); assert.equal(value.appendedStarts, raw.appendedStarts);
});

it("preserves an exact-comparison held result as export data without conferring authority", () => {
  const value=fixture(); value.sqlAndFilesExact=true; value.comparison={comparedTables:23,artifactCount:8,zeroDeletionPredicted:true};
  const out=JSON.parse(project(bytes(value))); assert.equal(out.sqlAndFilesExact,true); assert.deepEqual(out.comparison,value.comparison);
  for(const key of ["executionAuthority","captureAllowed","counted"]) assert.equal(out[key],false);
  assert.equal(out.ownerClosed,true); assert.equal(out.publicExport.domain,"EXPORT_ONLY_NO_AUTHORITY");
});
it.each([undefined,{}, {comparedTables:22,artifactCount:8,zeroDeletionPredicted:true}, {comparedTables:23,artifactCount:7,zeroDeletionPredicted:true},
  {comparedTables:23,artifactCount:8,zeroDeletionPredicted:false}, {comparedTables:23,artifactCount:8,zeroDeletionPredicted:true,executionAuthority:true}])(
  "refuses an unqualified true comparison export %j", comparison=>{const value=fixture();value.sqlAndFilesExact=true;value.comparison=comparison;assert.throws(()=>project(bytes(value)),/ORIGINAL_FULL_PUBLIC_EXPORT_REFUSED/);});
