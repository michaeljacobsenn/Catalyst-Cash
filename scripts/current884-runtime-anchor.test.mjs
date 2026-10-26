// Actual staged anchorFULL qualification and fixed-entry refusals only.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import net from "node:net";
import crypto from "node:crypto";
import { execFileSync, spawnSync } from "node:child_process";
import { beforeAll, afterAll, it, vi } from "vitest";
import { createExactTuple } from "./freshness-exact-tuple.mjs";
import { prepareFreshnessRuntime } from "./prepare-freshness-runtime.mjs";
import { prepareCurrent884RuntimeContext, runCurrent884RuntimeProbes, launchCurrent884Anchor,
  launchCurrent884ScopedRuntime, current884ScopedNodeArgs, current884ScopedEnvironment, current884ScopedSandboxProfile, current884AnchorNodeArgs, current884AnchorEnvironment, launchCurrent884NativeRenewal, current884AnchorSandboxProfile, authenticateCurrent884AnchorNullSink, RUNTIME_TEST_ROOT as ROOT, RUNTIME_TEST_APPLICATION } from "./test-helpers/current884-runtime-context.mjs";
import { prepareCurrent884AnchorFixture, assertCurrent884GeneratedSourcesAbsent, writeCurrent884GeneratedSources } from "./test-helpers/current884-anchor-fixture.mjs";
import { sha256Canonical } from "./catalog-maintenance-adapter-contracts.mjs";
import { current884AccountingSandboxProfile } from "./test-helpers/current884-accounting-context.mjs";

const applicationRoot = process.env.CURRENT884_RUNTIME_APPLICATION_ROOT, priorRuntime = process.env.CURRENT884_RUNTIME_PRIOR_RUNTIME;
const evidenceRoot = process.env.CURRENT884_ANCHOR_EVIDENCE_ROOT;
const scopedOnly = process.env.CURRENT884_RUNTIME_SCOPED_ONLY === "1";
const connectedDay = process.env.CURRENT884_RUNTIME_CONNECTED_DAY === "1";
const originalStartupTest = process.env.CURRENT884_RUNTIME_ORIGINAL_STARTUP_TEST === "1";
const originalFullTest = process.env.CURRENT884_RUNTIME_ORIGINAL_FULL_TEST === "1";
const originalFullRenewalTest = process.env.CURRENT884_RUNTIME_ORIGINAL_FULL_RENEWAL_TEST === "1";
const originalFullSigningTest = process.env.CURRENT884_RUNTIME_ORIGINAL_FULL_SIGNING_TEST === "1";
const originalFullRegistrationTest=process.env.CURRENT884_RUNTIME_ORIGINAL_FULL_REGISTRATION_TEST==="1";
const originalStartupFault = process.env.CURRENT884_RUNTIME_ORIGINAL_STARTUP_FAULT || "NONE";
const mounted = Boolean(applicationRoot && priorRuntime && evidenceRoot && process.platform === "darwin");
let root, prepared, original, setup;
beforeAll(async () => {
  if (!mounted) return;
  assertCurrent884GeneratedSourcesAbsent();
  root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "bounded-offline-current884-"))); fs.chmodSync(root, 0o700);
  const implementationCommit = execFileSync("/usr/bin/git", ["rev-parse", "HEAD"], { cwd: ROOT, encoding: "utf8" }).trim();
  const exactTuple = createExactTuple({ applicationRoot, implementationRoot: ROOT,
    applicationCommit: RUNTIME_TEST_APPLICATION, implementationCommit });
  const output = path.join(root, "candidate");
  await prepareFreshnessRuntime({ source: priorRuntime, output, exactTuple, applicationRoot, nodeModules: path.join(ROOT, "node_modules") });
  prepared = await prepareCurrent884RuntimeContext({ root, applicationRoot, candidateRoot: path.join(output, "runtime"), implementationCommit });
  // Reuse the accepted fixed preflight (genuine fsync + OS-denial), and show growth persists into fixture preparation.
  if (!scopedOnly) {
    const probes = runCurrent884RuntimeProbes(prepared); assert.equal(probes.status, 0, probes.stdout + probes.stderr);
  }
  setup = await prepareCurrent884AnchorFixture({ prepared, evidenceRoot, priorRuntime,
    profile: scopedOnly ? "OPAQUE_POSTSTAGE_SCOPED_RUNTIME_ONLY" : null, connectedDay, originalStartupTest, originalStartupFault, originalFullTest, originalFullRenewalTest, originalFullSigningTest, originalFullRegistrationTest });
  original = structuredClone(prepared.context);
}, 180000);
afterAll(() => {
  setup?.cleanupGeneratedSources?.();
  if (!root) return;
  if (originalFullTest) {
    console.log("CURRENT884_FULL_PRIVATE_FIXTURE_RETAINED " + JSON.stringify({ root,
      reason: "LOCAL_TEST_DIAGNOSTIC_RECOVERY_ONLY", exportQualified: false, counted: false }));
    return; // Keep private TEST evidence available after scanner/refusal failures; never export credential files.
  }
  fs.rmSync(root + "-forbidden.txt", { force: true });
  const unseal = directory => {
    fs.chmodSync(directory, 0o700);
    for (const item of fs.readdirSync(directory, { withFileTypes: true })) {
      const file = path.join(directory, item.name);
      if (item.isDirectory()) unseal(file); else if (!item.isSymbolicLink()) fs.chmodSync(file, 0o600);
    }
  };
  unseal(root); fs.rmSync(root, { recursive: true, force: true });
});

const generated = ["disposable-option-b-protected-selection.mjs", "disposable-option-b-installation-contract.mjs"]
  .map(name => path.join(ROOT, "scripts", name));
const generatedText = 'export const qualification = "TEST_ONLY";\n';
it.runIf(!mounted).each([0, 1])("generated source ownership preserves preexisting target %s", index => {
  assertCurrent884GeneratedSourcesAbsent();
  fs.writeFileSync(generated[index], "TEST_PREEXISTING", { flag: "wx", mode: 0o600 });
  try {
    assert.throws(() => assertCurrent884GeneratedSourcesAbsent(), /GENERATED_SOURCE_ALREADY_EXISTS/);
    assert.throws(() => writeCurrent884GeneratedSources(generatedText, generatedText), /GENERATED_SOURCE_ALREADY_EXISTS/);
    assert.equal(fs.readFileSync(generated[index], "utf8"), "TEST_PREEXISTING");
    assert.equal(fs.existsSync(generated[1 - index]), false);
  } finally { fs.unlinkSync(generated[index]); }
});
it.runIf(!mounted)("generated source ownership cleans only its first write after a racing second target", () => {
  assertCurrent884GeneratedSourcesAbsent();
  const originalWrite = fs.writeFileSync, originalOpen = fs.openSync;
  let createdOther = false;
  const spy = vi.spyOn(fs, "openSync").mockImplementation((file, ...args) => {
    if (file === generated[1]) {
      const fd = originalOpen(generated[1], "wx", 0o600); createdOther = true;
      try { originalWrite(fd, "TEST_OTHER_OWNER"); } finally { fs.closeSync(fd); }
    }
    return originalOpen(file, ...args);
  });
  try {
    assert.throws(() => writeCurrent884GeneratedSources(generatedText, generatedText), /EEXIST/);
    assert.equal(fs.existsSync(generated[0]), false);
    assert.equal(fs.readFileSync(generated[1], "utf8"), "TEST_OTHER_OWNER");
  } finally { spy.mockRestore(); if (createdOther) fs.unlinkSync(generated[1]); }
});
it.runIf(!mounted)("generated source ownership transfers cleanup once after both successful writes", () => {
  const cleanup = writeCurrent884GeneratedSources(generatedText, generatedText);
  try { for (const file of generated) assert.equal(fs.readFileSync(file, "utf8"), generatedText); }
  finally { cleanup(); }
  assertCurrent884GeneratedSourcesAbsent();
  cleanup(); assertCurrent884GeneratedSourcesAbsent();
});
it.runIf(!mounted)("generated source ownership preserves a replacement instead of deleting it", () => {
  const cleanup = writeCurrent884GeneratedSources(generatedText, generatedText);
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "current884-generated-owner-"));
  const retained = path.join(directory, "original-selector.mjs");
  let replaced = false;
  try {
    fs.renameSync(generated[0], retained);
    fs.writeFileSync(generated[0], "TEST_REPLACEMENT_OWNER", { flag: "wx", mode: 0o600 }); replaced = true;
    assert.throws(cleanup, /GENERATED_SOURCE_OWNERSHIP_CHANGED/);
    assert.equal(fs.readFileSync(generated[0], "utf8"), "TEST_REPLACEMENT_OWNER");
    assert.equal(fs.existsSync(generated[1]), false);
  } finally {
    if (replaced) fs.unlinkSync(generated[0]);
    if (fs.existsSync(retained)) fs.renameSync(retained, generated[0]);
    cleanup(); fs.rmdirSync(directory);
  }
});
it.runIf(process.platform === "darwin")("anchor-only null sink profile preserves the default deny boundary", async () => {
  const privateRoot = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "bounded-offline-current884-")));
  fs.chmodSync(privateRoot, 0o700);
  const outside = privateRoot + "-forbidden.txt";
  fs.writeFileSync(outside, "TEST_BOUNDARY_CANARY", { flag: "wx", mode: 0o600 });
  const server = net.createServer(socket => socket.destroy());
  try {
    await new Promise(resolve => server.listen({ host: "127.0.0.1", port: 0 }, resolve));
    const c = { root: privateRoot, operationalAuthorization: false, authorizedStarts: 0, counted: false,
      anchor: { type: "current884-fixed-anchor-fixture", nullSinkIdentity: authenticateCurrent884AnchorNullSink() } };
    const profile = current884AnchorSandboxProfile(c, "anchor-driver"), port = server.address().port;
    assert.throws(() => current884AnchorSandboxProfile(c, "source"), /ANCHOR_PROFILE_REFUSED/);
    const probe = 'import fs from "node:fs"; import net from "node:net";'
      + 'const root=' + JSON.stringify(privateRoot) + ',outside=' + JSON.stringify(outside) + ';'
      + 'const denied=f=>{try{f();process.exit(31);}catch(e){if(e.code!=="EPERM")process.exit(32);}};'
      + 'const n=fs.openSync("/dev/null",fs.constants.O_RDWR|fs.constants.O_NOFOLLOW);'
      + 'if(fs.writeSync(n,"TEST")!==4||fs.readSync(n,Buffer.alloc(1),0,1,null)!==0)process.exit(33);fs.closeSync(n);'
      + 'denied(()=>fs.readFileSync(outside));denied(()=>fs.openSync(outside,"w"));'
      + 'denied(()=>fs.writeFileSync(outside+"-new","TEST"));denied(()=>fs.unlinkSync(outside));'
      + 'denied(()=>fs.openSync("/dev/zero",fs.constants.O_WRONLY));'
      + 'const f=fs.openSync(root+"/fsync","wx",0o600);fs.writeSync(f,"TEST");fs.fsyncSync(f);fs.closeSync(f);'
      + 'const d=fs.openSync(root,"r");fs.fsyncSync(d);fs.closeSync(d);'
      + 'const socket=net.connect({host:"127.0.0.1",port:' + port + '});socket.once("connect",()=>process.exit(34));'
      + 'socket.once("error",e=>process.exit(["EPERM","EACCES","EAFNOSUPPORT","EHOSTUNREACH","ENETUNREACH"].includes(e.code)?0:35));'
      + 'setTimeout(()=>process.exit(36),2000);';
    const result = spawnSync("/usr/bin/sandbox-exec", ["-p", profile, process.execPath, "--input-type=module", "-e", probe],
      { encoding: "utf8", timeout: 10000 });
    assert.equal(result.status, 0, result.stdout + result.stderr);
    const defaultResult = spawnSync("/usr/bin/sandbox-exec", ["-p", current884AccountingSandboxProfile(privateRoot), process.execPath,
      "-e", 'require("node:fs").openSync("/dev/null",require("node:fs").constants.O_RDWR)'], { encoding: "utf8", timeout: 10000 });
    assert.notEqual(defaultResult.status, 0); assert.match(defaultResult.stderr, /EPERM/);
    assert.equal(fs.readFileSync(outside, "utf8"), "TEST_BOUNDARY_CANARY");
    console.log("ANCHOR_NULL_SINK_BOUNDARY_PASS defaultProfileUnchanged=true persistentWritesDenied=true networkDenied=true fsync=true");
  } finally { server.close(); fs.rmSync(privateRoot, { recursive: true, force: true }); fs.rmSync(outside); }
});
it("foreign anchor role cannot produce generic argv", () => {
  assert.throws(() => current884AnchorNodeArgs({}, "scoped"), /ANCHOR_ROLE_REFUSED/);
});
const canary = () => fs.writeFileSync(root + "-forbidden.txt", "TEST_BOUNDARY_CANARY", { flag: "wx", mode: 0o600 });
const save = context => { const { contextDigest: _digest, ...body } = context;
  fs.writeFileSync(prepared.contextPath, JSON.stringify({ ...body, contextDigest: sha256Canonical(body) }) + "\n"); };
it.runIf(mounted).each(["stage", "manifest", "trust", "pages", "ledger", "maximum", "descriptor"])(
  "changed %s authenticated anchor refuses beforeSTART", fault => {
    const c = structuredClone(original), before = fs.readFileSync(c.data.descriptor.ledgerPath);
    if (fault === "stage") c.anchor.runtimeRoot = c.candidateRoot;
    if (fault === "manifest") c.anchor.manifestDigest = "a".repeat(64);
    if (fault === "ledger") c.anchor.ledgerPath = "/never-open-this/ledger";
    if (fault === "maximum") c.anchor.maximumStarts = 5;
    if (fault === "descriptor") c.anchor.sourceGroupsHash = "a".repeat(64);
    if (fault === "trust") c.anchor.watcherEnvironment.CATALOG_OFFICIAL_HOST_TRUST_STORE_SHA256 = "a".repeat(64);
    if (fault === "pages") c.anchor.pageTable = "/never-open-this/pages";
    save(c); canary();
    try {
      if (fault === "trust") assert.throws(() => launchCurrent884Anchor({ context: c }), /ANCHOR_WATCHER_BINDING_REFUSED/);
      else { const result = launchCurrent884Anchor({ context: c }); assert.notEqual(result.status, 0); }
      assert.deepEqual(fs.readFileSync(original.data.descriptor.ledgerPath), before);
    } finally { save(original); fs.rmSync(root + "-forbidden.txt"); }
  }, 30000);
it.runIf(mounted).each(["native-root", "credential-path", "manifest-body", "native-executable"])(
  "repaired %s metadata and context digests cannot replace fixed authority", fault => {
    const c = structuredClone(original), before = fs.readFileSync(c.data.descriptor.ledgerPath), restored = [];
    const hash = bytes => crypto.createHash("sha256").update(bytes).digest("hex");
    const rewrite = (file, bytes) => {
      restored.push([file, fs.readFileSync(file), fs.statSync(file).mode & 0o777]);
      fs.chmodSync(file, 0o600); fs.writeFileSync(file, bytes);
      const artifact = c.anchor.artifacts.find(item => item.file === file);
      if (artifact) artifact.sha256 = hash(bytes); else c.anchor.artifacts.push({ file, sha256: hash(bytes) });
    };
    if (["native-root", "credential-path"].includes(fault)) {
      const metadata = JSON.parse(fs.readFileSync(c.anchor.registrationMetadata));
      if (fault === "native-root") metadata.nativeRoot = c.candidateRoot;
      else metadata.trust.provisioned.reviewerSigningCredentialPath = "/never-open-this/credential";
      rewrite(c.anchor.registrationMetadata, JSON.stringify(metadata) + "\n");
    } else if (fault === "manifest-body") {
      const { manifestDigest: _old, ...body } = JSON.parse(fs.readFileSync(c.anchor.manifestFile));
      body.testDerivation.counted = false; body.repairedCallerField = "TEST_UNAUTHENTICATED";
      c.anchor.manifestDigest = sha256Canonical(body);
      rewrite(c.anchor.manifestFile, JSON.stringify({ ...body, manifestDigest: c.anchor.manifestDigest }) + "\n");
      const descriptor = JSON.parse(fs.readFileSync(c.anchor.descriptorFile));
      descriptor.capture.boundedPilotDigest = c.anchor.manifestDigest;
      rewrite(c.anchor.descriptorFile, JSON.stringify(descriptor) + "\n");
    } else {
      const name = "lib/candidate-capture.mjs", file = path.join(c.anchor.nativeTestVerifier.root, name);
      const bytes = Buffer.concat([fs.readFileSync(file), Buffer.from("\n// TEST_CHANGED_EXECUTABLE\n")]);
      rewrite(file, bytes); fs.chmodSync(file, 0o400);
      c.anchor.artifacts = c.anchor.artifacts.filter(item => item.file !== file);
      c.anchor.nativeTestVerifier.files.find(item => item.path === name).sha256 = hash(bytes);
      c.anchor.nativeTestVerifier.closureSha256 = sha256Canonical(c.anchor.nativeTestVerifier.files);
    }
    save(c); canary();
    try {
      const result = launchCurrent884Anchor({ context: c });
      assert.notEqual(result.status, 0);
      assert.match(result.stderr, fault === "native-root" ? /REGISTRATION_NATIVE_ROOT_REFUSED/
        : fault === "credential-path" ? /TEST_CREDENTIAL_PATH_REFUSED/
          : fault === "manifest-body" ? /RUNTIME_TEST_COMPLETE_MANIFEST_REFUSED/ : /RUNTIME_|NATIVE_/);
      assert.deepEqual(fs.readFileSync(original.data.descriptor.ledgerPath), before);
    } finally {
      for (const [file, bytes, mode] of restored.reverse()) { fs.chmodSync(file, 0o600); fs.writeFileSync(file, bytes); fs.chmodSync(file, mode); }
      save(original); fs.rmSync(root + "-forbidden.txt");
    }
  }, 30000);
it.runIf(mounted).each(["ordinary", "NODE_OPTIONS", "NODE_PATH", "foreign-args"])(
  "%s anchor entry refuses without consumption", fault => {
    const before = fs.readFileSync(original.data.descriptor.ledgerPath), env = current884AnchorEnvironment(original, "anchor-driver");
    if (fault === "NODE_OPTIONS") env.NODE_OPTIONS = "--no-warnings";
    if (fault === "NODE_PATH") env.NODE_PATH = "/untrusted";
    const args = current884AnchorNodeArgs(original, "anchor-driver"); if (fault === "foreign-args") args.push("--foreign");
    canary();
    try {
      const result = fault === "ordinary" ? spawnSync(process.execPath, args, { cwd: ROOT, env, encoding: "utf8", timeout: 30000 })
        : spawnSync("/usr/bin/sandbox-exec", ["-p", current884AccountingSandboxProfile(root), process.execPath, ...args],
          { cwd: ROOT, env, encoding: "utf8", timeout: 30000 });
      assert.notEqual(result.status, 0); assert.deepEqual(fs.readFileSync(original.data.descriptor.ledgerPath), before);
    } finally { fs.rmSync(root + "-forbidden.txt"); }
  });

it.runIf(mounted).each(["NODE_OPTIONS", "NODE_PATH", "PATH", "DYLD_INSERT_LIBRARIES", "accessor", "proxy",
  "foreign-credential", "transport-hash", "state-path", "proof-path", "page-log"])(
  "metadata %s refuses in the parent before startup or credential reads", fault => {
    const c = structuredClone(original), before = fs.readFileSync(original.data.descriptor.ledgerPath);
    let callbacks = 0, savedMetadata;
    const env = c.anchor.watcherEnvironment;
    if (["NODE_OPTIONS", "NODE_PATH", "PATH", "DYLD_INSERT_LIBRARIES"].includes(fault)) env[fault] = "--import /never-open-this/startup.mjs";
    if (fault === "accessor") Object.defineProperty(env, "CATALOG_WATCHER_TRANSPORT_SIGNING_KEY_PATH", {
      enumerable: true, get() { callbacks++; throw new Error("TEST_ACCESSOR_CALLED"); } });
    if (fault === "proxy") c.anchor.watcherEnvironment = new Proxy(env, {
      ownKeys() { callbacks++; throw new Error("TEST_PROXY_CALLED"); } });
    if (fault === "transport-hash") env.CATALOG_WATCHER_TRANSPORT_TRUST_STORE_SHA256 = "a".repeat(64);
    if (fault === "state-path") c.anchor.stateRoot = "/never-open-this/state";
    if (fault === "proof-path") c.anchor.proofPath = "/never-open-this/accounting.json";
    if (fault === "page-log") c.anchor.pageLog = "/never-open-this/requests.jsonl";
    if (fault === "foreign-credential") {
      const file = c.anchor.registrationMetadata;
      savedMetadata = fs.readFileSync(file);
      const metadata = JSON.parse(savedMetadata);
      metadata.transport.signingKeyPath = "/never-open-this/credential.json";
      env.CATALOG_WATCHER_TRANSPORT_SIGNING_KEY_PATH = metadata.transport.signingKeyPath;
      fs.writeFileSync(file, JSON.stringify(metadata) + "\n");
    }
    try {
      for (const role of ["registration-driver", "anchor-driver", "anchor"]) {
        assert.throws(() => current884AnchorEnvironment(c, role), /ANCHOR_(WATCHER|OWNED)/);
      }
      assert.throws(() => launchCurrent884Anchor({ context: c }), /ANCHOR_(WATCHER|OWNED)/);
      assert.equal(callbacks, 0);
      assert.deepEqual(fs.readFileSync(original.data.descriptor.ledgerPath), before);
    } finally { if (savedMetadata) fs.writeFileSync(c.anchor.registrationMetadata, savedMetadata); }
  });

it.runIf(mounted)("original production capture/launcher/accounting evaluates actual stagedrun and publishes bounded FULL", () => {
  canary();
  try {
    const result = launchCurrent884Anchor(prepared);
    assert.equal(result.status, 0, result.stdout + result.stderr); assert.match(result.stdout, /CURRENT884_ACTUAL_ANCHOR_FULL/);
    const line = result.stdout.split("\n").find(row => row.startsWith("CURRENT884_ACTUAL_ANCHOR_FULL "));
    const receipt = JSON.parse(line.slice("CURRENT884_ACTUAL_ANCHOR_FULL ".length));
    assert.ok(receipt.beforeStarts >= 888); assert.ok(receipt.afterStarts >= receipt.beforeStarts + 2 && receipt.afterStarts <= receipt.beforeStarts + 4);
    assert.equal(receipt.proofInstalled, true); assert.equal(receipt.authorizedStarts, 0); assert.equal(receipt.G3Qualified, false);
    assert.equal(setup.registrationDomain, "PRODUCTION_NATIVE_INGRESS_WITH_TEST_TRUST_OFFLINE_PAGES");
    console.log(result.stdout);
  } finally { fs.rmSync(root + "-forbidden.txt"); }
}, 120000);

it.runIf(mounted)("native renewal and readonly observer resolve the original current341 selected two records", () => {
  canary();
  try {
    const priorStarts = fs.readFileSync(original.data.descriptor.ledgerPath, "utf8").trim().split("\n")
      .map(line => JSON.parse(line)).filter(row => row.type === "START").length;
    if (priorStarts === 888) {
      const capture = launchCurrent884Anchor(prepared);
      assert.equal(capture.status, 0, "ACCEPTED_INITIAL_CAPTURE_REFUSED");
    } else assert.equal(priorStarts, 890, "NATIVE_PREPARATION_PREFIX_CHANGED");
    const opening = fs.readFileSync(original.data.descriptor.ledgerPath);
    const result = launchCurrent884NativeRenewal(prepared);
    const publicLines = result.stdout.split("\n").filter(line => /^CURRENT884_(?:ORIGINAL_NATIVE_ASSEMBLY|NATIVE_ASSEMBLY_REFUSED|NATIVE_ORIGINAL_ACTUAL_LEDGER_REFUSED|NATIVE_REGISTRATION_REFUSED) /.test(line));
    console.log(publicLines.join("\n"));
    assert.ok(publicLines.some(line => line.startsWith("CURRENT884_NATIVE_ORIGINAL_ACTUAL_LEDGER_REFUSED ")));
    assert.equal(result.status, 0, publicLines.join("\n") || "FIXED_NATIVE_ENTRY_REFUSED");
    const line = publicLines.find(row => row.startsWith("CURRENT884_ORIGINAL_NATIVE_ASSEMBLY "));
    assert.ok(line); const receipt = JSON.parse(line.slice("CURRENT884_ORIGINAL_NATIVE_ASSEMBLY ".length));
    assert.equal(receipt.beforeStarts, 890); assert.equal(receipt.afterStarts, 892);
    assert.equal(receipt.readerAccepted, true); assert.equal(receipt.bindingCount, 2);
    assert.equal(receipt.nativeAccounting.recordDenominator, 341); assert.equal(receipt.nativeAccounting.eligibleRecordCount, 2);
    assert.equal(receipt.nativeAccounting.unavailableRecordCount, 339); assert.equal(receipt.G3Qualified, false);
    assert.equal(receipt.readonlySelected.recordDenominator, 341);
    assert.deepEqual(receipt.readonlySelected.recordIds.slice().sort(), [
      "rewards-card:onepay-cashrewards-world-mastercard", "rewards-card:paypal-cashback-mastercard",
    ]);
    assert.match(receipt.readonlySelected.observationCanonicalHash, /^[a-f0-9]{64}$/);
    assert.equal(receipt.readonlySelected.executionAuthority, false); assert.equal(receipt.readonlySelected.claimAllowed, false);
    assert.equal(receipt.readonlySelected.authenticatedProductionProvider, false);
    assert.equal(receipt.readonlySelected.liveCurrentnessQualified, false);
    assert.equal(receipt.authorizedStarts, 0);
    assert.ok(fs.readFileSync(original.data.descriptor.ledgerPath).subarray(0, opening.length).equals(opening));
  } finally { fs.rmSync(root + "-forbidden.txt"); }
}, 180000);

it.runIf(mounted).each(["supervisor", "authority", "argv"])("native %s substitution refuses without starts", fault => {
  const c = structuredClone(original), before = fs.readFileSync(original.data.descriptor.ledgerPath);
  if (fault === "supervisor") c.anchor.nativeAssembly.supervisor = "TEST-foreign-supervisor";
  if (fault === "authority") c.anchor.nativeAssembly.operationalAuthorization = true;
  save(c); canary();
  try {
    const args = current884AnchorNodeArgs(c, "native-driver"); if (fault === "argv") args.push("--qualification");
    const result = fault === "argv" ? spawnSync("/usr/bin/sandbox-exec",
      ["-p", current884AnchorSandboxProfile(c, "native-driver"), process.execPath, ...args],
      { cwd: ROOT, env: current884AnchorEnvironment(c, "native-driver"), encoding: "utf8", timeout: 30000 })
      : launchCurrent884NativeRenewal({ context: c });
    assert.notEqual(result.status, 0); assert.deepEqual(fs.readFileSync(original.data.descriptor.ledgerPath), before);
  } finally { save(original); fs.rmSync(root + "-forbidden.txt"); }
}, 30000);

it("scoped role construction refuses an unprepared owner", () => {
  assert.throws(() => current884ScopedNodeArgs({ anchor: {} }, "scoped-driver"), /SCOPED_(?:ROLE|OWN_PATH)_REFUSED/);
  assert.throws(() => current884ScopedNodeArgs({ anchor: {} }, "foreign-role"), /SCOPED_ROLE_REFUSED/);
});
it.runIf(mounted && scopedOnly).each(["ordinary", "NODE_OPTIONS", "NODE_PATH", "foreign-argv", "foreign-cwd", "extra-env"])(
  "scoped fixed %s startup refuses without consumption", fault => {
    const before = fs.readFileSync(original.data.descriptor.ledgerPath);
    const args = current884ScopedNodeArgs(original, "scoped-driver"), env = current884ScopedEnvironment(original, "scoped-driver");
    if (fault === "NODE_OPTIONS") env.NODE_OPTIONS = "--no-warnings";
    if (fault === "NODE_PATH") env.NODE_PATH = "/never-use-this";
    if (fault === "extra-env") env.CC_TEST_ESCAPE = "1";
    if (fault === "foreign-argv") args.push("--qualification");
    canary();
    try {
      const result = fault === "ordinary" ? spawnSync(process.execPath, args, { cwd: ROOT, env, encoding: "utf8", timeout: 30000 })
        : spawnSync("/usr/bin/sandbox-exec", ["-p", current884ScopedSandboxProfile(original, "scoped-driver"),
          process.execPath, ...args], { cwd: fault === "foreign-cwd" ? "/" : ROOT, env, encoding: "utf8", timeout: 30000 });
      assert.notEqual(result.status, 0); assert.deepEqual(fs.readFileSync(original.data.descriptor.ledgerPath), before);
    } finally { fs.rmSync(root + "-forbidden.txt"); }
  }, 30000);
it.runIf(mounted && scopedOnly && !connectedDay)("original SCOPED wrapper and descendant use one honest producer ledger", () => {
  canary();
  try {
    const initial = launchCurrent884Anchor(prepared);
    assert.equal(initial.status, 0, initial.stdout + initial.stderr);
    const native = launchCurrent884NativeRenewal(prepared);
    const nativeLines = native.stdout.split("\n").filter(line => /^CURRENT884_(?:ORIGINAL_NATIVE_ASSEMBLY|NATIVE_ASSEMBLY_REFUSED|NATIVE_REGISTRATION_REFUSED) /.test(line));
    console.log(nativeLines.join("\n")); assert.equal(native.status, 0, nativeLines.join("\n") || native.stderr);
    const result = launchCurrent884ScopedRuntime(prepared);
    const lines = result.stdout.split("\n").filter(line => /^CURRENT884_(?:ORIGINAL_SCOPED_RUNTIME|SCOPED_RUNTIME_REFUSED|SCOPED_RUNTIME_PROGRESS) /.test(line));
    console.log(lines.join("\n"));
    if (result.status !== 0) {
      const stateFile = path.join(root, "maintenance/scoped-occurrences.json");
      const rows = fs.existsSync(stateFile) ? JSON.parse(fs.readFileSync(stateFile)).rows : [];
      const processFile = path.join(root, "scoped-processes.jsonl");
      const children = fs.existsSync(processFile) ? fs.readFileSync(processFile, "utf8").trim().split("\n").filter(Boolean).map(JSON.parse) : [];
      const progressFile = path.join(root, "scoped-child-association-progress.jsonl");
      const progress = fs.existsSync(progressFile) ? fs.readFileSync(progressFile, "utf8").trim().split("\n").filter(Boolean).map(JSON.parse) : [];
      const starts = fs.readFileSync(original.data.descriptor.ledgerPath, "utf8").trim().split("\n").filter(Boolean)
        .map(JSON.parse).filter(row => row.type === "START").length;
      console.log("CURRENT884_SCOPED_RUNTIME_FAILURE_STATE " + JSON.stringify({ status: result.status,
        signal: result.signal, errorCode: result.error?.code, testStarts: starts, children: children.map(row => row.role), progress,
        rows: rows.map(row => ({ id: row.id, status: row.status, inventory: Boolean(row.inventoryBinding),
          hasExecution: Boolean(row.executionEvidence), hasReport: Boolean(row.report) })) }));
    }
    assert.equal(result.status, 0, lines.join("\n") || result.stderr);
    const line = lines.find(row => row.startsWith("CURRENT884_ORIGINAL_SCOPED_RUNTIME "));
    assert.ok(line); const receipt = JSON.parse(line.slice("CURRENT884_ORIGINAL_SCOPED_RUNTIME ".length));
    assert.equal(receipt.beforeStarts, 890); assert.equal(receipt.afterStarts, 892);
    assert.deepEqual(receipt.groupStarts, [1, 1]);
    assert.deepEqual(receipt.children.map(row => row.role), ["scoped-wrapper", "scoped-run"]);
    assert.equal(receipt.code, 0); assert.equal(receipt.occurrenceStatus, "COMPLETED");
    assert.equal(receipt.reportDenominator, 341);
    assert.equal(receipt.durable341WorkerAssociation, "LOCAL_TEST_PAIRED_ASSOCIATION_REAL_ROUTE_SQL_REOPEN");
    assert.equal(receipt.durableWorker.readOnlyReopen, true);
    assert.equal(receipt.durableWorker.reports, 1);
    assert.equal(receipt.reportAssociationRefusals, 4);
    assert.equal(receipt.production341PredicateQualified, false);
    assert.deepEqual(receipt.capabilityRefusals, { beforeClaim: 6, afterCompletion: 1 });
    assert.equal(receipt.compiled.accounting.recordDenominator, 341);
    assert.equal(receipt.compiled.accounting.eligibleRecordCount, 2);
    assert.equal(receipt.authorizedStarts, 0); assert.equal(receipt.counted, false);
  } finally { fs.rmSync(root + "-forbidden.txt"); }
}, 360000);

it.runIf(mounted && scopedOnly && connectedDay && !originalStartupTest && !originalFullTest)("signed current341 TEST day connects capture native Worker outbox and recovery", () => {
  canary();
  try {
    const initial = launchCurrent884Anchor(prepared);
    assert.equal(initial.status, 0, initial.stdout + initial.stderr);
    const result = launchCurrent884NativeRenewal(prepared);
    const lines = result.stdout.split("\n").filter(line => /^CURRENT884_(?:CONNECTED_TEST_DAY|CONNECTED_CHILD_BOUNDARY|ORIGINAL_SCOPED_RUNTIME|ORIGINAL_NATIVE_ASSEMBLY|NATIVE_ASSEMBLY_REFUSED|SCOPED_RUNTIME_REFUSED|SCOPED_RUNTIME_PROGRESS) /.test(line));
    console.log(lines.join("\n"));
    assert.equal(result.status, 0, lines.join("\n") || result.stderr);
    const read = prefix => { const line = lines.find(row => row.startsWith(prefix + " ")); assert.ok(line); return JSON.parse(line.slice(prefix.length + 1)); };
    const day = read("CURRENT884_CONNECTED_TEST_DAY"), scoped = read("CURRENT884_ORIGINAL_SCOPED_RUNTIME");
    const boundary = read("CURRENT884_CONNECTED_CHILD_BOUNDARY");
    assert.equal(boundary.refusals, 12); assert.equal(boundary.hooks, 0);
    assert.equal(boundary.repeatedDispatchRefused, true); assert.equal(boundary.counted, false);
    const native = read("CURRENT884_ORIGINAL_NATIVE_ASSEMBLY");
    assert.equal(native.readonlySelected.recordDenominator, 341);
    assert.deepEqual([...native.readonlySelected.recordIds].sort(),
      ["rewards-card:onepay-cashrewards-world-mastercard", "rewards-card:paypal-cashback-mastercard"]);
    assert.equal(native.readonlySelected.claimAllowed, false);
    assert.equal(native.readonlySelected.liveCurrentnessQualified, false);
    assert.equal(day.canonicalClaimSchema, 3); assert.equal(day.fullSignedReceiptRetained, true);
    assert.equal(day.presenceIntentRetained, true); assert.equal(day.nonceBurnRetained, true);
    assert.equal(day.repeatedPresenceRefused, true); assert.equal(day.nativeApprovalInvoked, false);
    assert.equal(day.signingReservations, 2); assert.equal(day.repeatedExecutions, 0);
    assert.equal(day.terminalState, "REVIEW_REQUIRED"); assert.equal(day.stoppedAt, "PRODUCTION_RUN_RECEIPT_REQUIRED");
    assert.equal(day.recoveryLedgerUnchanged, true); assert.equal(day.counted, false); assert.equal(day.humanPresenceQualified, false);
    assert.equal(scoped.beforeStarts, 890); assert.equal(scoped.afterStarts, 892);
    assert.deepEqual(scoped.groupStarts, [1, 1]);
    assert.equal(scoped.compiled.accounting.recordDenominator, 341); assert.equal(scoped.compiled.accounting.eligibleRecordCount, 2);
    assert.equal(scoped.reportDenominator, 341); assert.equal(scoped.durableWorker.readOnlyReopen, true);
    assert.equal(scoped.durableWorker.reports, 1); assert.equal(scoped.durableWorker.outbox, 1);
    assert.equal(scoped.production341PredicateQualified, false); assert.equal(scoped.operationalAuthorization, false);
  } finally { fs.rmSync(root + "-forbidden.txt"); }
}, 420000);

it.runIf(!mounted)("report association refuses forged capabilities without a runtime owner", async () => {
  const { issueCurrent341ScopedReportAssociation, resolveCurrent341ScopedReportAssociation } =
    await import("./test-helpers/scoped-qualification-bootstrap.mjs");
  for (const fake of [undefined, {}, { evidence: "TEST_SERIALIZED" }]) {
    await assert.rejects(issueCurrent341ScopedReportAssociation(fake), /SCOPED_TEST_EXECUTION_CAPABILITY_REQUIRED/);
    await assert.rejects(resolveCurrent341ScopedReportAssociation(fake), /SCOPED_TEST_REPORT_CAPABILITY_REQUIRED/);
  }
});
it.runIf(!mounted)("report read lookup refuses caller accessors and proxy before side effects", async () => {
  const { current341ScopedTestExecutionHash, reconstructCurrent341ScopedChildReadAssociation } =
    await import("./test-helpers/scoped-qualification-bootstrap.mjs");
  let touched = 0;
  const accessor = {};
  Object.defineProperty(accessor, "authorityHash", { get() { touched++; throw new Error("CALLER_GETTER"); } });
  const proxy = new Proxy({}, { get() { touched++; throw new Error("CALLER_PROXY"); } });
  for (const value of [accessor, proxy])
    assert.throws(() => current341ScopedTestExecutionHash(value), /SCOPED_TEST_OWN_DATA_REQUIRED/);
  assert.equal(touched, 0);
  assert.throws(() => current341ScopedTestExecutionHash({}), /SCOPED_TEST_REPORT_ASSOCIATION_REQUIRED/);
  await assert.rejects(reconstructCurrent341ScopedChildReadAssociation(), /SCOPED_TEST_REPORT_CHILD_REQUIRED/);
});
it.each(["accessor", "proxy", "foreign-descriptor", "foreign-ledger"])("scoped %s input refuses before private reads", fault => {
  let calls = 0;
  const input = { root: "/never-read-this", anchor: { scopedOwner: { profile: "OPAQUE_POSTSTAGE_SCOPED_RUNTIME_ONLY" } } };
  if (fault === "accessor") Object.defineProperty(input, "anchor", { get() { calls++; throw new Error("CALLER_GETTER"); } });
  const supplied = fault === "proxy" ? new Proxy(input, { get() { calls++; throw new Error("CALLER_PROXY"); } }) : input;
  if (fault === "foreign-descriptor") input.anchor.descriptorFile = "/never-read-this/descriptor.json";
  if (fault === "foreign-ledger") input.anchor.ledgerPath = "/never-read-this/ledger.jsonl";
  assert.throws(() => current884ScopedNodeArgs(supplied, "scoped-wrapper"), /SCOPED_OWN_(?:CONTEXT|PATH)_REFUSED/);
  assert.equal(calls, 0);
});


it.runIf(mounted && scopedOnly && connectedDay && originalStartupTest)("original current341 configured child FAILED startup holds with complete SQL files and zero extra STARTs", () => {
  canary();
  try {
    const result = launchCurrent884NativeRenewal(prepared);
    const line = result.stdout.split("\n").find(value => value.startsWith("CURRENT884_ORIGINAL_STARTUP_TEST "));
    assert.equal(result.status, 0, result.stdout + result.stderr); assert.ok(line, result.stdout + result.stderr);
    const evidence = JSON.parse(line.slice("CURRENT884_ORIGINAL_STARTUP_TEST ".length));
    if (originalStartupFault === "NONE") {
      assert.equal(evidence.comparison.status, "VALIDATED_HELD"); assert.equal(evidence.comparison.sqlAndFilesExact, true);
    } else { assert.equal(evidence.comparison, null); assert.notEqual(evidence.stoppedAt, "K1_TEST_STARTUP_HELD"); }
    assert.equal(evidence.fault, originalStartupFault); assert.equal(evidence.replacementCaptureRefused, true);
    assert.equal(evidence.appendedStarts, 0); assert.equal(evidence.additionalNetworkCalls, 0);
    assert.equal(evidence.repeatedOwnerRefused, true); assert.equal(evidence.repeatedCaptureRefused, true);
    assert.equal(evidence.counted, false); assert.equal(evidence.executionAuthority, false);
    assert.equal(fs.readFileSync(root + "-forbidden.txt", "utf8"), "TEST_BOUNDARY_CANARY");
    console.log(line);
  } finally { fs.rmSync(root + "-forbidden.txt", { force: true }); }
}, 180000);

it.runIf(mounted && scopedOnly && connectedDay && originalFullTest && !originalFullRenewalTest)("original current341 configured FULL retains diagnostics and holds after direct unsigned assembly", async () => {
  canary();
  try {
    const result = launchCurrent884NativeRenewal(prepared);
    const line = result.stdout.split("\n").find(value => value.startsWith("CURRENT884_ORIGINAL_FULL_TEST "));
    assert.equal(result.status, 0, result.stdout + result.stderr); assert.ok(line, result.stdout + result.stderr);
    const evidence = JSON.parse(line.slice("CURRENT884_ORIGINAL_FULL_TEST ".length));
    assert.equal(evidence.diagnosticFile, path.join(root, "original-full-TEST-diagnostic.json"));
    const { current884FullPublicDiagnostic } = await import("./test-helpers/current884-full-public-diagnostic.mjs");
    const bytes = current884FullPublicDiagnostic(fs.readFileSync(evidence.diagnosticFile));
    const { scanGeneratedContent } = await import("./scan-generated-content.mjs");
    scanGeneratedContent("original-full-TEST-diagnostic.json", bytes.toString("utf8"));
    const output = process.env.CURRENT884_ORIGINAL_FULL_DIAGNOSTIC_OUTPUT;
    assert.equal(typeof output, "string");
    assert.equal(path.dirname(output), fs.realpathSync(evidenceRoot));
    fs.writeFileSync(output, bytes, { flag: "wx", mode: 0o600 });
    assert.equal(evidence.unsignedDiagnosticFile, path.join(root, "original-full-TEST-unsigned-assembly.json"));
    const unsignedBytes = fs.readFileSync(evidence.unsignedDiagnosticFile), unsigned = JSON.parse(unsignedBytes);
    assert.equal(unsigned.type, "DIRECT_PRIVATE_FULL_UNSIGNED_ASSEMBLY_TEST_ONLY");
    assert.equal(unsigned.route, "DIRECT_PRIVATE_FULL_COMPLETION"); assert.equal(unsigned.sameAuthenticatedOwnerObserved, true);
    for (const key of ["normalRenewalRouteConnected", "ownerContinuationAllowed", "executionAuthority", "captureAllowed", "counted"]) assert.equal(unsigned[key], false);
    assert.equal(unsigned.attemptId, evidence.attemptId); assert.equal(unsigned.evaluation.clockInputs, 12);
    const assembly = unsigned.component;
    assert.equal(assembly.nativeAssemblyReached, true); assert.equal(assembly.unsignedBindings, 2);
    const { A6_PILOT_SCOPES } = await import("../shared/a6PilotScopes.js");
    assert.deepEqual([...assembly.recordIds].sort(), [...A6_PILOT_SCOPES.EXACT_TWO_RECORD_CAPTURE_PAYPAL_ONEPAY.recordIds].sort());
    assert.equal(assembly.heldBeforeSigningReservation, true); assert.equal(assembly.evaluationClockInputs, 12);
    assert.match(assembly.unsignedBridgeHash, /^[a-f0-9]{64}$/);
    for (const key of ["signingReservations", "signatures"]) assert.equal(assembly[key], 0);
    for (const key of ["releaseWritten", "completeSqlAndFiles", "inputOwnerProvenanceQualified", "ownerContinuationAllowed", "executionAuthority", "captureAllowed", "counted"]) assert.equal(assembly[key], false);
    const safeUnsigned = { type: unsigned.type, route: unsigned.route, attemptId: unsigned.attemptId,
      sameAuthenticatedOwnerObserved: true, normalRenewalRouteConnected: false, ownerClosed: true,
      unsignedBindings: 2, unsignedBridgeHash: assembly.unsignedBridgeHash, evaluationClockInputs: 12,
      signingReservations: 0, signatures: 0, releaseWritten: false, ownerContinuationAllowed: false,
      executionAuthority: false, captureAllowed: false, counted: false,
      privateSummarySha256: crypto.createHash("sha256").update(unsignedBytes).digest("hex") };
    const safeUnsignedBytes = JSON.stringify(safeUnsigned) + "\n";
    scanGeneratedContent("original-full-TEST-unsigned-assembly.json", safeUnsignedBytes);
    fs.writeFileSync(output + ".unsigned-assembly.json", safeUnsignedBytes, { flag: "wx", mode: 0o600 });
    assert.equal(evidence.stoppedAt, "K1_TEST_FULL_DIAGNOSTIC_HELD");
    assert.equal(evidence.sqlAndFilesExact, true);
    for (const flag of ["executionAuthority", "captureAllowed", "counted", "operationalAuthorization", "humanPresenceQualified"])
      assert.equal(evidence[flag], false, flag);
    for (const flag of ["retentionObserved", "ownerClosed", "repeatedOwnerRefused", "repeatedCaptureRefused", "durableIntentAndNonceRetained"])
      assert.equal(evidence[flag], true, flag);
    assert.ok(evidence.appendedStarts >= 2 && evidence.appendedStarts <= 4);
    assert.equal(fs.readFileSync(root + "-forbidden.txt", "utf8"), "TEST_BOUNDARY_CANARY");
    console.log(line);
  } finally { fs.rmSync(root + "-forbidden.txt", { force: true }); }
}, 180000);

it.runIf(mounted && scopedOnly && connectedDay && originalFullTest && originalFullRenewalTest && !originalFullRegistrationTest)(originalFullSigningTest ? "original current341 configured FULL signs TEST records and reads release before registration HOLD" : "original current341 configured FULL reaches normal renewal and holds before reservation", async () => {
  canary();
  try {
    const result = launchCurrent884NativeRenewal(prepared);
    const line = result.stdout.split("\n").find(value => value.startsWith("CURRENT884_ORIGINAL_FULL_TEST "));
    assert.equal(result.status, 0, result.stdout + result.stderr); assert.ok(line, result.stdout + result.stderr);
    const evidence = JSON.parse(line.slice("CURRENT884_ORIGINAL_FULL_TEST ".length));
    assert.equal(evidence.normalDiagnosticFile, path.join(root, originalFullSigningTest ? "original-full-TEST-signed-renewal.json" : "original-full-TEST-normal-renewal.json"));
    const bytes = fs.readFileSync(evidence.normalDiagnosticFile), summary = JSON.parse(bytes);
    assert.equal(summary.type, originalFullSigningTest ? "ORIGINAL_FULL_NORMAL_RENEWAL_SIGNED_CONFIGURED_TEST_HELD" : "ORIGINAL_FULL_NORMAL_RENEWAL_CONFIGURED_TEST_HELD");
    assert.equal(summary.stoppedAt, originalFullSigningTest ? "DAY_K1_REGISTRATION_NOT_QUALIFIED" : "DAY_K1_SIGNING_NOT_QUALIFIED");
    assert.deepEqual(summary.comparison, { comparedTables: 23, artifactCount: 8, zeroDeletionPredicted: true });
    for (const flag of ["sameAuthenticatedOwnerObserved", "normalRenewalRouteConnected", "ownerClosed", "repeatedOwnerRefused",
      "repeatedCaptureRefused", "durableIntentAndNonceRetained"]) assert.equal(summary[flag], true);
    for (const flag of ["humanPresenceQualified", "executionAuthority", "captureAllowed", "counted"]) assert.equal(summary[flag], false);
    if (!originalFullSigningTest) assert.equal(summary.normalAssembly.unsignedBindings, 2);
    assert.equal(summary.normalAssembly.signingReservations, originalFullSigningTest ? 2 : 0);
    assert.equal(summary.normalAssembly.signatures, originalFullSigningTest ? 2 : 0);
    assert.equal(summary.normalAssembly.releaseWritten, originalFullSigningTest);
    if (originalFullSigningTest) { assert.equal(summary.normalAssembly.nativeReaderAccepted, true); assert.equal(summary.normalAssembly.heldBeforeRegistration, true); }
    assert.equal(summary.normalAssembly.predictedSqlOnly, true); assert.equal(summary.normalAssembly.evaluationClockInputs, originalFullSigningTest ? 22 : 12);
    assert.ok(summary.appendedStarts >= 2 && summary.appendedStarts <= 4);
    const { scanGeneratedContent } = await import("./scan-generated-content.mjs");
    scanGeneratedContent(originalFullSigningTest ? "original-full-TEST-signed-renewal.json" : "original-full-TEST-normal-renewal.json", bytes.toString("utf8"));
    const output = process.env.CURRENT884_ORIGINAL_FULL_DIAGNOSTIC_OUTPUT;
    assert.equal(typeof output, "string"); assert.equal(path.dirname(output), fs.realpathSync(evidenceRoot));
    fs.writeFileSync(output, bytes, { flag: "wx", mode: 0o600 });
    assert.equal(fs.readFileSync(root + "-forbidden.txt", "utf8"), "TEST_BOUNDARY_CANARY");
    console.log(line);
  } finally { fs.rmSync(root + "-forbidden.txt", { force: true }); }
}, 180000);


it.runIf(mounted&&scopedOnly&&connectedDay&&originalFullTest&&originalFullRegistrationTest)("original current341 same-owner lineage reaches registered native SCOPED and durable Worker before TEST HOLD",async()=>{
  canary();
  try {
    const result=launchCurrent884NativeRenewal(prepared),line=result.stdout.split("\n").find(value=>value.startsWith("CURRENT884_ORIGINAL_FULL_TEST "));
    assert.equal(result.status,0,result.stdout+result.stderr);assert.ok(line,result.stdout+result.stderr);
    const evidence=JSON.parse(line.slice("CURRENT884_ORIGINAL_FULL_TEST ".length));
    assert.equal(evidence.normalDiagnosticFile,path.join(root,"original-full-TEST-registration-scoped-worker.json"));
    const bytes=fs.readFileSync(evidence.normalDiagnosticFile),summary=JSON.parse(bytes);
    assert.equal(summary.type,"ORIGINAL_FULL_REGISTRATION_SCOPED_WORKER_CONFIGURED_TEST_HELD");
    assert.equal(summary.stoppedAt,"K1_TEST_SCOPED_WORKER_LINEAGE_HELD");
    assert.deepEqual(summary.comparison,{comparedTables:23,artifactCount:8,zeroDeletionPredicted:true});
    for(const flag of["sameOwnerLineageThroughConsumedHandoff","canonicalOwnerClosedBeforeScoped","durableIntentAndNonceRetained","repeatedOwnerRefused","repeatedCaptureRefused"])assert.equal(summary[flag],true);
    for(const flag of["completePostScopedSqlAndFiles","humanPresenceQualified","executionAuthority","captureAllowed","counted"])assert.equal(summary[flag],false);
    assert.equal(summary.normalAssembly.signingReservations,2);assert.equal(summary.normalAssembly.signatures,2);
    assert.equal(summary.normalAssembly.nativeReaderAccepted,true);assert.equal(summary.normalAssembly.heldBeforeRegistration,false);
    for(const flag of["registrationCompared","promoted","registrationProgress","canonicalOwnerClosed","handoffIssued"])assert.equal(summary.registration[flag],true);
    assert.equal(summary.registration.nativeRegistrationClockInputs,14);assert.equal(summary.registration.fullClosingStarts,888);
    assert.equal(summary.scoped.beforeStarts,888);assert.equal(summary.scoped.afterStarts,890);
    assert.equal(summary.scoped.occurrenceStatus,"COMPLETED");assert.equal(summary.scoped.reported,1);
    assert.equal(summary.scoped.recordDenominator,341);assert.equal(summary.scoped.eligibleRecords,2);assert.equal(summary.scoped.unavailableRecords,339);
    const privateChild=JSON.parse(fs.readFileSync(path.join(root,"scoped-wrapper-TEST-execution.json")));
    assert.equal(privateChild.type,"ORIGINAL_SCOPED_WRAPPER_CHILD_EXECUTION_TEST_ONLY");
    assert.equal(privateChild.code,0);assert.equal(privateChild.truncated,false);assert.equal(privateChild.spawnError,null);
    assert.equal(privateChild.sourceCommit,prepared.context.tuple.implementation.commit);
    assert.equal(privateChild.executionAuthority,false);assert.equal(privateChild.counted,false);
    assert.equal(crypto.createHash("sha256").update(fs.readFileSync(summary.scoped.canonicalLineage.file)).digest("hex"),summary.scoped.canonicalLineage.sha256);
    const{scanGeneratedContent}=await import("./scan-generated-content.mjs");scanGeneratedContent("original-full-TEST-registration-scoped-worker.json",bytes.toString("utf8"));
    const output=process.env.CURRENT884_ORIGINAL_FULL_DIAGNOSTIC_OUTPUT;
    assert.equal(typeof output,"string");assert.equal(path.dirname(output),fs.realpathSync(evidenceRoot));
    fs.writeFileSync(output,bytes,{flag:"wx",mode:0o600});
    assert.equal(fs.readFileSync(root+"-forbidden.txt","utf8"),"TEST_BOUNDARY_CANARY");console.log(line);
  }finally{fs.rmSync(root+"-forbidden.txt",{force:true});}
},420000);
