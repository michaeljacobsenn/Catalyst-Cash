// Full884 TEST data construction and real accounting in disposable module copies; no live transport or authority.
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { afterEach, it } from "vitest";
import { buildCurrent884TestData, validateCurrent884TestData, CURRENT884_TEST_DATA_PINS,
  CURRENT884_TEST_LEDGER } from "./test-helpers/current884-test-data.mjs";
import { sha256Canonical } from "./catalog-maintenance-adapter-contracts.mjs";
import { scanGeneratedContent } from "./scan-generated-content.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), ".."), roots = [];
const hash = bytes => crypto.createHash("sha256").update(bytes).digest("hex");
const sources = Object.fromEntries(Object.keys(CURRENT884_TEST_DATA_PINS).map(file => [file, fs.readFileSync(path.join(ROOT, file))]));
const full884 = fs.readFileSync(path.join(ROOT, "scripts/test-fixtures/approved-ledger-prefix-884.jsonl"));
const scope = "EXACT_TWO_RECORD_CAPTURE_PAYPAL_ONEPAY", campaignPrefix = "approved-option-b-two-record-pilot-20260929-group-";
afterEach(() => { for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true }); });
function fixture() {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "bounded-offline-current884-")));
  roots.push(root); fs.chmodSync(root, 0o700);
  const ledgerPath = path.join(root, "shared-acquisition-ledger.jsonl");
  fs.writeFileSync(ledgerPath, full884, { mode: 0o600 });
  const options = { root, at: new Date(Date.now() - 1000).toISOString(), sources, ledgerBytes: full884 };
  return { root, ledgerPath, options };
}
function construct() { const f = fixture(); return { ...f, value: buildCurrent884TestData(f.options) }; }
async function accounting(f, useOverlay = true) {
  const codeRoot = path.join(f.root, "code"); fs.mkdirSync(codeRoot, { mode: 0o700 });
  for (const file of ["shared/a6FreshnessCapacity.js", "shared/catalogValueHash.js", "shared/catalogEnvelopeSignature.js",
    "shared/a6PilotAllocation.js", "shared/a6PilotScopes.js",
    "scripts/acquisition-approved-extension.mjs", "scripts/catalog-refresh-grant-policy.mjs",
    "scripts/acquisition-freshness-reservation.mjs", "scripts/a6-bounded-watcher-admission.mjs", "scripts/acquisition-grant-ledger.mjs"]) {
    const text = useOverlay && f.value.modules[file] || fs.readFileSync(path.join(ROOT, file), "utf8");
    scanGeneratedContent(file, text);
    fs.mkdirSync(path.dirname(path.join(codeRoot, file)), { recursive: true, mode: 0o700 });
    fs.writeFileSync(path.join(codeRoot, file), text, { mode: 0o600 });
  }
  return { ledger: await import(pathToFileURL(path.join(codeRoot, "scripts/acquisition-grant-ledger.mjs")).href),
    extension: await import(pathToFileURL(path.join(codeRoot, "scripts/acquisition-approved-extension.mjs")).href),
    policy: await import(pathToFileURL(path.join(codeRoot, "scripts/catalog-refresh-grant-policy.mjs")).href),
    reservation: await import(pathToFileURL(path.join(codeRoot, "scripts/acquisition-freshness-reservation.mjs")).href) };
}
function allocation(f) {
  const rows = full884.toString().trim().split("\n").map(line => JSON.parse(line));
  const groupConsumedStarts = [0, 1].map(group => rows.filter(row => row.campaign === campaignPrefix + group).length);
  return { schemaVersion: 3, type: "a6-pilot-start-allocation", allocationId: "TEST-current884",
    appSnapshotCommit: "b".repeat(40), manifestDigest: "a".repeat(64), runtimeRootHash: "c".repeat(64),
    selectionHash: "d".repeat(64), sourceGroupsHash: "e".repeat(64), releaseBindingHash: "f".repeat(64),
    ledgerPath: f.ledgerPath, ledgerPrefixRecords: 884, ledgerPrefixStarts: 884, globalConsumedStarts: 884,
    ledgerPrefixSha256: CURRENT884_TEST_LEDGER.sha256, pilotConsumedStarts: groupConsumedStarts.reduce((a, b) => a + b, 0),
    groupConsumedStarts, globalCeiling: 1250, futurePilotStarts: 10, futureGroupStarts: [5, 5],
    choiceARemainingStarts: 263, reserveStarts: 31, capacity: f.value.descriptor.testCapacity };
}
function admit(api, f, groupIndex, extra = {}) {
  return api.ledger.admitBoundedWatcherStart({ ledgerPath: f.ledgerPath, groupIndex, qualification: true, scope,
    allocation: allocation(f), request: { requestId: crypto.randomUUID(), manifestDigest: "a".repeat(64),
      appSnapshotCommit: "b".repeat(40), sourceId: "TEST-source-" + groupIndex, attemptId: "TEST-attempt",
      url: ["https://www.onepay.com/credit", "https://www.paypal.com/us/digital-wallet/manage-money/paypal-cashback-mastercard"][groupIndex] },
    ...extra });
}
const code = expected => error => error.code === expected;
it("constructs an exact three-module data overlay with full884, unchanged870 and no execution admission", () => {
  const f = construct(), d = f.value.descriptor;
  assert.equal(hash(full884), d.ledger.sha256); assert.equal(d.ledger.starts, 884);
  assert.deepEqual(d.ledger, CURRENT884_TEST_LEDGER);
  assert.equal(d.executionAdmission, "NOT_INSTALLED"); assert.equal(d.authorizedStarts, 0);
  assert.equal(d.operationalAuthorization, false); assert.equal(d.counted, false);
  assert.equal(d.domain, "OFFLINE_QUALIFICATION_ONLY"); assert.equal(d.ledgerPath, f.ledgerPath);
  assert.match(d.testCapacity.grantId, /^TEST-current884-freshness-/);
  assert.match(d.testSuccessor.grantId, /^TEST-current884-catalog-/);
  assert.equal(d.testSuccessor.baselineLines, 884); assert.equal(d.testSuccessor.baselineSha256, hash(full884));
  for (const [key, expected] of Object.entries({ globalCeiling: 1250, programmeStarts: 72, reserveStarts: 31,
    reservationStarts: 103, baselineLines: 870, baselineStarts: 870, futurePilotMaxStarts: 20, futureGroupMaxStarts: 10 })) {
    assert.equal(d.testCapacity[key], expected);
  }
  assert.equal(d.testCapacity.baselineSha256, CURRENT884_TEST_LEDGER.immutablePrefixSha256);
  assert.equal(d.testSuccessor.requestStarts, 1250); assert.equal(d.testSuccessor.browserSeconds, 1800);
  assert.equal(d.testSuccessor.predecessorGrantId, "approved-extension-600-20260910");
  assert.equal(validateCurrent884TestData(f.value, f.options).executionAdmission, "NOT_INSTALLED");
  for (const [file, pin] of Object.entries(CURRENT884_TEST_DATA_PINS)) {
    assert.equal(hash(fs.readFileSync(path.join(ROOT, file))), pin);
    assert.equal(d.sourceClosure[file].originalSha256, pin);
    assert.equal(d.sourceClosure[file].executingTestSha256, hash(Buffer.from(f.value.modules[file])));
    const originalTail = sources[file].toString().slice(sources[file].toString().indexOf(
      file.endsWith("Capacity.js") ? "export function" : file.endsWith("extension.mjs") ? "const SUCCESSOR_KEYS" : "export const CATALOG_REFRESH_BATCH_CEILING"));
    assert.equal(f.value.modules[file].endsWith(originalTail), true, file + " function/policy body changed");
  }
});
it.each(["grant", "clock", "ceiling", "transport", "qualification", "ledgerPath", "entry", "runtime"])(
  "caller %s override refuses before opening a root", field => {
    assert.throws(() => buildCurrent884TestData({ root: "/not-opened", at: "", sources, ledgerBytes: full884, [field]: true }),
      /EXACT_OPTIONS_REQUIRED/);
  });
it.each(Object.keys(CURRENT884_TEST_DATA_PINS))("source drift in %s refuses before fixture I/O", file => {
  const f = fixture(), changed = { ...sources, [file]: Buffer.concat([sources[file], Buffer.from("\n// TEST drift\n")]) };
  assert.throws(() => buildCurrent884TestData({ ...f.options, root: "/not-opened", sources: changed }), /SOURCE_PIN_MISMATCH/);
});
it.each(["truncation", "same-length-edit", "synthetic-884", "870-only"])("refuses %s instead of reseeding accounting", fault => {
  const f = fixture(); let bytes = Buffer.from(full884);
  if (fault === "truncation") bytes = bytes.subarray(0, -1);
  if (fault === "same-length-edit") bytes[100] ^= 1;
  if (fault === "synthetic-884") bytes = Buffer.from(Array(884).fill('{"type":"START"}\n').join(""));
  if (fault === "870-only") bytes = Buffer.from(bytes.toString().split("\n").slice(0, 870).join("\n") + "\n");
  assert.throws(() => buildCurrent884TestData({ ...f.options, root: "/not-opened", ledgerBytes: bytes }), /FULL884_LEDGER_REQUIRED/);
});
it.each(["invalid", "2099-01-01T00:00:00.000Z", "2026-09-01T00:00:00.000Z"])("refuses invalid/pre-baseline/future TEST time %s", at => {
  const f = fixture(); assert.throws(() => buildCurrent884TestData({ ...f.options, at }), /TEST_TIME_INVALID/);
});
it.each(["public-root", "public-ledger", "linked-ledger", "root-alias", "different-copy"])("refuses %s disposable identity", fault => {
  const f = fixture(); let options = f.options;
  if (fault === "public-root") fs.chmodSync(f.root, 0o755);
  if (fault === "public-ledger") fs.chmodSync(f.ledgerPath, 0o644);
  if (fault === "linked-ledger") fs.linkSync(f.ledgerPath, path.join(f.root, "alias.jsonl"));
  if (fault === "root-alias") {
    const alias = f.root + "-alias"; fs.symlinkSync(f.root, alias); roots.push(alias);
    options = { ...options, root: alias };
  }
  if (fault === "different-copy") fs.appendFileSync(f.ledgerPath, "\n");
  assert.throws(() => buildCurrent884TestData(options), /PRIVATE_TEST_|TEST_LEDGER_COPY_CHANGED/);
});
it.each(["authorization", "counter", "capacity", "expiry", "logic", "closure", "extra-module", "data-identity"])(
  "self-consistent %s tamper cannot reconstruct the reviewed data overlay", fault => {
    const f = construct(), changed = structuredClone(f.value);
    if (fault === "authorization") changed.descriptor.operationalAuthorization = true;
    if (fault === "counter") changed.descriptor.ledger.starts = 870;
    if (fault === "capacity") changed.descriptor.testCapacity.globalCeiling += 1;
    if (fault === "expiry") changed.descriptor.fixtureExpiresAt = "2099-01-01T00:00:00.000Z";
    if (fault === "logic") changed.modules["shared/a6FreshnessCapacity.js"] += "\nexport const BYPASS = true;\n";
    if (fault === "closure") changed.descriptor.sourceClosure["shared/a6FreshnessCapacity.js"].executingTestSha256 = "0".repeat(64);
    if (fault === "extra-module") changed.modules["scripts/unreviewed.mjs"] = "export default true";
    if (fault === "data-identity") changed.descriptor.testSuccessor.grantId = "real-grant";
    const { descriptorDigest: _old, ...body } = changed.descriptor; changed.descriptor.descriptorDigest = sha256Canonical(body);
    assert.throws(() => validateCurrent884TestData(changed, f.options), /TEST_DATA_RECONSTRUCTION_MISMATCH/);
  });
it("real schema3 admission appends starts885/886 for exact2 using the same full884 ledger and original validation functions", async () => {
  const f = construct(), api = await accounting(f);
  assert.equal(api.extension.acquisitionCeilingsForLedger(f.ledgerPath).requestStarts, 1250);
  assert.equal(api.reservation.resolveFreshnessLedgerGrant(full884, { ledgerPath: f.ledgerPath }).grantId,
    f.value.descriptor.testCapacity.grantId);
  for (const group of [0, 1]) {
    const result = admit(api, f, group), after = fs.readFileSync(f.ledgerPath);
    assert.equal(result.ledgerPath, f.ledgerPath); assert.equal(after.subarray(0, full884.length).equals(full884), true);
    assert.equal(api.ledger.readAcquisitionLedger(f.ledgerPath).starts, 885 + group);
  }
  assert.equal(api.reservation.freshnessReservationState(fs.readFileSync(f.ledgerPath),
    api.ledger.readAcquisitionLedger(f.ledgerPath).records).programmeStarts, 2);
});
it("unmodified no-overlay general and freshness admission both refuse full884 before START", async () => {
  const f = construct(), api = await accounting(f, false);
  assert.equal(api.extension.acquisitionCeilingsForLedger(f.ledgerPath).requestStarts, 300);
  assert.equal(api.reservation.resolveFreshnessLedgerGrant(full884, { ledgerPath: f.ledgerPath }).ceilings.requestStarts, 600);
  assert.throws(() => api.ledger.createAccountedRequestScheduler({ ledgerPath: f.ledgerPath,
    campaign: "TEST-general", attemptId: "a".repeat(32), maximumStarts: 1 }), code("ACQUISITION_ALLOWANCE_UNAVAILABLE"));
  assert.throws(() => admit(api, f, 0), code("ACQUISITION_CEILING_REACHED"));
  assert.deepEqual(fs.readFileSync(f.ledgerPath), full884);
});
it("the TEST successor lapses durably in its temporary witness and clock rollback cannot reopen it", async () => {
  const f = construct(), api = await accounting(f), grant = f.value.descriptor.testSuccessor;
  const witness = f.ledgerPath + ".grant-lapses.jsonl";
  assert.equal(api.extension.resolveApprovedLedgerGrant(full884, { now: new Date(grant.expiresAt),
    lapseWitnessFile: witness }).ceilings.requestStarts, 600);
  assert.equal(api.extension.resolveApprovedLedgerGrant(full884, { now: new Date(grant.effectiveFrom),
    lapseWitnessFile: witness }).ceilings.requestStarts, 600);
  assert.equal(JSON.parse(fs.readFileSync(witness)).grantId, grant.grantId);
  assert.deepEqual(fs.readFileSync(f.ledgerPath), full884);
});
it("913 cap and500ms pacing remain active after TEST grant identity changes", async () => {
  const f = construct(), api = await accounting(f);
  const row = at => ({ type: "START", at, campaign: "TEST-general", host: "synthetic.invalid", transport: "offline" });
  const padded = Buffer.concat([full884, Buffer.from(Array(29).fill(JSON.stringify(row(f.options.at))).join("\n") + "\n")]);
  fs.writeFileSync(f.ledgerPath, padded);
  assert.throws(() => api.policy.enforceCatalogRefreshAdmission(f.ledgerPath, api.ledger.readAcquisitionLedger(f.ledgerPath),
    "www.onepay.com"), code("ACQUISITION_BATCH_CEILING_REACHED"));
  assert.deepEqual(fs.readFileSync(f.ledgerPath), padded);
  const recent = Buffer.concat([full884, Buffer.from(JSON.stringify(row(new Date().toISOString())) + "\n")]);
  fs.writeFileSync(f.ledgerPath, recent);
  assert.throws(() => api.policy.enforceCatalogRefreshAdmission(f.ledgerPath, api.ledger.readAcquisitionLedger(f.ledgerPath),
    "www.onepay.com"), code("ACQUISITION_PACING_REQUIRED"));
  assert.deepEqual(fs.readFileSync(f.ledgerPath), recent);
});
it("general transport cannot claim programme privilege, and wrong signed capacity cannot append", async () => {
  const f = construct(), api = await accounting(f), before = fs.readFileSync(f.ledgerPath);
  assert.throws(() => api.reservation.admitGeneralFreshnessReservation(f.ledgerPath,
    api.ledger.readAcquisitionLedger(f.ledgerPath).records, campaignPrefix + "0"), code("ACQUISITION_RESERVATION_ATTRIBUTION_INVALID"));
  const bad = allocation(f); bad.capacity = { ...bad.capacity, globalCeiling: 1300 };
  assert.throws(() => admit(api, f, 0, { allocation: bad }), code("ACQUISITION_ALLOCATION_INVALID"));
  assert.deepEqual(fs.readFileSync(f.ledgerPath), before);
});

it("current884 capacity overlay retains window predicates and reverse reconstructs all production bytes", async () => {
  const f = construct();
  const source = f.value.modules["shared/a6FreshnessCapacity.js"];
  assert.match(source, /export function validateA6ProspectiveAcquisitionWindow/);
  assert.match(source, /export function a6ProspectiveWindowContainsInterval/);
  await accounting(f);
  const loaded = await import(pathToFileURL(path.join(f.root, "code/shared/a6FreshnessCapacity.js")).href);
  assert.equal(typeof loaded.validateA6ProspectiveAcquisitionWindow, "function");
  assert.equal(loaded.A6_PROSPECTIVE_WINDOW_DESIGN.executionAuthority, false);
  assert.equal(validateCurrent884TestData(f.value, f.options).executionAdmission, "NOT_INSTALLED");
});
