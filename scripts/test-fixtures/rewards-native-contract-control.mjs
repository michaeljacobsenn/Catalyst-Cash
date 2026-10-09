// Offline TEST control over the actual current catalog plan and an authentic retained PayPal page.
// This fixture creates no pilot manifest, acquisition grant or live authority.
import fs from "node:fs";
import { createHash } from "node:crypto";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { buildCatalogRecordWatchPlan } from "../catalog-record-watch-plan.mjs";
import { projectPilotRecordWatchPlan } from "../freshness-pilot-plan-projection.mjs";
import { validatePilotProofSpec } from "../freshness-pilot-proof-spec.mjs";
import { compileAuthenticatedNativeRewardsConsumerReceipt, intakeAuthenticatedNativeRewardsRelease } from "../rewards-native-record-consumer-compiler.mjs";
import { completeDisposableNativeRelease, createDisposableNativeRewards } from "../test-helpers/disposable-native-rewards.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const request = JSON.parse(process.argv[2]);
if (request.asOf !== "2026-10-08T12:10:00.000Z" || request.anchorAt !== "2026-10-08T12:00:00.000Z") {
  throw new TypeError("TEST_CONTRACT_CONTROL_CLOCK_REQUIRED");
}
const output = path.join(fs.realpathSync(path.dirname(path.resolve(request.out))), path.basename(request.out));
if (output === ROOT || output.startsWith(ROOT + path.sep) || !path.isAbsolute(request.out)) {
  throw new TypeError("TEST_CONTRACT_CONTROL_EXTERNAL_OUTPUT_REQUIRED");
}
const parent = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "current-contract-control-")));
const recordId = "rewards-card:paypal-cashback-mastercard";
const snapshot = "e".repeat(40);
const appPlan = await buildCatalogRecordWatchPlan({ generatedAt: request.anchorAt });
const record = appPlan.records.find(row => row.recordId === recordId && row.surfaceId === "REWARDS_CATALOG");
const retained = JSON.parse(fs.readFileSync(path.join(ROOT, "scripts/test-fixtures/retained-evidence/paypal-cashback-capture-11.json")));
const response = retained.captures.find(capture => capture.status === 200);
const sourceUrl = response?.sourceUrl;
const retainedBody = response && Buffer.from(response.bodyBase64, "base64");
const retainedBodyDigest = retainedBody && createHash("sha256").update(retainedBody).digest("hex");
if (retainedBodyDigest !== "e3da527d026f0d9789bf1f5839648a89c51d8844ac60e657e827ed15296bbebb"
  || !record || !response || !record.sourceCandidates.some(source => source.url === sourceUrl)) {
  throw new TypeError("TEST_CONTRACT_CONTROL_RETAINED_SOURCE_MISMATCH");
}
// The TEST cohort pins the current record's complete fields, and the unchanged projection keeps
// every current rewards/rotating record. It makes no claim to be the historical339 pilot cohort.
const cohort = [{
  surfaceId: record.surfaceId, recordId: record.recordId,
  recordValueHash: record.recordValueHash, proofTargetHash: record.proofTargetHash, sourceUrl,
  pinned: Object.fromEntries(["adapterId", "adapterContractHash", "sourceAuthority", "freshnessSlaDays", "requiredAssertions"]
    .map(field => [field, structuredClone(record[field])])),
}];
const spec = validatePilotProofSpec(JSON.parse(fs.readFileSync(path.join(ROOT, "catalog/pilot-record-proof-spec.json"))));
let fixture, stage = "fixture", result;
try {
  fixture = await createDisposableNativeRewards({
    now: request.anchorAt, snapshot, parent, selected: [recordId],
    realPages: { [recordId]: Buffer.from(response.bodyBase64, "base64") },
    proofSpecRecords: spec.records,
    planFactory: ({ hashJson }) => projectPilotRecordWatchPlan({ appPlan, cohort, hashJson, generatedAt: request.anchorAt }).plan,
  });
  if (fixture.plan.recordCount !== 341 || fixture.plan.records.filter(row => row.surfaceId === "ROTATING_CATEGORIES").length !== 17) {
    throw new TypeError("TEST_CONTRACT_CONTROL_CURRENT_INVENTORY_REQUIRED");
  }
  stage = "anchor";
  const anchor = await completeDisposableNativeRelease(fixture, { now: request.anchorAt, snapshot });
  stage = "intake";
  const capability = await intakeAuthenticatedNativeRewardsRelease({
    nativeRuntimeRoot: fixture.runtimeRoot, releaseDirectory: anchor.directory,
    ledger: fixture.ledger, appSnapshotCommit: snapshot, asOf: request.asOf,
  });
  stage = "compile";
  const compiled = await compileAuthenticatedNativeRewardsConsumerReceipt({ capability, asOf: request.asOf });
  const outcome = compiled.outcomes.find(row => row.recordId === recordId);
  result = { stage: "compiled", runtimeBindingPrepared: outcome?.runtimeBindingPrepared ?? null,
    reasonCodes: outcome?.reasonCodes ?? null, receiptSurfaceContractHash: compiled.receipt.surfaceContractHash,
    receiptRows: Object.keys(compiled.receipt.rows), recordCount: fixture.plan.recordCount };
} catch (error) {
  result = { stage: "failed-before-verdict:" + stage, error: String(error.message) };
} finally {
  fixture?.cleanup();
  fs.rmSync(parent, { recursive: true, force: true });
}
result.testClass = "DISPOSABLE_CURRENT341_CONTROL";
result.retainedCaptureObservedAt = response.observedAt;
result.retainedBodyDigest = retainedBodyDigest;
fs.writeFileSync(output, JSON.stringify(result, null, 2) + "\n", { flag: "wx", mode: 0o600 });
