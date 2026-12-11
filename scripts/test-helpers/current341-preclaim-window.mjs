// Fixed current884 data-copy TEST observation only; original validators and empty production registry are unchanged.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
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
