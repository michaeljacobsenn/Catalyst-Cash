// Fixed current884 data-copy TEST observation only; original validators and empty production registry are unchanged.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { execFileSync } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";
import { buildCurrent884TestData, validateCurrent884TestData, CURRENT884_TEST_DATA_PINS } from "./current884-test-data.mjs";
import { scanGeneratedContent } from "../scan-generated-content.mjs";
import { canonicalCatalogJson } from "../../shared/catalogEnvelopeSignature.js";
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../.."), windows = new WeakMap();
const hash = bytes => crypto.createHash("sha256").update(bytes).digest("hex");
const directoryIdentity = root => { const s = fs.lstatSync(root); return [s.dev, s.ino, s.uid, s.mode].join("|"); };
const fail = code => { throw new TypeError("preclaim TEST window: " + code); };
const MODULES = ["shared/a6FreshnessCapacity.js", "shared/catalogValueHash.js", "shared/catalogEnvelopeSignature.js",
    "shared/a6PilotAllocation.js", "shared/a6PilotScopes.js",
  "scripts/acquisition-approved-extension.mjs", "scripts/catalog-refresh-grant-policy.mjs", "scripts/acquisition-freshness-reservation.mjs",
  "scripts/a6-bounded-watcher-admission.mjs", "scripts/acquisition-grant-ledger.mjs", "scripts/acquisition-prospective-window.mjs",
  "scripts/acquisition-prospective-transport-policy.mjs", "scripts/acquisition-alltrails-diagnostic-policy.mjs",
  "scripts/acquisition-barkbox-diagnostic-policy.mjs", "scripts/acquisition-cancellation-completion-policy.mjs",
  "scripts/acquisition-c265-renewal-policy.mjs", "scripts/acquisition-microsoft-diagnostic-policy.mjs",
  "scripts/acquisition-c323-source-successor-policy.mjs", "scripts/acquisition-c324-fifth-redirect-policy.mjs",
  "scripts/acquisition-c326-fabfitfun-diagnostic-policy.mjs",
  "scripts/catalog-cancellation-link-audit.mjs",
  "scripts/catalog-maintenance-adapter-contracts.mjs",
  "scripts/freshness-exact-tuple.mjs",
  "scripts/freshness-k1-pilot-purpose.mjs",
  "scripts/release-artifact-contract.mjs",
  "scripts/release-bundle.mjs",
  "scripts/release-destinations.mjs",
  "scripts/worker-k1-release-permit.mjs",
  "scripts/worker-release-baseline-207.mjs",
  "shared/rewardsRecordIdentity.js",
  "shared/rewardsRecordInventory.js",
  "shared/rewardsRecordInventoryContracts.js"];
function capture(file) {
  if (fs.realpathSync(file) !== file) fail("PRIVATE_FILE_REQUIRED");
  const fd = fs.openSync(file, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW);
  try {
    const before = fs.fstatSync(fd, { bigint: true });
    if (!before.isFile() || before.nlink !== 1n || before.uid !== BigInt(process.getuid()) || before.mode & 0o077n || before.size > 4n * 1024n * 1024n) fail("PRIVATE_FILE_REQUIRED");
    const bytes = fs.readFileSync(fd), named = fs.lstatSync(file, { bigint: true }), after = fs.fstatSync(fd, { bigint: true });
    const identity = stat => ["dev", "ino", "mode", "uid", "nlink", "size", "mtimeNs", "ctimeNs"].map(key => String(stat[key])).join("|");
    if (identity(before) !== identity(after) || identity(after) !== identity(named) || BigInt(bytes.length) !== before.size) fail("INPUT_CHANGED");
    return { bytes, sha256: hash(bytes), identity: identity(after) };
  } finally { fs.closeSync(fd); }
}
/** Root-only construction uses fixed source graph; never accepts a module path, validator, expected hash or approval claim. */
export async function prepareCurrent341PreclaimWindowForTest(root, at) {
  const ledgerBytes = fs.readFileSync(path.join(ROOT, "scripts/test-fixtures/approved-ledger-prefix-884.jsonl"));
  const sources = Object.fromEntries(Object.keys(CURRENT884_TEST_DATA_PINS).map(name => [name, fs.readFileSync(path.join(ROOT, name))]));
  const options = { root, at, sources, ledgerBytes }, data = buildCurrent884TestData(options);
  validateCurrent884TestData(data, options);
  const codeRoot = path.join(root, "preclaim-window-code"); fs.mkdirSync(codeRoot, { mode: 0o700 });
  const files = new Map();
  for (const name of MODULES) {
    const text = data.modules[name] ?? fs.readFileSync(path.join(ROOT, name), "utf8"), file = path.join(codeRoot, name);
    scanGeneratedContent(name, text); fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
    fs.writeFileSync(file, text, { flag: "wx", mode: 0o600 }); files.set(file, capture(file));
  }
  const capacity = await import(pathToFileURL(path.join(codeRoot, "shared/a6FreshnessCapacity.js")).href);
  const api = await import(pathToFileURL(path.join(codeRoot, "scripts/acquisition-prospective-window.mjs")).href);
  const policy = await import(pathToFileURL(path.join(codeRoot, "scripts/acquisition-prospective-transport-policy.mjs")).href);
  const design = capacity.A6_PROSPECTIVE_WINDOW_DESIGN, c = capacity.A6_FRESHNESS_CAPACITY;
  const receipt = { type: "SOFTWARE_TEST_WINDOW_RECEIPT_NOT_HUMAN_APPROVAL", root, at,
    sourceDescriptorSha256: hash(canonicalCatalogJson(data.descriptor)), operationalAuthorization: false, paidRuntimeAI: 0 };
  const receiptFile = path.join(root, "preclaim-window-TEST-receipt.json"), recordFile = path.join(root, "preclaim-window-TEST-record.json");
  fs.writeFileSync(receiptFile, canonicalCatalogJson(receipt), { flag: "wx", mode: 0o600 }); files.set(receiptFile, capture(receiptFile));
  const record = { schemaVersion: 1, type: capacity.A6_PROSPECTIVE_WINDOW_RECORD_TYPE,
    windowId: "approved-prospective-freshness-window-TEST-preclaim", approvalDecision: capacity.A6_PROSPECTIVE_WINDOW_DECISION,
    approvalReference: "Software TEST receipt only; no user approval, production grant or acquisition authority.",
    approvalReceiptSha256: files.get(receiptFile).sha256, transportPolicySha256: policy.PROSPECTIVE_TRANSPORT_POLICY_SHA256,
    approvedAt: data.descriptor.fixtureAt, effectiveFrom: data.descriptor.fixtureAt, expiresAt: data.descriptor.fixtureExpiresAt,
    ledgerPath: c.ledgerPath, baselineLines: 884, baselineStarts: 884, baselineSha256: hash(ledgerBytes), baselineProgrammeStarts: 0,
    sourceIntakeSha256: design.sourceIntakeSha256, cancellationUrlSetSha256: design.cancellationUrlSetSha256,
    operatingCeilingBefore: 913, operatingCeiling: 1133, globalCeiling: 1250, reservationStarts: 103,
    programmeStarts: 72, reserveStarts: 31, scope: c.scope, phaseMaxima: design.phaseMaxima };
  fs.writeFileSync(recordFile, canonicalCatalogJson(record), { flag: "wx", mode: 0o600 }); files.set(recordFile, capture(recordFile));
  const capability = Object.freeze({}); windows.set(capability, { root, rootIdentity: directoryIdentity(root), options, data, files, capacity, api, recordFile });
  readCurrent341PreclaimWindowForTest(capability, { ledgerPath: c.ledgerPath }); return capability;
}
/** Revalidates exact source copies and record bytes. Its result is TEST provenance, never recorded production authority. */
export function readCurrent341PreclaimWindowForTest(capability, { ledgerPath }) {
  const finite = finiteWindows.get(capability);
  if (finite) return readFinitePreclaimWindow(finite, ledgerPath);
  const entry = windows.get(capability); if (!entry || ledgerPath !== entry.data.descriptor.ledgerPath) fail("ORIGINAL_WINDOW_REQUIRED");
  validateCurrent884TestData(entry.data, entry.options);
  if (directoryIdentity(entry.root) !== entry.rootIdentity) fail("ROOT_CHANGED");
  for (const [file, previous] of entry.files) { const current = capture(file); if (current.sha256 !== previous.sha256 || current.identity !== previous.identity) fail("INPUT_CHANGED"); }
  const record = JSON.parse(capture(entry.recordFile).bytes), now = new Date();
  const bytes = capture(ledgerPath).bytes, history = entry.api.inspectProspectiveWindowStartHistory(record, bytes, ledgerPath);
  if (entry.capacity.inspectA6ProspectiveWindowTime(record, now).status !== "IN_WINDOW_METADATA_ONLY") fail("WINDOW_NOT_CURRENT");
  return Object.freeze({ status: "CONFINED_TEST_CURRENT_WINDOW_METADATA_ONLY", recordSha256: hash(canonicalCatalogJson(record)),
    record: Object.freeze(record), history, approvalAuthenticated: false, executionAuthority: false, grantAvailable: false });
}

const archives = new WeakMap(), finiteWindows = new WeakMap();
const PREFIX_WITNESS_SHA256 = "4432176b480f1797cd9490fd1be9d099b4afb0408e80edf850b8f15b894890aa";
const ARCHIVED_ADOPTION_SHA256 = "b4191f4a580f178e96140043e6f58f99c78767c142ce09c8cec60c5cfb5a2501";
const PREFIX_FILES = ["TEST-acquisition-ledger.jsonl", "TEST-integration-attempts.jsonl"];
const RECEIPTS = ["max-location-private", "alltrails-get-location-private", "barkbox-location-private",
  "microsoft-get-location-private", "microsoft-fifth-redirect-private", "fabfitfun-head-location-private"]
  .map(label => PREFIX_FILES[1] + "." + label + ".json");
const capacityFile = "shared/a6FreshnessCapacity.js";
const stockTransport = "scripts/acquisition-prospective-transport-policy.mjs";
const stockAccounting = "scripts/acquisition-prospective-integration.mjs";
const canonical = value => hash(canonicalCatalogJson(value));

function privateTestDirectory(root) {
  if (!process.env.NODE_TEST_CONTEXT || typeof root !== "string" || !root.startsWith(fs.realpathSync(os.tmpdir()) + path.sep)
    || fs.realpathSync(root) !== root) fail("FINITE_TEST_ROOT_REQUIRED");
  const stat = fs.lstatSync(root);
  if (!stat.isDirectory() || stat.uid !== process.getuid() || (stat.mode & 0o777) !== 0o700) fail("FINITE_TEST_ROOT_REQUIRED");
  return directoryIdentity(root);
}

function readOriginalArchive(handle) {
  const entry = archives.get(handle);
  if (!entry || privateTestDirectory(entry.root) !== entry.rootIdentity) fail("ORIGINAL_FINITE_TEST_ARCHIVE_REQUIRED");
  for (const [file, saved] of entry.files) {
    const current = capture(file);
    if (saved.sha256 !== current.sha256 || saved.identity !== current.identity) fail("FINITE_TEST_ARCHIVE_CHANGED");
  }
  if (fs.lstatSync(entry.ledgerPath + ".lock", { throwIfNoEntry: false })) fail("FINITE_TEST_ARCHIVE_LOCKED");
  return entry;
}

/** Consume only the exact previously retained private prefix and diagnostic witnesses. */
export async function prepareCurrent341FiniteArchiveForTest(root, evidenceRoot) {
  const rootIdentity = privateTestDirectory(root);
  if (!path.basename(root).startsWith("preclaim-context-TEST-") || path.dirname(ROOT) !== root) fail("FINITE_TEST_ROOT_REQUIRED");
  const receipt = capture(path.join(evidenceRoot, "C341-COPIED-1618-FIXTURE-PREFIX-01.json"));
  const historical = capture(path.join(evidenceRoot, "C328-EXACT-POPULATED-SOURCE-ADOPTION.json"));
  if (receipt.sha256 !== PREFIX_WITNESS_SHA256 || historical.sha256 !== ARCHIVED_ADOPTION_SHA256) {
    fail("FINITE_TEST_ARCHIVE_WITNESS_CHANGED");
  }
  const { root: source, ledgerSha256, journalSha256, sidecarSha256 } = JSON.parse(receipt.bytes);
  const { records: history } = JSON.parse(historical.bytes);
  if (Object.keys(sidecarSha256).sort().join("|") !== [...RECEIPTS].sort().join("|") || history.length !== 19)
    fail("FINITE_TEST_ARCHIVE_WITNESS_CHANGED");
  privateTestDirectory(source);
  const target = path.join(root, "finite-c328-TEST");
  fs.mkdirSync(target, { mode: 0o700 });
  const files = new Map();
  const copied = [ledgerSha256, journalSha256, ...RECEIPTS.map(name => sidecarSha256[name])];
  [...PREFIX_FILES, ...RECEIPTS].forEach((name, index) => {
    const { bytes, sha256 } = capture(path.join(source, name));
    if (sha256 !== copied[index]) fail("FINITE_TEST_ARCHIVE_SOURCE_CHANGED");
    const destination = path.join(target, name);
    fs.writeFileSync(destination, bytes, { flag: "wx", mode: 0o600 });
    files.set(destination, capture(destination));
  });
  const [ledgerPath, journalPath] = PREFIX_FILES.map(name => path.join(target, name));
  const ledger = capture(ledgerPath).bytes;
  const original884 = fs.readFileSync(path.join(ROOT, "scripts/test-fixtures/approved-ledger-prefix-884.jsonl"));
  if (ledger.length !== 755994 || capture(journalPath).bytes.length !== 1206447
    || !ledger.subarray(0, original884.length).equals(original884)) fail("FINITE_TEST_ARCHIVE_PREFIX_CHANGED");
  // Never use the 884 overlay or the TEST private capacity in historical replay.
  const canonicalRoot = path.join(root, "canonical");
  const git = (directory, ...args) => execFileSync("git", args, { cwd: directory, encoding: "utf8", timeout: 10_000 }).trim();
  const implementation = git(ROOT, "rev-parse", "HEAD");
  if (fs.realpathSync(canonicalRoot) !== canonicalRoot || git(canonicalRoot, "rev-parse", "HEAD") !== implementation
    || git(canonicalRoot, "status", "--porcelain") !== "") fail("FINITE_TEST_CANONICAL_GRAPH_REQUIRED");
  const load = file => import(pathToFileURL(path.join(canonicalRoot, file)).href);
  const [stock, transport, accounting] = await Promise.all([load(capacityFile), load(stockTransport), load(stockAccounting)]);
  const handle = Object.freeze(Object.create(null));
  archives.set(handle, { root, rootIdentity, files, ledgerPath, journalPath, history, stock, transport, accounting,
    verifyStock: () => {
      if (git(canonicalRoot, "rev-parse", "HEAD") !== implementation || git(canonicalRoot, "status", "--porcelain") !== "") {
        fail("FINITE_TEST_CANONICAL_GRAPH_CHANGED");
      }
    } });
  readOriginalArchive(handle);
  return handle;
}

export function current341FiniteArchiveInputsForTest(handle) {
  const entry = readOriginalArchive(handle);
  return Object.freeze({ ledgerPath: entry.ledgerPath, ledgerSha256: entry.files.get(entry.ledgerPath).sha256,
    history: structuredClone(entry.history) });
}

export async function sealCurrent341FiniteWindowForTest(archive, programme, { renewalRoot }) {
  const entry = readOriginalArchive(archive);
  if (renewalRoot !== entry.root) fail("FINITE_TEST_PROGRAMME_ROOT_CHANGED");
  const { inspectC341TestProgrammeOrigin } = await import("../freshness-k1-pilot-purpose.mjs");
  const readProgramme = () => inspectC341TestProgrammeOrigin(programme, renewalRoot);
  const records = readProgramme().records;
  if (canonical(records.slice(0, 19)) !== canonical(entry.history)) fail("FINITE_TEST_HISTORY_CHANGED");
  const [localRoot] = records.slice(19);
  if (localRoot.ledgerPath !== entry.ledgerPath) fail("FINITE_TEST_PRIVATE_LEDGER_CHANGED");
  const { a6C341FiniteCapacity } = entry.stock;
  const canonicalCapacity = a6C341FiniteCapacity(localRoot.sourceBasis);
  const stockRoot = { ...localRoot, ledgerPath: canonicalCapacity.ledgerPath, capacityPolicySha256: canonical(canonicalCapacity) };
  stockRoot.transportPolicySha256 = entry.transport.prospectiveWindowPolicySha256(stockRoot);
  const stockRecords = entry.stock.a6FinitePilotProgrammeWindows(stockRoot);
  const { a6C341FiniteCapacity: localCapacityOf } = await import("../../shared/a6FreshnessCapacity.js");
  const localCapacity = localCapacityOf(localRoot.sourceBasis);
  for (const [index, stock] of stockRecords.entries()) {
    const local = records[19 + index];
    const projected = { ...stock, ledgerPath: entry.ledgerPath, capacityPolicySha256: canonical(localCapacity),
      predecessorRecordSha256: index ? canonical(records[18 + index]) : null };
    projected.transportPolicySha256 = entry.transport.prospectiveWindowPolicySha256(projected);
    if (canonical(projected) !== canonical(local)) fail("FINITE_TEST_PROGRAMME_PROJECTION_CHANGED");
  }
  const capability = Object.freeze(Object.create(null));
  finiteWindows.set(capability, { archive, readProgramme, stockRecords, signedRoot: canonical(localRoot) });
  readCurrent341PreclaimWindowForTest(capability, { ledgerPath: entry.ledgerPath });
  return capability;
}

function readFinitePreclaimWindow({ archive, readProgramme, stockRecords, signedRoot }, ledgerPath) {
  const entry = readOriginalArchive(archive);
  if (ledgerPath !== entry.ledgerPath) fail("FINITE_TEST_PRIVATE_LEDGER_CHANGED");
  const origin = readProgramme(), now = new Date().toISOString();
  const localRecords = origin.records.slice(19);
  const window = localRecords.find(record => record.effectiveFrom <= now && record.expiresAt > now);
  if (!window || window.windowIndex < 1 || canonical(localRecords[0]) !== signedRoot) fail("FINITE_TEST_WINDOW_NOT_CURRENT");
  entry.verifyStock();
  const history = entry.accounting.inspectC265FinitePilotAccounting([...entry.history, ...stockRecords],
    capture(ledgerPath).bytes, entry.journalPath);
  if (history.sourceStarts !== 1618 || history.programmeStarts !== 0 || history.pending || history.stopped
    || history.unsettledClaims !== 0 || history.ledgerSha256 !== entry.files.get(ledgerPath).sha256
    || history.journalSha256 !== entry.files.get(entry.journalPath).sha256) fail("FINITE_TEST_ACCOUNTING_NOT_QUIESCENT");
  readOriginalArchive(archive);
  return Object.freeze({ status: "CONFINED_TEST_CURRENT_WINDOW_METADATA_ONLY", recordSha256: canonical(window),
    record: Object.freeze(window), stockRootSha256: canonical(stockRecords[0]), signedRootSha256: signedRoot,
    history, approvalAuthenticated: false, executionAuthority: false, grantAvailable: false });
}
