// Fixed offline source/runtime probes only. No operational or production launch authority.
import fs from "node:fs";
import { c339RetainedPhaseRoot, c339ScopedExecutionPath, makeC339RetainedTestCalendar } from "./c339-k2-retained-test-recovery.mjs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import { types } from "node:util";
import { fileURLToPath, pathToFileURL } from "node:url";
import { spawnSync } from "node:child_process";
import { createExactTuple, verifyExactTuple } from "../freshness-exact-tuple.mjs";
import { buildCurrent884TestData, CURRENT884_TEST_DATA_PINS } from "./current884-test-data.mjs";
import { verifyCurrent884TestLedgerContinuity } from "./current884-test-ledger-continuity.mjs";
import { current884AccountingSandboxProfile } from "./current884-accounting-context.mjs";
import { sha256Canonical } from "../catalog-maintenance-adapter-contracts.mjs";
import { scanGeneratedContent } from "../scan-generated-content.mjs";

export const RUNTIME_TEST_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
export const RUNTIME_TEST_ENTRY = "scripts/current884-runtime-child.node-test.mjs";
export const RUNTIME_TEST_PRELOAD = "scripts/test-helpers/current884-runtime-preload.mjs";
export const RUNTIME_TEST_APPLICATION = "0b15faef8fe9005d46d1fe034dc7ddc481ba1d17";
const hash = bytes => crypto.createHash("sha256").update(bytes).digest("hex");
const fail = code => { throw new Error("current884 runtime boundary: " + code); };
const required = [RUNTIME_TEST_ENTRY, RUNTIME_TEST_PRELOAD, "scripts/test-helpers/current884-runtime-context.mjs",
  "scripts/test-helpers/current884-test-data.mjs", "scripts/test-helpers/current884-test-ledger-continuity.mjs"];
export function current884RuntimeEnvironment(root) {
  return { PATH: "/usr/bin:/bin:/usr/sbin:/sbin", HOME: root, TMPDIR: path.dirname(root),
    LANG: "C", LC_ALL: "C", __CF_USER_TEXT_ENCODING: "0x" + process.getuid().toString(16).toUpperCase() + ":0x0:0x0",
    CC_CURRENT884_RUNTIME_CONTEXT: path.join(root, "runtime-context.json") };
}
export function current884RuntimeNodeArgs(role) {
  if (!["preflight", "source", "runtime", "expiry", "general-source", "general-runtime"].includes(role)) fail("ROLE_REFUSED");
  return ["--experimental-test-module-mocks", "--import", path.join(RUNTIME_TEST_ROOT, RUNTIME_TEST_PRELOAD),
    path.join(RUNTIME_TEST_ROOT, RUNTIME_TEST_ENTRY), role];
}
export async function prepareCurrent884RuntimeContext(options) {
  const retained = options?.retainedK2Test === true;
  const keys = ["applicationRoot", "candidateRoot", "implementationCommit", ...(retained ? ["retainedK2Test"] : []), "root"];
  if (!options || Object.keys(options).sort().join("\n") !== keys.join("\n")) fail("EXACT_OPTIONS_REQUIRED");
  const { root, applicationRoot, candidateRoot, implementationCommit } = options;
  const tuple = createExactTuple({ applicationRoot, implementationRoot: RUNTIME_TEST_ROOT,
    applicationCommit: RUNTIME_TEST_APPLICATION, implementationCommit });
  for (const name of required) if (!tuple.implementation.files[name]) fail("REQUIRED_SOURCE_OMITTED");
  const owner = fs.lstatSync(root);
  if (!owner.isDirectory() || owner.isSymbolicLink() || owner.uid !== process.getuid() || (owner.mode & 0o777) !== 0o700
    || !root.startsWith(fs.realpathSync(os.tmpdir()) + path.sep)
    || fs.realpathSync(root) !== root || !path.basename(root).startsWith("bounded-offline-current884-")
    || !candidateRoot.startsWith(root + path.sep) || fs.realpathSync(candidateRoot) !== candidateRoot) fail("PRIVATE_ROOT_REQUIRED");
  const { verifyReviewedCandidate, EXECUTABLE_INPUTS, executableInputSourceBytes } = await import("../disposable-governed-tuple.mjs");
  const reviewed = await verifyReviewedCandidate({ candidateRoot, implementationRoot: RUNTIME_TEST_ROOT,
    applicationRoot, exactTuple: tuple });
  const seed = fs.readFileSync(path.join(RUNTIME_TEST_ROOT, "scripts/test-fixtures/approved-ledger-prefix-884.jsonl"));
  // Never overwrite either file, including after another child has appended.
  fs.writeFileSync(path.join(root, "full884-seed.jsonl"), seed, { flag: "wx", mode: 0o400 });
  fs.writeFileSync(path.join(root, "shared-acquisition-ledger.jsonl"), seed, { flag: "wx", mode: 0o600 });
  const sources = Object.fromEntries(Object.keys(CURRENT884_TEST_DATA_PINS)
    .map(name => [name, fs.readFileSync(path.join(RUNTIME_TEST_ROOT, name))]));
  const at = new Date(Date.now() - 1000).toISOString();
  const data = buildCurrent884TestData({ sources, ledgerBytes: seed, root, at,
    ...(retained ? { retainedK2Calendar: makeC339RetainedTestCalendar(at) } : {}) });
  const runtimeOverlay = Object.fromEntries(Object.entries(EXECUTABLE_INPUTS)
    .filter(([, source]) => Object.hasOwn(data.modules, source)).map(([runtime, source]) => [runtime, {
      source, originalSha256: hash(executableInputSourceBytes(runtime, sources[source])),
      executingTestSha256: hash(executableInputSourceBytes(runtime, Buffer.from(data.modules[source]))) }]));
  const body = { schemaVersion: 1, type: "current884-runtime-child-test-context", mode: "OFFLINE_QUALIFICATION",
    operationalAuthorization: false, authorizedStarts: 0, counted: false, root,
    applicationRoot, implementationRoot: RUNTIME_TEST_ROOT, tuple, candidateRoot,
    productionRuntimeRootHash: reviewed.rootHash, runtimeOverlay,
    entry: RUNTIME_TEST_ENTRY, preload: RUNTIME_TEST_PRELOAD, data,
    boundaryProfileSha256: hash(Buffer.from(current884AccountingSandboxProfile(root))) };
  const context = { ...body, contextDigest: sha256Canonical(body) }, contextPath = path.join(root, "runtime-context.json");
  const text = JSON.stringify(context, null, 2) + "\n"; scanGeneratedContent("runtime-context.json", text);
  fs.writeFileSync(contextPath, text, { flag: "wx", mode: 0o600 });
  verifyExactTuple({ tuple, applicationRoot, implementationRoot: RUNTIME_TEST_ROOT, runtimeRoot: candidateRoot });
  return { context, contextPath };
}
export function launchCurrent884RuntimeRole(prepared, role) {
  const { context } = prepared;
  return spawnSync("/usr/bin/sandbox-exec", ["-p", current884AccountingSandboxProfile(context.root),
    process.execPath, ...current884RuntimeNodeArgs(role)], { cwd: RUNTIME_TEST_ROOT,
    env: current884RuntimeEnvironment(context.root), encoding: "utf8", timeout: 30000, maxBuffer: 4 * 1024 * 1024 });
}
export function runCurrent884RuntimeProbes(prepared) {
  if (process.platform !== "darwin" || !fs.existsSync("/usr/bin/sandbox-exec")) fail("SANDBOX_UNAVAILABLE");
  const canary = prepared.context.root + "-forbidden.txt";
  fs.writeFileSync(canary, "TEST_BOUNDARY_CANARY", { flag: "wx", mode: 0o600 });
  try {
    const preflight = launchCurrent884RuntimeRole(prepared, "preflight");
    if (preflight.status !== 0 || fs.readFileSync(canary, "utf8") !== "TEST_BOUNDARY_CANARY") fail("PREFLIGHT_FAILED:" + preflight.stderr);
    const result = launchCurrent884RuntimeRole(prepared, "source");
    verifyExactTuple({ tuple: prepared.context.tuple, applicationRoot: prepared.context.applicationRoot,
      implementationRoot: RUNTIME_TEST_ROOT, runtimeRoot: prepared.context.candidateRoot });
    const continuity = verifyCurrent884TestLedgerContinuity({ root: prepared.context.root,
      fixtureAt: prepared.context.data.descriptor.fixtureAt });
    return { ...result, preflight, continuity, contextDigest: prepared.context.contextDigest,
      productionRuntimeRootHash: prepared.context.productionRuntimeRootHash,
      runtimeOverlay: prepared.context.runtimeOverlay, operationalAuthorization: false, authorizedStarts: 0, counted: false };
  } finally { fs.rmSync(canary); }
}

// macOS /dev/null is a root-owned 3,2 character device; never a pathname-only waiver.
export function authenticateCurrent884AnchorNullSink() {
  if (process.platform !== "darwin" || fs.realpathSync("/dev/null") !== "/dev/null") fail("ANCHOR_NULL_DEVICE_REFUSED");
  const before = fs.lstatSync("/dev/null");
  if (!before.isCharacterDevice() || before.isSymbolicLink() || before.uid !== 0 || before.rdev !== 50331650 || before.nlink !== 1) fail("ANCHOR_NULL_DEVICE_REFUSED");
  const fd = fs.openSync("/dev/null", fs.constants.O_RDWR | fs.constants.O_NOFOLLOW);
  try {
    const opened = fs.fstatSync(fd);
    if (!opened.isCharacterDevice() || opened.uid !== 0 || opened.rdev !== before.rdev || opened.dev !== before.dev
      || opened.ino !== before.ino || opened.nlink !== 1 || fs.writeSync(fd, Buffer.from("TEST_NULL_SINK")) !== 14
      || fs.readSync(fd, Buffer.alloc(1), 0, 1, null) !== 0) fail("ANCHOR_NULL_DEVICE_REFUSED");
    return { dev: opened.dev, ino: opened.ino, rdev: opened.rdev, uid: opened.uid, kind: "CHARACTER_DEVICE" };
  } finally { fs.closeSync(fd); }
}
export function current884AnchorSandboxProfile(context, role) {
  if (!["registration-driver", "anchor-driver", "anchor", "native-driver", "native-anchor", "native-register"].includes(role) || context.anchor?.type !== "current884-fixed-anchor-fixture"
    || context.operationalAuthorization !== false || context.authorizedStarts !== 0 || context.counted !== false) fail("ANCHOR_PROFILE_REFUSED");
  const identity = authenticateCurrent884AnchorNullSink();
  if (sha256Canonical(identity) !== sha256Canonical(context.anchor.nullSinkIdentity)) fail("ANCHOR_NULL_DEVICE_REFUSED");
  return current884AccountingSandboxProfile(context.root) + '(allow file-write-data (literal "/dev/null"))';
}
// No generic child vectors: these are reconstructed from the fixed anchor fixture only.
export const RUNTIME_ANCHOR_ENTRY = "scripts/current884-runtime-anchor.node-test.mjs";
// Validate before process creation: startup imports run before the child's preload.
export function current884AnchorWatcherEnvironment(context) {
  const a = context.anchor, root = context.root, input = Object.getOwnPropertyDescriptor(a, "watcherEnvironment");
  if (!input || !Object.hasOwn(input, "value") || types.isProxy(input.value)
    || !input.value || typeof input.value !== "object" || Array.isArray(input.value)
    || ![Object.prototype, null].includes(Object.getPrototypeOf(input.value))) fail("ANCHOR_WATCHER_ENVIRONMENT_REFUSED");
  const keys = ["CATALOG_OFFICIAL_HOST_TRUST_STORE_PATH", "CATALOG_OFFICIAL_HOST_TRUST_STORE_SHA256",
    "CATALOG_WATCHER_TRANSPORT_SIGNING_KEY_PATH", "CATALOG_WATCHER_TRANSPORT_TRUST_STORE_PATH",
    "CATALOG_WATCHER_TRANSPORT_TRUST_STORE_SHA256"];
  const supplied = Reflect.ownKeys(input.value);
  if (supplied.length !== keys.length || supplied.some(key => !keys.includes(key))) fail("ANCHOR_WATCHER_ENVIRONMENT_REFUSED");
  const env = {};
  for (const key of keys) {
    const descriptor = Object.getOwnPropertyDescriptor(input.value, key);
    if (!descriptor || !Object.hasOwn(descriptor, "value") || typeof descriptor.value !== "string"
      || !descriptor.value || descriptor.value.includes("\u0000")) fail("ANCHOR_WATCHER_ENVIRONMENT_REFUSED");
    env[key] = descriptor.value;
  }
  const owned = file => {
    if (typeof root !== "string" || typeof file !== "string" || !path.isAbsolute(root)
      || !file.startsWith(root + path.sep) || path.normalize(file) !== file) fail("ANCHOR_OWNED_PATH_REFUSED");
  };
  const renewal = path.join(root, "anchor-renewal"), metadataFile = path.join(renewal, "registration-fixture.json");
  for (const file of [a.nativeTestVerifier?.root, a.trustDirectory, a.transportIdentityDirectory, a.stateRoot,
    a.pageLog, a.proofPath, a.registrationMetadata, ...keys.filter(key => key.endsWith("_PATH")).map(key => env[key])]) owned(file);
  if (a.registrationMetadata !== metadataFile || a.pageLog !== path.join(renewal, "requests.jsonl")
    || a.proofPath !== path.join(renewal, "accounting-proof.json")
    || a.stateRoot !== path.join(path.dirname(a.nativeTestVerifier.root), "state")
    || a.trustDirectory !== path.join(path.dirname(a.nativeTestVerifier.root), "host-trust")
    || path.dirname(a.transportIdentityDirectory) !== root
    || !/^catalog-watcher-transport-identity-[A-Za-z0-9]+$/.test(path.basename(a.transportIdentityDirectory))) fail("ANCHOR_OWNED_PATH_REFUSED");
  const stat = fs.lstatSync(metadataFile);
  if (!stat.isFile() || stat.isSymbolicLink() || stat.nlink !== 1 || stat.uid !== process.getuid()
    || (stat.mode & 0o077) || fs.realpathSync(metadataFile) !== metadataFile) fail("ANCHOR_METADATA_REFUSED");
  const metadata = JSON.parse(fs.readFileSync(metadataFile, "utf8")), provisioned = metadata.trust?.provisioned, transport = metadata.transport;
  if (provisioned?.directoryPath !== a.trustDirectory || transport?.directoryPath !== a.transportIdentityDirectory
    || provisioned.officialHostTrustStorePath !== path.join(a.trustDirectory, "official-host-role-trust-store.json")
    || transport.signingKeyPath !== path.join(a.transportIdentityDirectory, "watcher-transport-key.json")
    || transport.trustStorePath !== path.join(a.transportIdentityDirectory, "watcher-transport-trust.json")) fail("ANCHOR_WATCHER_BINDING_REFUSED");
  const expected = { CATALOG_OFFICIAL_HOST_TRUST_STORE_PATH: provisioned.officialHostTrustStorePath,
    CATALOG_OFFICIAL_HOST_TRUST_STORE_SHA256: provisioned.officialHostTrustStoreCanonicalHash,
    CATALOG_WATCHER_TRANSPORT_SIGNING_KEY_PATH: transport.signingKeyPath,
    CATALOG_WATCHER_TRANSPORT_TRUST_STORE_PATH: transport.trustStorePath,
    CATALOG_WATCHER_TRANSPORT_TRUST_STORE_SHA256: transport.trustStoreCanonicalHash };
  if (keys.some(key => env[key] !== expected[key])
    || keys.filter(key => key.endsWith("_SHA256")).some(key => !/^[a-f0-9]{64}$/.test(env[key]))) fail("ANCHOR_WATCHER_BINDING_REFUSED");
  return Object.freeze(env);
}

export function validateCurrent884OriginalStartupRequest(c, encoded, proofPath) {
  if (c.anchor?.originalStartupTest !== true || c.anchor.connectedDay !== true || typeof encoded !== "string"
    || Buffer.byteLength(encoded) > 4096) fail("ORIGINAL_STARTUP_REQUEST_REFUSED");
  const request = JSON.parse(encoded);
  if (Object.keys(request).sort().join() !== "domain,instrumentationSha256,ledgerPath,nonce,openingStarts,proofPath,runtimeRoot,runtimeRootHash,schemaVersion,sourceIds,stateRoot"
    || request.schemaVersion !== 1 || request.domain !== "ORIGINAL_FAILED_STARTUP_TEST_ONLY"
    || request.runtimeRoot !== c.anchor.runtimeRoot || request.runtimeRootHash !== c.anchor.runtimeRootHash
    || request.stateRoot !== c.anchor.stateRoot || request.ledgerPath !== c.anchor.ledgerPath || request.proofPath !== proofPath
    || request.instrumentationSha256 !== "fd463e10a5ac9362569f12f30e789d1f044da8568aa0a9312ab2b24ec3d9a9c2"
    || !/^[a-f0-9]{64}$/.test(request.nonce) || !Array.isArray(request.sourceIds) || request.sourceIds.length !== 2
    || new Set(request.sourceIds).size !== 2 || request.sourceIds.some(id => typeof id !== "string" || !/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/.test(id))
    || request.openingStarts !== verifyCurrent884TestLedgerContinuity({ root: c.root, fixtureAt: c.data.descriptor.fixtureAt }).starts)
    fail("ORIGINAL_STARTUP_REQUEST_REFUSED");
  return encoded;
}

export function validateCurrent884OriginalFullRequest(c, encoded, proofPath) {
  if (c.anchor?.originalFullTest !== true || c.anchor.originalStartupTest === true || c.anchor.connectedDay !== true
    || typeof encoded !== "string" || Buffer.byteLength(encoded) > 4096) fail("ORIGINAL_FULL_REQUEST_REFUSED");
  const r = JSON.parse(encoded);
  if (!r || Object.keys(r).sort().join() !== "domain,ledgerPath,nonce,openingStarts,proofPath,runOverlay,runtimeRoot,runtimeRootHash,schemaVersion,sourceIds,stateRoot"
    || r.schemaVersion !== 1 || r.domain !== "ORIGINAL_FULL_DIAGNOSTIC_TEST_ONLY"
    || r.runtimeRoot !== c.anchor.runtimeRoot || r.runtimeRootHash !== c.anchor.runtimeRootHash
    || r.stateRoot !== c.anchor.stateRoot || r.ledgerPath !== c.anchor.ledgerPath || r.proofPath !== proofPath
    || sha256Canonical(r.runOverlay) !== sha256Canonical(c.anchor.runOverlay)
    || !/^[a-f0-9]{64}$/.test(r.nonce) || !Array.isArray(r.sourceIds) || r.sourceIds.length !== 2
    || new Set(r.sourceIds).size !== 2 || r.sourceIds.some(id => typeof id !== "string" || !/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/.test(id))
    || !Number.isSafeInteger(r.openingStarts) || r.openingStarts < 884 || r.openingStarts + 4 > 913)
    fail("ORIGINAL_FULL_REQUEST_REFUSED");
  return encoded;
}

export function current884AnchorEnvironment(context, role) {
  if (!["registration-driver", "anchor-driver", "anchor", "native-driver", "native-anchor", "native-register"].includes(role) || !context.anchor) fail("ANCHOR_ROLE_REFUSED");
  const a = context.anchor, watcherEnvironment = current884AnchorWatcherEnvironment(context);
  const ticketRoot = c339RetainedPhaseRoot(context);
  const proofPath = ["anchor", "native-anchor"].includes(role)
    ? JSON.parse(fs.readFileSync(path.join(ticketRoot, role === "anchor" ? "anchor-child-ticket.json" : "native-anchor-child-ticket.json"))).proofPath : a.proofPath;
  const startup = a.originalStartupTest === true && role === "native-anchor"
    ? JSON.parse(fs.readFileSync(path.join(ticketRoot, "native-anchor-child-ticket.json"))).startupRequest : null;
  if (startup !== null) validateCurrent884OriginalStartupRequest(context, startup, proofPath);
  const full = a.originalFullTest === true && role === "native-anchor"
    ? JSON.parse(fs.readFileSync(path.join(ticketRoot, "native-anchor-child-ticket.json"))).fullRequest : null;
  if (full !== null) validateCurrent884OriginalFullRequest(context, full, proofPath);
  return { ...current884RuntimeEnvironment(context.root), ...watcherEnvironment,
    ...(startup !== null ? { CC_K1_ORIGINAL_STARTUP_TEST: startup } : {}),
    ...(full !== null ? { CC_K1_ORIGINAL_FULL_TEST: full } : {}),
    CC_CURRENT884_ANCHOR_ROLE: role,
    ...(context.retainedPhase === "SECOND" ? { CC_CURRENT884_RETAINED_PHASE: "SECOND" } : {}),
    CC_REPO: context.applicationRoot, WATCHER_STATE_DIR: a.stateRoot,
    ANCHOR_PAGE_NETWORK: role === "registration-driver" ? a.registrationPageTable : a.pageTable, ANCHOR_PAGE_NETWORK_LOG: a.pageLog,
    CC_ACQUISITION_LEDGER: a.ledgerPath, CATALYST_ANCHOR_ACCOUNTING_MODULE: path.join(a.runtimeRoot, "lib/acquisition-grant-ledger.mjs"),
    CATALYST_ANCHOR_CAMPAIGN: "pilot-record-anchor-capture", CATALYST_ANCHOR_ACCOUNTING_PROOF: proofPath,
    CATALYST_ANCHOR_MAXIMUM_STARTS: "4" };
}
export function current884AnchorCaptureArgs(context) {
  const d = JSON.parse(fs.readFileSync(context.anchor.descriptorFile));
  return ["--release-bundle", d.governedRelease.bundle, "--release-binding", d.governedRelease.binding,
    "--expected-app-commit", context.tuple.application.commit, "--max-bundle-age-seconds",
    context.retainedPhase === "SECOND" ? "604800" : "600",
    "--pilot-anchor-manifest", context.anchor.manifestFile, "--pilot-anchor-digest", context.anchor.manifestDigest,
    "--maximum-starts", "4"];
}
export function current884AnchorNodeArgs(context, role) {
  if (role === "registration-driver") return ["--experimental-test-module-mocks", "--import", path.join(RUNTIME_TEST_ROOT, RUNTIME_TEST_PRELOAD),
    "--import", path.join(RUNTIME_TEST_ROOT, "scripts/test-helpers/anchor-page-network.mjs"), path.join(RUNTIME_TEST_ROOT, RUNTIME_ANCHOR_ENTRY), role];
  if (["anchor-driver", "native-driver"].includes(role)) return ["--experimental-test-module-mocks", "--import", path.join(RUNTIME_TEST_ROOT, RUNTIME_TEST_PRELOAD),
    path.join(RUNTIME_TEST_ROOT, RUNTIME_ANCHOR_ENTRY), role];
  if (role === "native-register") {
    const ticket = JSON.parse(fs.readFileSync(path.join(c339RetainedPhaseRoot(context), "native-release-ticket.json")));
    return ["--experimental-test-module-mocks", "--import", path.join(RUNTIME_TEST_ROOT, RUNTIME_TEST_PRELOAD),
      path.join(context.anchor.runtimeRoot, "tools/sync-record-release.mjs"), "--release", ticket.directory,
      "--expected-app-commit", context.tuple.application.commit, "--max-age-seconds", "600"];
  }
  if (!["anchor", "native-anchor"].includes(role) || !context.anchor) fail("ANCHOR_ROLE_REFUSED");
  return ["--experimental-test-module-mocks", "--import", path.join(RUNTIME_TEST_ROOT, RUNTIME_TEST_PRELOAD),
    "--import", path.join(RUNTIME_TEST_ROOT, "scripts/test-helpers/anchor-page-network.mjs"),
    "--import", path.join(RUNTIME_TEST_ROOT, "scripts/freshness-anchor-accounting-preload.mjs"),
    path.join(context.anchor.runtimeRoot, "run.mjs"), ...current884AnchorCaptureArgs(context)];
}
export function launchCurrent884Anchor(prepared) {
  const c = prepared.context;
  return spawnSync("/usr/bin/sandbox-exec", ["-p", current884AnchorSandboxProfile(c, "anchor-driver"), process.execPath,
    ...current884AnchorNodeArgs(c, "anchor-driver")], { cwd: RUNTIME_TEST_ROOT,
    env: current884AnchorEnvironment(c, "anchor-driver"), encoding: "utf8", timeout: 90000, maxBuffer: 2 * 1024 * 1024 });
}
export function launchCurrent884Registration(prepared) {
  const c = prepared.context;
  return spawnSync("/usr/bin/sandbox-exec", ["-p", current884AnchorSandboxProfile(c, "registration-driver"), process.execPath,
    ...current884AnchorNodeArgs(c, "registration-driver")], { cwd: RUNTIME_TEST_ROOT,
    env: current884AnchorEnvironment(c, "registration-driver"), encoding: "utf8", timeout: 60000, maxBuffer: 1024 * 1024 });
}

export function launchCurrent884NativeRenewal(prepared) {
  const c = prepared.context;
  if (c.retainedPhase !== undefined) fail("RETAINED_PHASE_DISPATCH_REFUSED");
  return spawnSync("/usr/bin/sandbox-exec", ["-p", current884AnchorSandboxProfile(c, "native-driver"), process.execPath,
    ...current884AnchorNodeArgs(c, "native-driver")], { cwd: RUNTIME_TEST_ROOT,
    env: current884AnchorEnvironment(c, "native-driver"), encoding: "utf8", timeout: c.anchor.connectedDay === true ? 360000 : 120000, maxBuffer: 4 * 1024 * 1024 });
}

/** The one next-date TEST controller stays inside the original private fixture. */
export function launchC339RetainedNativeRenewal(prepared, stage) {
  const c = { ...prepared.context, retainedPhase: "SECOND" }, role = "native-driver";
  const phaseRoot = c339RetainedPhaseRoot(c);
  if (!["ISSUE", "READBACK"].includes(stage) || prepared.context.retainedPhase !== undefined
    || prepared.contextPath !== path.join(c.root, "runtime-context.json"))
    fail("RETAINED_PHASE_DISPATCH_REFUSED");
  if (stage === "ISSUE") fs.mkdirSync(phaseRoot, { mode: 0o700 });
  else if (!fs.existsSync(path.join(phaseRoot, "scoped-paired-epoch-2-issued.json"))
    || fs.existsSync(path.join(phaseRoot, "scoped-paired-epoch-2-readback.json"))) fail("RETAINED_PHASE_DISPATCH_REFUSED");
  return spawnSync("/usr/bin/sandbox-exec", ["-p", current884AnchorSandboxProfile(c, role), process.execPath,
    ...current884AnchorNodeArgs(c, role)], { cwd: RUNTIME_TEST_ROOT, env: current884AnchorEnvironment(c, role),
    encoding: "utf8", timeout: 360000, maxBuffer: 4 * 1024 * 1024 });
}

// Separate source-only gate vectors. Existing probe and anchor vectors remain unchanged.
export const CURRENT341_SCOPED_GATE_ENTRY = "scripts/current341-scoped-gate.node-test.mjs";
function gateSnapshot(value) {
  const visit = item => {
    if (item === null || ["string", "number", "boolean", "undefined"].includes(typeof item)) return;
    if (typeof item !== "object" || types.isProxy(item)
      || ![Object.prototype, Array.prototype].includes(Object.getPrototypeOf(item))) fail("GATE_OWN_DATA_REQUIRED");
    for (const key of Reflect.ownKeys(item)) {
      const descriptor = Object.getOwnPropertyDescriptor(item, key);
      if (typeof key !== "string" || !Object.hasOwn(descriptor, "value")) fail("GATE_OWN_DATA_REQUIRED");
      visit(descriptor.value);
    }
  };
  visit(value);
  return structuredClone(value);
}
export function current341ScopedGateNodeArgs(role) {
  if (!["scoped-gate-preflight", "scoped-gate"].includes(role)) fail("GATE_ROLE_REFUSED");
  return ["--experimental-test-module-mocks", "--import", path.join(RUNTIME_TEST_ROOT, RUNTIME_TEST_PRELOAD),
    path.join(RUNTIME_TEST_ROOT, CURRENT341_SCOPED_GATE_ENTRY), role];
}
export function current341ScopedGateEnvironment(root) {
  if (typeof root !== "string" || path.resolve(root) !== root
    || !path.basename(root).startsWith("bounded-offline-current884-")) fail("GATE_ROOT_REFUSED");
  return { ...current884RuntimeEnvironment(root), OPTION_B_CANDIDATE_ROOT: path.join(root, "inactive-stage", "runtime") };
}
export function current341ScopedGateSandboxProfile(input, role) {
  const c = gateSnapshot(input);
  if (!["scoped-gate-preflight", "scoped-gate"].includes(role) || c.gate?.type !== "current341-fixed-source-gate"
    || c.entry !== CURRENT341_SCOPED_GATE_ENTRY || c.implementationRoot !== RUNTIME_TEST_ROOT
    || c.operationalAuthorization !== false || c.authorizedStarts !== 0 || c.counted !== false
    || c.gate.stageDirectory !== path.join(c.root, "inactive-stage")
    || c.gate.runtimeRoot !== path.join(c.root, "inactive-stage", "runtime")) fail("GATE_PROFILE_REFUSED");
  if (sha256Canonical(authenticateCurrent884AnchorNullSink()) !== sha256Canonical(c.gate.nullSinkIdentity))
    fail("GATE_NULL_DEVICE_REFUSED");
  return current884AccountingSandboxProfile(c.root) + '(allow file-write-data (literal "/dev/null"))';
}
export async function launchCurrent341ScopedGate(input, role) {
  const prepared = gateSnapshot(input);
  if (!prepared || Object.keys(prepared).sort().join() !== "context,contextPath"
    || prepared.contextPath !== path.join(prepared.context?.root || "", "runtime-context.json")) fail("GATE_CONTEXT_REFUSED");
  const c = prepared.context, args = current341ScopedGateNodeArgs(role), env = current341ScopedGateEnvironment(c.root);
  const profile = current341ScopedGateSandboxProfile(c, role);
  if (c.gate.profileSha256 !== hash(Buffer.from(profile))) fail("GATE_PROFILE_REFUSED");
  const helperPath = path.join(RUNTIME_TEST_ROOT, "scripts/test-helpers/current341-scoped-gate-fixture.mjs");
  if (hash(fs.readFileSync(helperPath)) !== c.tuple?.implementation?.files?.["scripts/test-helpers/current341-scoped-gate-fixture.mjs"]?.sha256)
    fail("GATE_SOURCE_REFUSED");
  const helper = await import(pathToFileURL(helperPath).href);
  await helper.authenticateCurrent341ScopedGate(c);
  if (sha256Canonical(JSON.parse(fs.readFileSync(prepared.contextPath))) !== sha256Canonical(c)) fail("GATE_CONTEXT_REFUSED");
  return spawnSync("/usr/bin/sandbox-exec", ["-p", profile, process.execPath, ...args],
    { cwd: RUNTIME_TEST_ROOT, env, encoding: "utf8", timeout: 240000, maxBuffer: 2 * 1024 * 1024 });
}

export function isC339ScopedTestContext(context) {
  return context?.anchor?.k2ObservedFullRegistration === true && context.anchor.originalFullRegistrationTest === true
    && context.anchor.k2TestScenario === "SCOPED_REPORT";
}

function scopedOwnContext(input) {
  const seen = new Set();
  const visit = value => {
    if (value === null || ["string", "number", "boolean", "undefined"].includes(typeof value)) return;
    if (typeof value !== "object" || types.isProxy(value) || seen.has(value)
      || ![Object.prototype, Array.prototype].includes(Object.getPrototypeOf(value))) fail("SCOPED_OWN_CONTEXT_REFUSED");
    seen.add(value);
    for (const key of Reflect.ownKeys(value)) {
      const property = Object.getOwnPropertyDescriptor(value, key);
      if (typeof key !== "string" || !Object.hasOwn(property, "value")) fail("SCOPED_OWN_CONTEXT_REFUSED");
      visit(property.value);
    }
    seen.delete(value);
  };
  visit(input);
  const c = structuredClone(input), a = c?.anchor, root = c?.root;
  if (typeof root !== "string" || path.resolve(root) !== root
    || !root.startsWith(fs.realpathSync(os.tmpdir()) + path.sep)
    || !path.basename(root).startsWith("bounded-offline-current884-")
    || c.operationalAuthorization !== false || c.authorizedStarts !== 0 || c.counted !== false
    || a?.stageDirectory !== path.join(root, "anchor-stage")
    || a.runtimeRoot !== path.join(root, "anchor-stage/runtime")
    || a.descriptorFile !== path.join(root, isC339ScopedTestContext(c) ? "c339-k2-owner/pilot-environment.json" : "anchor-renewal/pilot-environment.json")
    || a.manifestFile !== path.join(root, "anchor-manifest.json")
    || a.ledgerPath !== path.join(root, "shared-acquisition-ledger.jsonl")
    || c.data?.descriptor?.ledgerPath !== a.ledgerPath) fail("SCOPED_OWN_PATH_REFUSED");
  return c;
}
export function current884ScopedNodeArgs(context, role) {
  if (!["scoped-driver", "scoped-wrapper", "scoped-run", "scoped-status"].includes(role)) fail("SCOPED_ROLE_REFUSED");
  context = scopedOwnContext(context);
  const c339 = isC339ScopedTestContext(context);
  if (role === "scoped-status" && !c339 || role === "scoped-driver" && c339) fail("SCOPED_ROLE_REFUSED");
  if (context.anchor?.scopedOwner?.profile !== "OPAQUE_POSTSTAGE_SCOPED_RUNTIME_ONLY") fail("SCOPED_ROLE_REFUSED");
  const base = ["--experimental-test-module-mocks", "--import", path.join(RUNTIME_TEST_ROOT, RUNTIME_TEST_PRELOAD)];
  if (role === "scoped-driver" || role === "scoped-status") return [...base, path.join(RUNTIME_TEST_ROOT, RUNTIME_ANCHOR_ENTRY), role];
  const a = context.anchor, d = JSON.parse(fs.readFileSync(a.descriptorFile));
  const args = role === "scoped-wrapper" ? ["--pilot-manifest", a.manifestFile, "--pilot-manifest-digest", a.manifestDigest]
    : ["--bounded-pilot-manifest", a.manifestFile, "--bounded-pilot-digest", a.manifestDigest];
  return [...base, path.join(a.runtimeRoot, role === "scoped-wrapper" ? "tools/run-bounded-pilot.mjs" : "run.mjs"),
    ...args, "--release-bundle", d.governedRelease.bundle, "--release-binding", d.governedRelease.binding,
    "--expected-app-commit", context.tuple.application.commit, "--max-bundle-age-seconds", "604800"];
}
export function current884ScopedEnvironment(context, role) {
  context = scopedOwnContext(context);
  current884ScopedNodeArgs(context, role);
  const identity = { CC_CURRENT884_SCOPED_ROLE: role,
    ...(context.retainedPhase === "SECOND" ? { CC_CURRENT884_RETAINED_PHASE: "SECOND" } : {}) };
  if (role === "scoped-status") return { ...current884RuntimeEnvironment(context.root), ...identity };
  const a = context.anchor, env = { ...current884RuntimeEnvironment(context.root),
    ...current884AnchorWatcherEnvironment(context), ...identity,
    CC_REPO: context.applicationRoot, WATCHER_STATE_DIR: a.stateRoot };
  if (role !== "scoped-driver") {
    const ticketRoot = c339RetainedPhaseRoot(context);
    const ticket = JSON.parse(fs.readFileSync(path.join(ticketRoot, "scoped-child-ticket.json")));
    env.CATALOG_BOUNDED_PILOT_AUTHORIZATION_PATH = c339ScopedExecutionPath(context);
    env.CATALOG_SCOPED_OCCURRENCE_CONTEXT_PATH = ticket.contextPath;
  }
  return env;
}
export function current884ScopedSandboxProfile(context, role) {
  context = scopedOwnContext(context);
  current884ScopedNodeArgs(context, role);
  if (context.operationalAuthorization !== false || context.authorizedStarts !== 0 || context.counted !== false
    || sha256Canonical(authenticateCurrent884AnchorNullSink()) !== sha256Canonical(context.anchor.nullSinkIdentity))
    fail("SCOPED_PROFILE_REFUSED");
  return current884AccountingSandboxProfile(context.root) + '(allow file-write-data (literal "/dev/null"))';
}
export function launchCurrent884ScopedRuntime(prepared) {
  const c = scopedOwnContext(prepared.context), role = "scoped-driver";
  return spawnSync("/usr/bin/sandbox-exec", ["-p", current884ScopedSandboxProfile(c, role), process.execPath,
    ...current884ScopedNodeArgs(c, role)], { cwd: RUNTIME_TEST_ROOT, env: current884ScopedEnvironment(c, role),
    encoding: "utf8", timeout: 240000, maxBuffer: 4 * 1024 * 1024 });
}

/** Fresh fixed TEST process with only the retained report-status entry. */
export function launchC339ScopedTestStatus(prepared, second = false) {
  const context = scopedOwnContext(second ? { ...prepared.context, retainedPhase: "SECOND" } : prepared.context), role = "scoped-status";
  if (second && !fs.existsSync(path.join(c339RetainedPhaseRoot(context), "c339-k2-TEST-scoped-worker-pending.json")))
    fail("RETAINED_PHASE_DISPATCH_REFUSED");
  return spawnSync("/usr/bin/sandbox-exec", ["-p", current884ScopedSandboxProfile(context, role), process.execPath,
    ...current884ScopedNodeArgs(context, role)], { cwd: RUNTIME_TEST_ROOT,
    env: current884ScopedEnvironment(context, role), encoding: "utf8", timeout: 60000, maxBuffer: 1024 * 1024 });
}
