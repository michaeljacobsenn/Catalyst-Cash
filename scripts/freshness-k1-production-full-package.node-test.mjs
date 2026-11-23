// Synthetic packaging and refusal qualification only; never executes the retained native runtime.
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync, spawnSync } from "node:child_process";
import { once } from "node:events";
import { spawn } from "node:child_process";
import { after, before, test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { prepareK1ProductionFullPackage as prepare, readK1ProductionFullPackage as read } from "./freshness-k1-production-full-package.mjs";
import { originalFullTestInputOverlay, originalFullTestInputOverlayPackage } from "./freshness-k1-original-full-input-overlays.mjs";
import { ORIGINAL_FULL_MECHANICAL_PINS } from "./freshness-k1-original-full-mechanics.mjs";
import { EXECUTABLE_INPUTS, executableInputSourceBytes, productionExecutableInputSourceBytes } from "./executable-runtime-inputs.mjs";
import { createExactTuple, verifyExactTuple, exactTupleReference } from "./freshness-exact-tuple.mjs";
import { sha256Canonical } from "./catalog-maintenance-adapter-contracts.mjs";
import { observeK1ProductionOriginalFullInput as observe } from "./freshness-k1-production-full-observer.mjs";
const source = process.env.C214_READONLY_NATIVE_SOURCE;
const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const sha = value => crypto.createHash("sha256").update(value).digest("hex");
const observer = new URL("./freshness-k1-production-full-observer.mjs", import.meta.url).href;
let scratch, built, nativeVerifier, finalTuple, finalApi, finalBuilt, applicationRoot, implementationRoot;
before(async () => {
  scratch = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "c214-producer-components-")));
  if (source) {
    built = await prepare({ source, output: path.join(scratch, "new-package") });
    const verifierBytes = fs.readFileSync(path.join(source, "lib/runtime-package-integrity.mjs"));
    nativeVerifier = await import("data:text/javascript;base64," + verifierBytes.toString("base64"));
    // Minimal committed snapshots exercise the original exact-input machinery; no production adoption.
    implementationRoot = path.join(scratch, "isolated-implementation"); applicationRoot = path.join(scratch, "isolated-application");
    fs.mkdirSync(implementationRoot, { mode: 0o700 }); fs.mkdirSync(applicationRoot, { mode: 0o700 });
    const tupleSource = fs.readFileSync(new URL("./freshness-exact-tuple.mjs", import.meta.url), "utf8");
    const required = [...tupleSource.match(/const REQUIRED = (\[[\s\S]*?\]);/)[1].matchAll(/"([^"]+)"/g)].map(match => match[1]);
    const closed = ["scripts/freshness-k1-production-full-package.mjs", "scripts/freshness-k1-production-full-observer.mjs", "scripts/freshness-k1-production-registration-observer.mjs",
      "scripts/freshness-k1-production-scoped-observer.mjs", "scripts/freshness-k1-production-scoped-preload.mjs", "scripts/freshness-k1-production-observer-route.mjs",
      "scripts/freshness-k1-original-full-mechanics.mjs", "scripts/freshness-k1-original-full-input-contract.mjs",
      "scripts/freshness-k1-native-source-context.mjs",
      "scripts/runtime-patches/pilot-anchor/cohort-manifest.mjs",
      "scripts/runtime-patches/pilot-anchor/renewal-input-plan.mjs"];
    for (const relative of new Set([...required, ...closed, ...Object.values(EXECUTABLE_INPUTS)])) {
      const destination = path.join(implementationRoot, relative);
      fs.mkdirSync(path.dirname(destination), { recursive: true, mode: 0o700 });
      fs.copyFileSync(path.join(root, relative), destination);
    }
    fs.writeFileSync(path.join(applicationRoot, "isolated.txt"), "ISOLATED_APPLICATION\n", { flag: "wx" });
    const commit = directory => {
      execFileSync("git", ["-c", "core.hooksPath=/dev/null", "init", "-q", directory]);
      execFileSync("git", ["add", "--all"], { cwd: directory });
      execFileSync("git", ["-c", "core.hooksPath=/dev/null", "-c", "user.name=C214 component fixture",
        "-c", "user.email=c214@invalid.example", "commit", "-q", "-m", "Isolated exact tuple fixture [skip ci]"], { cwd: directory });
      return execFileSync("git", ["rev-parse", "HEAD"], { cwd: directory, encoding: "utf8" }).trim();
    };
    const implementationCommit = commit(implementationRoot), applicationCommit = commit(applicationRoot);
    finalTuple = createExactTuple({ applicationRoot, implementationRoot, applicationCommit, implementationCommit });
    finalApi = await import(pathToFileURL(path.join(implementationRoot, "scripts/freshness-k1-production-full-package.mjs")).href);
    finalBuilt = await finalApi.prepareK1ProductionFullPackage({ source, output: path.join(scratch, "final-tuple-package"),
      exactTuple: finalTuple, applicationRoot });

  }
});
after(() => { if (scratch) fs.rmSync(scratch, { force: true, recursive: true }); });
test("uninstalled identity tap preserves values and cannot create an owner", () => {
  for (const value of [null, 5, {}, ["unsupported"]]) assert.equal(observe("untrusted", value), value);
});
const requestShape = { schemaVersion: 1, domain: "ORIGINAL_FULL_PRODUCTION_OBSERVATION_V1",
  runtimeRoot: "/unopened/runtime", runtimeRootHash: "a".repeat(64), stateRoot: "/unopened/state",
  ledgerPath: "/unopened/ledger", proofPath: "/unopened/proof", sourceIds: ["one", "two"],
  sourceUrls: [{sourceId:"one",url:"https://one.invalid/"},{sourceId:"two",url:"https://two.invalid/"}],
  nonce: "b".repeat(64), openingStarts: 0, observationProtocolHash: "c".repeat(64) };
for (const [name, encoded, ipc, extra] of [
  ["absent request", undefined, false, {}], ["missing private IPC", "{}", false, {}],
  ["malformed", "{", true, {}], ["oversized", "x".repeat(4097), true, {}],
  ["TEST selector", "{}", true, { CC_K1_ORIGINAL_FULL_TEST: "1" }],
  ["foreign options", "{}", true, { NODE_OPTIONS: "--no-warnings" }],
  ["foreign domain", JSON.stringify({ domain: "ORIGINAL_FULL_DIAGNOSTIC_TEST_ONLY" }), true, {}],
  ...[["nonce array", {nonce:["b".repeat(64)]}], ["root hash array", {runtimeRootHash:["a".repeat(64)]}],
    ["protocol hash array", {observationProtocolHash:["c".repeat(64)]}], ["extra request key", {permit:true}],
    ["duplicate source URL", {sourceUrls:[{sourceId:"one",url:"https://one.invalid/"},{sourceId:"two",url:"https://one.invalid/"}]}],
    ["source URL mismatch", {sourceUrls:[{sourceId:"one",url:"https://one.invalid/"},{sourceId:"foreign",url:"https://two.invalid/"}]}],
    ["HTTP source", {sourceUrls:[{sourceId:"one",url:"http://one.invalid/"},{sourceId:"two",url:"https://two.invalid/"}]}]]
    .map(([name, changed])=>[name, JSON.stringify({...requestShape,...changed}), true, {}]),
]) test(name + " refuses before metadata or runtime evaluation", async () => {
  const code = 'import fs from "node:fs"; import {installK1ProductionOriginalFullProbe as install} from ' + JSON.stringify(observer) + ';'
    + 'let calls=0; for(const key of ["realpathSync","lstatSync","readFileSync"]) fs[key]=()=>{calls++;throw Error("NO_METADATA");};'
    + 'let result="RETURNED"; try {await install();}catch{result="REFUSED";}'
    + 'console.log(JSON.stringify({result,calls,arity:install.length}));if(process.connected)process.disconnect();';
  const env = { PATH: "/usr/bin:/bin", ...extra };
  if (encoded !== undefined) env.CC_K1_ORIGINAL_FULL_PRODUCTION = encoded;
  const child = spawn(process.execPath, ["--input-type=module", "-e", code], {
    env, stdio: ["ignore", "pipe", "pipe", ...(ipc ? ["ipc"] : [])], timeout: 5000,
  });
  let stdout = "", stderr = "";
  child.stdout.on("data", value => { stdout += value; }); child.stderr.on("data", value => { stderr += value; });
  const [status, signal] = await once(child, "close");
  assert.equal(status, 0, stderr); assert.equal(signal, null);
  assert.deepEqual(JSON.parse(stdout), { result: "REFUSED", calls: 0, arity: 0 });
});
test("builder rejects caller-selected transforms before source metadata", async () => {
  let calls = 0;
  await assert.rejects(prepare({ source: "/unavailable", output: "/unused", transform() { calls++; } }), /PACKAGE_REFUSED/);
  assert.equal(calls, 0);
});
test("extracted TEST mechanics preserve legacy executing bytes exactly", { skip: !source }, async () => {
  let legacy = execFileSync("git", ["show", "44d04b4ad621875093497b78b00989f136e5242c:scripts/freshness-k1-original-full-input-overlays.mjs"], { cwd: root, encoding: "utf8" });
  legacy = legacy.replace('new URL("./freshness-k1-original-full-preload.mjs", import.meta.url)',
    "new URL(" + JSON.stringify(new URL("./freshness-k1-original-full-preload.mjs", import.meta.url).href) + ")");
  legacy = legacy.replaceAll("new URL(import.meta.url)", "new URL(" + JSON.stringify(new URL("./freshness-k1-original-full-input-overlays.mjs", import.meta.url).href) + ")");
  const old = await import("data:text/javascript;base64," + Buffer.from(legacy).toString("base64"));
  const packageData = originalFullTestInputOverlayPackage(source);
  const mechanicsHash = sha(fs.readFileSync(new URL("./freshness-k1-original-full-mechanics.mjs", import.meta.url)));
  assert.equal(packageData.descriptor.mechanicsModuleSha256, mechanicsHash);
  assert.ok(packageData.modules.every(item => item.descriptor.mechanicsModuleSha256 === mechanicsHash));
  for (const relative of Object.keys(ORIGINAL_FULL_MECHANICAL_PINS)) {
    const value = fs.readFileSync(path.join(source, relative));
    assert.deepEqual(originalFullTestInputOverlay(relative, value).bytes, old.originalFullTestInputOverlay(relative, value).bytes, relative);
  }
});
test("new inactive package binds fixed modules, hashes and syntax without native execution", { skip: !source }, async () => {
  assert.deepEqual(await read(built.runtimeRoot), built);
  assert.notEqual(built.runtimeRootHash, built.sourceRootHash);
  assert.equal(built.active, false); assert.equal(built.executionAuthority, false); assert.equal(built.counted, false);
  assert.deepEqual(fs.readFileSync(path.join(built.runtimeRoot, "lib/full-window-context.mjs")),
    fs.readFileSync(new URL("./freshness-k1-native-source-context.mjs", import.meta.url)));
  for (const relative of Object.keys(ORIGINAL_FULL_MECHANICAL_PINS)) {
    const value = fs.readFileSync(path.join(built.runtimeRoot, relative)), text = value.toString();
    const checked = spawnSync(process.execPath, ["--input-type=module", "--check"], { input: value, encoding: "utf8" });
    assert.equal(checked.status, 0, checked.stderr);
    assert.equal(text.includes('k1-production-observer-route.mjs"'), true);
    assert.equal(text.includes("file:///"), false);
    if (relative === "run.mjs") {
      assert.match(text, /campaign\?\.finiteWindow === true \|\| process\.env\.CC_K1_ORIGINAL_FULL_PRODUCTION !== undefined\) throw new Error\("SCOPED_WINDOW_CONTEXT_REQUIRED"\);\s+return observeNativeSource\(\.\.\.args\);/u);
      assert.ok(text.includes("fullWindowSource(args, scheduler => observeNativeSource"));
    }
    if (relative === "lib/request-admission.mjs") {
      assert.ok(text.includes("campaign.finiteWindow ? consumeScopedReservation(url, sourceId, attemptId)"));
    }
    if (relative === "lib/secure-transport.mjs") {
      assert.ok(text.indexOf('_k1FullInput("https-hop-input"') < text.indexOf("finally { clearTimeout(timer); slot?.finish"));
      assert.ok(text.indexOf('_k1FullInput("https-final-input"') > text.indexOf("const visitedHosts"));
    }
  }
  assert.equal(nativeVerifier.verifyRuntimePackageIntegrity({ root: source }).rootHash, built.sourceRootHash);
  await assert.rejects(prepare({ source, output: path.dirname(built.runtimeRoot) }), /PACKAGE_REFUSED/);
});
test("fresh packaged installer latches refusal and preserves original release cleanup", { skip: !source }, async () => {
  const stateRoot = path.join(scratch, "isolated-child-state");
  const proofDirectory = path.join(stateRoot, "pilot-anchor-renewal", "capture-proofs");
  fs.mkdirSync(proofDirectory, { recursive: true, mode: 0o700 }); fs.chmodSync(stateRoot, 0o700);
  const ledgerPath = path.join(scratch, "isolated-empty-ledger");
  fs.writeFileSync(ledgerPath, "", { flag: "wx", mode: 0o600 });
  const request = { schemaVersion: 1, domain: "ORIGINAL_FULL_PRODUCTION_OBSERVATION_V1",
    runtimeRoot: built.runtimeRoot, runtimeRootHash: built.runtimeRootHash, stateRoot, ledgerPath,
    proofPath: path.join(proofDirectory, "new-proof.json"), sourceIds: ["isolated-one", "isolated-two"],
    sourceUrls: [{ sourceId: "isolated-one", url: "https://one.invalid/" }, { sourceId: "isolated-two", url: "https://two.invalid/" }],
    nonce: crypto.randomBytes(32).toString("hex"), openingStarts: 0, observationProtocolHash: built.observationProtocolHash };
  // Deliberate isolation substitution: an import-only child preloader exits before the native run entry.
  // Accounting is an inert refusal fixture, and no CatalogLedger or provider/HTTPS method is called.
  const code = 'import {installK1ProductionOriginalFullProbe as install,observeK1ProductionOriginalFullInput as observe} from '
    + JSON.stringify(pathToFileURL(path.join(built.runtimeRoot, "lib/k1-production-full-observer.mjs")).href) + ';'
    + 'const binding=await install(); binding.bindAccounting({ownedFullState(){return {phase:"UNBOUND"};},restore(){}});'
    + 'const {AtomicRunLock}=await import(' + JSON.stringify(pathToFileURL(path.join(built.runtimeRoot, "lib/control-plane.mjs")).href) + ');'
    + 'const lock=new AtomicRunLock(' + JSON.stringify(stateRoot) + ');lock.acquire();'
    + 'const value={raw:"unsupported"};if(observe("unsupported-kind",value)!==value)throw Error("IDENTITY_LOST");'
    + 'let refused=false;try{lock.acquire();}catch{refused=true;}if(!refused)throw Error("STICKY_REFUSAL_LOST");'
    + 'const disconnected=new Promise(resolve=>process.once("disconnect",resolve));lock.release();'
    + 'await disconnected;process.exit(process.exitCode??79);';
  const child = spawn(process.execPath, ["--import", "data:text/javascript;base64," + Buffer.from(code).toString("base64"),
    path.join(built.runtimeRoot, "run.mjs")], { env: { PATH: "/usr/bin:/bin", WATCHER_STATE_DIR: stateRoot,
      CC_ACQUISITION_LEDGER: ledgerPath, CATALYST_ANCHOR_ACCOUNTING_PROOF: request.proofPath,
      CC_K1_ORIGINAL_FULL_PRODUCTION: JSON.stringify(request) }, stdio: ["ignore", "pipe", "pipe", "ipc"], timeout: 5000 });
  const frames = []; let stderr = "";
  child.on("message", frame => frames.push(frame)); child.stderr.on("data", value => { stderr += value; });
  const [status, signal] = await once(child, "close");
  assert.equal(status, 79, stderr); assert.equal(signal, null); assert.equal(frames.length, 1);
  assert.equal(frames[0].type, "K1_ORIGINAL_FULL_OBSERVATION_PRODUCTION");
  assert.equal(frames[0].diagnosticError, "INPUT_OBSERVATION_REFUSED");
  assert.equal(frames[0].released, true); assert.equal(frames[0].ledgerClosed, false);
  assert.equal(frames[0].executionAuthority, false); assert.equal(frames[0].counted, false);
  assert.equal(fs.existsSync(path.join(stateRoot, ".run-lock")), false);
  assert.equal(fs.readFileSync(ledgerPath, "utf8"), ""); assert.equal(fs.existsSync(request.proofPath), false);
});
test("final verified tuple replaces only fixed provenance and exact executable inputs", { skip: !source }, async () => {
  const tuplePath = "lib/local-maintenance-inputs.json";
  const historical = fs.readFileSync(path.join(built.runtimeRoot, tuplePath));
  const replacement = fs.readFileSync(path.join(finalBuilt.runtimeRoot, tuplePath));
  assert.notDeepEqual(replacement, historical);
  assert.deepEqual(replacement, Buffer.from(JSON.stringify(finalTuple, null, 2) + "\n"));
  assert.equal(finalBuilt.sourceRootHash, built.sourceRootHash);
  assert.deepEqual(finalBuilt.untrustedLocalMaintenanceTuple, exactTupleReference(finalTuple));
  assert.equal(finalBuilt.localMaintenanceTupleTrusted, false);
  assert.deepEqual(await finalApi.readK1ProductionFullPackage(finalBuilt.runtimeRoot, { exactTuple: finalTuple, applicationRoot }), finalBuilt);
  const check = verifyExactTuple({ tuple: finalBuilt.untrustedLocalMaintenanceTuple, applicationRoot, implementationRoot,
    runtimeRoot: finalBuilt.runtimeRoot });
  assert.equal(check.implementationCommit, finalTuple.implementation.commit); assert.equal(check.authority, "NONE");
  const before = JSON.parse(fs.readFileSync(path.join(built.runtimeRoot, nativeVerifier.RUNTIME_PACKAGE_MANIFEST_NAME))).files;
  const after = JSON.parse(fs.readFileSync(path.join(finalBuilt.runtimeRoot, nativeVerifier.RUNTIME_PACKAGE_MANIFEST_NAME))).files;
  const expected = new Map(before.map(entry => [entry.path, entry.sha256]));
  const protocolPath = "k1-production-full-protocol.json";
  for (const [runtimeFile, sourceFile] of Object.entries(EXECUTABLE_INPUTS)) {
    const sourceBytes = fs.readFileSync(path.join(implementationRoot, sourceFile));
    expected.set("lib/k1-current-executable-basis/" + sourceFile, sha(sourceBytes));
    const executable = productionExecutableInputSourceBytes(runtimeFile, sourceBytes);
    if (runtimeFile === "lib/bounded-campaign.mjs") {
      assert.deepEqual(executableInputSourceBytes(runtimeFile, sourceBytes), sourceBytes);
      assert.notDeepEqual(executable, sourceBytes);
      assert.deepEqual(fs.readFileSync(path.join(finalBuilt.runtimeRoot, runtimeFile)), executable);
      const text = executable.toString("utf8");
      assert.ok(text.includes("get finiteWindow() { return authority.allocation?.schemaVersion === 6; }"));
      assert.ok(text.includes("campaign.finiteWindow ? reserveScopedWindowStart.bind(null, campaign) : admitBoundedWatcherStart"));
      assert.ok(text.indexOf("withA6ActiveAuthority({ root: floorRoot, authority }, () =>")
        < text.indexOf("campaign.finiteWindow ? reserveScopedWindowStart.bind"));
      const checked = spawnSync(process.execPath, ["--input-type=module", "--check"], { input: executable, encoding: "utf8" });
      assert.equal(checked.status, 0, checked.stderr);
    }
    expected.set(runtimeFile, sha(executable));
  }
  const cohortSource = "scripts/runtime-patches/pilot-anchor/cohort-manifest.mjs";
  const renewalSource = "scripts/runtime-patches/pilot-anchor/renewal-input-plan.mjs";
  for (const name of [cohortSource, renewalSource]) {
    expected.set("lib/k1-current-executable-basis/" + name, sha(fs.readFileSync(path.join(implementationRoot, name))));
  }
  expected.set("lib/pilot-renewal-input-plan.mjs", sha(fs.readFileSync(path.join(implementationRoot, renewalSource))));
  const cohort = fs.readFileSync(path.join(finalBuilt.runtimeRoot, "lib/pilot-cohort-manifest.mjs"), "utf8");
  assert.ok(cohort.includes("{captureOnly=false}={}"));
  assert.ok(cohort.includes("captureOnly?readPilotRenewalCapturePlan"));
  assert.ok(cohort.includes("servingAllowed:false,publicationAllowed:false"));
  assert.ok(cohort.includes(":applyRegisteredCatalogRecordDiscoveryOverlay(ledger,governedManifest,{required:true})"));
  // The separately sealed source basis keeps the original strict cohort byte-for-byte.
  assert.equal(sha(fs.readFileSync(path.join(implementationRoot, cohortSource))),
    sha(fs.readFileSync(path.join(source, "lib/pilot-cohort-manifest.mjs"))));
  expected.set("lib/pilot-cohort-manifest.mjs", sha(cohort));
  expected.set(tuplePath, sha(replacement));
  expected.set(protocolPath, sha(fs.readFileSync(path.join(finalBuilt.runtimeRoot, protocolPath))));
  assert.deepEqual(new Map(after.map(entry => [entry.path, entry.sha256])), expected);
  const protocol = JSON.parse(fs.readFileSync(path.join(finalBuilt.runtimeRoot, "k1-production-full-protocol.json")));
  assert.equal(protocol.localMaintenanceTuple.originalSha256, sha(historical));
  assert.equal(protocol.localMaintenanceTuple.replacementSha256, sha(replacement));
});
test("tuple binding requires both original roots and rejects a forged digest before output", { skip: !source }, async () => {
  const output = path.join(scratch, "refused-tuple-output");
  await assert.rejects(finalApi.prepareK1ProductionFullPackage({ source, output, exactTuple: finalTuple }));
  await assert.rejects(finalApi.prepareK1ProductionFullPackage({ source, output, applicationRoot }));
  await assert.rejects(finalApi.prepareK1ProductionFullPackage({ source, output, applicationRoot, exactTuple: {...finalTuple,digest:"0".repeat(64)} }));
  assert.equal(fs.existsSync(output), false);
});
test("tuple-byte tamper refuses even with rebuilt native manifest", { skip: !source }, async () => {
  const runtime = path.join(scratch, "tuple-byte-tamper"); fs.cpSync(finalBuilt.runtimeRoot, runtime, { recursive: true });
  fs.appendFileSync(path.join(runtime, "lib/local-maintenance-inputs.json"), " ");
  reseal(runtime); await assert.rejects(finalApi.readK1ProductionFullPackage(runtime));
});
test("self-consistent foreign tuple is untrusted and fails configured current binding", { skip: !source }, async () => {
  const runtime = path.join(scratch, "foreign-tuple"); fs.cpSync(finalBuilt.runtimeRoot, runtime, { recursive: true });
  const foreign = structuredClone(finalTuple); foreign.implementation.commit = "0".repeat(40);
  const {digest: _inputDigest,...inputBody} = foreign.implementation; foreign.implementation.digest = sha256Canonical(inputBody);
  const {digest: _tupleDigest,...tupleBody} = foreign; foreign.digest = sha256Canonical(tupleBody);
  const replacement = Buffer.from(JSON.stringify(foreign,null,2)+"\n");
  fs.writeFileSync(path.join(runtime,"lib/local-maintenance-inputs.json"),replacement);
  const protocolFile=path.join(runtime,"k1-production-full-protocol.json"), protocol=JSON.parse(fs.readFileSync(protocolFile));
  protocol.localMaintenanceTuple.replacementSha256=sha(replacement); protocol.localMaintenanceTuple.reference=exactTupleReference(foreign);
  fs.writeFileSync(protocolFile,JSON.stringify(protocol)+"\n"); reseal(runtime);
  const untrusted=await finalApi.readK1ProductionFullPackage(runtime);
  assert.equal(untrusted.localMaintenanceTupleTrusted,false);
  assert.equal(untrusted.untrustedLocalMaintenanceTuple.implementation.commit,foreign.implementation.commit);
  await assert.rejects(finalApi.readK1ProductionFullPackage(runtime,{exactTuple:finalTuple,applicationRoot}));
});
test("unrelated historical native-file rewrite remains refused after tuple resealing", { skip: !source }, async () => {
  const runtime=path.join(scratch,"unrelated-rewrite");fs.cpSync(finalBuilt.runtimeRoot,runtime,{recursive:true});
  fs.appendFileSync(path.join(runtime,"lib/roles.mjs"),"\n");reseal(runtime);
  await assert.rejects(finalApi.readK1ProductionFullPackage(runtime,{exactTuple:finalTuple,applicationRoot}));
});
test("actual application drift blocks configured tuple binding", { skip: !source }, async () => {
  const file=path.join(applicationRoot,"isolated.txt"), original=fs.readFileSync(file);
  fs.appendFileSync(file,"DRIFT\n");
  try {
    await assert.rejects(finalApi.readK1ProductionFullPackage(finalBuilt.runtimeRoot,{exactTuple:finalTuple,applicationRoot}));
    await assert.rejects(finalApi.prepareK1ProductionFullPackage({source,output:path.join(scratch,"drift-output"),exactTuple:finalTuple,applicationRoot}));
    assert.equal(fs.existsSync(path.join(scratch,"drift-output")),false);
  } finally {fs.writeFileSync(file,original);}
});
function copyPackage(label) {
  const destination = path.join(scratch, label);
  fs.cpSync(built.runtimeRoot, destination, { recursive: true });
  return destination;
}
function reseal(runtime) {
  const file = path.join(runtime, nativeVerifier.RUNTIME_PACKAGE_MANIFEST_NAME);
  fs.chmodSync(file, 0o600);
  fs.writeFileSync(file, JSON.stringify(nativeVerifier.buildRuntimePackageManifest(runtime), null, 2) + "\n");
  fs.chmodSync(file, 0o400);
}
for (const [name, mutate, seal] of [
  ["executed input drift", runtime => fs.appendFileSync(path.join(runtime, "run.mjs"), "\n"), false],
  ["foreign observer with rebuilt manifest", runtime => fs.appendFileSync(path.join(runtime, "lib/k1-production-full-observer.mjs"), "\n"), true],
  ["foreign fixed import with rebuilt manifest", runtime => {
    const file = path.join(runtime, "lib/secure-transport.mjs");
    fs.writeFileSync(file, fs.readFileSync(file, "utf8").replace("./k1-production-observer-route.mjs", "./foreign-observer.mjs"));
  }, true],
  ["SCOPED observer drift with rebuilt manifest", runtime => fs.appendFileSync(path.join(runtime, "lib/k1-production-scoped-observer.mjs"), "\n"), true],
  ["SCOPED IPC entry drift with rebuilt manifest", runtime => fs.appendFileSync(path.join(runtime, "tools/run-bounded-pilot.mjs"), "\n"), true],
  ["source basis drift with rebuilt manifest", runtime => fs.appendFileSync(path.join(runtime, "lib/k1-original-full-basis/run.mjs"), "\n"), true],
  ["extra file with rebuilt manifest", runtime => fs.writeFileSync(path.join(runtime, "extra.mjs"), "export {};\n"), true],
  ["missing file with rebuilt manifest", runtime => fs.unlinkSync(path.join(runtime, "run.mjs")), true],
  ["ignored native command-shim path", runtime => { fs.mkdirSync(path.join(runtime, "node_modules/.bin"), { recursive: true }); fs.writeFileSync(path.join(runtime, "node_modules/.bin/foreign"), "x"); }, false],
  ["package symlink", runtime => {
    const file = path.join(runtime, "lib/k1-production-full-observer.mjs");
    fs.unlinkSync(file); fs.symlinkSync(path.join(built.runtimeRoot, "lib/k1-production-full-observer.mjs"), file);
  }, false],
]) test(name + " refuses", { skip: !source }, async () => {
  const runtime = copyPackage(name.replaceAll(" ", "-"));
  mutate(runtime); if (seal) reseal(runtime);
  await assert.rejects(read(runtime));
});

test("new sealed SCOPED wrapper and native entry remain valid JavaScript", { skip: !source }, () => {
  for (const relative of ["tools/run-bounded-pilot.mjs","run.mjs","lib/k1-production-scoped-observer.mjs","lib/k1-production-observer-route.mjs"]) {
    const result=spawnSync(process.execPath,["--check",path.join(built.runtimeRoot,relative)],{encoding:"utf8"});
    assert.equal(result.status,0,result.stderr);
  }
});
test("packaged source refuses a finite campaign without the writer before admission", { skip: !source }, async () => {
  const load = relative => import(pathToFileURL(path.join(finalBuilt.runtimeRoot, relative)).href);
  const { observeSource } = await load("run.mjs");
  const { createRequestAdmissionControl } = await load("lib/request-admission.mjs");
  const namespace = fs.mkdtempSync(path.join(scratch, "finite-source-without-writer-"));
  const gate = createRequestAdmissionControl(namespace, { kind: "FULL", campaign: Object.freeze({ finiteWindow: true }), requestLimit: 4 });
  await assert.rejects(gate.source("TEST-source", () => observeSource()), /SCOPED_WINDOW_CONTEXT_REQUIRED/);
  assert.equal(gate.startedCount(), 0);
  assert.equal(gate.resolutionCount(), 0);
  assert.equal(fs.readFileSync(gate.journalPath, "utf8").trimEnd().split("\n").length, 1);
});
test("SCOPED production installation refuses an absent private IPC boundary", () => {
  const target=new URL("./freshness-k1-production-scoped-observer.mjs",import.meta.url).href;
  const result=spawnSync(process.execPath,["--input-type=module","-e",
    'const m=await import('+JSON.stringify(target)+');await m.installK1ProductionOriginalScopedProbe();'],
    {env:{PATH:process.env.PATH,CC_K1_ORIGINAL_SCOPED_PRODUCTION:"{}"},encoding:"utf8"});
  assert.notEqual(result.status,0);
  assert.match(result.stderr,/K1_PRODUCTION_SCOPED_OBSERVATION_REFUSED/);
});
