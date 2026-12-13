// Inactive AT-REST production packaging. Historical source identity never grants adoption or execution.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { verifyExactTuple, exactTupleReference } from "./freshness-exact-tuple.mjs";
import { C341_ISOLATED_RUNTIME_SOURCE, EXECUTABLE_INPUTS, c341IsolatedRuntimeTrust,
  productionExecutableInputSourceBytes } from "./executable-runtime-inputs.mjs";
import { sha256Canonical } from "./catalog-maintenance-adapter-contracts.mjs";
import { originalFullMechanicalInput, ORIGINAL_FULL_MECHANICAL_PINS } from "./freshness-k1-original-full-mechanics.mjs";
const HASH = value => crypto.createHash("sha256").update(value).digest("hex");
const SOURCE_ROOT = "d076e608b3a07c2bd9de4f435cb7cf33bd963db0037038f2dbf93475f850b123";
const VERIFIER = "7332985025c7a528a2c1aa70cdc4927f10a7eabab61560818039c04f4e9e97bd";
const MANIFEST = "runtime-package-manifest-v19.1.json", PROTOCOL = "k1-production-full-protocol.json";
const DOMAIN = "ORIGINAL_FULL_PRODUCTION_OBSERVATION_V1";
const TUPLE = "lib/local-maintenance-inputs.json";
const IMPLEMENTATION = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const PACKAGED = path.basename(path.dirname(fileURLToPath(import.meta.url))) === "lib";
const CLOSURE = Object.freeze({
  "freshness-k1-production-full-observer.mjs": "k1-production-full-observer.mjs",
  "freshness-k1-production-scoped-observer.mjs": "k1-production-scoped-observer.mjs",
  "freshness-k1-production-scoped-preload.mjs": "k1-production-scoped-preload.mjs",
  "freshness-k1-production-observer-route.mjs": "k1-production-observer-route.mjs",
  "freshness-k1-production-registration-observer.mjs": "k1-production-registration-observer.mjs",
  "freshness-k1-production-full-package.mjs": "freshness-k1-production-full-package.mjs",
  "freshness-k1-original-full-mechanics.mjs": "freshness-k1-original-full-mechanics.mjs",
  "freshness-k1-original-full-input-contract.mjs": "freshness-k1-original-full-input-contract.mjs",
  "freshness-k1-native-source-context.mjs": "full-window-context.mjs",
  "freshness-exact-tuple.mjs": "freshness-exact-tuple.mjs",
  "executable-runtime-inputs.mjs": "executable-runtime-inputs.mjs",
  "catalog-maintenance-adapter-contracts.mjs": "catalog-maintenance-adapter-contracts.mjs",
});
const PRODUCTION_INPUTS = Object.freeze({...EXECUTABLE_INPUTS,
  "lib/pilot-cohort-manifest.mjs":"scripts/runtime-patches/pilot-anchor/cohort-manifest.mjs",
  "lib/pilot-renewal-input-plan.mjs":"scripts/runtime-patches/pilot-anchor/renewal-input-plan.mjs",
});
const SCOPED_ENTRY = "tools/run-bounded-pilot.mjs";
const SCOPED_ENTRY_PIN = "e32ecf11fb8bbef8189e9db01443be23195925a1baa928e2934888d35b7e4520";
const TRANSFORMED_INPUTS = Object.freeze([...Object.keys(ORIGINAL_FULL_MECHANICAL_PINS), SCOPED_ENTRY]);
const refused = () => { throw new Error("K1_PRODUCTION_FULL_PACKAGE_REFUSED"); };
function canonical(root) {
  if (typeof root !== "string" || path.resolve(root) !== root || fs.realpathSync(root) !== root
    || !fs.lstatSync(root).isDirectory()) refused();
  return root;
}
function bytes(root, relative) {
  const target = path.join(root, relative), st = fs.lstatSync(target);
  if (!st.isFile() || st.isSymbolicLink() || st.nlink !== 1 || fs.realpathSync(target) !== target) refused();
  return fs.readFileSync(target);
}
function replace(text, before, after) {
  if (text.split(before).length !== 2) refused();
  return text.replace(before, after);
}
function closure() {
  const folder = path.dirname(fileURLToPath(import.meta.url)), packaged = path.basename(folder) === "lib";
  return Object.entries(CLOSURE).map(([source, destination]) => {
    let value = fs.readFileSync(path.join(folder, packaged ? destination : source));
    return { path: "lib/" + destination, bytes: value };
  });
}
function transform(relative, original) {
  if (relative === SCOPED_ENTRY) {
    if (HASH(original) !== SCOPED_ENTRY_PIN) refused();
    // Original manifest validation/argument translation stay ahead of the fixed IPC relay.
    return Buffer.from(replace(original.toString("utf8"),
      '  const child = spawn(process.execPath, [path.join(HERE, "..", "run.mjs"), ...forwarded], { stdio: "inherit", env: { ...process.env } });',
      '  const observed = process.env.CC_K1_ORIGINAL_SCOPED_PRODUCTION !== undefined;\n'
      + '  if (observed && (!process.connected || typeof process.send !== "function")) fail("private SCOPED IPC required");\n'
      + '  const child = spawn(process.execPath, [...(observed ? ["--import", path.join(HERE, "..", "lib/k1-production-scoped-preload.mjs")] : []), path.join(HERE, "..", "run.mjs"), ...forwarded], { stdio: observed ? ["inherit", "inherit", "inherit", "ipc"] : "inherit", env: { ...process.env } });\n'
      + '  if (observed) {\n'
      + '    const request = JSON.parse(process.env.CC_K1_ORIGINAL_SCOPED_PRODUCTION);\n'
      + '    process.send({ schemaVersion: 1, type: "K1_ORIGINAL_SCOPED_NATIVE_CHILD_PRODUCTION", nonce: request.nonce, pid: process.pid, ppid: process.ppid, childPid: child.pid, atRestRuntimeRootHash: request.runtimeRootHash, observationProtocolHash: request.observationProtocolHash });\n'
      + '    process.on("message", (frame, handle) => { if (handle) { handle.destroy?.(); child.kill("SIGTERM"); process.exitCode = 79; } else if (child.connected) child.send(frame); });\n'
      + '    child.on("message", (frame, handle) => { if (handle) { handle.destroy?.(); child.kill("SIGTERM"); process.exitCode = 79; } else if (process.connected) process.send(frame); });\n'
      + '    process.once("disconnect", () => { if (child.exitCode === null) child.kill("SIGTERM"); });\n'
      + '    child.once("close", () => { if (process.connected) process.disconnect(); });\n'
      + '  }'));
  }
  let text = originalFullMechanicalInput(relative, original);
  if (relative === "run.mjs") {
    text = replace(text,"const cohort = pilotCohortManifest(activeLedger, baseManifest, pilotManifest);",
      "const cohort = pilotCohortManifest(activeLedger, baseManifest, pilotManifest, {captureOnly:options.pilotAnchor});");
    text = replace(text, "export async function observeSource(", "async function observeNativeSource(");
    // The installed finite owner holds one source context through response and outcome settlement.
    text = replace(text, "{ minimumDelayMs: 0, maximumDelayMs: 0, hostConcurrency: 2 },",
      "{ minimumDelayMs: 0, maximumDelayMs: 0, hostConcurrency: nativeCatalogLedger === null ? 2 : 1 },");
    text = replace(text, "      confirmationDocuments = await collectDocuments(source, requestScheduler, null);",
      '      if (currentFullIdentity()) await fullWindowPass("CONFIRMATION_PASS");\n'
      + "      confirmationDocuments = await collectDocuments(source, requestScheduler, null);");
    text += '\nexport async function observeSource(...args) {\n'
      + "  if (nativeCatalogLedger === null) {\n"
      + '    if (admissionContext()?.campaign?.finiteWindow === true || process.env.CC_K1_ORIGINAL_FULL_PRODUCTION !== undefined) throw new Error("SCOPED_WINDOW_CONTEXT_REQUIRED");\n'
      + "    return observeNativeSource(...args);\n  }\n"
      + "  return fullWindowSource(args, scheduler => observeNativeSource(...args.slice(0, 4), scheduler, null, args[6]));\n}\n";
  }
  if (relative === "lib/request-admission.mjs") {
    text = replace(text, 'import { isCampaignAuthority } from "./bounded-campaign.mjs";',
      'import { isCampaignAuthority } from "./bounded-campaign.mjs";\n'
      + 'import { consumeScopedReservation } from "./full-window-context.mjs";');
    text = replace(text, "campaign.admit({ sourceId, url, attemptId })",
      "(campaign.finiteWindow ? consumeScopedReservation(url, sourceId, attemptId) : campaign.admit({ sourceId, url, attemptId }))");
  }
  if (relative === "lib/secure-transport.mjs") {
    text = replace(text, "await requestScheduler(hostname, runAttempt, { deadlineAt })",
      "await requestScheduler(hostname, runAttempt, { deadlineAt, registrationUrl: cacheKey })");
    text = replace(text, '      protocol: "https:",',
      '      ...(currentFullIdentity() ? { agent: false, rejectUnauthorized: true } : {}),\n      protocol: "https:",');
    text = replace(text, '  if (redirectCount > MAX_REDIRECTS) throw new Error("FETCH_REDIRECT_LIMIT");',
      '  if (currentFullIdentity()) {\n'
      + '    if (redirectCount > 1 || conditionalCache !== null || maximumBytes !== MAX_RESPONSE_BYTES)\n'
      + '      throw new Error("FULL_WINDOW_FIXED_PROFILE_REQUIRED");\n'
      + '    retryOptions = { ...retryOptions, maximumAttempts: 1 };\n'
      + '  }\n  if (redirectCount > MAX_REDIRECTS) throw new Error("FETCH_REDIRECT_LIMIT");');
    // Values are tapped before normalization or slot.finish; association comes from the observed journal.
    text = replace(text, "  const bytes = await readResponseBytes(response, maximumBytes);",
      '  const bytes = await readResponseBytes(response, maximumBytes);\n  _k1FullInput("https-hop-input", { hopUrl: parsed.href, status, headers: Object.fromEntries(["content-type", "content-length", "location", "etag", "last-modified", "retry-after"].map(key => [key, response.headers[key] ?? null])), rawBodyHash: createHash("sha256").update(bytes).digest("hex"), rawBodyByteLength: bytes.length });');
    text = replace(text, "  return {\n    status: hop.status,\n    finalUrl: parsed.href,",
      '  _k1FullInput("https-final-input", { rawFinalUrl: parsed.href, rawRedirectHosts: [...new Set([...redirectHosts, parsed.hostname])], rawBodyHash: createHash("sha256").update(hop.bytes).digest("hex"), rawBodyByteLength: hop.bytes.length });\n  return {\n    status: hop.status,\n    finalUrl: parsed.href,');
  }
  const imported = 'import { observeK1ProductionOriginalInput as _k1FullInput'
    + (relative === "run.mjs" ? ', pauseK1ProductionOriginalRetention as pauseK1OriginalFullRetention' : '')
    + ' } from "' + (relative === "run.mjs" ? "./lib/" : "./") + 'k1-production-observer-route.mjs";\n';
  if (relative === "run.mjs") {
    if (!text.startsWith("#!/usr/bin/env node\n")) refused();
    text = "#!/usr/bin/env node\n" + imported
      + 'import { currentFullIdentity, fullWindowPass, fullWindowSource, nativeCatalogLedger } from "./lib/full-window-context.mjs";\n'
      + text.slice("#!/usr/bin/env node\n".length);
  } else {
    text = imported + (relative === "lib/secure-transport.mjs"
      ? 'import { currentFullIdentity } from "./full-window-context.mjs";\n' : "") + text;
  }
  return Buffer.from(text);
}
function tupleInput(value) {
  if (!Buffer.isBuffer(value) || value.length > 16 * 1024 * 1024) refused();
  const tuple = JSON.parse(value);
  const { digest, ...body } = tuple;
  if (typeof digest !== "string" || !/^[a-f0-9]{64}$/.test(digest) || digest !== sha256Canonical(body)
    || body.schemaVersion !== 1 || body.mode !== "LOCAL_SYNTHETIC_PREP" || body.enabled !== false
    || body.transport !== "SYNTHETIC_ONLY" || body.runtimeAI !== 0
    || !value.equals(Buffer.from(JSON.stringify(tuple, null, 2) + "\n"))) refused();
  for (const name of ["application", "implementation"]) {
    const input = body[name], { digest: inputDigest, ...inputBody } = input ?? {};
    if (typeof input?.commit !== "string" || !/^[a-f0-9]{40}$/.test(input.commit)
      || typeof inputDigest !== "string" || !/^[a-f0-9]{64}$/.test(inputDigest)
      || inputDigest !== sha256Canonical(inputBody)) refused();
  }
  return { bytes: value, reference: exactTupleReference(tuple) };
}
function configuredTuple(binding, runtimeRoot = undefined) {
  if (PACKAGED || !binding || Object.keys(binding).sort().join() !== "applicationRoot,exactTuple") refused();
  return verifyExactTuple({ tuple: binding.exactTuple, applicationRoot: binding.applicationRoot,
    implementationRoot: IMPLEMENTATION, ...(runtimeRoot ? { runtimeRoot } : {}) });
}
function protocol(sourceManifest, modules, tuple) {
  return { schemaVersion: 1, domain: DOMAIN, sourceRootHash: SOURCE_ROOT,
    sourceManifest, localMaintenanceTuple: { path: TUPLE,
      originalSha256: sourceManifest.files.find(item => item.path === TUPLE)?.sha256,
      replacementSha256: HASH(tuple.bytes), reference: tuple.reference }, modules: modules.map(item => ({ path: item.path, byteLength: item.bytes.length, sha256: HASH(item.bytes) })),
    executionAuthority: false, captureAllowed: false, counted: false };
}
async function integrity(root) {
  // The native verifier deliberately skips command shims. This package never carries that path.
  const inspect = directory => {
    for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
      const target = path.join(directory, entry.name), st = fs.lstatSync(target);
      if (st.isSymbolicLink() || (!st.isDirectory() && !st.isFile())
        || path.relative(root, target) === "node_modules/.bin") refused();
      if (st.isDirectory()) inspect(target);
    }
  };
  inspect(root);
  const verifier = bytes(root, "lib/runtime-package-integrity.mjs");
  if (HASH(verifier) !== VERIFIER) refused();
  return import("data:text/javascript;base64," + verifier.toString("base64"));
}
function productionInputBytes(runtimeFile,value, isolated){
  if(runtimeFile!=="lib/pilot-cohort-manifest.mjs")return Object.hasOwn(EXECUTABLE_INPUTS,runtimeFile)
    ?productionExecutableInputSourceBytes(runtimeFile,value,isolated):value;
  let text=value.toString("utf8");
  text=replace(text,'import { applyRegisteredCatalogRecordDiscoveryOverlay }',
    'import { readPilotRenewalCapturePlan } from "./pilot-renewal-input-plan.mjs";\n'
    +'import * as recordControl from "./record-control.mjs";\nimport { hashJson } from "./control-plane.mjs";\n'
    +'import { applyRegisteredCatalogRecordDiscoveryOverlay }');
  text=replace(text,'export function pilotCohortManifest(ledger, governedManifest, boundedPilot) {',
    'export function pilotCohortManifest(ledger, governedManifest, boundedPilot, {captureOnly=false}={}) {');
  text=replace(text,'  const prepared = applyRegisteredCatalogRecordDiscoveryOverlay(ledger, governedManifest, { required: true });',
    '  const renewal=captureOnly?readPilotRenewalCapturePlan({ledger,recordControl,hashJson,expectedAppCommit:boundedPilot.applicationSnapshotCommit}):null;\n'
    +'  const prepared=renewal?{manifest:governedManifest,report:{schemaVersion:1,type:"pilot-renewal-capture-plan-inputs",inputBindingHash:renewal.inputBindingHash,servingAllowed:false,publicationAllowed:false}}\n'
    +'    :applyRegisteredCatalogRecordDiscoveryOverlay(ledger,governedManifest,{required:true});');
  return Buffer.from(text);
}
function currentExecutableModules(tuple, runtimeRoot = null) {
  const modules = [];
  const implementationFiles = JSON.parse(tuple.bytes).implementation.files;
  const isolatedBasis = "lib/k1-current-executable-basis/" + C341_ISOLATED_RUNTIME_SOURCE;
  let isolated = null;
  if (implementationFiles[C341_ISOLATED_RUNTIME_SOURCE]) {
    const source = runtimeRoot === null ? fs.readFileSync(path.join(IMPLEMENTATION, C341_ISOLATED_RUNTIME_SOURCE))
      : bytes(runtimeRoot, isolatedBasis);
    if (HASH(source) !== implementationFiles[C341_ISOLATED_RUNTIME_SOURCE].sha256) refused();
    const catalogSourceFile = EXECUTABLE_INPUTS["lib/catalog-signing-keys.mjs"];
    const catalogSource = runtimeRoot === null ? fs.readFileSync(path.join(IMPLEMENTATION, catalogSourceFile))
      : bytes(runtimeRoot, "lib/k1-current-executable-basis/" + catalogSourceFile);
    if (HASH(catalogSource) !== implementationFiles[catalogSourceFile]?.sha256) refused();
    isolated = c341IsolatedRuntimeTrust(source, catalogSource);
    modules.push({ path: isolatedBasis, bytes: source });
  }
  for (const [runtimeFile, sourceFile] of Object.entries(PRODUCTION_INPUTS)) {
    const basisPath = "lib/k1-current-executable-basis/" + sourceFile;
    const value = runtimeRoot === null ? fs.readFileSync(path.join(IMPLEMENTATION, sourceFile)) : bytes(runtimeRoot, basisPath);
    if (HASH(value) !== implementationFiles[sourceFile]?.sha256) refused();
    modules.push({ path: basisPath, bytes: value },
      { path: runtimeFile, bytes: productionInputBytes(runtimeFile,value,isolated) });
  }
  return modules;
}
function expectedModules(root, tuple) {
  return [...TRANSFORMED_INPUTS.flatMap(relative => {
    const original = bytes(root, "lib/k1-original-full-basis/" + relative);
    return [{ path: relative, bytes: transform(relative, original) },
      { path: "lib/k1-original-full-basis/" + relative, bytes: original }];
  }), ...closure(), ...(fs.existsSync(path.join(root, "lib/k1-current-executable-basis")) ? currentExecutableModules(tuple, root) : [])];
}
/** Read-only full-manifest and fixed source/import/protocol verification. No supplied callbacks or authority. */
export async function readK1ProductionFullPackage(runtimeRoot, binding = null) {
  if (arguments.length < 1 || arguments.length > 2 || binding !== null && PACKAGED) refused();
  canonical(runtimeRoot);
  const verifier = await integrity(runtimeRoot);
  const verified = verifier.verifyRuntimePackageIntegrity({ root: runtimeRoot });
  const manifest = JSON.parse(bytes(runtimeRoot, PROTOCOL));
  const original = manifest.sourceManifest;
  if (typeof original?.rootHash !== "string" || original.rootHash !== SOURCE_ROOT
    || !Array.isArray(original.files) || HASH(JSON.stringify(original.files)) !== SOURCE_ROOT
    || original.fileCount !== original.files.length || original.schemaVersion !== 1 || original.runtimeVersion !== "19.1.0"
    || original.hashAlgorithm !== "SHA-256" || Object.keys(original).join() !== "schemaVersion,runtimeVersion,hashAlgorithm,fileCount,files,rootHash") refused();
  const tuple = tupleInput(bytes(runtimeRoot, TUPLE));
  if (binding !== null) configuredTuple(binding, runtimeRoot);
  const modules = expectedModules(runtimeRoot, tuple), expected = protocol(original, modules, tuple);
  if (JSON.stringify(manifest) !== JSON.stringify(expected)) refused();
  const expectedFiles = new Map(original.files.map(item => [item.path, item]));
  expectedFiles.set(TUPLE, { path: TUPLE, byteLength: tuple.bytes.length, sha256: HASH(tuple.bytes) });
  for (const item of modules) {
    if (!bytes(runtimeRoot, item.path).equals(item.bytes)) refused();
    expectedFiles.set(item.path, { path: item.path, byteLength: item.bytes.length, sha256: HASH(item.bytes) });
  }
  const protocolBytes = Buffer.from(JSON.stringify(expected) + "\n");
  if (!bytes(runtimeRoot, PROTOCOL).equals(protocolBytes)) refused();
  expectedFiles.set(PROTOCOL, { path: PROTOCOL, byteLength: protocolBytes.length, sha256: HASH(protocolBytes) });
  const actual = JSON.parse(bytes(runtimeRoot, MANIFEST)).files;
  const ordered = [...expectedFiles.values()].sort((a,b) => a.path < b.path ? -1 : a.path > b.path ? 1 : 0);
  if (JSON.stringify(actual) !== JSON.stringify(ordered)) refused();
  return Object.freeze({ runtimeRoot, runtimeRootHash: verified.rootHash, observationProtocolHash: HASH(protocolBytes),
    sourceRootHash: SOURCE_ROOT, untrustedLocalMaintenanceTuple: tuple.reference, localMaintenanceTupleTrusted: false,
    active: false, executionAuthority: false, captureAllowed: false, counted: false });
}
/** Creates a new inactive package using the original pinned manifest builder and verifier. */
export async function prepareK1ProductionFullPackage(options) {
  if (PACKAGED || arguments.length !== 1 || !options || !["output,source", "applicationRoot,exactTuple,output,source"].includes(Object.keys(options).sort().join())
    || typeof options.output !== "string") refused();
  const binding = Object.hasOwn(options, "exactTuple") ? { exactTuple: options.exactTuple, applicationRoot: options.applicationRoot } : null;
  if (binding) configuredTuple(binding);
  const source = canonical(options.source), output = path.resolve(options.output);
  canonical(path.dirname(output));
  if (output === source || output.startsWith(source + path.sep) || fs.existsSync(output)
    || output.split(path.sep).includes("Prompts")) refused();
  const verifier = await integrity(source), verified = verifier.verifyRuntimePackageIntegrity({ root: source });
  if (verified.rootHash !== SOURCE_ROOT) refused();
  const sourceManifest = JSON.parse(bytes(source, MANIFEST));
  const tuple = tupleInput(binding ? Buffer.from(JSON.stringify(binding.exactTuple, null, 2) + "\n") : bytes(source, TUPLE));
  const runtimeRoot = path.join(output, "runtime"), modules = TRANSFORMED_INPUTS.flatMap(relative => {
    const original = bytes(source, relative);
    return [{ path: relative, bytes: transform(relative, original) },
      { path: "lib/k1-original-full-basis/" + relative, bytes: original }];
  }).concat(closure(), binding ? currentExecutableModules(tuple) : []);
  fs.mkdirSync(output, { mode: 0o700 }); fs.mkdirSync(runtimeRoot, { mode: 0o700 });
  const write = (relative, value) => {
    const target = path.join(runtimeRoot, relative);
    fs.mkdirSync(path.dirname(target), { recursive: true, mode: 0o700 });
    fs.writeFileSync(target, value, { flag: "wx", mode: 0o600 });
  };
  const changed = new Set([TUPLE, ...modules.map(item => item.path)]);
  for (const entry of sourceManifest.files) {
    const value = bytes(source, entry.path);
    if (value.length !== entry.byteLength || HASH(value) !== entry.sha256) refused();
    if (!changed.has(entry.path)) write(entry.path, value);
  }
  for (const item of modules) write(item.path, item.bytes);
  write(TUPLE, tuple.bytes);
  write(PROTOCOL, Buffer.from(JSON.stringify(protocol(sourceManifest, modules, tuple)) + "\n"));
  const final = verifier.buildRuntimePackageManifest(runtimeRoot);
  write(MANIFEST, JSON.stringify(final, null, 2) + "\n");
  fs.chmodSync(path.join(runtimeRoot, MANIFEST), 0o400);
  if (verifier.verifyRuntimePackageIntegrity({ root: source }).rootHash !== SOURCE_ROOT) refused();
  if (binding) configuredTuple(binding, runtimeRoot);
  const result = await readK1ProductionFullPackage(runtimeRoot, binding);
  fs.writeFileSync(path.join(output, "status.json"), JSON.stringify(result, null, 2) + "\n", { flag: "wx", mode: 0o600 });
  return result;
}
