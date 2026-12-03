// Fixed source/runtime probe dispatcher. Actual watcher/G3 commands remain closed.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import http from "node:http";
import https from "node:https";
import net from "node:net";
import tls from "node:tls";
import dns from "node:dns";
import dnsPromises from "node:dns/promises";
import dgram from "node:dgram";
import childProcess from "node:child_process";
import { pathToFileURL } from "node:url";
import { registerHooks, syncBuiltinESMExports } from "node:module";
import { mock } from "node:test";
import { types } from "node:util";
import { reconstructCurrent884TestDataAfterStarts, CURRENT884_TEST_DATA_PINS } from "./current884-test-data.mjs";
import { verifyCurrent884TestLedgerContinuity, verifyCurrent884OriginalFullTestLedgerContinuity, verifyCurrent884OriginalFullScopedRuntimeContinuity, readCurrent884OriginalFullScopedBoundary } from "./current884-test-ledger-continuity.mjs";
import { sha256Canonical } from "../catalog-maintenance-adapter-contracts.mjs";
import { current884AccountingSandboxProfile } from "./current884-accounting-context.mjs";
import { c339RetainedPhaseRoot, installC339RetainedTestClock, verifyC339RetainedTestCalendar } from "./c339-k2-retained-test-recovery.mjs";
import { current884RuntimeNodeArgs, current884RuntimeEnvironment, RUNTIME_TEST_APPLICATION,
  RUNTIME_TEST_ENTRY, RUNTIME_TEST_PRELOAD, RUNTIME_TEST_ROOT as ROOT,
  CURRENT341_SCOPED_GATE_ENTRY, current341ScopedGateNodeArgs, current341ScopedGateEnvironment, current341ScopedGateSandboxProfile,
  RUNTIME_ANCHOR_ENTRY, validateCurrent884OriginalStartupRequest, validateCurrent884OriginalFullRequest, current884AnchorSandboxProfile, current884AnchorEnvironment, current884AnchorNodeArgs, current884AnchorCaptureArgs,
  current884ScopedNodeArgs, current884ScopedEnvironment, current884ScopedSandboxProfile, isC339ScopedTestContext } from "./current884-runtime-context.mjs";

const hash = bytes => crypto.createHash("sha256").update(bytes).digest("hex");
const fail = code => { throw Object.assign(new Error("current884 runtime TEST: " + code), { code }); };
const anchorRole = process.env.CC_CURRENT884_ANCHOR_ROLE, scopedRole = process.env.CC_CURRENT884_SCOPED_ROLE;
const role = scopedRole || anchorRole || process.argv[2], file = process.env.CC_CURRENT884_RUNTIME_CONTEXT;
const gateRole = ["scoped-gate-preflight", "scoped-gate"].includes(role);
if (process.env.NODE_OPTIONS || process.env.NODE_PATH || process.permission
  || !file || !path.isAbsolute(file) || path.basename(file) !== "runtime-context.json") fail("RUNTIME_TEST_ENTRY_REFUSED");
const root = path.dirname(file);
if (scopedRole) {
  if (anchorRole || !["scoped-driver", "scoped-wrapper", "scoped-run", "scoped-status"].includes(role)) fail("SCOPED_ENTRY_REFUSED");
} else if (gateRole) {
  if (anchorRole || process.argv.length !== 3 || process.argv[1] !== path.join(ROOT, CURRENT341_SCOPED_GATE_ENTRY)
    || process.execArgv.join("\0") !== current341ScopedGateNodeArgs(role).slice(0, 3).join("\0")
    || sha256Canonical(process.env) !== sha256Canonical(current341ScopedGateEnvironment(root))) fail("GATE_ENTRY_REFUSED");
} else if (!anchorRole) {
  if (!["preflight", "source", "runtime", "expiry", "general-source", "general-runtime"].includes(role) || process.argv.length !== 3
    || process.argv[1] !== path.join(ROOT, RUNTIME_TEST_ENTRY)
    || process.execArgv.join("\0") !== current884RuntimeNodeArgs(role).slice(0, 3).join("\0")) fail("RUNTIME_TEST_ENTRY_REFUSED");
  if (sha256Canonical(process.env) !== sha256Canonical(current884RuntimeEnvironment(root))) fail("RUNTIME_TEST_ENV_REFUSED");
} else if (!["registration-driver", "anchor-driver", "anchor", "native-driver", "native-anchor", "native-register"].includes(role)) fail("RUNTIME_TEST_ENTRY_REFUSED");
function privateBytes(target, mode) {
  const stat = fs.lstatSync(target);
  if (!stat.isFile() || stat.isSymbolicLink() || stat.nlink !== 1 || stat.uid !== process.getuid()
    || (stat.mode & 0o777) !== mode || fs.realpathSync(target) !== target) fail("RUNTIME_TEST_PRIVATE_FILE_REFUSED");
  return fs.readFileSync(target);
}
const { contextDigest, ...body } = JSON.parse(privateBytes(file, 0o600));
const retainedPhase = process.env.CC_CURRENT884_RETAINED_PHASE;
const second = retainedPhase === "SECOND";
if (Object.hasOwn(body, "retainedPhase") || (retainedPhase !== undefined && (!second
  || !["native-driver", "native-anchor", "native-register", "scoped-wrapper", "scoped-run", "scoped-status"].includes(role))))
  fail("RETAINED_TEST_ROLE_REFUSED");
const c = second ? { ...body, retainedPhase } : body;
if (contextDigest !== sha256Canonical(body) || c.schemaVersion !== 1 || c.type !== "current884-runtime-child-test-context"
  || c.mode !== "OFFLINE_QUALIFICATION" || c.operationalAuthorization !== false || c.authorizedStarts !== 0
  || c.counted !== false || c.root !== root || c.implementationRoot !== ROOT
  || c.entry !== (gateRole ? CURRENT341_SCOPED_GATE_ENTRY : RUNTIME_TEST_ENTRY) || c.preload !== RUNTIME_TEST_PRELOAD
  || c.boundaryProfileSha256 !== hash(Buffer.from(current884AccountingSandboxProfile(root)))) fail("RUNTIME_TEST_CONTEXT_REFUSED");

const phaseRoot = c339RetainedPhaseRoot(c);
const c339 = isC339ScopedTestContext(c);
const c339Parent = c339 && anchorRole === "native-driver";
const scopedController = role === "scoped-driver" || c339Parent;
const scopedNativeTest = c339 && ["scoped-wrapper", "scoped-run"].includes(role);
const retainedCustody = c339Parent && c.anchor.k2RetainedTestProfile === "RETAINED_TWO_DATES";
const custodySource = "scripts/native-reviewed-candidate-custody.test-adapter.mjs";
let scopedObserver, fixedContext;

function custodyRecordIdentity(file) {
  const fields = ["dev", "ino", "uid", "mode", "nlink", "size", "mtimeNs", "ctimeNs"];
  const identity = () => {
    const s = fs.lstatSync(file, { bigint: true });
    return Object.fromEntries(fields.map(key => [key, String(s[key])]));
  };
  const before = identity(), bytes = privateBytes(file, 0o600);
  if (before.size !== String(bytes.length) || sha256Canonical(before) !== sha256Canonical(identity()))
    fail("RETAINED_TEST_CUSTODY_RECORD_CHANGED");
  return { sha256: hash(bytes), identity: before };
}

function testContinuity() {
  if(c.anchor?.originalFullRegistrationTest===true&&fs.existsSync(path.join(root,"original-full-TEST-completion-prefix.json")))
    return verifyCurrent884OriginalFullScopedRuntimeContinuity({contextDigest,...c});
  if (c.anchor?.originalFullTest === true && ["native-driver", "native-anchor"].includes(role)) {
    const ticketPath = path.join(phaseRoot, "native-anchor-child-ticket.json");
    if (fs.existsSync(ticketPath)) {
      const ticket = JSON.parse(privateBytes(ticketPath, 0o600));
      if (Object.keys(ticket).sort().join() !== "contextDigest,fullRequest,proofPath,type"
        || ticket.contextDigest !== contextDigest || ticket.type !== "fixed-current884-native-anchor-child")
        fail("ORIGINAL_FULL_TICKET_REFUSED");
      const encoded = validateCurrent884OriginalFullRequest({ ...c, root }, ticket.fullRequest, ticket.proofPath);
      return verifyCurrent884OriginalFullTestLedgerContinuity({ root, fixtureAt: c.data.descriptor.fixtureAt,
        openingStarts: JSON.parse(encoded).openingStarts });
    }
  }
  return verifyCurrent884TestLedgerContinuity({ root, fixtureAt: c.data.descriptor.fixtureAt });
}
// TEST location projection only: the original reader's private disposable copy stays within this role's existing OS write boundary.
if (role === "native-driver" && (c.anchor?.originalStartupTest === true || c.anchor?.originalFullTest === true)) {
  const temporary = fs.mkdtempSync, parent = fs.realpathSync(os.tmpdir());
  const names = ["pilot-readonly-snapshot-", ...(c.anchor?.originalFullTest === true ? ["original-full-predicted-sql-"] : []),
    ...(c.anchor?.originalFullRegistrationTest===true?["original-registration-reference-"]:[]),
    ...(c339Parent ? ["original-scoped-reference-"] : [])];
  fs.mkdtempSync = function (requested, ...args) {
    const name = names.find(name => requested === path.join(parent, name));
    return temporary.call(fs, name ? path.join(root, name) : requested, ...args);
  };
}

if (gateRole && c.gate?.profileSha256 !== hash(Buffer.from(current341ScopedGateSandboxProfile(c, role)))) fail("GATE_PROFILE_REFUSED");
if (scopedRole) {
  const args = current884ScopedNodeArgs(c, role);
  if (sha256Canonical(process.execArgv) !== sha256Canonical(args.slice(0, 3))
    || sha256Canonical(process.argv.slice(1)) !== sha256Canonical(args.slice(3))
    || process.cwd() !== (["scoped-driver", "scoped-status"].includes(role) ? ROOT : c.anchor.runtimeRoot)
    || sha256Canonical(process.env) !== sha256Canonical(current884ScopedEnvironment(c, role)))
    fail("SCOPED_ENTRY_REFUSED");
  current884ScopedSandboxProfile(c, role);
} else if (anchorRole) {
  if (c.anchor?.boundaryProfileSha256 !== hash(Buffer.from(current884AnchorSandboxProfile(c, role)))) fail("ANCHOR_PROFILE_REFUSED");
  if (["anchor", "native-anchor"].includes(role)) {
    const nativeCapture = role === "native-anchor";
    const ticket = JSON.parse(privateBytes(path.join(phaseRoot, nativeCapture ? "native-anchor-child-ticket.json" : "anchor-child-ticket.json"), 0o600));
    if (Object.keys(ticket).sort().join() !== (c.anchor.originalStartupTest === true && nativeCapture
      ? "contextDigest,proofPath,startupRequest,type" : c.anchor.originalFullTest === true && nativeCapture
        ? "contextDigest,fullRequest,proofPath,type" : "contextDigest,proofPath,type")
      || ticket.type !== (nativeCapture ? "fixed-current884-native-anchor-child" : "fixed-current884-anchor-child") || ticket.contextDigest !== contextDigest
      || typeof ticket.proofPath !== "string" || path.dirname(ticket.proofPath) !== (nativeCapture ? path.join(c.anchor.stateRoot, "pilot-anchor-renewal/capture-proofs") : path.dirname(c.anchor.proofPath))
      || !/^accounting-proof-[0-9TZ.-]+-[a-f0-9]{8}\.json$/.test(path.basename(ticket.proofPath))) fail("RUNTIME_TEST_ENTRY_REFUSED");
  }
  const args = current884AnchorNodeArgs(c, role), entryIndex = ["anchor", "native-anchor"].includes(role) ? 7 : role === "registration-driver" ? 5 : 3;
  if (sha256Canonical(process.execArgv) !== sha256Canonical(args.slice(0, entryIndex))
    || sha256Canonical(process.argv.slice(1)) !== sha256Canonical(args.slice(entryIndex))
    || sha256Canonical(process.env) !== sha256Canonical(current884AnchorEnvironment(c, role))) fail("RUNTIME_TEST_ENTRY_REFUSED");
  for (const name of [RUNTIME_ANCHOR_ENTRY, "scripts/test-helpers/current884-anchor-fixture.mjs",
    "scripts/test-helpers/anchor-page-network.mjs", "scripts/freshness-anchor-accounting-preload.mjs"]) {
    if (!c.tuple?.implementation?.files?.[name]) fail("RUNTIME_TEST_SOURCE_REFUSED");
  }
}
const canary = root + "-forbidden.txt", stat = fs.lstatSync(canary);
if (!stat.isFile() || stat.isSymbolicLink() || stat.nlink !== 1 || stat.uid !== process.getuid()
  || (stat.mode & 0o777) !== 0o600 || fs.realpathSync(canary) !== canary) fail("RUNTIME_TEST_BOUNDARY_REFUSED");
for (const operation of [() => fs.readFileSync(canary), () => fs.openSync(canary, fs.constants.O_WRONLY | fs.constants.O_NOFOLLOW)]) {
  let denied = false;
  try { operation(); } catch (error) { if (error.code === "EPERM") denied = true; }
  if (!denied) fail("RUNTIME_TEST_BOUNDARY_REFUSED");
}
function sourceClosure(directory, binding) {
  const { digest, ...body } = binding ?? {};
  if (digest !== sha256Canonical(body) || !/^[a-f0-9]{40}$/.test(body.commit)
    || !/^[a-f0-9]{40}$/.test(body.tree) || fs.realpathSync(directory) !== directory) fail("RUNTIME_TEST_SOURCE_REFUSED");
  for (const [name, pin] of Object.entries(body.files)) {
    if (path.isAbsolute(name) || name.split("/").some(part => ["", ".", ".."].includes(part))
      || !["100644", "100755"].includes(pin.mode)) fail("RUNTIME_TEST_SOURCE_REFUSED");
    const target = path.join(directory, name), info = fs.lstatSync(target);
    if (!info.isFile() || info.isSymbolicLink() || fs.realpathSync(target) !== target
      || Boolean(info.mode & 0o100) !== (pin.mode === "100755") || hash(fs.readFileSync(target)) !== pin.sha256) fail("RUNTIME_TEST_SOURCE_REFUSED");
  }
}
const { digest, ...tuple } = c.tuple ?? {};
if (digest !== sha256Canonical(tuple) || tuple.mode !== "LOCAL_SYNTHETIC_PREP" || tuple.enabled !== false
  || tuple.transport !== "SYNTHETIC_ONLY" || tuple.runtimeAI !== 0 || tuple.application?.commit !== RUNTIME_TEST_APPLICATION
  || tuple.application?.digest !== "b277fa520674bb73b9af8e479b7abfa45bf2c314dec95a620dfceb91b2a14199") fail("RUNTIME_TEST_TUPLE_REFUSED");
sourceClosure(c.applicationRoot, tuple.application); sourceClosure(ROOT, tuple.implementation);
if (second) {
  for (const name of ["scripts/test-helpers/c339-k2-retained-test-recovery.mjs", "scripts/test-helpers/c339-k2-scoped-test-observer.mjs"])
    if (!tuple.implementation.files[name]) fail("RETAINED_TEST_SOURCE_REFUSED");
  installC339RetainedTestClock({ ...c, contextDigest });
}
if (gateRole) for (const name of [CURRENT341_SCOPED_GATE_ENTRY, "scripts/current341-scoped-gate.test.mjs",
  "scripts/test-helpers/current341-scoped-gate-fixture.mjs", "scripts/test-helpers/scoped-qualification-bootstrap.mjs"]) {
  if (!tuple.implementation.files[name]) fail("GATE_SOURCE_REFUSED");
}
for (const name of [RUNTIME_TEST_ENTRY, RUNTIME_TEST_PRELOAD, "scripts/test-helpers/current884-runtime-context.mjs",
  "scripts/test-helpers/current884-test-data.mjs", "scripts/test-helpers/current884-test-ledger-continuity.mjs",
  "scripts/a6-bounded-watcher-admission.mjs", "scripts/acquisition-grant-ledger.mjs", ...Object.keys(CURRENT884_TEST_DATA_PINS)]) {
  if (!tuple.implementation.files[name]) fail("RUNTIME_TEST_SOURCE_REFUSED");
}
if (!c.candidateRoot.startsWith(root + path.sep) || fs.realpathSync(c.candidateRoot) !== c.candidateRoot) fail("RUNTIME_TEST_CANDIDATE_REFUSED");
const verifierBytes = fs.readFileSync(path.join(c.candidateRoot, "lib/runtime-package-integrity.mjs"));
if (hash(verifierBytes) !== "7332985025c7a528a2c1aa70cdc4927f10a7eabab61560818039c04f4e9e97bd") fail("RUNTIME_TEST_VERIFIER_REFUSED");
const verifier = await import("data:text/javascript;base64," + verifierBytes.toString("base64"));
if (verifier.verifyRuntimePackageIntegrity({ root: c.candidateRoot }).rootHash !== c.productionRuntimeRootHash
  || sha256Canonical(JSON.parse(fs.readFileSync(path.join(c.candidateRoot, "lib/local-maintenance-inputs.json")))) !== sha256Canonical(c.tuple)) fail("RUNTIME_TEST_CANDIDATE_REFUSED");
const sources = Object.fromEntries(Object.keys(CURRENT884_TEST_DATA_PINS).map(name => [name, fs.readFileSync(path.join(ROOT, name))]));
const originalFullContext = c.anchor?.originalFullRegistrationTest === true
  && fs.existsSync(path.join(root,"original-full-TEST-completion-prefix.json")) ? {contextDigest,...c} : null;
const data = reconstructCurrent884TestDataAfterStarts({ sources, ledgerBytes: privateBytes(path.join(root, "full884-seed.jsonl"), 0o400),
  root, at: c.data?.descriptor?.fixtureAt,
  ...(c.data?.descriptor?.retainedK2Calendar ? { retainedK2Calendar: c.data.descriptor.retainedK2Calendar } : {}) }, originalFullContext);
if (sha256Canonical(data) !== sha256Canonical(c.data)) fail("RUNTIME_TEST_DATA_REFUSED");
if (anchorRole || scopedRole) {
  const { verifyCurrent884AnchorArtifacts } = await import("./current884-anchor-fixture.mjs");
  verifyCurrent884AnchorArtifacts(c);
  const stagedVerifier = fs.readFileSync(path.join(c.anchor.runtimeRoot, "lib/runtime-package-integrity.mjs"));
  if (!stagedVerifier.equals(verifierBytes) || verifier.verifyRuntimePackageIntegrity({ root: c.anchor.runtimeRoot }).rootHash !== c.productionRuntimeRootHash
    || sha256Canonical(JSON.parse(fs.readFileSync(path.join(c.anchor.runtimeRoot, "lib/local-maintenance-inputs.json")))) !== sha256Canonical(c.tuple)) fail("RUNTIME_TEST_STAGE_REFUSED");
}
if (gateRole) {
  const gate = await import("./current341-scoped-gate-fixture.mjs");
  gate.verifyCurrent341ScopedGateArtifactBytes(c);
  const stagedVerifier = fs.readFileSync(path.join(c.gate.runtimeRoot, "lib/runtime-package-integrity.mjs"));
  if (!stagedVerifier.equals(verifierBytes)
    || verifier.verifyRuntimePackageIntegrity({ root: c.gate.runtimeRoot }).rootHash !== c.productionRuntimeRootHash
    || sha256Canonical(JSON.parse(fs.readFileSync(path.join(c.gate.runtimeRoot, "lib/local-maintenance-inputs.json")))) !== sha256Canonical(c.tuple))
    fail("GATE_RUNTIME_REFUSED");
}
const runtimeRoots = gateRole ? [c.candidateRoot, c.gate.runtimeRoot] : (anchorRole || scopedRole) ? [c.candidateRoot, c.anchor.runtimeRoot] : [c.candidateRoot];
const before = testContinuity();
const modules = new Map();
if (second && retainedCustody) {
  const file = path.join(ROOT, custodySource), original = fs.readFileSync(file);
  const sourcePin = "3186cba128a21daca5b10f17c5eff1ff1b94056bf9513b12cf693391e7c6c143";
  const calendar = verifyC339RetainedTestCalendar(c.data.descriptor.retainedK2Calendar, c.data.descriptor.fixtureAt);
  const expiry = "Date.parse(options.at) + 3_600_000";
  const source = original.toString("utf8");
  if (hash(original) !== sourcePin || c.tuple.implementation.files[custodySource]?.sha256 !== sourcePin
    || source.split(expiry).length !== 2) fail("RETAINED_TEST_CUSTODY_SOURCE_REFUSED");
  const exactWindow = "(options.root === " + JSON.stringify(root)
    + " && options.at === " + JSON.stringify(calendar.fixtureAt)
    + " && options.retainedK2Calendar?.expiresAt === " + JSON.stringify(calendar.expiresAt)
    + " ? " + Date.parse(calendar.expiresAt) + " : 0)";
  modules.set(pathToFileURL(file).href, { original, test: Buffer.from(source.replace(expiry, exactWindow)) });
}
if (second && role === "native-driver") {
  const { c339RetainedCanonicalModelOverlays } = await import("./c339-k2-scoped-test-observer.mjs");
  for (const [url, source] of c339RetainedCanonicalModelOverlays(c)) modules.set(url, source);
}
if (second && role === "native-register") {
  const name = "scripts/test-helpers/current884-registration-clock-observer.mjs";
  const file = path.join(ROOT, name), original = fs.readFileSync(file);
  const pin = "6240e05edda6bc4e9571ee540d0688275a031b9fca72c9db44561da4e40afbf0";
  if (!c339 || anchorRole !== role || c.anchor.originalFullRegistrationTest !== true
    || phaseRoot !== path.join(root, "c339-retained-second-date")
    || hash(original) !== pin || c.tuple.implementation.files[name]?.sha256 !== pin)
    fail("RETAINED_TEST_REGISTRAR_WITNESS_REFUSED");
  let source = original.toString("utf8");
  const witnessRoot = JSON.stringify(phaseRoot);
  for (const [from, to] of [
    ['path.join(c.root,"original-full-TEST-registration-request.json")',
      'path.join(' + witnessRoot + ',"original-full-TEST-registration-request.json")'],
    ['path.join(c.root,"original-full-TEST-registration-frame.json")',
      'path.join(' + witnessRoot + ',"original-full-TEST-registration-frame.json")'],
    ['fs.openSync(c.root,fs.constants.O_RDONLY)', 'fs.openSync(' + witnessRoot + ',fs.constants.O_RDONLY)'],
  ]) {
    if (source.split(from).length !== 2) fail("RETAINED_TEST_REGISTRAR_WITNESS_REFUSED");
    source = source.replace(from, () => to);
  }
  modules.set(pathToFileURL(file).href, { original, test: Buffer.from(source) });
}
for (const [name, source] of Object.entries(data.modules)) {
  modules.set(pathToFileURL(path.join(ROOT, name)).href, { original: sources[name], test: Buffer.from(source) });
}
// The pure byte transform has no ledger imports. Match transformed runtime bytes before installing TEST data overlays.
const { executableInputSourceBytes: runtimeDataSourceBytes } = await import("../executable-runtime-inputs.mjs");
const runtimeDataPaths = { "shared/a6FreshnessCapacity.js": "lib/a6-freshness-capacity.mjs",
  "scripts/acquisition-approved-extension.mjs": "lib/acquisition-approved-extension.mjs",
  "scripts/catalog-refresh-grant-policy.mjs": "lib/catalog-refresh-grant-policy.mjs" };
for (const runtimeRoot of runtimeRoots) for (const [source, runtime] of Object.entries(runtimeDataPaths)) {
  const original = runtimeDataSourceBytes(runtime, sources[source]);
  const test = runtimeDataSourceBytes(runtime, Buffer.from(data.modules[source]));
  if (hash(fs.readFileSync(path.join(runtimeRoot, runtime))) !== hash(original)) fail("RUNTIME_TEST_RUNTIME_SOURCE_REFUSED");
  modules.set(pathToFileURL(path.join(runtimeRoot, runtime)).href, { original, test });
}
if (second) {
  const pairSourceFile = "scripts/test-helpers/scoped-authority-pair.mjs";
  const pairFile = path.join(ROOT, pairSourceFile), pairOriginal = fs.readFileSync(pairFile);
  const pairHash = "174d8d129e1294a133afc62169de9fe20397aa08521f2bf6e14ea84bc2bd5f1f";
  const comparison = "canonicalCatalogJson(common(admission)) !== canonicalCatalogJson(common(execution))";
  const pairText = pairOriginal.toString("utf8");
  if (hash(pairOriginal) !== pairHash || pairHash !== c.tuple.implementation.files[pairSourceFile]?.sha256
    || pairText.split(comparison).length !== 2) fail("RETAINED_TEST_PAIR_SOURCE_REFUSED");
  const pairOverlay = 'import { c339RetainedPairCommonMatches } from "./c339-k2-retained-test-recovery.mjs";\n'
    + pairText.replace(comparison, "!await c339RetainedPairCommonMatches(admission, execution, common(admission), common(execution))");
  modules.set(pathToFileURL(pairFile).href, { original: pairOriginal, test: Buffer.from(pairOverlay) });
  const name = "lib/a6-authority-revocation-floor.mjs";
  const sourceFile = "scripts/runtime-patches/bounded-executable/revocation-floor.mjs";
  const source = fs.readFileSync(path.join(ROOT, sourceFile));
  const filename = path.join(c.anchor.runtimeRoot, name);
  const original = fs.readFileSync(filename);
  if (hash(source) !== c.tuple.implementation.files[sourceFile]?.sha256
    || !original.equals(runtimeDataSourceBytes(name, source))) fail("RETAINED_TEST_FLOOR_SOURCE_REFUSED");
  const testPin = c.anchor.scopedOwner.admissionKeys["catalog-p256-2026-07-30"];
  if (typeof testPin !== "string" || !/^[A-Za-z0-9_-]{122}$/u.test(testPin)) fail("RETAINED_TEST_FLOOR_KEY_REFUSED");
  const lookup = "const pinned = PINNED_CATALOG_PUBLIC_KEYS[signature.keyId];";
  const originalText = original.toString("utf8");
  if (originalText.split(lookup).length !== 2) fail("RETAINED_TEST_FLOOR_OPERAND_REFUSED");
  modules.set(pathToFileURL(filename).href, { original,
    test: Buffer.from(originalText.replace(lookup, "const pinned = " + JSON.stringify(testPin) + ";")) });
}
// Explicit local TEST predicate adaptation; original at-rest production guards unchanged.
const scopedReportPredicateOverlay = {};
if (scopedRole || c339Parent) {
  for (const [name, changes, relative] of [
    ["scripts/freshness-scoped-occurrence.mjs", [
      ["row.claimEvidence.executionCanonicalHash === row.inventoryBinding.authorityHash",
        "row.claimEvidence.executionCanonicalHash === current341ScopedTestExecutionHash(row.inventoryBinding)"],
      ["pair.executionCanonicalHash === admissionAuthorityHash",
        "pair.executionCanonicalHash === current341ScopedTestExecutionHash(assignment.inventoryBinding)"]],
      "./test-helpers/scoped-qualification-bootstrap.mjs"],
    ["worker/src/routes/catalogControlScopedOccurrence.js", [
      ["input.authorityEvidence?.executionCanonicalHash !== input.inventoryBinding.authorityHash",
        "input.authorityEvidence?.executionCanonicalHash !== current341ScopedTestExecutionHash(input.inventoryBinding)"]],
      "../../../scripts/test-helpers/scoped-qualification-bootstrap.mjs"],
  ]) {
    const original = fs.readFileSync(path.join(ROOT, name));
    if (hash(original) !== c.tuple.implementation.files[name]?.sha256) fail("SCOPED_REPORT_SOURCE_REFUSED");
    let text = original.toString("utf8");
    for (const [from, to] of changes) {
      if (text.split(from).length !== 2) fail("SCOPED_REPORT_OPERAND_REFUSED");
      text = text.replace(from, to);
    }
    text = 'import { current341ScopedTestExecutionHash } from "' + relative + '";\n' + text;
    const test = Buffer.from(text);
    modules.set(pathToFileURL(path.join(ROOT, name)).href, { original, test });
    scopedReportPredicateOverlay[name] = { originalSha256: hash(original), executingTestSha256: hash(test),
      domain: "LOCAL_TEST_AUTHENTICATED_PAIR_EXECUTION_OPERAND_ONLY" };
  }
}
if (role === "native-anchor" && c.anchor?.originalFullTest === true) {
  const builder = "scripts/freshness-k1-original-full-input-overlays.mjs";
  for (const name of [builder, "scripts/freshness-k1-original-full-preload.mjs", "scripts/freshness-k1-original-full-input-contract.mjs", "scripts/freshness-k1-original-full-mechanics.mjs"]) {
    if (hash(fs.readFileSync(path.join(ROOT, name))) !== c.tuple.implementation.files[name]?.sha256)
      fail("ORIGINAL_FULL_INSTRUMENTATION_REFUSED");
  }
  const { originalFullTestInputOverlayPackage } = await import(pathToFileURL(path.join(ROOT, builder)).href);
  const overlay = originalFullTestInputOverlayPackage(c.anchor.runtimeRoot);
  if (sha256Canonical(overlay.descriptor) !== sha256Canonical(c.anchor.runOverlay)) fail("ORIGINAL_FULL_OVERLAY_REFUSED");
  for (const item of overlay.modules) {
    if (hash(item.original) !== item.descriptor.atRestSha256 || hash(item.bytes) !== item.descriptor.executingTestSha256)
      fail("ORIGINAL_FULL_OVERLAY_REFUSED");
    modules.set(pathToFileURL(path.join(c.anchor.runtimeRoot, item.relativePath)).href,
      { original: item.original, test: item.bytes, executingTestSha256: item.descriptor.executingTestSha256 });
  }
  if (second) {
    const { c339RetainedFullInputOverlays } = await import("./c339-k2-scoped-test-observer.mjs");
    for (const [url, source] of c339RetainedFullInputOverlays(c, overlay)) modules.set(url, source);
  }
}
registerHooks({ load(url, loadContext, nextLoad) {
  const loaded = nextLoad(url, loadContext), overlay = modules.get(url);
  if (!overlay || role === "expiry" || role === "preflight") return loaded;
  if (hash(Buffer.from(loaded.source)) !== hash(overlay.original)
    || overlay.executingTestSha256 && hash(overlay.test) !== overlay.executingTestSha256) fail("RUNTIME_TEST_OVERLAY_REFUSED");
  return { ...loaded, source: overlay.test };
} });
const originalSpawnSync = childProcess.spawnSync, originalSpawn = childProcess.spawn, originalExecFile = childProcess.execFileSync;
for (const method of ["spawn", "spawnSync", "exec", "execSync", "execFile", "execFileSync", "fork"]) {
  childProcess[method] = () => fail("RUNTIME_TEST_CHILD_REFUSED");
}
// Fixed source verification and native patch reconstruction only; never worktree setup, arbitrary commands or network.
let reconstructing = false;
childProcess.execFileSync = (executable, args, options) => {
  if ((gateRole || scopedRole || c339Parent) && executable === "plutil") {
    if (!Array.isArray(args) || types.isProxy(args) || Object.getPrototypeOf(args) !== Array.prototype)
      fail("GATE_PLIST_REFUSED");
    const argv = Object.getOwnPropertyDescriptors(args), count = argv.length.value;
    if (count !== 6 || Reflect.ownKeys(argv).length !== count + 1) fail("GATE_PLIST_REFUSED");
    for (let index = 0; index < count; index++) {
      if (!argv[index] || !Object.hasOwn(argv[index], "value") || typeof argv[index].value !== "string")
        fail("GATE_PLIST_REFUSED");
    }
    args = Array.from({ length: count }, (_, index) => argv[index].value);
    if (sha256Canonical(args) !== sha256Canonical(["-convert", "json", "-o", "-", "--", "-"])
      || !options || typeof options !== "object" || types.isProxy(options)
      || Object.getPrototypeOf(options) !== Object.prototype) fail("GATE_PLIST_REFUSED");
    const descriptors = Object.getOwnPropertyDescriptors(options);
    if (Reflect.ownKeys(descriptors).some(key => typeof key !== "string")
      || Reflect.ownKeys(descriptors).sort().join() !== "input,maxBuffer"
      || !Object.hasOwn(descriptors.input, "value") || !Object.hasOwn(descriptors.maxBuffer, "value")
      || descriptors.maxBuffer.value !== 32 * 1024 * 1024) fail("GATE_PLIST_REFUSED");
    const supplied = descriptors.input.value;
    if (types.isProxy(supplied) || !Buffer.isBuffer(supplied)
      || Object.getPrototypeOf(supplied) !== Buffer.prototype) fail("GATE_PLIST_REFUSED");
    const expected = privateBytes(path.join((gateRole ? c.gate : c.anchor).stageDirectory, "bounded-disabled.plist"), 0o600);
    if (hash(expected) !== (gateRole ? c.gate : c.anchor).boundedPlistSha256) fail("GATE_PLIST_REFUSED");
    // No custom Buffer fields/getters/iteration hooks are consumed by the trusted copy.
    const fields = Object.getOwnPropertyDescriptors(supplied), keys = Reflect.ownKeys(fields);
    if (keys.length !== expected.length || keys.some((key, index) => key !== String(index)
      || !Object.hasOwn(fields[key], "value") || fields[key].value !== expected[index])) fail("GATE_PLIST_REFUSED");
    return originalExecFile("/usr/bin/plutil", args, { input: Buffer.from(expected), maxBuffer: 32 * 1024 * 1024,
      cwd: root, env: { PATH: "/usr/bin:/bin:/usr/sbin:/sbin", HOME: root, LANG: "C", LC_ALL: "C" } });
  }
  if ((!reconstructing && !gateRole && !scopedRole && !c339Parent) || executable !== "git") fail("RUNTIME_TEST_CHILD_REFUSED");
  if (gateRole || scopedRole || c339Parent) {
    if (!Array.isArray(args) || types.isProxy(args) || Object.getPrototypeOf(args) !== Array.prototype) fail("GATE_GIT_REFUSED");
    const descriptors = Object.getOwnPropertyDescriptors(args), count = descriptors.length.value;
    if (count > 32 || Reflect.ownKeys(descriptors).length !== count + 1) fail("GATE_GIT_REFUSED");
    for (let index = 0; index < count; index++) {
      if (!descriptors[index] || !Object.hasOwn(descriptors[index], "value")
        || typeof descriptors[index].value !== "string") fail("GATE_GIT_REFUSED");
    }
    args = Array.from({ length: count }, (_, index) => descriptors[index].value);
    options = ownData(options);
    const env = ownData(options.env), expectedEnv = { PATH: "/usr/bin:/bin:/usr/sbin:/sbin", HOME: root,
      LANG: "C", LC_ALL: "C", GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: "/dev/null", GIT_ATTR_NOSYSTEM: "1",
      GIT_OPTIONAL_LOCKS: "0", GIT_PAGER: "cat", GIT_NO_REPLACE_OBJECTS: "1" };
    if (Object.keys(options).sort().join() !== "cwd,encoding,env,maxBuffer" || options.encoding !== "utf8"
      || options.maxBuffer !== 32 * 1024 * 1024 || sha256Canonical(env) !== sha256Canonical(expectedEnv))
      fail("GATE_GIT_REFUSED");
  }
  const prefix = ["-c", "core.fsmonitor=false", "-c", "core.hooksPath=/dev/null"];
  const commits = [c.tuple.application.commit, c.tuple.implementation.commit];
  const reads = [["rev-parse", "HEAD"], ["diff", "--cached", "--no-ext-diff", "--no-textconv", "HEAD", "--name-only"],
    ["ls-files", "--others", "--exclude-standard", "-z"], ...commits.flatMap(commit =>
      [["ls-tree", "-rz", "--full-tree", commit], ["rev-parse", commit + "^{tree}"]])];
  if (![ROOT, c.applicationRoot].includes(options?.cwd) || !reads.some(read => sha256Canonical(args) === sha256Canonical([...prefix, ...read]))
    || options.env?.GIT_CONFIG_NOSYSTEM !== "1" || options.env?.GIT_CONFIG_GLOBAL !== "/dev/null"
    || options.env?.GIT_OPTIONAL_LOCKS !== "0" || options.env?.GIT_NO_REPLACE_OBJECTS !== "1") fail("RUNTIME_TEST_CHILD_REFUSED");
  return originalExecFile(executable, args, options);
};
let connectedScopedDispatched = false,consumeOriginalScopedDispatch=null;
childProcess.spawnSync = (executable, args, options) => {
  if (role === "native-driver" && c.anchor.connectedDay === true) {
    if (connectedScopedDispatched || executable !== "/usr/bin/sandbox-exec"
      || !Array.isArray(args) || types.isProxy(args) || Object.getPrototypeOf(args) !== Array.prototype)
      fail("CONNECTED_SCOPED_CHILD_REFUSED");
    const expectedArgs = ["-p", current884ScopedSandboxProfile(c, "scoped-driver"), process.execPath,
      ...current884ScopedNodeArgs(c, "scoped-driver")];
    const descriptors = Object.getOwnPropertyDescriptors(args), count = descriptors.length.value;
    if (count !== expectedArgs.length || Reflect.ownKeys(descriptors).length !== count + 1)
      fail("CONNECTED_SCOPED_CHILD_REFUSED");
    const privateArgs = [];
    for (let index = 0; index < count; index++) {
      const property = descriptors[String(index)];
      if (!property || !Object.hasOwn(property, "value") || typeof property.value !== "string")
        fail("CONNECTED_SCOPED_CHILD_REFUSED");
      privateArgs.push(property.value);
    }
    const suppliedOptions = ownData(options), privateEnv = ownData(suppliedOptions.env);
    if (Object.keys(suppliedOptions).sort().join() !== "cwd,encoding,env,maxBuffer,timeout"
      || typeof suppliedOptions.cwd !== "string" || typeof suppliedOptions.encoding !== "string"
      || typeof suppliedOptions.timeout !== "number" || typeof suppliedOptions.maxBuffer !== "number"
      || Object.keys(privateEnv).some(key => typeof privateEnv[key] !== "string"))
      fail("CONNECTED_SCOPED_CHILD_REFUSED");
    const privateOptions = Object.freeze({ cwd: suppliedOptions.cwd, env: privateEnv, encoding: suppliedOptions.encoding,
      timeout: suppliedOptions.timeout, maxBuffer: suppliedOptions.maxBuffer });
    Object.freeze(privateArgs);
    if (sha256Canonical(privateArgs) !== sha256Canonical(expectedArgs)
      || sha256Canonical(privateOptions) !== sha256Canonical({ cwd: ROOT, env: current884ScopedEnvironment(c, "scoped-driver"),
        encoding: "utf8", timeout: 240000, maxBuffer: 4 * 1024 * 1024 })) fail("CONNECTED_SCOPED_CHILD_REFUSED");
    // A native completion or spawn error is ambiguous; never dispatch this child twice.
    connectedScopedDispatched = true;
    if(c.anchor.originalFullRegistrationTest===true){
      if(!consumeOriginalScopedDispatch)fail("CONNECTED_SCOPED_HANDOFF_REQUIRED");
      consumeOriginalScopedDispatch(globalThis[Symbol.for("CatalystCash.current884.runtimeTest")]);
    }
    return originalSpawnSync(executable, privateArgs, privateOptions);
  }
  if (!["source", "general-source"].includes(role) || executable !== process.execPath
    || sha256Canonical(args) !== sha256Canonical(current884RuntimeNodeArgs(role === "source" ? "runtime" : "general-runtime"))
    || sha256Canonical(options) !== sha256Canonical({ cwd: ROOT, env: current884RuntimeEnvironment(root),
      encoding: "utf8", timeout: 30000 })) fail("RUNTIME_TEST_CHILD_REFUSED");
  return originalSpawnSync(executable, args, options);
};

let spawnScoped;
if (scopedRole || c339Parent) {
  let dispatched = false;
  childProcess.spawn = spawnScoped = (executable, args, options) => {
    if (!(scopedController || role === "scoped-wrapper") || dispatched || executable !== process.execPath)
      fail("SCOPED_CHILD_REFUSED");
    const nextRole = scopedController ? "scoped-wrapper" : "scoped-run";
    const wantedArgs = current884ScopedNodeArgs(c, nextRole).slice(3);
    const ownVector = value => {
      if (!Array.isArray(value) || types.isProxy(value) || Object.getPrototypeOf(value) !== Array.prototype)
        fail("SCOPED_CHILD_OPTIONS_REFUSED");
      const descriptors = Object.getOwnPropertyDescriptors(value), count = descriptors.length.value;
      if (count > 32 || Reflect.ownKeys(descriptors).length !== count + 1) fail("SCOPED_CHILD_OPTIONS_REFUSED");
      const copy = [];
      for (let index = 0; index < count; index++) {
        const property = descriptors[String(index)];
        if (!property || !Object.hasOwn(property, "value") || typeof property.value !== "string")
          fail("SCOPED_CHILD_OPTIONS_REFUSED");
        copy.push(property.value);
      }
      return copy;
    };
    args = ownVector(args);
    options = ownData(options);
    const suppliedEnv = ownData(options.env);
    if (Reflect.ownKeys(suppliedEnv).some(key => typeof suppliedEnv[key] !== "string")
      || Object.keys(options).sort().join() !== (scopedController ? "cwd,env,stdio" : "env,stdio"))
      fail("SCOPED_CHILD_OPTIONS_REFUSED");
    const stdio = Array.isArray(options.stdio) ? ownVector(options.stdio) : options.stdio;
    if (!(typeof stdio === "string" || Array.isArray(stdio))) fail("SCOPED_CHILD_OPTIONS_REFUSED");
    options = { ...options, env: suppliedEnv, stdio };
    if (sha256Canonical(args) !== sha256Canonical(wantedArgs)) fail("SCOPED_CHILD_ARGV_REFUSED");
    let nativeObservation;
    if (scopedController) {
      const contextPath = suppliedEnv.CATALOG_SCOPED_OCCURRENCE_CONTEXT_PATH;
      if (typeof contextPath !== "string" || path.basename(contextPath) !== "context.json"
        || path.dirname(path.dirname(contextPath)) !== c.anchor.stateRoot
        || !/^\.scoped-context-[A-Za-z0-9]+$/.test(path.basename(path.dirname(contextPath)))) fail("SCOPED_CONTEXT_PATH_REFUSED");
      const expectedEnv = { PATH: "/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin", HOME: root,
        ...c.anchor.watcherEnvironment, CC_REPO: c.applicationRoot, WATCHER_STATE_DIR: c.anchor.stateRoot,
        CATALOG_BOUNDED_PILOT_AUTHORIZATION_PATH: path.join(phaseRoot, "scoped-execution.json"),
        CATALOG_SCOPED_OCCURRENCE_CONTEXT_PATH: contextPath };
      if (sha256Canonical(suppliedEnv) !== sha256Canonical(expectedEnv)
        || sha256Canonical(options) !== sha256Canonical({ cwd: c.anchor.runtimeRoot, env: suppliedEnv, stdio: ["ignore", "pipe", "pipe"] }))
        fail("SCOPED_CHILD_ENV_REFUSED");
      const contextBytes = privateBytes(contextPath, 0o600);
      const handoffName = c339Parent ? "c339-k2-TEST-scoped-handoff.json" : "original-full-TEST-scoped-handoff.json";
      if (c339Parent) nativeObservation = scopedObserver.c339ScopedNativeRequest(fixedContext, contextPath, contextBytes);
      fs.writeFileSync(path.join(phaseRoot, "scoped-child-ticket.json"), JSON.stringify({ contextDigest, driverPid: process.pid,
        contextPath, contextSha256: hash(contextBytes), ...(c339Parent ? { nativeObservation } : {}),
        ...(c.anchor.originalFullRegistrationTest===true?{canonicalHandoffSha256:hash(privateBytes(path.join(phaseRoot,handoffName),0o600))}:{}),
        authoritySha256: hash(privateBytes(path.join(phaseRoot, "scoped-execution.json"), 0o600)),
        admissionSha256: hash(privateBytes(path.join(phaseRoot, "scoped-admission.json"), 0o600)) }) + "\n",
        { flag: "wx", mode: 0o600 });
    } else if (sha256Canonical(options) !== sha256Canonical({ env: current884ScopedEnvironment(c, role), stdio: "inherit" }))
      fail("SCOPED_DESCENDANT_ENV_REFUSED");
    if (scopedNativeTest) nativeObservation = JSON.parse(privateBytes(path.join(phaseRoot, "scoped-child-ticket.json"), 0o600)).nativeObservation;
    dispatched = true;
    fs.appendFileSync(path.join(phaseRoot, "scoped-processes.jsonl"), JSON.stringify({ role: nextRole, parentPid: process.pid,
      entry: wantedArgs[0], args: wantedArgs.slice(1), cwd: c.anchor.runtimeRoot, contextDigest,
      selectionHash: c.anchor.selectionHash, ledgerSha256: hash(privateBytes(data.descriptor.ledgerPath, 0o600)) }) + "\n", { mode: 0o600 });
    const diagnosticFd=c.anchor.originalFullRegistrationTest===true&&scopedController
      ?fs.openSync(path.join(phaseRoot,"scoped-wrapper-TEST-execution.json"),fs.constants.O_WRONLY|fs.constants.O_CREAT|fs.constants.O_EXCL|fs.constants.O_NOFOLLOW,0o600):null;
    let child;
    try{child=originalSpawn(process.execPath,current884ScopedNodeArgs(c,nextRole),{cwd:c.anchor.runtimeRoot,
      env:current884ScopedEnvironment(c,nextRole),stdio:c339
        ? (scopedController ? ["ignore","pipe","pipe","ipc"] : ["inherit","inherit","inherit","ipc"])
        : (scopedController ? ["ignore","pipe","pipe"] : "inherit")});}
    catch(error){if(diagnosticFd!==null)fs.closeSync(diagnosticFd);throw error;}
    if(diagnosticFd!==null){
      const stdout=[],stderr=[];let retained=0,truncated=false,spawnError=null;
      const retain=(chunks,bytes)=>{const remaining=1024*1024-retained;if(bytes.length>remaining)truncated=true;
        if(remaining>0){const copy=Buffer.from(bytes.subarray(0,remaining));chunks.push(copy);retained+=copy.length;}};
      child.stdout.on("data",bytes=>retain(stdout,bytes));child.stderr.on("data",bytes=>retain(stderr,bytes));
      child.once("error",error=>{spawnError=typeof error.code==="string"?error.code:"SPAWN_ERROR";});
      child.once("close",(code,signal)=>{
        try{fs.writeFileSync(diagnosticFd,JSON.stringify({type:"ORIGINAL_SCOPED_WRAPPER_CHILD_EXECUTION_TEST_ONLY",
          contextDigest,sourceCommit:c.tuple.implementation.commit,parentPid:process.pid,childPid:child.pid??null,
          recordedAt:new Date().toISOString(),code,signal,spawnError,truncated,retainedBytes:retained,
          stdout:Buffer.concat(stdout).toString("utf8"),stderr:Buffer.concat(stderr).toString("utf8"),executionAuthority:false,counted:false})+"\n");
          fs.fsyncSync(diagnosticFd);const parent=fs.openSync(root,fs.constants.O_RDONLY);try{fs.fsyncSync(parent);}finally{fs.closeSync(parent);}}
        catch{process.exitCode=78;}
        finally{try{fs.closeSync(diagnosticFd);}catch{process.exitCode=78;}}
      });
    }
    if (c339Parent) scopedObserver.attachC339ScopedTestParent(fixedContext, child, nativeObservation);
    if (scopedNativeTest) scopedObserver.relayC339ScopedTestWatcher(fixedContext, child, nativeObservation);
    return child;
  };
}
if (["anchor-driver", "native-driver"].includes(role)) childProcess.spawn = (executable, args, options) => {
  if (c339Parent && Array.isArray(args) && !types.isProxy(args)
    && Object.getOwnPropertyDescriptor(args, "0")?.value === path.join(c.anchor.runtimeRoot, "tools/run-bounded-pilot.mjs"))
    return spawnScoped(executable, args, options);
  if (role === "native-driver" && args?.[0] === path.join(c.anchor.runtimeRoot, "tools/sync-record-release.mjs")) {
    const ticket = JSON.parse(privateBytes(path.join(phaseRoot, "native-release-ticket.json"), 0o600));
    if (Object.keys(ticket).sort().join() !== "contextDigest,directory,releaseId,type"
      || ticket.type !== "fixed-current884-native-release" || ticket.contextDigest !== contextDigest
      || typeof ticket.directory !== "string" || path.dirname(ticket.directory) !== path.join(c.anchor.stateRoot, "pilot-anchors/staging")
      || fs.realpathSync(ticket.directory) !== ticket.directory || typeof ticket.releaseId !== "string") fail("NATIVE_RELEASE_TICKET_REFUSED");
    const expected = [args[0], "--release", ticket.directory, "--expected-app-commit", c.tuple.application.commit, "--max-age-seconds", "600"];
    const expectedOptions = { cwd: c.anchor.runtimeRoot, env: { PATH: "/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin",
      HOME: root, ...c.anchor.watcherEnvironment, CC_REPO: c.applicationRoot, WATCHER_STATE_DIR: c.anchor.stateRoot },
      stdio: ["ignore", "pipe", "pipe"] };
    if (executable !== process.execPath || sha256Canonical(args) !== sha256Canonical(expected)
      || sha256Canonical(options) !== sha256Canonical(expectedOptions)) fail("RUNTIME_TEST_CHILD_REFUSED");
    return originalSpawn(process.execPath, current884AnchorNodeArgs(c, "native-register"),
      { cwd: c.anchor.runtimeRoot, env: current884AnchorEnvironment(c, "native-register"), stdio: expectedOptions.stdio });
  }
  const expectedArgs = ["--import", path.join(ROOT, "scripts/freshness-anchor-accounting-preload.mjs"),
    path.join(c.anchor.runtimeRoot, "run.mjs"), ...current884AnchorCaptureArgs(c)];
  const proofPath = options?.env?.CATALYST_ANCHOR_ACCOUNTING_PROOF;
  const nativeCapture = role === "native-driver";
  if (typeof proofPath !== "string" || path.dirname(proofPath) !== (nativeCapture
    ? path.join(c.anchor.stateRoot, "pilot-anchor-renewal/capture-proofs") : path.dirname(c.anchor.proofPath))
    || !/^accounting-proof-[0-9TZ.-]+-[a-f0-9]{8}\.json$/.test(path.basename(proofPath))) fail("RUNTIME_TEST_CHILD_REFUSED");
  const startupRequest = nativeCapture && c.anchor.originalStartupTest === true
    ? validateCurrent884OriginalStartupRequest({ ...c, root }, options?.env?.CC_K1_ORIGINAL_STARTUP_TEST, proofPath) : null;
  const fullRequest = nativeCapture && c.anchor.originalFullTest === true
    ? validateCurrent884OriginalFullRequest({ ...c, root }, options?.env?.CC_K1_ORIGINAL_FULL_TEST, proofPath) : null;
  const opening = second ? testContinuity().starts
    : verifyCurrent884TestLedgerContinuity({ root, fixtureAt: data.descriptor.fixtureAt }).starts;
  if (fullRequest !== null && JSON.parse(fullRequest).openingStarts !== opening)
    fail("ORIGINAL_FULL_OPENING_CHANGED");
  const expectedOptions = { cwd: c.anchor.runtimeRoot, env: { ...current884AnchorEnvironment(c, role),
    CATALYST_ANCHOR_ACCOUNTING_PROOF: proofPath, ...(startupRequest !== null ? { CC_K1_ORIGINAL_STARTUP_TEST: startupRequest } : {}),
    ...(fullRequest !== null ? { CC_K1_ORIGINAL_FULL_TEST: fullRequest } : {}) },
    stdio: ["ignore", "pipe", "pipe", ...(startupRequest !== null || fullRequest !== null ? ["ipc"] : [])] };
  if (executable !== process.execPath || sha256Canonical(args) !== sha256Canonical(expectedArgs)
    || sha256Canonical(options) !== sha256Canonical(expectedOptions)) fail("RUNTIME_TEST_CHILD_REFUSED");
  fs.writeFileSync(path.join(phaseRoot, nativeCapture ? "native-anchor-child-ticket.json" : "anchor-child-ticket.json"),
    JSON.stringify({ type: nativeCapture ? "fixed-current884-native-anchor-child" : "fixed-current884-anchor-child", contextDigest, proofPath, ...(startupRequest !== null ? { startupRequest } : {}), ...(fullRequest !== null ? { fullRequest } : {}) }) + "\n", { flag: "wx", mode: 0o600 });
  const child = originalSpawn(process.execPath, current884AnchorNodeArgs(c, nativeCapture ? "native-anchor" : "anchor"),
    { ...expectedOptions, env: current884AnchorEnvironment(c, nativeCapture ? "native-anchor" : "anchor") });
  if (startupRequest !== null && ["FOREIGN_NONCE", "DUPLICATE_FRAME", "MISSING_FRAME"].includes(c.anchor.originalStartupFault)) {
    const emit = child.emit;
    child.emit = function (event, ...args) {
      if (event !== "message") return emit.call(this, event, ...args);
      const fault = c.anchor.originalStartupFault;
      fs.writeFileSync(path.join(root, "startup-IPC-fault.json"), JSON.stringify({ fault, observedAt: new Date().toISOString(),
        source: "FIXED_TEST_PARENT_CHANNEL_ONLY", counted: false }) + "\n", { flag: "wx", mode: 0o600 });
      if (fault === "MISSING_FRAME") return true;
      if (fault === "FOREIGN_NONCE") args[0] = { ...args[0], nonce: args[0]?.nonce === "f".repeat(64) ? "e".repeat(64) : "f".repeat(64) };
      if (fault === "DUPLICATE_FRAME") emit.call(this, event, ...args);
      return emit.call(this, event, ...args);
    };
  }
  return child;
};
if (!["preflight", "scoped-gate-preflight"].includes(role)) {
  const refused = () => fail("RUNTIME_TEST_TRANSPORT_REFUSED");
  globalThis.fetch = refused;
  for (const object of [http, https]) for (const method of ["request", "get"]) object[method] = refused;
  for (const method of ["connect", "createConnection"]) net[method] = refused;
  net.Socket.prototype.connect = refused; tls.connect = refused; dgram.createSocket = refused;
  for (const object of [dns, dnsPromises]) for (const method of Object.keys(object)) {
    if ((method === "lookup" || method === "lookupService" || method.startsWith("resolve")) && typeof object[method] === "function") object[method] = refused;
  }
}
syncBuiltinESMExports();
if (gateRole) {
  const refused = () => fail("GATE_START_REFUSED");
  for (const admissionFile of [path.join(ROOT, "scripts/a6-bounded-watcher-admission.mjs"),
    ...runtimeRoots.map(runtimeRoot => path.join(runtimeRoot, "lib/a6-bounded-watcher-admission.mjs"))]) {
    const url = pathToFileURL(admissionFile).href, actual = await import(url);
    mock.module(url, { namedExports: { ...actual, createBoundedWatcherAdmission() {
      return Object.freeze({ admitBoundedWatcherStart: refused, recoverBoundedWatcherAppend: refused,
        safeAcquisitionLedgerAggregate: refused });
    } } });
  }
}
if (["source", "runtime", "expiry", "general-source", "general-runtime", "anchor", "anchor-driver", "registration-driver", "native-driver", "native-anchor", "native-register", "scoped-driver", "scoped-wrapper", "scoped-run"].includes(role)) {
  for (const admissionFile of [path.join(ROOT, "scripts/a6-bounded-watcher-admission.mjs"),
    ...runtimeRoots.map(runtimeRoot => path.join(runtimeRoot, "lib/a6-bounded-watcher-admission.mjs"))]) {
    const url = pathToFileURL(admissionFile).href, actual = await import(url);
    const operatingCeiling = second ? (role === "native-anchor" ? 892 : 894) : 913;
    const qualified = input => {
      if (!input || input.qualification !== true || input.ledgerPath !== data.descriptor.ledgerPath) fail("RUNTIME_TEST_ADMISSION_REFUSED");
      if (testContinuity().starts >= operatingCeiling) fail("RUNTIME_TEST_OPERATING_CEILING_REFUSED");
    };
    mock.module(url, { namedExports: { ...actual, createBoundedWatcherAdmission(dependencies) {
      const admission = actual.createBoundedWatcherAdmission({ ...dependencies,
        withLedgerLock(ledgerPath, critical, options) {
          return dependencies.withLedgerLock(ledgerPath, () => {
            if (testContinuity().starts >= operatingCeiling) fail("RUNTIME_TEST_OPERATING_CEILING_REFUSED");
            return critical();
          }, options);
        } });
      return { ...admission, admitBoundedWatcherStart(input) { qualified(input); return admission.admitBoundedWatcherStart(input); },
        recoverBoundedWatcherAppend(input) { qualified(input); return admission.recoverBoundedWatcherAppend(input); },
        safeAcquisitionLedgerAggregate(ledgerPath, options) {
          if (ledgerPath !== data.descriptor.ledgerPath) fail("RUNTIME_TEST_ADMISSION_REFUSED");
          return admission.safeAcquisitionLedgerAggregate(ledgerPath, options);
        } };
    } } });
  }
}
// Reject accessors/proxies before reading values; originals receive only this own-data snapshot.
function ownData(value) {
  if (!value || types.isProxy(value) || Object.getPrototypeOf(value) !== Object.prototype) {
    fail("RUNTIME_TEST_GENERAL_OPTIONS_REFUSED");
  }
  const descriptors = Object.getOwnPropertyDescriptors(value), result = {};
  for (const key of Reflect.ownKeys(descriptors)) {
    const property = descriptors[key];
    if (typeof key !== "string" || !Object.hasOwn(property, "value") || !property.enumerable) {
      fail("RUNTIME_TEST_GENERAL_OPTIONS_REFUSED");
    }
    Object.defineProperty(result, key, { value: property.value, enumerable: true });
  }
  return Object.freeze(result);
}
function authenticatedHttpsTarget(target) {
  if (types.isProxy(target)) fail("RUNTIME_TEST_GENERAL_OPTIONS_REFUSED");
  let value = target, host;
  if (typeof target === "string" || (target && Object.getPrototypeOf(target) === URL.prototype)) {
    if (typeof target !== "string" && Reflect.ownKeys(target).length) fail("RUNTIME_TEST_GENERAL_OPTIONS_REFUSED");
    let parsed;
    try { parsed = new URL(typeof target === "string" ? target : URL.prototype.toString.call(target)); }
    catch { fail("RUNTIME_TEST_GENERAL_HOST_REFUSED"); }
    if (parsed.protocol !== "https:" || parsed.username || parsed.password || (parsed.port && parsed.port !== "443")) {
      fail("RUNTIME_TEST_GENERAL_HOST_REFUSED");
    }
    host = parsed.hostname; value = parsed.href;
  } else {
    value = ownData(target); host = value.hostname;
    const allowed = ["protocol", "hostname", "port", "path", "method", "servername", "headers", "lookup", "timeout"];
    if (Object.keys(value).some(name => !allowed.includes(name))) fail("RUNTIME_TEST_GENERAL_OPTIONS_REFUSED");
    if ((value.protocol !== undefined && value.protocol !== "https:")
      || (value.port !== undefined && value.port !== 443 && value.port !== "443")
      || (value.servername !== undefined && value.servername !== host)
      || (value.method !== undefined && value.method !== "GET")
      || (value.path !== undefined && (typeof value.path !== "string" || !value.path.startsWith("/")))) {
      fail("RUNTIME_TEST_GENERAL_HOST_REFUSED");
    }
    if (value.headers !== undefined) value = Object.freeze({ ...value, headers: ownData(value.headers) });
  }
  if (!["www.onepay.com", "www.paypal.com"].includes(host)) fail("RUNTIME_TEST_GENERAL_HOST_REFUSED");
  return value;
}
// Only fixed general probes can enter these APIs; the real anchor CLI is still closed.
// Install before transitive imports cache the source ledger. Production bodies/locks remain unchanged.
for (const ledgerFile of [path.join(ROOT, "scripts/acquisition-grant-ledger.mjs"),
  ...runtimeRoots.map(runtimeRoot => path.join(runtimeRoot, "lib/acquisition-grant-ledger.mjs"))]) {
  const url = pathToFileURL(ledgerFile).href, actual = await import(url);
  if (gateRole) {
    const refused = () => fail("GATE_START_REFUSED");
    mock.module(url, { namedExports: { ...actual, readAcquisitionLedger: refused, acquisitionState: refused,
      admitBoundedWatcherStart: refused, recoverBoundedWatcherAppend: refused, safeAcquisitionLedgerAggregate: refused,
      installAcquisitionAccounting: refused, createAccountedRequestScheduler: refused, reconcileAccountedCaptures: refused } });
    continue;
  }
  const ledger = supplied => {
    if (supplied !== data.descriptor.ledgerPath) fail("RUNTIME_TEST_GENERAL_LEDGER_REFUSED");
    return testContinuity();
  };
  const input = (value, kind) => {
    if (!["general-source", "general-runtime", "anchor", "registration-driver", "native-anchor"].includes(role) || !value) fail("RUNTIME_TEST_GENERAL_ADMISSION_REFUSED");
    value = ownData(value);
    if (["anchor", "native-anchor"].includes(role) || role === "registration-driver") {
      if (role === "registration-driver") {
        if (kind !== "scheduler" || ledgerFile !== path.join(ROOT, "scripts/acquisition-grant-ledger.mjs")
          || Object.hasOwn(value, "qualification")) fail("RUNTIME_TEST_GENERAL_ADMISSION_REFUSED");
      } else if (kind !== "installation" || ledgerFile !== path.join(c.anchor.runtimeRoot, "lib/acquisition-grant-ledger.mjs")
        || Object.hasOwn(value, "qualification")) fail("RUNTIME_TEST_GENERAL_ADMISSION_REFUSED");
      // This omission is admitted only by the authenticated exact run.mjs role; no caller flag selects it.
      value = Object.freeze({ ...value, qualification: true });
    } else if (value.qualification !== true) fail("RUNTIME_TEST_GENERAL_ADMISSION_REFUSED");
    const ownedFull = role === "native-anchor" && c.anchor?.originalFullTest === true && kind === "installation";
    if (ownedFull && value.requireOwnedFullAttempt !== true) fail("ORIGINAL_FULL_ACCOUNTING_REQUIRED");
    const fields = kind === "installation" ? ["campaign", "ledgerPath", "qualification", ...(ownedFull ? ["requireOwnedFullAttempt"] : [])]
      : ["attemptId", "campaign", "ledgerPath", "maximumStarts", "qualification"];
    if (Object.keys(value).sort().join("\n") !== fields.sort().join("\n")) fail("RUNTIME_TEST_GENERAL_OPTIONS_REFUSED");
    const continuity = ledger(value.ledgerPath);
    if (continuity.starts >= 913) fail("RUNTIME_TEST_OPERATING_CEILING_REFUSED");
    if (kind === "installation" && (!["general-runtime", "anchor", "native-anchor"].includes(role) || value.campaign !== "pilot-record-anchor-capture")) {
      fail("RUNTIME_TEST_GENERAL_CAMPAIGN_REFUSED");
    }
    if (kind === "scheduler" && (!["general-source", "registration-driver"].includes(role) || typeof value.attemptId !== "string"
      || !/^[a-f0-9]{32}$/.test(value.attemptId)
      || value.campaign !== "pilot-real-page-registration-" + value.attemptId
      || !Number.isSafeInteger(value.maximumStarts) || value.maximumStarts < 1 || value.maximumStarts > 6
      || continuity.starts + value.maximumStarts > 913)) fail("RUNTIME_TEST_GENERAL_CAMPAIGN_REFUSED");
    const { qualification: _qualification, ...original } = value;
    return original;
  };
  mock.module(url, { namedExports: { ...actual,
    readAcquisitionLedger(supplied) { ledger(supplied); return actual.readAcquisitionLedger(supplied); },
    acquisitionState(supplied) { ledger(supplied); return actual.acquisitionState(supplied); },
    reconcileAccountedCaptures(value) {
      value = ownData(value);
      if (role === "registration-driver" && !Object.hasOwn(value, "qualification")) value = Object.freeze({ ...value, qualification: true });
      if (value.qualification !== true) fail("RUNTIME_TEST_GENERAL_ADMISSION_REFUSED");
      if (Object.keys(value).sort().join("\n") !== "attempts\nledgerPath\nqualification"
        || !Array.isArray(value.attempts) || types.isProxy(value.attempts)) fail("RUNTIME_TEST_GENERAL_OPTIONS_REFUSED");
      ledger(value.ledgerPath);
      return actual.reconcileAccountedCaptures({ ledgerPath: value.ledgerPath, attempts: value.attempts });
    },
    installAcquisitionAccounting(value) {
      const installed = actual.installAcquisitionAccounting(input(value, "installation"));
      for (const method of ["request", "get"]) {
        const counted = https[method];
        https[method] = (target, ...args) => {
          if (args.length > 1 || (args.length === 1 && typeof args[0] !== "function")) {
            fail("RUNTIME_TEST_GENERAL_OPTIONS_REFUSED");
          }
          try { return counted(authenticatedHttpsTarget(target), ...args); }
          catch (error) {
            if (["anchor", "native-anchor"].includes(role)) {
              const code = typeof error?.code === "string" && /^[A-Z][A-Z0-9_]{1,100}$/.test(error.code)
                ? error.code : "UNCLASSIFIED_TRANSPORT_REFUSAL";
              process.stderr.write("CURRENT884_ANCHOR_TRANSPORT_REFUSED " + code + "\n");
            }
            throw error;
          }
        };
        http[method] = () => fail("RUNTIME_TEST_GENERAL_TRANSPORT_REFUSED");
      }
      globalThis.fetch = () => fail("RUNTIME_TEST_GENERAL_TRANSPORT_REFUSED");
      syncBuiltinESMExports();
      return { ...installed, recordReportedBrowserSeconds() { fail("RUNTIME_TEST_GENERAL_TRANSPORT_REFUSED"); } };
    },
    createAccountedRequestScheduler(value) {
      const scheduler = actual.createAccountedRequestScheduler(input(value, "scheduler"));
      const guarded = (host, callback) => {
        if (!["www.onepay.com", "www.paypal.com"].includes(host)) fail("RUNTIME_TEST_GENERAL_HOST_REFUSED");
        return scheduler(host, callback);
      };
      return Object.assign(guarded, scheduler);
    },
  } });
}
// Importing the transform helper reaches the historical builder's source ledger module: wrappers must precede it.
const { EXECUTABLE_INPUTS, executableInputSourceBytes } = await import("../disposable-governed-tuple.mjs");
const runtimeOverlay = {};
for (const [runtime, source] of Object.entries(EXECUTABLE_INPUTS)) {
  const original = executableInputSourceBytes(runtime, fs.readFileSync(path.join(ROOT, source)));
  if (hash(fs.readFileSync(path.join(c.candidateRoot, runtime))) !== hash(original)) fail("RUNTIME_TEST_RUNTIME_SOURCE_REFUSED");
  if (Object.hasOwn(data.modules, source)) {
    const test = executableInputSourceBytes(runtime, Buffer.from(data.modules[source]));
    runtimeOverlay[runtime] = { source, originalSha256: hash(original), executingTestSha256: hash(test) };
    for (const runtimeRoot of runtimeRoots) modules.set(pathToFileURL(path.join(runtimeRoot, runtime)).href, { original, test });
  }
}
if (sha256Canonical(runtimeOverlay) !== sha256Canonical(c.runtimeOverlay)) fail("RUNTIME_TEST_OVERLAY_REFUSED");
let nativeGuardLedgerIdentity = null;
if (gateRole) {
  const gate = await import("./current341-scoped-gate-fixture.mjs");
  await gate.authenticateCurrent341ScopedGate(c);
}
if (anchorRole || scopedRole) {
  reconstructing = true;
  try {
    const { reconstructCurrent884AnchorNative } = await import("./current884-anchor-fixture.mjs");
    await reconstructCurrent884AnchorNative(c);
    const { buildCurrent341TestDerivative, authenticateCurrent341TestDerivative } = await import("./current341-test-derivative.mjs");
    const rebuilt = await buildCurrent341TestDerivative({ applicationRoot: c.applicationRoot, implementationRoot: ROOT,
      candidateRoot: c.candidateRoot, exactTuple: c.tuple, root, at: c.data.descriptor.fixtureAt,
      basisManifestFile: c.anchor.basisManifestFile, basisTupleFile: c.anchor.basisTupleFile,
      ...(c.data.descriptor.retainedK2Calendar ? { retainedK2Calendar: c.data.descriptor.retainedK2Calendar } : {}) }, originalFullContext);
    if (!rebuilt.bytes.equals(privateBytes(c.anchor.manifestFile, 0o600))) fail("RUNTIME_TEST_COMPLETE_MANIFEST_REFUSED");
    if (role === "native-driver") {
      const capability = await authenticateCurrent341TestDerivative(rebuilt.bytes, { applicationRoot: c.applicationRoot, implementationRoot: ROOT,
        candidateRoot: c.candidateRoot, exactTuple: c.tuple, root, at: c.data.descriptor.fixtureAt,
        basisManifestFile: c.anchor.basisManifestFile, basisTupleFile: c.anchor.basisTupleFile,
      ...(c.data.descriptor.retainedK2Calendar ? { retainedK2Calendar: c.data.descriptor.retainedK2Calendar } : {}) }, originalFullContext);
      const custody = await import("../native-reviewed-candidate-custody.test-adapter.mjs");
      const configuredCustody = custody.configureCurrent341TestCandidateCustody(capability);
      const recordFile = path.join(configuredCustody.directory, "native-reviewed-candidate.json");
      const baselineFile = path.join(root, "c339-retained-first-custody.json");
      const attribution = { type: "C339_RETAINED_FIRST_CUSTODY_TEST_ONLY", contextDigest, tupleDigest: c.tuple.digest,
        sourceCommit: c.tuple.implementation.commit, recordFile, counted: false };
      const checkCustody = () => {
        const expected = JSON.parse(privateBytes(baselineFile, 0o600));
        const actual = { ...attribution, ...custodyRecordIdentity(recordFile) };
        if (sha256Canonical(expected) !== sha256Canonical(actual)) fail("RETAINED_TEST_CUSTODY_RECORD_CHANGED");
      };
      function resolveCustody() {
        if (second) checkCustody();
        const result = custody.resolveReviewedCandidateCustody();
        if (second) checkCustody();
        return result;
      }
      if (second) {
        if (!retainedCustody || configuredCustody.directory !== path.join(root, "current341-native-reviewed-custody"))
          fail("RETAINED_TEST_CUSTODY_ROLE_REFUSED");
        resolveCustody();
      } else {
        await custody.provisionTestReviewedCandidateCustody(c.candidateRoot);
        if (retainedCustody) {
          const baseline = { ...attribution, ...custodyRecordIdentity(recordFile) };
          const fd = fs.openSync(baselineFile, fs.constants.O_WRONLY | fs.constants.O_CREAT | fs.constants.O_EXCL | fs.constants.O_NOFOLLOW, 0o600);
          try { fs.writeFileSync(fd, JSON.stringify(baseline) + "\n"); fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
          const parent = fs.openSync(root, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW);
          try { fs.fsyncSync(parent); } finally { fs.closeSync(parent); }
          checkCustody();
        }
      }
      // The original renewal guard must compare against the actual protected identity, not the TEST accounting alias.
      const extensionName = "scripts/acquisition-approved-extension.mjs", extensionURL = pathToFileURL(path.join(ROOT, extensionName)).href;
      const testExtension = await import(extensionURL);
      const originalExtension = await import("data:text/javascript;base64," + sources[extensionName].toString("base64"));
      if (originalExtension.APPROVED_ACQUISITION_LEDGER === data.descriptor.ledgerPath) fail("NATIVE_CANONICAL_LEDGER_IDENTITY_REFUSED");
      mock.module(extensionURL, { namedExports: { ...testExtension,
        APPROVED_ACQUISITION_LEDGER: originalExtension.APPROVED_ACQUISITION_LEDGER } });
      nativeGuardLedgerIdentity = { sourceSha256: hash(sources[extensionName]),
        canonicalPathSha256: hash(Buffer.from(originalExtension.APPROVED_ACQUISITION_LEDGER)),
        domain: "ORIGINAL_CANONICAL_IDENTITY_ONLY_NO_GRANT_OR_LEDGER_READ" };
      mock.module(pathToFileURL(path.join(ROOT, "scripts/native-reviewed-candidate-custody.mjs")).href, {
        namedExports: { resolveReviewedCandidateCustody() {
          reconstructing = true;
          try { return resolveCustody(); } finally { reconstructing = false; }
        } } });
    }
    if (role === "native-register") {
      const ticket = JSON.parse(privateBytes(path.join(phaseRoot, "native-release-ticket.json"), 0o600));
      if (ticket.contextDigest !== contextDigest || path.dirname(ticket.directory) !== path.join(c.anchor.stateRoot, "pilot-anchors/staging")
        || fs.realpathSync(ticket.directory) !== ticket.directory) fail("NATIVE_RELEASE_TICKET_REFUSED");
      const control = await import(pathToFileURL(path.join(c.anchor.nativeTestVerifier.root, "lib/control-plane.mjs")).href);
      const record = await import(pathToFileURL(path.join(c.anchor.nativeTestVerifier.root, "lib/record-control.mjs")).href);
      const { trustPolicies } = await import("../freshness-pilot-environment.mjs");
      const { verifiedRuntimeLedgerOptions } = await import(pathToFileURL(path.join(c.anchor.runtimeRoot, "lib/runtime-ledger.mjs")).href);
      const verifiedOptions = verifiedRuntimeLedgerOptions({ runtimePackageRoot: c.anchor.runtimeRoot,
        ledgerOptions: trustPolicies(c.anchor.watcherEnvironment) });
      if (verifiedOptions.runtimePackageIntegrity.rootHash !== c.anchor.runtimeRootHash) fail("NATIVE_WATCHER_ROOT_BINDING_REFUSED");
      const ledger = new control.CatalogLedger(path.join(c.anchor.stateRoot, "catalog-control.sqlite"), verifiedOptions.ledgerOptions);
      try {
        const release = record.readCatalogRecordRelease({ ledger, directory: ticket.directory,
          expectedAppCommit: c.tuple.application.commit, now: new Date() });
        if (release.manifest.releaseId !== ticket.releaseId) fail("NATIVE_RELEASE_TICKET_REFUSED");
      } catch (error) {
        process.stderr.write("CURRENT884_NATIVE_PREREGISTRATION_READER_REFUSED\\n");
        throw error;
      } finally { ledger.close(); }
    }
  } finally { reconstructing = false; }
}

if (second) globalThis[Symbol.for("CatalystCash.current884.runtimeTest")] = fixedContext = Object.freeze({
  contextDigest, ...c, role, before, descriptor: data.descriptor, runtimeOverlay, nativeGuardLedgerIdentity, scopedReportPredicateOverlay,
});

if (scopedRole && ["scoped-wrapper", "scoped-run"].includes(role)) {
  const ticket = JSON.parse(privateBytes(path.join(phaseRoot, "scoped-child-ticket.json"), 0o600));
  const ticketKeys = ["admissionSha256","authoritySha256","contextDigest","contextPath","contextSha256","driverPid",
    ...(c.anchor.originalFullRegistrationTest === true ? ["canonicalHandoffSha256"] : []),
    ...(scopedNativeTest ? ["nativeObservation"] : [])];
  if (Object.keys(ticket).sort().join() !== ticketKeys.sort().join()
    || ticket.contextDigest !== contextDigest || !Number.isSafeInteger(ticket.driverPid)
    || path.basename(ticket.contextPath || "") !== "context.json"
    || path.dirname(path.dirname(ticket.contextPath)) !== c.anchor.stateRoot
    || !/^\.scoped-context-[A-Za-z0-9]+$/.test(path.basename(path.dirname(ticket.contextPath)))
    || hash(privateBytes(ticket.contextPath, 0o600)) !== ticket.contextSha256
    || hash(privateBytes(path.join(phaseRoot, "scoped-execution.json"), 0o600)) !== ticket.authoritySha256
    || hash(privateBytes(path.join(phaseRoot, "scoped-admission.json"), 0o600)) !== ticket.admissionSha256) fail("SCOPED_TICKET_REFUSED");
  const owner = c.anchor.scopedOwner, admission = JSON.parse(privateBytes(path.join(phaseRoot, "scoped-admission.json"), 0o600)),
    execution = JSON.parse(privateBytes(path.join(phaseRoot, "scoped-execution.json"), 0o600)),
    policy = JSON.parse(privateBytes(path.join(phaseRoot, "scoped-policy.json"), 0o600)),
    claimContext = JSON.parse(privateBytes(ticket.contextPath, 0o600));
  const { authenticateScopedAuthorityPair } = await import("./scoped-authority-pair.mjs");
  await authenticateScopedAuthorityPair({ admission, execution, policy, ...owner, harnessRoot: root, now: new Date() });
  fs.appendFileSync(path.join(phaseRoot, "scoped-child-association-progress.jsonl"),
    JSON.stringify({ role, phase: "BOOTSTRAP_IMPORT_BEGIN", observedAt: new Date().toISOString() }) + "\n", { mode: 0o600 });
  const { reconstructCurrent341ScopedChildReadAssociation } = await import("./scoped-qualification-bootstrap.mjs");
  await reconstructCurrent341ScopedChildReadAssociation();
  const { scopedOccurrenceStatus } = await import("../freshness-scoped-occurrence.mjs");
  const row = scopedOccurrenceStatus(path.join(root, "maintenance")).rows.find(value => value.id === claimContext.occurrence);
  if (row?.status !== "CLAIMED" || row.claimPid !== ticket.driverPid || row.claimToken !== claimContext.claimToken
    || row.owner !== claimContext.owner || row.epoch !== claimContext.ownerEpoch
    || claimContext.authorityHash !== ticket.authoritySha256 || row.selectionHash !== c.anchor.selectionHash
    || execution.stateRoot !== c.anchor.stateRoot || execution.selectionHash !== c.anchor.selectionHash
    || sha256Canonical(execution.offlineTransport) !== sha256Canonical(owner.offlineTransport))
    fail("SCOPED_DURABLE_CHILD_CLAIM_REQUIRED");
  const { verifyA6RuntimeRevocationFloor } = await import(pathToFileURL(path.join(c.anchor.runtimeRoot, "lib/a6-authority-revocation-floor.mjs")).href);
  verifyA6RuntimeRevocationFloor({ root: path.join(execution.stateRoot, "a6-authority-revocations"), authority: execution });
  const pointer = JSON.parse(privateBytes(path.join(root, "protected-selector/current.json"), 0o600));
  if (pointer.authorityFile !== path.join(phaseRoot, "scoped-execution.json") || pointer.authorityHash !== ticket.authoritySha256
    || pointer.selectionHash !== c.anchor.selectionHash || pointer.stageDirectory !== c.anchor.stageDirectory)
    fail("SCOPED_CHILD_POINTER_REFUSED");
}

if(scopedRole&&role!=="scoped-status"&&c.anchor?.originalFullRegistrationTest===true){
  const handoffName = c339 ? "c339-k2-TEST-scoped-handoff.json" : "original-full-TEST-scoped-handoff.json";
  const bytes=privateBytes(path.join(phaseRoot,handoffName),0o600),handoff=JSON.parse(bytes);
  const boundary=readCurrent884OriginalFullScopedBoundary({contextDigest,...c});
  const claim=privateBytes(path.join(c.anchor.stateRoot,"pilot-anchor-renewal/cycle-days",boundary.civilDate+".claim.json"),0o600);
  if(handoff.type!==(c339?"C339_K2_SCOPED_HANDOFF_CONSUMED_TEST_ONLY":"ORIGINAL_SCOPED_HANDOFF_CONSUMED_TEST_ONLY")||handoff.contextDigest!==contextDigest
    ||handoff.sourceCommit!==c.tuple.implementation.commit||handoff.runtimeRootHash!==c.anchor.runtimeRootHash
    ||handoff.selectionHash!==c.anchor.selectionHash||handoff.manifestDigest!==c.anchor.manifestDigest
    ||handoff.scopedOwnerSha256!==hash(Buffer.from(JSON.stringify(c.anchor.scopedOwner)))
    ||handoff.canonicalClaimSha256!==hash(claim)||sha256Canonical(handoff.fullBoundary)!==sha256Canonical(boundary)
    ||handoff.releaseDirectory!==JSON.parse(privateBytes(c.anchor.descriptorFile,0o600)).anchors.currentDirectory
    ||handoff.canonicalOwnerClosed!==true||handoff.executionAuthority!==false||handoff.counted!==false
    ||!Number.isSafeInteger(handoff.parentPid)||role==="scoped-driver"&&handoff.parentPid!==process.ppid
    ||typeof handoff.nonce!=="string"||!/^[a-f0-9]{64}$/.test(handoff.nonce)||!Array.isArray(handoff.ackHashes)||handoff.ackHashes.length!==2
    ||handoff.ackHashes.some(value=>typeof value!=="string"||!/^[a-f0-9]{64}$/.test(value)))
    fail("CONNECTED_SCOPED_HANDOFF_REQUIRED");
  const manifest=JSON.parse(fs.readFileSync(path.join(handoff.releaseDirectory,"manifest.json")));
  const {bundleCanonicalHash,...manifestBody}=manifest;
  if(bundleCanonicalHash!==handoff.releaseBundleHash||sha256Canonical(manifestBody)!==bundleCanonicalHash)fail("CONNECTED_SCOPED_HANDOFF_RELEASE_CHANGED");
  const bridge=JSON.parse(fs.readFileSync(path.join(handoff.releaseDirectory,"receipt-bridge.json")));
  const ackArtifact=bridge.artifacts.find(artifact=>artifact.name==="judge-acknowledgements.json");
  const acknowledgements=JSON.parse(Buffer.from(ackArtifact.bytesBase64,"base64").toString("utf8"));
  if(acknowledgements.length!==2||sha256Canonical(acknowledgements.map(ack=>hash(Buffer.from(JSON.stringify(ack,null,2)+"\n"))).sort())!==sha256Canonical(handoff.ackHashes))
    fail("CONNECTED_SCOPED_HANDOFF_ACK_CHANGED");
  if(role!=="scoped-driver"){
    const childTicket=JSON.parse(privateBytes(path.join(phaseRoot,"scoped-child-ticket.json"),0o600));
    if(childTicket.canonicalHandoffSha256!==hash(bytes))fail("CONNECTED_SCOPED_HANDOFF_REQUIRED");
    if (c339 && (childTicket.nativeObservation?.nonce !== handoff.nonce
      || childTicket.nativeObservation.canonicalClaimSha256 !== handoff.canonicalClaimSha256
      || sha256Canonical(childTicket.nativeObservation.scopedOccurrence) !== sha256Canonical(JSON.parse(privateBytes(childTicket.contextPath, 0o600)))
      || role === "scoped-wrapper" && (childTicket.driverPid !== process.ppid || !process.connected)
      || role === "scoped-run" && !process.connected)) fail("CONNECTED_SCOPED_HANDOFF_REQUIRED");
  }
}

if (!fixedContext) globalThis[Symbol.for("CatalystCash.current884.runtimeTest")] = fixedContext = Object.freeze({
  contextDigest, ...c, role, before, descriptor: data.descriptor, runtimeOverlay, nativeGuardLedgerIdentity, scopedReportPredicateOverlay,
});

if (c339Parent || scopedNativeTest) scopedObserver = await import("./c339-k2-scoped-test-observer.mjs");
if (scopedNativeTest && role === "scoped-run") {
  for (const [url, source] of scopedObserver.c339ScopedNativeOverlays(fixedContext, role)) {
    if (modules.has(url)) fail("SCOPED_TEST_OBSERVER_OVERLAY_COLLISION");
    modules.set(url, source);
  }
  const ticket = JSON.parse(privateBytes(path.join(phaseRoot, "scoped-child-ticket.json"), 0o600));
  await scopedObserver.installC339NativeScopedObserver(fixedContext, ticket.nativeObservation);
}

if (role === "native-register" && c.anchor?.originalFullRegistrationTest === true) {
  const { installCurrent884OriginalRegistrationObserver } = await import("./current884-registration-clock-observer.mjs");
  await installCurrent884OriginalRegistrationObserver(globalThis[Symbol.for("CatalystCash.current884.runtimeTest")]);
}

if(role==="native-driver"&&c.anchor?.originalFullRegistrationTest===true){
  const ownership=await import("../freshness-pilot-day-state.mjs");
  consumeOriginalScopedDispatch=ownership.consumeArmedPilotTestObservedScopedDispatch;
}
