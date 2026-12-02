// Data-only TEST fixture construction. No loader, admission, transport or production authority is installed.
import crypto from "node:crypto";
import fs from "node:fs";
import { verifyC339RetainedTestCalendar } from "./c339-k2-retained-test-recovery.mjs";
import os from "node:os";
import path from "node:path";
import { sha256Canonical } from "../catalog-maintenance-adapter-contracts.mjs";
import { verifyCurrent884TestLedgerContinuity, verifyCurrent884OriginalFullScopedRuntimeContinuity } from "./current884-test-ledger-continuity.mjs";

export const CURRENT884_TEST_DATA_PINS = Object.freeze({
  "shared/a6FreshnessCapacity.js": "944faebe60222ea0f7fa3b97eae519a3e70b4a45cb55954a570c1e1c4893a0f2",
  "scripts/acquisition-approved-extension.mjs": "cc02e9c12d4b2a688408ecd930d3c2e6e545d1b81c17db7e41277d499696829f",
  "scripts/catalog-refresh-grant-policy.mjs": "f74387624e7ef910f6da68d93734a25a1e90a87d88471aadab097ac41cc276b5",
});
export const CURRENT884_TEST_LEDGER = Object.freeze({
  bytes: 141259, starts: 884,
  sha256: "05f66c364c09f01a2979220118b5c70ab20e0db82c65b569dbc87fd40f43aecd",
  immutablePrefixLines: 870,
  immutablePrefixSha256: "60e0139a262ae2c754ff3bad8a39ba739ecafeca98ad487aa17e6a3eb030401b",
});
const CAPACITY = "shared/a6FreshnessCapacity.js", EXTENSION = "scripts/acquisition-approved-extension.mjs";
const POLICY = "scripts/catalog-refresh-grant-policy.mjs";
const hash = bytes => crypto.createHash("sha256").update(bytes).digest("hex");
const fail = code => { throw new Error("current884 TEST data: " + code); };
const exact = (value, keys) => value && Object.getPrototypeOf(value) === Object.prototype
  && Object.keys(value).sort().join("\n") === [...keys].sort().join("\n");
function prefix(bytes, lines) {
  let end = 0;
  for (let i = 0; i < lines; i += 1) {
    const next = bytes.indexOf(10, end);
    if (next < 0) fail("LEDGER_PREFIX_MISSING");
    end = next + 1;
  }
  return bytes.subarray(0, end);
}
function ledgerBinding(bytes) {
  const pin = CURRENT884_TEST_LEDGER;
  if (!Buffer.isBuffer(bytes) || bytes.length !== pin.bytes || hash(bytes) !== pin.sha256
    || bytes.at(-1) !== 10 || hash(prefix(bytes, pin.immutablePrefixLines)) !== pin.immutablePrefixSha256) {
    fail("FULL884_LEDGER_REQUIRED");
  }
  const rows = bytes.toString("utf8").split("\n").filter(Boolean).map(line => JSON.parse(line));
  if (rows.length !== pin.starts || rows.some(row => row.type !== "START")) fail("FULL884_LEDGER_REQUIRED");
  return { ...pin, latestAt: rows.reduce((latest, row) => Math.max(latest, Date.parse(row.at)), 0) };
}
function privateFixture(root, bytes, recordedFixtureAt = null, originalFullContext = null) {
  if (typeof root !== "string" || !path.isAbsolute(root)
    || !path.basename(root).startsWith("bounded-offline-current884-")
    || !root.startsWith(fs.realpathSync(os.tmpdir()) + path.sep)) fail("PRIVATE_TEST_ROOT_REQUIRED");
  const directory = fs.lstatSync(root);
  if (!directory.isDirectory() || directory.isSymbolicLink() || fs.realpathSync(root) !== root
    || directory.uid !== process.getuid() || (directory.mode & 0o077)) fail("PRIVATE_TEST_ROOT_REQUIRED");
  const ledgerPath = path.join(root, "shared-acquisition-ledger.jsonl"), stat = fs.lstatSync(ledgerPath);
  if (!stat.isFile() || stat.isSymbolicLink() || stat.nlink !== 1 || stat.uid !== process.getuid()
    || (stat.mode & 0o077) || fs.realpathSync(ledgerPath) !== ledgerPath) fail("PRIVATE_TEST_LEDGER_REQUIRED");
  const fd = fs.openSync(ledgerPath, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW);
  try {
    const opened = fs.fstatSync(fd);
    const activeBytes = fs.readFileSync(fd);
    if (opened.dev !== stat.dev || opened.ino !== stat.ino
      || (recordedFixtureAt === null ? !activeBytes.equals(bytes)
        : (originalFullContext === null ? verifyCurrent884TestLedgerContinuity({ root, fixtureAt: recordedFixtureAt })
          : verifyCurrent884OriginalFullScopedRuntimeContinuity(originalFullContext)).activeSha256 !== hash(activeBytes))) {
      fail("TEST_LEDGER_COPY_CHANGED");
    }
  } finally { fs.closeSync(fd); }
  return ledgerPath;
}
function span(source, first, last) {
  const start = source.indexOf(first), end = source.indexOf(last, start) + last.length;
  if (start < 0 || end < start || source.indexOf(first, start + first.length) >= 0) fail("INITIALIZER_SPAN_INVALID");
  return { start, end, text: source.slice(start, end) };
}
function replace(source, before, after) {
  const start = source.indexOf(before);
  if (start < 0 || source.indexOf(before, start + before.length) >= 0) fail("INITIALIZER_SPAN_INVALID");
  return source.slice(0, start) + after + source.slice(start + before.length);
}

/** A reviewable data overlay only. Execution requires a separate exact-entry isolation boundary. */
export function buildCurrent884TestData(options) { return constructTestData(options); }

// Separate future-child reconstruction; immutable seed plus every represented append must validate.
// This function still installs no loader or grant and leaves executionAdmission NOT_INSTALLED.
export function reconstructCurrent884TestDataAfterStarts(options, originalFullContext = null) {
  if (originalFullContext !== null && (originalFullContext.root !== options?.root
    || originalFullContext.data?.descriptor?.fixtureAt !== options?.at)) fail("FULL_CONTEXT_MISMATCH");
  return constructTestData(options, true, originalFullContext);
}

function constructTestData(options, recordedAppends = false, originalFullContext = null) {
  const hasCalendar = Object.hasOwn(options ?? {}, "retainedK2Calendar");
  if (!exact(options, ["sources", "ledgerBytes", "root", "at", ...(hasCalendar ? ["retainedK2Calendar"] : [])])
    || !exact(options.sources, Object.keys(CURRENT884_TEST_DATA_PINS))) fail("EXACT_OPTIONS_REQUIRED");
  const { sources, ledgerBytes, root, at } = options;
  const retainedK2Calendar = hasCalendar ? verifyC339RetainedTestCalendar(options.retainedK2Calendar, at) : null;
  if (originalFullContext && JSON.stringify(originalFullContext.data.descriptor.retainedK2Calendar ?? null) !== JSON.stringify(retainedK2Calendar))
    fail("FULL_CONTEXT_MISMATCH");
  const binding = ledgerBinding(ledgerBytes);
  const stamp = typeof at === "string" ? Date.parse(at) : NaN;
  if (!Number.isFinite(stamp) || new Date(stamp).toISOString() !== at
    || stamp < binding.latestAt || stamp > Date.now()) fail("TEST_TIME_INVALID");
  const original = Object.fromEntries(Object.entries(CURRENT884_TEST_DATA_PINS).map(([file, pin]) => {
    if (!Buffer.isBuffer(sources[file]) || hash(sources[file]) !== pin) fail("SOURCE_PIN_MISMATCH:" + file);
    return [file, sources[file].toString("utf8")];
  }));
  const ledgerPath = privateFixture(root, ledgerBytes, recordedAppends ? at : null, originalFullContext);
  const contextId = sha256Canonical({ root, at, ledgerSha256: binding.sha256, ...(retainedK2Calendar ? { retainedK2Calendar } : {}) });
  const capacityGrantId = "TEST-current884-freshness-" + contextId.slice(0, 24);
  const catalogGrantId = "TEST-current884-catalog-" + contextId.slice(0, 24);
  const expiresAt = retainedK2Calendar?.expiresAt ?? new Date(stamp + 3_600_000).toISOString();
  const capacitySpan = span(original[CAPACITY], "export const A6_FRESHNESS_CAPACITY = Object.freeze({", "\n});");
  const capacity = JSON.parse(capacitySpan.text.slice(capacitySpan.text.indexOf("{"), -2));
  const testCapacity = { ...capacity, grantId: capacityGrantId,
    approvalReference: "TEST ONLY: current884 offline qualification; no user grant or production authorization.",
    approvedDate: at.slice(0, 10), recordedAt: at, effectiveFrom: at, expiresAt, ledgerPath };
  const successorSpan = span(original[EXTENSION], "export const RECORDED_SUCCESSOR_GRANTS = Object.freeze([", "\n]);");
  const successor = JSON.parse(successorSpan.text.slice(successorSpan.text.indexOf("{"), successorSpan.text.lastIndexOf("}") + 1));
  const testSuccessor = { ...successor, grantId: catalogGrantId, approvedAt: at, effectiveFrom: at, expiresAt,
    baselineLines: binding.starts, baselineSha256: binding.sha256,
    approvalReference: "TEST ONLY: isolated full884 successor fixture; not a renewed acquisition grant." };
  const ledgerInitializer = span(original[EXTENSION], "export const APPROVED_ACQUISITION_LEDGER = ", ";").text;
  const policyInitializer = span(original[POLICY], "export const CATALOG_REFRESH_GRANT_ID = ", ";").text;
  const modules = {
    [CAPACITY]: replace(original[CAPACITY], capacitySpan.text,
      "export const A6_FRESHNESS_CAPACITY = Object.freeze(" + JSON.stringify(testCapacity, null, 2) + ");"),
    [EXTENSION]: replace(replace(original[EXTENSION], ledgerInitializer,
      "export const APPROVED_ACQUISITION_LEDGER = " + JSON.stringify(ledgerPath) + ";"), successorSpan.text,
      "export const RECORDED_SUCCESSOR_GRANTS = Object.freeze([\n  Object.freeze("
        + JSON.stringify(testSuccessor, null, 2) + "),\n]);"),
    [POLICY]: replace(original[POLICY], policyInitializer,
      "export const CATALOG_REFRESH_GRANT_ID = " + JSON.stringify(catalogGrantId) + ";"),
  };
  const initializerSpans = {
    [CAPACITY]: [[capacitySpan.text, span(modules[CAPACITY],
      "export const A6_FRESHNESS_CAPACITY = Object.freeze({", "\n});").text]],
    [EXTENSION]: [[ledgerInitializer, span(modules[EXTENSION], "export const APPROVED_ACQUISITION_LEDGER = ", ";").text],
      [successorSpan.text, span(modules[EXTENSION], "export const RECORDED_SUCCESSOR_GRANTS = Object.freeze([", "\n]);").text]],
    [POLICY]: [[policyInitializer, span(modules[POLICY], "export const CATALOG_REFRESH_GRANT_ID = ", ";").text]],
  };
  const sourceClosure = {};
  for (const file of Object.keys(modules)) {
    let reconstructed = modules[file];
    for (const [before, after] of initializerSpans[file]) reconstructed = replace(reconstructed, after, before);
    if (reconstructed !== original[file]) fail("NON_DATA_SOURCE_CHANGE:" + file);
    sourceClosure[file] = { originalSha256: hash(sources[file]), executingTestSha256: hash(Buffer.from(modules[file])),
      initializerChanges: initializerSpans[file].map(([before, after]) =>
        ({ originalSha256: hash(Buffer.from(before)), testSha256: hash(Buffer.from(after)) })) };
  }
  const body = { schemaVersion: 1, type: "current884-offline-test-data-overlay", domain: "OFFLINE_QUALIFICATION_ONLY",
    executionAdmission: "NOT_INSTALLED", operationalAuthorization: false, authorizedStarts: 0, counted: false,
    contextId, root, ledgerPath, fixtureAt: at, fixtureExpiresAt: expiresAt,
    ...(retainedK2Calendar ? { retainedK2Calendar } : {}),
    ledger: { ...CURRENT884_TEST_LEDGER }, sourceClosure, testCapacity, testSuccessor };
  return { descriptor: { ...body, descriptorDigest: sha256Canonical(body) }, modules };
}

/** Checks all bytes, including the data spans; a repaired self-hash is not sufficient. */
export function validateCurrent884TestData(value, options) {
  if (!exact(value, ["descriptor", "modules"])) fail("TEST_DATA_RECONSTRUCTION_MISMATCH");
  const rebuilt = buildCurrent884TestData(options);
  if (sha256Canonical(value) !== sha256Canonical(rebuilt)) fail("TEST_DATA_RECONSTRUCTION_MISMATCH");
  return Object.freeze({ type: "verified-current884-offline-test-data", descriptorDigest: rebuilt.descriptor.descriptorDigest,
    operationalAuthorization: false, authorizedStarts: 0, counted: false, executionAdmission: "NOT_INSTALLED" });
}
