// Confined TEST protocol. The wrapper must await native close and authenticated comparison.
import { types } from "node:util";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { registerHooks } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";
import { originalFullMechanicalInput, ORIGINAL_FULL_MECHANICAL_PINS } from "../freshness-k1-original-full-mechanics.mjs";
import { c339RetainedPhaseRoot } from "./c339-k2-retained-test-recovery.mjs";

export const C339_K2_SCOPED_SETTLEMENT = "C339_K2_SCOPED_SETTLEMENT_TEST_ONLY";
const digest = value => typeof value === "string" && /^[a-f0-9]{64}$/u.test(value);
const pid = value => Number.isSafeInteger(value) && value > 0;

function ownRecord(value, fields) {
  if (!value || typeof value !== "object" || types.isProxy(value) || Object.getPrototypeOf(value) !== Object.prototype)
    return null;
  const descriptors = Object.getOwnPropertyDescriptors(value);
  if (Reflect.ownKeys(descriptors).length !== fields.length
    || fields.some(key => !descriptors[key]?.enumerable || !Object.hasOwn(descriptors[key], "value"))) return null;
  return Object.fromEntries(fields.map(key => [key, descriptors[key].value]));
}

/** This barrier compares transport data only. The broker authenticates every attached process. */
export function createC339K2ScopedSettlementBarrier({ nonce, wrapperPid, timeoutMs }) {
  if (!digest(nonce) || !pid(wrapperPid) || !Number.isSafeInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 120000)
    throw new TypeError("C339_TEST_SETTLEMENT_CONFIGURATION_REFUSED");

  let state = "NATIVE_RUNNING", nativePid = null, terminalSha256 = null, refusal = null;
  let notify;
  const ready = new Promise(resolve => { notify = resolve; });
  const timer = setTimeout(() => refuse("C339_TEST_SETTLEMENT_TIMEOUT"), timeoutMs);

  function refuse(reason) {
    state = "REFUSED";
    refusal ??= reason;
    clearTimeout(timer);
    notify();
    return false;
  }

  return Object.freeze({
    nativeClosed(value) {
      if (state !== "NATIVE_RUNNING") return refuse("C339_TEST_NATIVE_CLOSE_ORDER_REFUSED");
      const row = ownRecord(value, ["pid", "code", "signal", "terminalSha256"]);
      if (!row || !pid(row.pid) || row.pid === wrapperPid || row.code !== 0 || row.signal !== null || !digest(row.terminalSha256))
        return refuse("C339_TEST_NATIVE_CLOSE_REFUSED");
      nativePid = row.pid;
      terminalSha256 = row.terminalSha256;
      state = "AWAITING_COMPARISON";
      return true;
    },
    compared(value) {
      if (state !== "AWAITING_COMPARISON") return refuse("C339_TEST_SETTLEMENT_ORDER_REFUSED");
      const row = ownRecord(value, ["type", "nonce", "wrapperPid", "nativePid", "terminalSha256", "compared"]);
      if (!row || row.type !== C339_K2_SCOPED_SETTLEMENT || row.nonce !== nonce
        || row.wrapperPid !== wrapperPid || row.nativePid !== nativePid
        || row.terminalSha256 !== terminalSha256 || row.compared !== true)
        return refuse("C339_TEST_SETTLEMENT_COMPARISON_REFUSED");
      state = "COMPARED";
      clearTimeout(timer);
      notify();
      return true;
    },
    discontinuity() {
      return refuse("C339_TEST_SETTLEMENT_CHANNEL_LOST");
    },
    get releaseCode() {
      return state === "CONSUMED" ? 0 : 78;
    },
    async finish() {
      await ready;
      if (state !== "COMPARED") return Object.freeze({ code: 78, stoppedAt: refusal ?? "C339_TEST_SETTLEMENT_SPENT" });
      state = "CONSUMED";
      return Object.freeze({ code: 0, stoppedAt: null });
    },
  });
}

const COMPARISON_PINS = Object.freeze({
  "freshness-k1-scoped-native-reference.mjs": "f2db3bec7f5de1ab8a1e64341a294593c6da77ca7c6c9c8aa2a9b0700d362622",
  "freshness-k1-scoped-witness-inputs.mjs": "8538d79a450c288778f5418f9581b94743113cb6e488064dc3022099b50ed6d4",
  "freshness-k1-original-full-input-contract.mjs": "be18829c9422408464b10b5cb75984e440d56e4cb30708364f4ac3b82e7e0fae",
  "freshness-k1-production-scoped-observer.mjs": "36cf99582206a0d1f00151830748af5744ea0eae3453cf71b84f0349ee45c6ac",
  "freshness-k1-full-artifact-bytes.mjs": "c3c2c8a3cb4ef69e0d36ddd2c6806179116800fa3c449f44264e198adb5c43a3",
  "freshness-k1-full-prediction-connection.mjs": "1ab75657cd144fb00461622ea92cf9603eba1fbbf21a36599c594970aaf99823",
  "freshness-k1-full-native-views.mjs": "532b69667b8dfb3b6760802196a8637f06c7574c03ff6a7f7379abd6b4e94b5a",
});
const directory = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const hash = bytes => crypto.createHash("sha256").update(bytes).digest("hex");
const refuseGraph = () => { throw new Error("C339_K2_TEST_SCOPED_COMPARISON_GRAPH_REFUSED"); };
export const C339_SCOPED_TEST_PAUSE = "C339_K2_SCOPED_RETENTION_PAUSE_TEST_ONLY";
export const C339_SCOPED_TEST_TERMINAL = "C339_K2_SCOPED_TERMINAL_TEST_ONLY";
export const C339_SCOPED_TEST_RETENTION_ACK = "C339_K2_SCOPED_RETENTION_OBSERVED_TEST_ONLY";

function replaceExact(text, before, after, expectedOccurrences = 1) {
  if (text.split(before).length !== expectedOccurrences + 1) refuseGraph();
  return text.split(before).join(after);
}

function checkedContext(c, role) {
  if (c !== globalThis[Symbol.for("CatalystCash.current884.runtimeTest")] || c?.role !== role || !Object.isFrozen(c)
    || c.anchor?.k2ObservedFullRegistration !== true || c.anchor.k2TestScenario !== "SCOPED_REPORT"
    || c.operationalAuthorization !== false || c.authorizedStarts !== 0 || c.counted !== false || !digest(c.contextDigest))
    refuseGraph();
}

function comparisonSource(c, name) {
  const original = fs.readFileSync(path.join(directory, name));
  if (hash(original) !== COMPARISON_PINS[name] || c.tuple.implementation.files["scripts/" + name]?.sha256 !== COMPARISON_PINS[name])
    refuseGraph();
  return original;
}

function comparisonGraphURL(c, name) {
  const url = pathToFileURL(path.join(directory, name));
  url.searchParams.set("c339ScopedTestContext", c.contextDigest);
  return url.href;
}

function comparisonGraph(c) {
  const reference = "freshness-k1-scoped-native-reference.mjs", witness = "freshness-k1-scoped-witness-inputs.mjs";
  const contract = "freshness-k1-original-full-input-contract.mjs", artifacts = "freshness-k1-full-artifact-bytes.mjs";
  const canonicalRegistration = "freshness-k1-full-native-views.mjs";
  comparisonSource(c, canonicalRegistration);
  const result = new Map();
  for (const name of [contract, artifacts, witness, reference]) {
    const original = comparisonSource(c, name);
    let source = original.toString("utf8");
    if (name === contract) {
      source = replaceExact(source, 'value.headers["content-type"] !== "text/html; charset=utf-8"',
        'value.headers["content-type"] !== (runKind === "SCOPED" ? "text/html" : "text/html; charset=utf-8")');
    } else if (name === artifacts) {
      // The terminal predictor independently parses the same unmodified wire values.
      source = replaceExact(source, JSON.stringify("./" + contract), JSON.stringify(comparisonGraphURL(c, contract)));
      source = replaceExact(source, 'r.mediaType !== "text/html; charset=utf-8"',
        'r.mediaType !== (full ? "text/html; charset=utf-8" : "text/html")');
    } else {
      source = replaceExact(source, JSON.stringify("./" + contract), JSON.stringify(comparisonGraphURL(c, contract)));
      source = replaceExact(source, JSON.stringify("./" + canonicalRegistration),
        JSON.stringify(pathToFileURL(path.join(directory, canonicalRegistration)).href));
      source = replaceExact(source, "K1_ORIGINAL_SCOPED_RETENTION_PAUSE_PRODUCTION", C339_SCOPED_TEST_PAUSE);
      source = replaceExact(source, "K1_ORIGINAL_SCOPED_OBSERVATION_PRODUCTION", C339_SCOPED_TEST_TERMINAL, name === witness ? 2 : 1);
      if (name === reference) {
        source = replaceExact(source, JSON.stringify("./" + witness), JSON.stringify(comparisonGraphURL(c, witness)));
        source = replaceExact(source, JSON.stringify("./" + artifacts), JSON.stringify(comparisonGraphURL(c, artifacts)));
      }
    }
    result.set(comparisonGraphURL(c, name), { originalSha256: hash(original), source });
  }
  return result;
}

const RETAINED_CONNECTION = "freshness-k1-full-prediction-connection.mjs";
const RETAINED_MODEL_SOURCES = Object.freeze([
  "freshness-k1-original-full-input-contract.mjs",
  "freshness-k1-full-artifact-bytes.mjs",
  "freshness-k1-full-native-views.mjs",
  "freshness-k1-scoped-witness-inputs.mjs",
  "freshness-k1-scoped-native-reference.mjs",
  RETAINED_CONNECTION,
]);
const C339_RETAINED_FULL_PAUSE = "K1_ORIGINAL_FULL_RETENTION_PAUSE_TEST";
const C339_RETAINED_FULL_TERMINAL = "K1_ORIGINAL_FULL_DIAGNOSTIC_TEST";

/** One load graph for the private cold model, second FULL, registrar and subsequent SCOPED. */
export function c339RetainedCanonicalModelOverlays(c) {
  if (c.retainedPhase !== "SECOND" || c.anchor?.k2RetainedTestProfile !== "RETAINED_TWO_DATES"
    || c.anchor?.k2TestScenario !== "SCOPED_REPORT" || c.mode !== "OFFLINE_QUALIFICATION"
    || c.operationalAuthorization !== false || c.authorizedStarts !== 0 || c.counted !== false)
    refuseGraph();
  const modules = new Map();
  for (const name of RETAINED_MODEL_SOURCES) {
    const filename = path.join(directory, name);
    const original = COMPARISON_PINS[name] ? comparisonSource(c, name) : fs.readFileSync(filename);
    if (hash(original) !== c.tuple.implementation.files["scripts/" + name]?.sha256) refuseGraph();
    let content = original.toString("utf8");
    if (name === "freshness-k1-original-full-input-contract.mjs") {
      content = replaceExact(content, 'value.headers["content-type"] !== "text/html; charset=utf-8"',
        'value.headers["content-type"] !== (runKind === "SCOPED" ? "text/html" : "text/html; charset=utf-8")');
    } else if (name === "freshness-k1-full-artifact-bytes.mjs") {
      content = replaceExact(content, 'r.mediaType !== "text/html; charset=utf-8"',
        'r.mediaType !== (full ? "text/html; charset=utf-8" : "text/html")');
    } else if (name === "freshness-k1-scoped-witness-inputs.mjs" || name === "freshness-k1-scoped-native-reference.mjs") {
      content = replaceExact(content, "K1_ORIGINAL_SCOPED_RETENTION_PAUSE_PRODUCTION", C339_SCOPED_TEST_PAUSE);
      content = replaceExact(content, "K1_ORIGINAL_SCOPED_OBSERVATION_PRODUCTION", C339_SCOPED_TEST_TERMINAL,
        name === "freshness-k1-scoped-witness-inputs.mjs" ? 2 : 1);
      if (name === "freshness-k1-scoped-native-reference.mjs") {
        content = replaceExact(content, "proof.openingStarts<1367", "proof.openingStarts!==890");
        content = replaceExact(content, "K1_ORIGINAL_FULL_RETENTION_PAUSE_PRODUCTION", C339_RETAINED_FULL_PAUSE);
        content = replaceExact(content, "K1_ORIGINAL_FULL_OBSERVATION_PRODUCTION", C339_RETAINED_FULL_TERMINAL);
        content = replaceExact(content, '"observationProtocolHash",...(!full?',
          '...(full?["runOverlay"]:["observationProtocolHash"]),...(!full?');
      }
    }
    modules.set(pathToFileURL(filename).href, { original, test: Buffer.from(content) });
  }
  return modules;
}

const PROBE = "freshness-k1-production-scoped-observer.mjs";
export const C339_SCOPED_NATIVE_DOMAIN = "C339_K2_NATIVE_SCOPED_OBSERVATION_TEST_ONLY";

function scopedProbeSource(c) {
  const original = comparisonSource(c, PROBE);
  let source = original.toString("utf8");
  source = replaceExact(source, JSON.stringify("./freshness-k1-original-full-input-contract.mjs"),
    JSON.stringify(comparisonGraphURL(c, "freshness-k1-original-full-input-contract.mjs")));
  source = replaceExact(source, 'import { readK1ProductionFullPackage } from "./freshness-k1-production-full-package.mjs";',
    'import { verifyC339NativeScopedRequest } from ' + JSON.stringify(import.meta.url) + ';');
  source = replaceExact(source, 'export async function installK1ProductionOriginalScopedProbe() {\n  const encoded = process.env.CC_K1_ORIGINAL_SCOPED_PRODUCTION;',
    'export async function installK1ProductionOriginalScopedProbe(requestInput) {\n  const encoded = JSON.stringify(requestInput);');
  source = replaceExact(source, 'if (arguments.length || live || !isMainThread', 'if (arguments.length !== 1 || live || !isMainThread');
  source = replaceExact(source, 'fileURLToPath(import.meta.url) !== path.join(request.runtimeRoot, "lib/k1-production-scoped-observer.mjs")',
    'fileURLToPath(import.meta.url) !== ' + JSON.stringify(path.join(directory, PROBE)));
  source = replaceExact(source, 'process.env.CC_ACQUISITION_LEDGER !== request.ledgerPath',
    'request.ledgerPath !== ' + JSON.stringify(c.anchor.ledgerPath));
  source = replaceExact(source, '  const packaged = await readK1ProductionFullPackage(request.runtimeRoot);\n  if (packaged.runtimeRootHash !== request.runtimeRootHash || packaged.observationProtocolHash !== request.observationProtocolHash) fail();',
    '  await verifyC339NativeScopedRequest(request);');
  source = replaceExact(source, "ORIGINAL_SCOPED_PRODUCTION_OBSERVATION_V1", C339_SCOPED_NATIVE_DOMAIN);
  source = replaceExact(source, "K1_ORIGINAL_SCOPED_OBSERVATION_PRODUCTION", C339_SCOPED_TEST_TERMINAL);
  source = replaceExact(source, "K1_ORIGINAL_SCOPED_RETENTION_PAUSE_PRODUCTION", C339_SCOPED_TEST_PAUSE);
  source = replaceExact(source, "K1_ORIGINAL_SCOPED_RETENTION_OBSERVED_PRODUCTION", C339_SCOPED_TEST_RETENTION_ACK);
  return { originalSha256: hash(original), source };
}

function installComparisonGraph(c, role) {
  checkedContext(c, role);
  const graph = comparisonGraph(c);
  if (role === "scoped-run") graph.set(comparisonGraphURL(c, PROBE), scopedProbeSource(c));
  return registerHooks({ load(url, context, nextLoad) {
    const loaded = nextLoad(url, context), expected = graph.get(url);
    if (!expected) return loaded;
    if (hash(Buffer.from(loaded.source)) !== expected.originalSha256) refuseGraph();
    return { ...loaded, source: expected.source };
  } });
}

function observeRawHttpsInputs(text) {
  text = replaceExact(text, "  const bytes = await readResponseBytes(response, maximumBytes);",
    '  const bytes = await readResponseBytes(response, maximumBytes);\n'
    + '  _k1FullInput("https-hop-input", { hopUrl: parsed.href, status, headers: Object.fromEntries(["content-type", "content-length", "location", "etag", "last-modified", "retry-after"].map(key => [key, response.headers[key] ?? null])), rawBodyHash: createHash("sha256").update(bytes).digest("hex"), rawBodyByteLength: bytes.length });');
  return replaceExact(text, "  return {\n    status: hop.status,\n    finalUrl: parsed.href,",
    '  _k1FullInput("https-final-input", { rawFinalUrl: parsed.href, rawRedirectHosts: [...new Set([...redirectHosts, parsed.hostname])], rawBodyHash: createHash("sha256").update(hop.bytes).digest("hex"), rawBodyByteLength: hop.bytes.length });\n  return {\n    status: hop.status,\n    finalUrl: parsed.href,');
}

function finiteTestCapture(text) {
  return replaceExact(text, "      requestScheduler,\n      conditionalCache,\n    });",
    "      requestScheduler,\n      conditionalCache: null,\n    });");
}

/** Keep the signed TEST request and IPC exchange; retain the larger pause witness privately. */
export function c339RetainedFullInputOverlays(c, testPackage) {
  if (process.env.CC_CURRENT884_ANCHOR_ROLE !== "native-anchor" || c.retainedPhase !== "SECOND"
    || c.anchor?.k2RetainedTestProfile !== "RETAINED_TWO_DATES" || c.anchor.k2ObservedFullRegistration !== true
    || c.anchor.connectedDay !== true || c.anchor.originalFullTest !== true
    || c.anchor.runtimeRoot !== path.join(c.root, "anchor-stage", "runtime")
    || c.anchor.k2TestScenario !== "SCOPED_REPORT" || c.mode !== "OFFLINE_QUALIFICATION"
    || c.operationalAuthorization !== false || c.authorizedStarts !== 0 || c.counted !== false) refuseGraph();
  const modules = new Map();
  for (const item of testPackage.modules) {
    let source = item.bytes.toString("utf8");
    if (item.relativePath === "run.mjs") source = finiteTestCapture(source);
    if (item.relativePath === "lib/secure-transport.mjs") source = observeRawHttpsInputs(source);
    modules.set(pathToFileURL(path.join(c.anchor.runtimeRoot, item.relativePath)).href,
      { original: item.original, test: Buffer.from(source) });
  }
  // Reuse the original renewal reader for capture intake only. The unchanged cohort
  // and runtime still verify their exact source registry and governed registration.
  const cohortFile = path.join(c.anchor.runtimeRoot, "lib/pilot-cohort-manifest.mjs");
  const cohort = fs.readFileSync(cohortFile);
  const renewalPath = "scripts/runtime-patches/pilot-anchor/renewal-input-plan.mjs";
  const renewalURL = pathToFileURL(path.join(path.dirname(directory), renewalPath));
  const renewalPin = "babc0e5d5e45b338fde6395d18db611a5c7c7d72e0574a2aa16ed0dd46f337fc";
  if (hash(cohort) !== "019550c4aec48077820f3c9f83256bd5d41bc0011c4db03432047d7efc9c9752"
    || hash(fs.readFileSync(renewalURL)) !== renewalPin || c.tuple.implementation.files[renewalPath]?.sha256 !== renewalPin)
    refuseGraph();
  let cohortText = replaceExact(cohort.toString("utf8"),
    'import { applyRegisteredCatalogRecordDiscoveryOverlay } from "./record-control.mjs";',
    'import { readPilotRenewalCapturePlan } from ' + JSON.stringify(renewalURL.href) + ';\n'
    + 'import * as recordControl from "./record-control.mjs";\nimport { hashJson } from "./control-plane.mjs";');
  cohortText = replaceExact(cohortText,
    '  const prepared = applyRegisteredCatalogRecordDiscoveryOverlay(ledger, governedManifest, { required: true });',
    '  const input = readPilotRenewalCapturePlan({ ledger, recordControl, hashJson, expectedAppCommit: boundedPilot.applicationSnapshotCommit, now: ledger.clock() });\n'
    + '  if (input.executionAuthority !== false || input.servingAllowed !== false || input.publicationAllowed !== false) fail("RENEWAL_INPUT_SCOPE");\n'
    + '  const prepared = { manifest: governedManifest, report: { schemaVersion: 1, type: "pilot-renewal-capture-plan-inputs", inputBindingHash: input.inputBindingHash, servingAllowed: false, publicationAllowed: false } };');
  modules.set(pathToFileURL(cohortFile).href, { original: cohort, test: Buffer.from(cohortText) });
  const observer = path.join(directory, "freshness-k1-original-full-preload.mjs");
  const productionObserver = path.join(directory, "freshness-k1-production-full-observer.mjs");
  const original = fs.readFileSync(observer), production = fs.readFileSync(productionObserver);
  for (const [file, bytes] of [[observer, original], [productionObserver, production]]) {
    if (hash(bytes) !== c.tuple.implementation.files["scripts/" + path.basename(file)]?.sha256) refuseGraph();
  }
  let text = original.toString("utf8"), productionText = production.toString("utf8");
  const enrichment = '    let observed = value;';
  const lexical = '    const row = { index: state.inputTrace.length';
  const start = productionText.indexOf(enrichment), end = productionText.indexOf(lexical, start);
  if (start < 0 || end <= start) refuseGraph();
  const association = replaceExact(productionText.slice(start, end),
    "state.request.sourceUrls.some(item => item.sourceId === data.sourceId && item.url === data.url)",
    "state.request.sourceIds.includes(data.sourceId)");
  text = replaceExact(text, "    const data = parseOriginalFullInput(kind, value);", association.trimEnd());
  text = replaceExact(text, "error: null, trace: [], traceBytes: 0,", "error: null, journal: new Map(), trace: [], traceBytes: 0,");
  text = replaceExact(text, "inspectOriginalFullInputTrace }", "inspectOriginalFullHttpsInputTrace }");
  text = replaceExact(text, "inspectOriginalFullInputTrace({ inputTrace: state.inputTrace, trace: state.trace, attemptId: state.attempt?.attemptId,\n        stateRoot: request.stateRoot, prefix: state.inputPrefix, terminal: true });",
    "inspectOriginalFullHttpsInputTrace({ inputTrace: state.inputTrace, trace: state.trace, attemptId: state.attempt?.attemptId,\n        stateRoot: request.stateRoot, prefix: state.inputPrefix, terminal: true, starts: null, bindings: retainedBindings(state) });");
  text = replaceExact(text, "    inspectOriginalFullInputTrace({ inputTrace: s.inputTrace, trace: s.trace, attemptId: s.attempt.attemptId, stateRoot: s.request.stateRoot });\n    s.inputPrefix = originalFullInputPrefix(s.inputTrace);",
    "    s.inputPrefix = originalFullInputPrefix(s.inputTrace);\n    inspectOriginalFullHttpsInputTrace({ inputTrace: s.inputTrace, trace: s.trace, attemptId: s.attempt.attemptId, stateRoot: s.request.stateRoot, prefix: s.inputPrefix, terminal: false, starts: null, bindings: retainedBindings(s) });");
  text = replaceExact(text, "  await new Promise((resolve, reject) => {",
    '  retainC339FullPause({ ...message, trace: s.trace, inputTrace: s.inputTrace });\n  await new Promise((resolve, reject) => {');
  text = 'import { retainC339FullPause } from ' + JSON.stringify(import.meta.url) + ';\n'
    + 'const retainedBindings = s => [...s.journal.values()].map(({ sourceId, url }) => ({ sourceId, url }));\n' + text;
  modules.set(pathToFileURL(observer).href, { original, test: Buffer.from(text) });
  return modules;
}

export function retainC339FullPause(frame) {
  const c = globalThis[Symbol.for("CatalystCash.current884.runtimeTest")];
  if (!c || c.role !== "native-anchor" || !Object.isFrozen(c) || c.retainedPhase !== "SECOND"
    || frame?.type !== C339_RETAINED_FULL_PAUSE || frame.pid !== process.pid || frame.ppid !== process.ppid
    || frame.executionAuthority !== false) refuseGraph();
  retainFrame(c339RetainedPhaseRoot(c), "c339-retained-TEST-full-pause.json", frame);
}

/** Retain the canonical native registration object across the same parent's exact TEST graph. */
export async function loadC339ScopedTestComparison(c, registration) {
  checkedContext(c, "native-driver");
  const canonical = await import("../freshness-k1-full-native-views.mjs");
  canonical.readOriginalFullRegistrationBaseline(registration);
  const retained = c.retainedPhase === "SECOND";
  const hook = retained ? null : installComparisonGraph(c, "native-driver");
  const modelURL = name => retained ? pathToFileURL(path.join(directory, name)).href : comparisonGraphURL(c, name);
  try {
    const native = await import(modelURL("freshness-k1-scoped-native-reference.mjs"));
    const witness = await import(modelURL("freshness-k1-scoped-witness-inputs.mjs"));
    return Object.freeze({
      prepare: beforeFiles => native.prepareOriginalScopedNativeReference({ registration, beforeFiles }),
      comparePause: async ({ frame, ticket, logical, files }) => {
        const witnesses = await witness.verifyOriginalScopedObservedWitnesses({ frame, registration });
        const prefix = await native.deriveOriginalScopedPreRetentionReference({ frame, ticket, witnesses });
        native.compareOriginalScopedPreRetentionReference(prefix, logical);
        native.compareOriginalScopedPreRetentionFiles({ prefix, files });
        return prefix;
      },
      compareClosed: ({ prefix, frame, retentionInventory, logical, files }) => {
        const reference = native.deriveOriginalScopedPublishedReference({ prefix, frame, retentionInventory });
        return native.compareOriginalScopedPublishedReference({ reference, sql: logical, files });
      },
      discard: native.discardOriginalScopedNativeReference,
    });
  } finally { hook?.deregister(); }
}

/** Byte-pinned TEST observations over the original capture mechanics. No request writer. */
export function c339ScopedNativeOverlays(c, role) {
  checkedContext(c, role);
  if (role !== "scoped-run") refuseGraph();
  const observer = JSON.stringify(import.meta.url);
  const modules = new Map();
  for (const relative of Object.keys(ORIGINAL_FULL_MECHANICAL_PINS)) {
    const filename = path.join(c.anchor.runtimeRoot, relative);
    const original = fs.readFileSync(filename);
    let text = originalFullMechanicalInput(relative, original);
    if (relative === "lib/secure-transport.mjs") text = observeRawHttpsInputs(text);
    const binding = 'import { observeC339NativeScopedInput as _k1FullInput'
      + (relative === "run.mjs" ? ', pauseC339NativeScopedRetention as pauseK1OriginalFullRetention' : '') + ' } from ' + observer + ';\n';
    if (relative === "run.mjs") text = replaceExact(text, "#!/usr/bin/env node\n", "#!/usr/bin/env node\n" + binding);
    else text = binding + text;
    modules.set(pathToFileURL(filename).href, { original, test: Buffer.from(text) });
  }
  return modules;
}

const fixedRuntimeIntegrity = "7332985025c7a528a2c1aa70cdc4927f10a7eabab61560818039c04f4e9e97bd";
let scopedNativeRuntime = null;

export function c339ScopedObservationProtocolHash(c) {
  return hash(JSON.stringify({ domain: C339_SCOPED_NATIVE_DOMAIN, contextDigest: c.contextDigest,
    runtimeRootHash: c.anchor.runtimeRootHash, closure: COMPARISON_PINS,
    observerSha256: hash(fs.readFileSync(fileURLToPath(import.meta.url))) }));
}

export async function verifyC339NativeScopedRequest(request) {
  const c = globalThis[Symbol.for("CatalystCash.current884.runtimeTest")];
  checkedContext(c, "scoped-run");
  if (!process.connected || request.runtimeRoot !== c.anchor.runtimeRoot || request.stateRoot !== c.anchor.stateRoot
    || request.ledgerPath !== c.anchor.ledgerPath || request.runtimeRootHash !== c.anchor.runtimeRootHash
    || request.scopedOccurrence?.selectionHash !== c.anchor.selectionHash
    || request.observationProtocolHash !== c339ScopedObservationProtocolHash(c))
    refuseGraph();
  const verifier = path.join(c.anchor.runtimeRoot, "lib/runtime-package-integrity.mjs");
  if (hash(fs.readFileSync(verifier)) !== fixedRuntimeIntegrity) refuseGraph();
  const { verifyRuntimePackageIntegrity } = await import(pathToFileURL(verifier).href);
  if (verifyRuntimePackageIntegrity({ root: c.anchor.runtimeRoot }).rootHash !== request.runtimeRootHash) refuseGraph();
}

export async function installC339NativeScopedObserver(c, request) {
  checkedContext(c, "scoped-run");
  if (scopedNativeRuntime !== null) refuseGraph();
  const hook = installComparisonGraph(c, "scoped-run");
  try {
    const runtime = await import(comparisonGraphURL(c, PROBE));
    await runtime.installK1ProductionOriginalScopedProbe(request);
    scopedNativeRuntime = runtime;
  } finally { hook.deregister(); }
}

export function observeC339NativeScopedInput(kind, value) {
  if (scopedNativeRuntime === null) refuseGraph();
  return scopedNativeRuntime.observeK1ProductionOriginalScopedInput(kind, value);
}

export function pauseC339NativeScopedRetention() {
  if (scopedNativeRuntime === null) refuseGraph();
  return scopedNativeRuntime.pauseK1ProductionOriginalScopedRetention();
}

export const C339_SCOPED_TEST_CHILD = "C339_K2_SCOPED_CHILD_TEST_ONLY";
export const C339_SCOPED_TEST_CLOSED = "C339_K2_SCOPED_NATIVE_CLOSED_TEST_ONLY";
const parentMonitors = new WeakMap();

function sendIPC(target, message) {
  return new Promise((resolve, reject) => {
    try { target.send(message, error => error ? reject(error) : resolve()); }
    catch (error) { reject(error); }
  });
}

function matchesNativeFrame(frame, request, wrapperPid, nativePid) {
  return frame?.schemaVersion === 1 && frame.nonce === request.nonce
    && frame.pid === nativePid && frame.ppid === wrapperPid
    && frame.atRestRuntimeRootHash === request.runtimeRootHash
    && frame.observationProtocolHash === request.observationProtocolHash
    && frame.canonicalClaimSha256 === request.canonicalClaimSha256
    && JSON.stringify(frame.scopedOccurrence) === JSON.stringify(request.scopedOccurrence)
    && frame.executionAuthority === false;
}

function retainFrame(root, name, frame) {
  const text = JSON.stringify(frame) + "\n";
  if (Buffer.byteLength(text) > 4 * 1024 * 1024) refuseGraph();
  const fd = fs.openSync(path.join(root, name), fs.constants.O_WRONLY | fs.constants.O_CREAT | fs.constants.O_EXCL | fs.constants.O_NOFOLLOW, 0o600);
  try { fs.writeFileSync(fd, text); fs.fsyncSync(fd); }
  finally { fs.closeSync(fd); }
  const parent = fs.openSync(root, fs.constants.O_RDONLY);
  try { fs.fsyncSync(parent); } finally { fs.closeSync(parent); }
}

/** Derive the fixed source identity and prepare a branded comparison before the original executor starts. */
export async function armC339ScopedTestMonitor(c, handoff) {
  checkedContext(c, "native-driver");
  if (parentMonitors.has(c)) refuseGraph();
  const day = await import("../freshness-pilot-day-state.mjs");
  if (day.readPilotK2ScopedTestHandoff(c) !== handoff) refuseGraph();
  const { readOriginalFullRegistrationBaseline } = await import("../freshness-k1-full-native-views.mjs");
  const baseline = readOriginalFullRegistrationBaseline(handoff.registration);
  const table = baseline.expectedSql.tables.find(item => item.name === "sources");
  const sourceUrls = table.rows.map(([, cells]) => {
    const row = Object.fromEntries(table.columns.map(({ name }, index) =>
      [name, cells[index][0] === "text" ? Buffer.from(cells[index][1], "hex").toString("utf8") : cells[index][1]]));
    const source = JSON.parse(row.registry_json);
    if (Number(row.active) !== 1 || source.sourceId !== row.source_id || source.urls.length !== 1 || source.urls[0].role !== "PRIMARY")
      refuseGraph();
    return { sourceId: row.source_id, url: source.urls[0].url };
  }).sort((left, right) => left.sourceId.localeCompare(right.sourceId));
  if (sourceUrls.length !== 2 || new Set(sourceUrls.map(row => row.sourceId)).size !== 2
    || JSON.stringify(sourceUrls.map(row => row.url).sort()) !== JSON.stringify(Object.keys(c.anchor.scopedOwner.offlineTransport.bodies).sort()))
    refuseGraph();
  const comparison = await loadC339ScopedTestComparison(c, handoff.registration);
  const state = { handoff, comparison, reference: null, sourceUrls, prepared: false, attached: false, settled: false, result: null };
  parentMonitors.set(c, state);
  return Object.freeze({
    result() {
      if (!state.settled || !state.result) refuseGraph();
      return state.result;
    },
    dispose: () => { if (state.reference) comparison.discard(state.reference); },
  });
}

/** Called only by the preloaded fixed-lane broker after it authenticates the original SCOPED claim file. */
export function c339ScopedNativeRequest(c, contextPath, contextBytes) {
  checkedContext(c, "native-driver");
  const state = parentMonitors.get(c), scopedOccurrence = JSON.parse(contextBytes);
  if (!state || state.prepared || scopedOccurrence.occurrence !== "daily:" + state.handoff.record.civilDate
    || scopedOccurrence.selectionHash !== c.anchor.selectionHash || scopedOccurrence.owner !== c.anchor.scopedOwner.owner
    || scopedOccurrence.ownerEpoch !== 1 || scopedOccurrence.authorityEpoch !== (c.retainedPhase === "SECOND" ? 2 : 1))
    refuseGraph();
  state.prepared = true;
  state.reference = state.comparison.prepare(state.handoff.prepareNativeInventory(contextPath, hash(contextBytes)));
  const request = Object.freeze({ schemaVersion: 1, domain: C339_SCOPED_NATIVE_DOMAIN,
    runtimeRoot: c.anchor.runtimeRoot, runtimeRootHash: c.anchor.runtimeRootHash, stateRoot: c.anchor.stateRoot,
    ledgerPath: c.anchor.ledgerPath, sourceIds: state.sourceUrls.map(row => row.sourceId), sourceUrls: state.sourceUrls,
    nonce: state.handoff.record.nonce, openingStarts: state.handoff.record.fullBoundary.fullClosingStarts,
    observationProtocolHash: c339ScopedObservationProtocolHash(c), scopedOccurrence,
    canonicalClaimSha256: state.handoff.record.canonicalClaimSha256 });
  state.request = request;
  return request;
}

async function verifyScopedSuffix(c) {
  const { verifyCurrent884OriginalFullScopedRuntimeContinuity } = await import("./current884-test-ledger-continuity.mjs");
  const summary = verifyCurrent884OriginalFullScopedRuntimeContinuity(c);
  if (c.retainedPhase === "SECOND") {
    if (summary.starts !== 894 || summary.retainedDateStarts?.anchor !== 2 || summary.retainedDateStarts.scoped !== 2
      || summary.retainedDateStarts.groupStarts.join(",") !== "1,1" || summary.groupStarts.join(",") !== "2,2") refuseGraph();
  } else if (summary.starts !== 890 || summary.phaseStarts.anchor !== 2 || summary.phaseStarts.scoped !== 2
    || summary.groupStarts.join(",") !== "1,1") refuseGraph();
  return summary;
}

/** Hold the wrapper's success until the independent parent has compared actual native completion. */
export function attachC339ScopedTestParent(c, child, request) {
  checkedContext(c, "native-driver");
  const state = parentMonitors.get(c);
  if (!state || state.attached || state.request !== request || !child.connected || !pid(child.pid)) refuseGraph();
  state.attached = true;
  const wrapperPid = child.pid;
  const evidenceRoot = c339RetainedPhaseRoot(c);
  let phase = "WRAPPER_START", nativePid = null, terminal = null, prefix = null, retentionInventory = null, ledgerHash = null;
  const refuse = () => {
    if (phase === "REFUSED") return;
    phase = "REFUSED";
    state.settled = false;
    state.result = null;
    if (!child.connected) return;
    // A refusal crosses the same channel as success. The wrapper owns native cancellation
    // and stdio closure, allowing the selector to observe a real nonzero exit.
    void sendIPC(child, { type: C339_K2_SCOPED_SETTLEMENT, nonce: request.nonce, wrapperPid,
      nativePid, terminalSha256: null, compared: false }).catch(() => child.kill("SIGTERM"));
  };
  child.on("message", (frame, handle) => {
    if (handle) { handle.destroy?.(); refuse(); return; }
    void receive(frame).catch(error => {
      const sites = String(error?.stack ?? "").match(/(?:freshness-k1-[a-z-]+|c339-k2-scoped-test-observer)\.mjs:\d+:\d+/gu) ?? [];
      process.stderr.write("C339_SCOPED_TEST_COMPARISON_REFUSED " + JSON.stringify({
        phase, code: String(error.code ?? error.message).slice(0, 160), sites: sites.slice(0, 8),
      }) + "\n");
      refuse();
    });
  });

  async function receive(frame) {
    if (phase === "WRAPPER_START" && frame?.type === C339_SCOPED_TEST_CHILD
      && frame.nonce === request.nonce && frame.wrapperPid === wrapperPid && pid(frame.nativePid) && frame.nativePid !== wrapperPid) {
      nativePid = frame.nativePid;
      phase = "NATIVE_RUNNING";
      return;
    }
    if (phase === "NATIVE_RUNNING" && frame?.type === C339_SCOPED_TEST_PAUSE
      && matchesNativeFrame(frame, request, wrapperPid, nativePid)) {
      phase = "PAUSE_COMPARING";
      const before = await verifyScopedSuffix(c);
      const observed = await state.handoff.observeNativeState("retention");
      retainFrame(evidenceRoot, "c339-k2-TEST-scoped-pause.json", frame);
      retainFrame(evidenceRoot, "c339-k2-TEST-scoped-pause-state.json", observed);
      prefix = await state.comparison.comparePause({ frame, ticket: state.reference, ...observed });
      const after = await verifyScopedSuffix(c);
      if (phase !== "PAUSE_COMPARING" || after.activeSha256 !== before.activeSha256) refuseGraph();
      ledgerHash = after.activeSha256;
      retentionInventory = observed.files;
      phase = "PAUSE_ACK";
      await sendIPC(child, { schemaVersion: 1, type: C339_SCOPED_TEST_RETENTION_ACK,
        nonce: request.nonce, attemptId: frame.attemptId });
      return;
    }
    if (phase === "PAUSE_ACK" && frame?.type === C339_SCOPED_TEST_TERMINAL
      && matchesNativeFrame(frame, request, wrapperPid, nativePid) && frame.diagnosticError === null
      && frame.retentionAcknowledgments === 1 && frame.ledgerClosed === true && frame.released === true) {
      terminal = frame;
      phase = "TERMINAL_RETAINED";
      return;
    }
    if (phase !== "TERMINAL_RETAINED" || frame?.type !== C339_SCOPED_TEST_CLOSED || frame.nonce !== request.nonce
      || frame.wrapperPid !== wrapperPid || frame.nativePid !== nativePid || frame.code !== 0 || frame.signal !== null
      || frame.terminalSha256 !== hash(JSON.stringify(terminal))) refuseGraph();
    phase = "FINAL_COMPARING";
    const observed = await state.handoff.observeNativeState("closed");
    const metering = await verifyScopedSuffix(c);
    if (metering.activeSha256 !== ledgerHash || phase !== "FINAL_COMPARING") refuseGraph();
    retainFrame(evidenceRoot, "c339-k2-TEST-scoped-terminal.json", terminal);
    retainFrame(evidenceRoot, "c339-k2-TEST-scoped-terminal-state.json", observed);
    const compared = state.comparison.compareClosed({ prefix, frame: terminal, retentionInventory, ...observed });
    const attemptId = terminal.attempt.attemptId;
    if (path.basename(compared.artifactPath) !== attemptId || compared.comparedTables !== 23) refuseGraph();
    state.result = Object.freeze({ attemptId, compared, activeLedgerSha256: ledgerHash });
    state.settled = true;
    phase = "SETTLED";
    await sendIPC(child, { type: C339_K2_SCOPED_SETTLEMENT, nonce: request.nonce, wrapperPid, nativePid,
      terminalSha256: frame.terminalSha256, compared: true });
  }
  child.once("close", (code, signal) => { if (phase !== "SETTLED" || code !== 0 || signal !== null) state.settled = false; });
}

export function relayC339ScopedTestWatcher(c, child, request) {
  checkedContext(c, "scoped-wrapper");
  if (!process.connected || !child.connected || !pid(child.pid)) refuseGraph();
  const nativePid = child.pid, wrapperPid = process.pid;
  const barrier = createC339K2ScopedSettlementBarrier({ nonce: request.nonce, wrapperPid, timeoutMs: 55000 });
  let phase = "NATIVE_RUNNING", terminalSha256 = null, pauseId = null;
  const refuse = () => {
    barrier.discontinuity();
    if (child.connected) child.disconnect();
    if (child.exitCode === null && child.signalCode === null) child.kill("SIGTERM");
  };
  const emit = frame => { void sendIPC(process, frame).catch(refuse); };
  emit({ type: C339_SCOPED_TEST_CHILD, nonce: request.nonce, wrapperPid, nativePid });
  process.on("message", (frame, handle) => {
    if (handle) { handle.destroy?.(); refuse(); return; }
    if (frame?.type === C339_K2_SCOPED_SETTLEMENT) {
      if (!barrier.compared(frame)) refuse();
      return;
    }
    const ack = ownRecord(frame, ["schemaVersion", "type", "nonce", "attemptId"]);
    if (phase !== "PAUSE_SENT" || !ack || ack.schemaVersion !== 1 || ack.type !== C339_SCOPED_TEST_RETENTION_ACK
      || ack.nonce !== request.nonce || ack.attemptId !== pauseId || !child.connected) { refuse(); return; }
    phase = "PAUSE_ACK";
    void sendIPC(child, ack).catch(refuse);
  });
  process.once("disconnect", refuse);
  process.once("exit", () => {
    if (barrier.releaseCode !== 0) process.exitCode = barrier.releaseCode;
  });
  child.on("message", (frame, handle) => {
    if (handle || !matchesNativeFrame(frame, request, wrapperPid, nativePid)) { handle?.destroy?.(); refuse(); return; }
    if (phase === "NATIVE_RUNNING" && frame.type === C339_SCOPED_TEST_PAUSE) {
      phase = "PAUSE_SENT";
      pauseId = frame.attemptId;
    } else if (phase === "PAUSE_ACK" && frame.type === C339_SCOPED_TEST_TERMINAL && frame.attempt?.attemptId === pauseId) {
      phase = "TERMINAL";
      terminalSha256 = hash(JSON.stringify(frame));
    } else { refuse(); return; }
    emit(frame);
  });
  child.once("close", (code, signal) => {
    if (phase !== "TERMINAL" || !barrier.nativeClosed({ pid: nativePid, code, signal, terminalSha256 })) { refuse(); return; }
    emit({ type: C339_SCOPED_TEST_CLOSED, nonce: request.nonce, wrapperPid, nativePid, code, signal, terminalSha256 });
  });
  // The stock wrapper waits on process exit. Its IPC handle stays live through validated settlement.
  void barrier.finish().then(async ({ code }) => {
    if (code !== 0) {
      refuse();
      if (child.exitCode === null && child.signalCode === null)
        await new Promise(resolve => child.once("close", resolve));
    }
    process.exitCode = code;
    process.removeListener("disconnect", refuse);
    if (process.connected) process.disconnect();
  });
}
