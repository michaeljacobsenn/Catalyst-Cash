// Fixed historical TEST prediction retains its artifact exclusion. Never an authority gate.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { verifyRetainedC149Witnesses } from "./current884-retained-c149-witnesses.mjs";
import { derivePartialOriginalFullPreRetentionSql } from "../freshness-k1-full-pre-retention.mjs";
const sha = value => crypto.createHash("sha256").update(value).digest("hex");
const fail = () => { throw new Error("C149_PRE_RETENTION_PREDICTION_REFUSED"); };
const models = new WeakSet();
const freeze = value => { if (value && typeof value === "object") { Object.values(value).forEach(freeze); Object.freeze(value); } return value; };
/** Fixed before-state plus verified public witnesses and original inputs. No target SQL is read here. */
export async function predictRetainedC149PreRetention(options) {
  const verified = await verifyRetainedC149Witnesses(options);
  const bytes = fs.readFileSync(path.join(options.evidenceRoot, "C149-original-full-public-diagnostic-v8.json"));
  if (sha(bytes) !== "dcca395a692302d1338b02bc06ade908d9aab7606b2371775a29a8ecee968de9") fail();
  const diagnostic = JSON.parse(bytes).diagnostic, trace = diagnostic.frame.trace;
  const governed = await import(pathToFileURL(path.join(options.runtimeRoot, "lib/governed-release.mjs")).href);
  const completedAt = trace.find(row => row.method === "recordSurfaceCheckpoint").arguments[1].completedAt;
  const release = governed.readGovernedReleaseBundle({ bundleRoot: path.join(options.evidenceRoot, "C149-public-witnesses-v8/governed/bundle"),
    bindingReceiptPath: path.join(options.evidenceRoot, "C149-public-witnesses-v8/governed/binding.json"),
    expectedAppCommit: "9c344bf93cc6e9bd0c1e6bf2f7045dce48d576c8", maxBundleAgeMs: 86400000, trustedNow: new Date(completedAt) });
  const result = derivePartialOriginalFullPreRetentionSql({ before: diagnostic.logicalBefore, verified, trace, release, stateRoot: diagnostic.request.stateRoot });
  for (const artifact of result.artifacts) {
    const published = fs.readFileSync(path.join(options.evidenceRoot, "C149-public-witnesses-v8/state/artifacts/attempts", verified.attempt.attemptId, artifact.name));
    if (!published.equals(Buffer.from(artifact.text))) fail();
  }
  const model = { type: "C149_FIXED_PARTIAL_PRE_RETENTION_MODEL_TEST_ONLY", expected: result.expected,
    excludedTables: ["artifacts"], exclusionReason: "ORIGINAL_RECORD_ARTIFACT_PREWRITE_CLOCK_MISSING",
    completeSqlAndFiles: false, executionAuthority: false, captureAllowed: false, counted: false };
  models.add(model); return freeze(model);
}
/** Human diagnostic only: the missing artifacts table can never become a wildcard success or authorize continuation. */
export function compareRetainedC149PreRetention(model, actual) {
  if (!models.has(model) || !actual || !Array.isArray(actual.tables) || actual.tables.length !== model.expected.tables.length + 1
    || actual.tables.filter(table => table.name === "artifacts").length !== 1) fail();
  const reduced = { ...actual, tables: actual.tables.filter(table => table.name !== "artifacts") };
  if (JSON.stringify(reduced) !== JSON.stringify(model.expected)) fail();
  return freeze({ type: "C149_PARTIAL_PRE_RETENTION_DIAGNOSTIC_MATCH", comparedTables: model.expected.tables.map(table => table.name),
    excludedTables: ["artifacts"], exclusionReason: model.exclusionReason, completeSqlAndFiles: false,
    zeroPruningQualified: false, ownerContinuationAllowed: false, executionAuthority: false, captureAllowed: false, counted: false });
}
