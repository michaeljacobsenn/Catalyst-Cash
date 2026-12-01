// Confined TEST protocol. The wrapper must await native close and authenticated comparison.
import { types } from "node:util";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { registerHooks } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";
import { originalFullMechanicalInput, ORIGINAL_FULL_MECHANICAL_PINS } from "../freshness-k1-original-full-mechanics.mjs";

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

/** Retain the canonical native registration object across the same parent's exact TEST graph. */
export async function loadC339ScopedTestComparison(c, registration) {
  checkedContext(c, "native-driver");
  const canonical = await import("../freshness-k1-full-native-views.mjs");
  canonical.readOriginalFullRegistrationBaseline(registration);
  const hook = installComparisonGraph(c, "native-driver");
  try {
    const native = await import(comparisonGraphURL(c, "freshness-k1-scoped-native-reference.mjs"));
    const witness = await import(comparisonGraphURL(c, "freshness-k1-scoped-witness-inputs.mjs"));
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
  } finally { hook.deregister(); }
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
    if (relative === "lib/secure-transport.mjs") {
      text = replaceExact(text, "  const bytes = await readResponseBytes(response, maximumBytes);",
        '  const bytes = await readResponseBytes(response, maximumBytes);\n'
        + '  _k1FullInput("https-hop-input", { hopUrl: parsed.href, status, headers: Object.fromEntries(["content-type", "content-length", "location", "etag", "last-modified", "retry-after"].map(key => [key, response.headers[key] ?? null])), rawBodyHash: createHash("sha256").update(bytes).digest("hex"), rawBodyByteLength: bytes.length });');
      text = replaceExact(text, "  return {\n    status: hop.status,\n    finalUrl: parsed.href,",
        '  _k1FullInput("https-final-input", { rawFinalUrl: parsed.href, rawRedirectHosts: [...new Set([...redirectHosts, parsed.hostname])], rawBodyHash: createHash("sha256").update(hop.bytes).digest("hex"), rawBodyByteLength: hop.bytes.length });\n  return {\n    status: hop.status,\n    finalUrl: parsed.href,');
    }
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
    || scopedOccurrence.ownerEpoch !== 1 || scopedOccurrence.authorityEpoch !== 1)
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
  if (summary.starts !== 890 || summary.phaseStarts.anchor !== 2 || summary.phaseStarts.scoped !== 2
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
      retainFrame(c.root, "c339-k2-TEST-scoped-pause.json", frame);
      retainFrame(c.root, "c339-k2-TEST-scoped-pause-state.json", observed);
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
    retainFrame(c.root, "c339-k2-TEST-scoped-terminal.json", terminal);
    retainFrame(c.root, "c339-k2-TEST-scoped-terminal-state.json", observed);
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
