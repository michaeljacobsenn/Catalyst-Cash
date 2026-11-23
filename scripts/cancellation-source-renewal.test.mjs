import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import dns from "node:dns";
import https from "node:https";
import { EventEmitter } from "node:events";
import { PassThrough } from "node:stream";
import path from "node:path";
import { onTestFinished, test, vi } from "vitest";
import { createProspectiveIntegrationCaptureUnder, createProspectiveRegistrationCaptureUnder } from "./acquisition-grant-ledger.mjs";
import { recoverC265ScopedRenewalUnion, refreshTestCancellationObservations, verifyC265ScopedRenewalUnion } from "./prospective-cancellation-refresh.mjs";
import { assertK1RecordedNativeAdoption } from "./acquisition-prospective-full.mjs";
import { inspectC265FinitePilotAccounting, inspectC265ScopedRenewalSettlement } from "./acquisition-prospective-integration.mjs";
import { prospectiveWindowResolverUnder, validateProspectiveWindowRecords } from "./acquisition-prospective-window.mjs";
import { A6_C265_FINITE_SOURCE, A6_C265_RENEWED_FINITE_PILOT_DECISION, A6_INTEGRATION_SUCCESSOR_STOP_RULE_SHA256,
  a6C265RenewedFiniteCapacity, a6FinitePilotProgrammeWindows } from "../shared/a6FreshnessCapacity.js";
import { C267_FINITE_TRANSPORT_POLICY, prospectiveWindowPolicySha256 } from "./acquisition-prospective-transport-policy.mjs";
import { finitePilotWindowsForTest } from "./test-helpers/finite-pilot-window-fixture.mjs";
import { hashCatalogValueSync } from "../shared/catalogValueHash.js";
import { C265_SCOPED_RENEWAL_SCHEMA, C265_SCOPED_RENEWAL_DECISION,
  c265ScopedRenewalCapacity, c265ScopedRenewalTransport } from "./acquisition-c265-renewal-policy.mjs";
import { assertCancellationSourceRenewalMatches, inspectCancellationRenewalArtifact, prepareCancellationSourceRenewal,
  previewCancellationSourceRenewal } from "./cancellation-source-renewal.mjs";

const retainedCloseoutCommit = "3a950e4701ca69c60b3069e433ea48341c6fc1f4";
const read = file => execFileSync("git", ["show", retainedCloseoutCommit + ":" + file], { maxBuffer: 4 * 1024 * 1024 });
const inputs = {
  catalogBytes: read("public/data/catalog.json"),
  contractBytes: read("catalog/surface-contract.json"),
  artifactBytes: read("catalog/evidence/cancellation-link-observations.json"),
};
const first = "2026-11-19T03:50:56.813Z";
const before = "2026-11-19T03:50:56.812Z";
const noonExample = "2026-11-19T17:00:00.000Z";
const last = "2026-11-20T14:17:25.590Z";
const freshReplacement = "2026-11-19T03:50:56.813Z";

test("scope exact expiry boundary, untouched safe capacity and no grant", () => {
  const prior = previewCancellationSourceRenewal(inputs, before);
  assert.equal(prior.targets.length, 0);
  assert.equal(prior.retained.length, 137);
  assert.equal(prior.accounting.minimumOperating, 1431);
  assert.equal(prior.accounting.minimumOverall, 1514);
  const at = previewCancellationSourceRenewal(inputs, first);
  assert.equal(at.targets.length, 1);
  assert.equal(at.targets[0].initialUrl, "https://account.adobe.com/plans");
  assert.equal(at.targets[0].method, "HEAD");
  assert.equal(at.targets[0].maximumStarts, 1);
  assert.equal(at.retained.length, 136);
  assert.equal(at.approvalClock, null);
  assert.equal(at.executionAuthority, false);
  assert.equal(at.grantAvailable, false);
});

test("historical comparison reproduces 72 targets /119 max and final 137/238 exactly", () => {
  const example = previewCancellationSourceRenewal(inputs, noonExample);
  assert.equal(example.targets.length, 72);
  assert.equal(example.retained.length, 65);
  assert.equal(example.accounting.maximumStarts, 119);
  assert.deepEqual(example.accounting, { maximumStarts: 119, projectedRefreshClose: 1486,
    projectedTotal: 1542, projectedGeneral: 1522, minimumOperating: 1542, minimumOverall: 1625,
    reservation: 103, remainingPilot: 56 });
  const full = previewCancellationSourceRenewal(inputs, last);
  assert.equal(full.targets.length, 137);
  assert.equal(full.accounting.maximumStarts, 238);
  assert.equal(full.accounting.minimumOperating, 1661);
  assert.equal(full.accounting.minimumOverall, 1744);
});

test("modified archived observations, noncanonical clocks, and changed SLA refuse", () => {
  assert.throws(() => previewCancellationSourceRenewal({ ...inputs, artifactBytes: Buffer.concat([inputs.artifactBytes, Buffer.from("\n")]) }, first),
    /ACCEPTED_ARTIFACT_CHANGED/);
  assert.throws(() => previewCancellationSourceRenewal(inputs, first.replace("Z", "+00:00")), /CLOCK_INVALID/);
  const contract = JSON.parse(inputs.contractBytes);
  contract.surfaces.find(surface => surface.id === "CANCELLATION_LINKS").freshness.tightDays++;
  assert.throws(() => previewCancellationSourceRenewal({ ...inputs, contractBytes: Buffer.from(JSON.stringify(contract)) }, first),
    /FRESHNESS_CONTRACT_CHANGED/);
});

function replaced() {
  const result = JSON.parse(inputs.artifactBytes);
  result.observations.find(row => row.url === "https://account.adobe.com/plans").observedAt = freshReplacement;
  result.generatedAt = freshReplacement;
  return result;
}
const bytes = value => Buffer.from(JSON.stringify(value));

test("structural replacement is held for actual issuer settlement and yields no authority", () => {
  const result = inspectCancellationRenewalArtifact(inputs, "2026-11-19T03:51:00.000Z", bytes(replaced()));
  assert.equal(result.refreshedCount, 1);
  assert.equal(result.retainedCount, 136);
  assert.equal(result.executionAuthority, false);
  assert.equal(result.authority, "HELD_RECORDED_ISSUER_SETTLEMENT_REQUIRED");
});

test("retained row rewrites, wrong request mode, and missing selected proof refuse", () => {
  const horizon = "2026-11-19T03:51:00.000Z";
  const retained = replaced();
  retained.observations.find(row => row.url !== "https://account.adobe.com/plans").observedAt = freshReplacement;
  assert.throws(() => inspectCancellationRenewalArtifact(inputs, horizon, bytes(retained)), /RETAINED_OBSERVATION_CHANGED/);
  const mode = replaced();
  mode.observations.find(row => row.url === "https://account.adobe.com/plans").method = "GET";
  assert.throws(() => inspectCancellationRenewalArtifact(inputs, horizon, bytes(mode)), /REPLACEMENT_SCOPE_CHANGED/);
  assert.throws(() => inspectCancellationRenewalArtifact(inputs, horizon, inputs.artifactBytes), /REPLACEMENT_NOT_CURRENT/);
});

const privateProofRoot = process.env.C301_HISTORICAL_SOURCE_PROOF_ROOT;
test.skipIf(!privateProofRoot)("mount exact private C265 prefixes read-only and refuse changed ledger or proposed capacity", () => {
  const ledger = path.resolve(privateProofRoot, "../real-source-evidence-20260910/acquisition-ledger.jsonl");
  const evidence = { ...inputs, ledgerBytes: fs.readFileSync(ledger), journalBytes: fs.readFileSync(ledger + ".prospective-integration-attempts.jsonl"),
    closeoutBytes: fs.readFileSync(path.join(privateProofRoot, "C265-EXACT-SOURCE-POSTRUN-RECONCILIATION.json")),
    adoptionBytes: fs.readFileSync(path.join(privateProofRoot, "C265-EXACT-POPULATED-SOURCE-ADOPTION.json")) };
  const now = Date.parse("2026-11-18T22:00:00.000Z");
  const scope = prepareCancellationSourceRenewal(evidence, noonExample, now);
  assert.equal(scope.openingHistoryVerified, true);
  assertCancellationSourceRenewalMatches(scope, evidence, now);
  assert.throws(() => assertCancellationSourceRenewalMatches({ ...scope,
    accounting: { ...scope.accounting, remainingPilot: 55 } }, evidence, now), /EXACT_SCOPE_CHANGED/);
  assert.throws(() => prepareCancellationSourceRenewal({ ...evidence,
    ledgerBytes: Buffer.concat([evidence.ledgerBytes, Buffer.from("\n")]) }, noonExample, now), /RECORDED_HISTORY_CHANGED/);
  assert.throws(() => prepareCancellationSourceRenewal(evidence, noonExample, Date.parse(noonExample)), /FUTURE_CUTOVER_REQUIRED/);
});

function mountedEvidence() {
  const ledger = path.resolve(privateProofRoot, "../real-source-evidence-20260910/acquisition-ledger.jsonl");
  return { ...inputs, ledger, ledgerBytes: fs.readFileSync(ledger),
    journalBytes: fs.readFileSync(ledger + ".prospective-integration-attempts.jsonl"),
    closeoutBytes: fs.readFileSync(path.join(privateProofRoot, "C265-EXACT-SOURCE-POSTRUN-RECONCILIATION.json")),
    adoptionBytes: fs.readFileSync(path.join(privateProofRoot, "C265-EXACT-POPULATED-SOURCE-ADOPTION.json")) };
}

function scopedFixture(evidence) {
  const opening = A6_C265_FINITE_SOURCE;
  const approvedAt = "2026-11-19T03:50:00.000Z";
  const requiredThrough = "2026-11-19T03:51:10.000Z";
  const renewalPlan = prepareCancellationSourceRenewal(evidence, requiredThrough, Date.parse(approvedAt));
  const cap = c265ScopedRenewalCapacity(renewalPlan.accounting.maximumStarts);
  const prior = JSON.parse(evidence.adoptionBytes).records;
  const next = { ...prior.at(-1),
    schemaVersion: C265_SCOPED_RENEWAL_SCHEMA, windowId: "approved-prospective-freshness-window-C302-SCOPED-RENEWAL-TEST",
    approvalDecision: C265_SCOPED_RENEWAL_DECISION,
    approvalReference: "TEST ONLY controlled replay of the scoped successor against immutable source history.",
    approvalReceiptSha256: "7".repeat(64), approvedAt, effectiveFrom: approvedAt, expiresAt: "2026-11-19T03:51:05.000Z",
    baselineStarts: opening.starts, baselineLines: opening.starts, baselineSha256: opening.ledgerSha256,
    operatingCeilingBefore: 1431, operatingCeiling: cap.operatingCeiling, globalCeiling: cap.globalCeiling,
    capacityPolicySha256: hashCatalogValueSync(cap), stopRuleSha256: A6_INTEGRATION_SUCCESSOR_STOP_RULE_SHA256,
    refreshPredecessor: { windowId: prior.at(-1).windowId, recordSha256: opening.recordSha256,
      journalPrefixBytes: opening.journalBytes, journalPrefixSha256: opening.journalSha256 },
    phaseMaxima: { integration: cap.integrationMaximum, registrationOnePay: 0, registrationPayPal: 0, anchor: 0,
      scoped: 0, scopedGroups: [0, 0] }, renewalPlan };
  next.transportPolicySha256 = hashCatalogValueSync(c265ScopedRenewalTransport(next));
  return { records: [...prior, next], requiredThrough };
}

function closedRenewalProgramme(basis, startAt) {
  const capacity = a6C265RenewedFiniteCapacity(basis);
  const baseline = { baselineStarts: basis.starts, baselineLines: basis.starts, baselineSha256: basis.ledgerSha256 };
  const starts = Array.from({ length: 8 }, (_, index) => new Date(Date.parse(startAt) + index * 86_400_000).toISOString());
  const first = { ...finitePilotWindowsForTest({ ...baseline, starts })[0], ...baseline, schemaVersion: 15,
    approvalDecision: A6_C265_RENEWED_FINITE_PILOT_DECISION, sourceBasis: basis,
    sourceRecordSha256: basis.recordSha256, capacityPolicySha256: hashCatalogValueSync(capacity),
    operatingCeilingBefore: capacity.operatingCeiling, operatingCeiling: basis.starts + 56, globalCeiling: capacity.globalCeiling };
  first.transportPolicySha256 = prospectiveWindowPolicySha256(first);
  return a6FinitePilotProgrammeWindows(first);
}

test.skipIf(!privateProofRoot).each([200, 429])("scoped writer uses the real meter and handles HTTP %i", async status => {
  const e = mountedEvidence(), { records, requiredThrough } = scopedFixture(e);
  const window = records.at(-1);
  assert.equal(validateProspectiveWindowRecords(records).at(-1).renewalPlan.retained.length, 136);
  const replacementDrift = structuredClone(records);
  replacementDrift.at(-1).globalCeiling++;
  assert.throws(() => validateProspectiveWindowRecords(replacementDrift), /SCOPED_RENEWAL_RECORD_REFUSED/);
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "prospective-integration-TEST-C302-")));
  fs.chmodSync(root, 0o700);
  const ledger = path.join(root, "TEST-acquisition-ledger.jsonl"), journal = path.join(root, "TEST-integration-attempts.jsonl");
  fs.writeFileSync(ledger, e.ledgerBytes, { mode: 0o600 });
  fs.writeFileSync(journal, e.journalBytes, { mode: 0o600 });
  const observationPath = path.join(root, "TEST-cancellation-observations.json");
  fs.writeFileSync(observationPath, e.artifactBytes, { mode: 0o600 });
  for (const [name, data] of [["TEST-catalog.json", e.catalogBytes], ["TEST-surface-contract.json", e.contractBytes],
    ["TEST-source-closeout.json", e.closeoutBytes], ["TEST-source-adoption.json", e.adoptionBytes]]) {
    fs.writeFileSync(path.join(root, name), data, { mode: 0o600 });
  }
  for (const suffix of [".max-location-private.json", ".alltrails-get-location-private.json",
    ".barkbox-location-private.json", ".wix-terminal-location-private.json"]) {
    const original = e.ledger + ".prospective-integration-attempts.jsonl" + suffix;
    if (fs.existsSync(original)) fs.writeFileSync(journal + suffix, fs.readFileSync(original), { mode: 0o600 });
  }
  onTestFinished(() => {
    vi.restoreAllMocks();
    assert.deepEqual(fs.readFileSync(e.ledger), e.ledgerBytes);
    assert.deepEqual(fs.readFileSync(e.ledger + ".prospective-integration-attempts.jsonl"), e.journalBytes);
    fs.rmSync(root, { recursive: true, force: true });
  });
  let observedAt = Date.parse("2026-11-19T03:50:59.000Z"), dnsCalls = 0, registration = false;
  const registrationTarget = C267_FINITE_TRANSPORT_POLICY.targets.find(row => row.phase === "registrationPayPal");
  vi.spyOn(dns.promises, "lookup").mockImplementation(async host => {
    dnsCalls++;
    assert.equal(host, registration ? new URL(registrationTarget.initialUrl).hostname : "account.adobe.com");
    assert.equal(fs.readFileSync(ledger, "utf8").trimEnd().split("\n").length, registration ? 1369 : 1368);
    if (!registration) assert.deepEqual(fs.readFileSync(observationPath), e.artifactBytes);
    return [{ address: "8.8.8.8", family: 4 }];
  });
  vi.spyOn(https, "request").mockImplementation((input, options, callback) => {
    if (registration) [options, callback] = [input, options];
    assert.equal(options.method, registration ? "GET" : "HEAD");
    const request = new EventEmitter();
    request.destroy = error => queueMicrotask(() => request.emit("error", error));
    request.end = () => queueMicrotask(() => {
      const response = new PassThrough();
      response.statusCode = status;
      response.headers = registration ? { "content-type": "text/html" } : {};
      response.setTimeout = () => {};
      callback(response);
      const retained = "./test-fixtures/retained-evidence/paypal-cashback-diagnostic-v2-round-1-5.json";
      const body = registration
        ? Buffer.from(JSON.parse(fs.readFileSync(new URL(retained, import.meta.url))).captures[0].bodyBase64, "base64")
        : undefined;
      queueMicrotask(() => response.end(body));
    });
    return request;
  });
  const capture = initialUrl => createProspectiveIntegrationCaptureUnder({ root, records, initialUrl, clock: () => observedAt,
    wait: async ms => { observedAt += ms; } });
  const oldRows = fs.readFileSync(ledger);
  assert.throws(() => inspectC265ScopedRenewalSettlement(records, oldRows, journal), /not completely/);
  await assert.rejects(capture("https://account.grammarly.com/subscription").then(value => value.run()));
  assert.equal(dnsCalls, 0);
  const run = () => refreshTestCancellationObservations({ root, records, clock: () => observedAt,
    wait: async ms => { observedAt += ms; } });
  if (status === 429) {
    await assert.rejects(run(), /source is stopped/);
    assert.equal(dnsCalls, 1);
    assert.deepEqual(fs.readFileSync(observationPath), e.artifactBytes);
    assert.throws(() => inspectC265ScopedRenewalSettlement(records, fs.readFileSync(ledger), journal), /not completely/);
    assert.match(fs.readFileSync(journal, "utf8").slice(e.journalBytes.length), /"type":"STOP"/);
    await assert.rejects(run(), /RECORDED_HISTORY_CHANGED/);
    assert.equal(dnsCalls, 1);
    return;
  }
  const result = await run();
  assert.equal(result.state, "COMPLETE");
  assert.equal(result.acquisitionMode, "TEST_ONLY");
  assert.equal(result.proof.executionAuthority, false);
  assert.equal(dnsCalls, 1);
  const currentLedger = fs.readFileSync(ledger);
  const verified = inspectC265ScopedRenewalSettlement(records, currentLedger, journal);
  assert.equal(verified.sourceStarts, 1);
  assert.equal(verified.baselineStarts, 1368);
  assert.ok(currentLedger.subarray(0, oldRows.length).equals(oldRows));
  const replacementBytes = fs.readFileSync(observationPath);
  const artifact = JSON.parse(replacementBytes);
  const applied = artifact.observations.find(row => row.url === window.renewalPlan.targets[0].initialUrl);
  assert.equal(applied.observedAt, verified.observations[0].settledAt);
  const union = replacementBytes => ({ ...inputs, records, ledgerBytes: currentLedger, journalPath: journal,
    previousArtifactBytes: inputs.artifactBytes, replacementBytes });
  assert.deepEqual(verifyC265ScopedRenewalUnion({ ...union(replacementBytes),
    observedNow: Date.parse(requiredThrough) }), result.proof);
  const recovered = recoverC265ScopedRenewalUnion({ ...union(undefined), observedNow: Date.parse(requiredThrough) });
  assert.deepEqual(recovered.replacementBytes, replacementBytes);
  assert.deepEqual(recovered.proof, result.proof);
  assert.equal(result.proof.lastSettledAt, applied.observedAt);
  assert.equal(result.proof.ledgerByteLength, currentLedger.length);
  assert.equal(result.proof.journalByteLength, fs.statSync(journal).size);
  const { sourceBasis } = result.proof;
  const finiteStart = "2026-11-19T03:51:06.000Z";
  const pilot = closedRenewalProgramme(sourceBasis, finiteStart);
  const programme = [...records, ...pilot];
  assert.equal(validateProspectiveWindowRecords(programme).length, 20);
  const consumerSha256 = "b".repeat(64);
  const adopt = record => ({ schemaVersion: 1, renewalRoot: root, consumerSha256,
    programmeRootRecordSha256: hashCatalogValueSync(record), approvalReceiptSha256: record.approvalReceiptSha256 });
  assert.deepEqual(assertK1RecordedNativeAdoption([adopt(pilot[0])], programme, consumerSha256), adopt(pilot[0]));
  assert.throws(() => assertK1RecordedNativeAdoption([adopt(programme[11])], programme, consumerSha256),
    /finite programme and consumer adoption required/);
  assert.throws(() => assertK1RecordedNativeAdoption([adopt(pilot[1])], programme, consumerSha256),
    /finite programme and consumer adoption required/);
  assert.throws(() => assertK1RecordedNativeAdoption([adopt(pilot[0])], programme, "c".repeat(64)),
    /finite programme and consumer adoption required/);
  assert.deepEqual(inspectC265FinitePilotAccounting(programme, currentLedger, journal), {
    type: "c265-finite-pilot-accounting", sourceRecordSha256: sourceBasis.recordSha256,
    sourceStarts: 1368, sourceRequests: 484, programmeStarts: 0, scopedStarts: 0, scopedGroups: [0, 0],
    ledgerSha256: sourceBasis.ledgerSha256, journalSha256: sourceBasis.journalSha256, lastEventAt: sourceBasis.lastSettledAt,
    pending: false, stopped: false, unsettledClaims: 0, executionAuthority: false, approvalAuthenticated: false,
    signedProgrammeAuthorityVerified: false,
  });
  const witnessDirectory = path.join(root, "prospective-window-TEST-finite-lapses");
  fs.mkdirSync(witnessDirectory, { mode: 0o700 });
  const resolve = prospectiveWindowResolverUnder(programme, { witnessDirectory });
  assert.equal(resolve(currentLedger, { ledgerPath: pilot[0].ledgerPath, now: new Date(finiteStart) }).window.windowId, pilot[0].windowId);
  const drift = { ...sourceBasis, journalSha256: "9".repeat(64) };
  assert.throws(() => inspectC265FinitePilotAccounting([...records, ...closedRenewalProgramme(drift, finiteStart)],
    currentLedger, journal), /immutable source journal prefix changed/);
  assert.throws(() => validateProspectiveWindowRecords([...records.slice(0, -1), ...pilot]), /finite source identity/);
  assert.throws(() => recoverC265ScopedRenewalUnion({ ...union(undefined), observedNow: Date.parse(requiredThrough) + 1 }),
    /horizon elapsed/);
  applied.observedAt = new Date(Date.parse(applied.observedAt) + 1).toISOString();
  assert.throws(() => verifyC265ScopedRenewalUnion({ ...inputs, records, ledgerBytes: currentLedger, journalPath: journal,
    previousArtifactBytes: inputs.artifactBytes, replacementBytes: bytes(artifact),
    observedNow: Date.parse(requiredThrough) }), /clock differs/);
  await assert.rejects(capture(window.renewalPlan.targets[0].initialUrl).then(value => value.run()));
  assert.equal(dnsCalls, 1);
  observedAt = Date.parse(finiteStart);
  registration = true;
  const first = await createProspectiveRegistrationCaptureUnder({ root, records: programme, initialUrl: registrationTarget.initialUrl,
    clock: () => observedAt, wait: async ms => { observedAt += ms; } });
  await first.run();
  assert.equal(dnsCalls, 2);
  const extended = fs.readFileSync(ledger);
  assert.ok(extended.subarray(0, currentLedger.length).equals(currentLedger));
  const accounting = inspectC265FinitePilotAccounting(programme, extended, journal);
  assert.equal(accounting.sourceStarts, 1368);
  assert.equal(accounting.programmeStarts, 1);
  assert.equal(accounting.unsettledClaims, 0);
  assert.equal(accounting.executionAuthority, false);
});
