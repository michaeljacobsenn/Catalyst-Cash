// Fixed packaged original SCOPED diagnostics. The native campaign alone admits and accounts for STARTs.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL, fileURLToPath } from "node:url";
import { isMainThread } from "node:worker_threads";
import { readK1ProductionFullPackage } from "./freshness-k1-production-full-package.mjs";
import { parseOriginalScopedInput, originalFullInputPrefix, copyOriginalFullInputData, inspectOriginalScopedHttpsInputTrace } from "./freshness-k1-original-full-input-contract.mjs";
const hash = bytes => crypto.createHash("sha256").update(bytes).digest("hex");
const fail = () => { if (live) { live.error ??= "PROBE_REFUSED"; process.exitCode = 79; } throw Object.assign(new Error("K1_PRODUCTION_SCOPED_OBSERVATION_REFUSED"), { code: "K1_PRODUCTION_SCOPED_OBSERVATION_REFUSED" }); };
/** Diagnostic coordinates only; never return error text, values, permission or a qualification result. */
function originalFullInputRefusalLocations(error){
  let stack="";try{if(typeof error?.stack==="string")stack=error.stack;}catch{return [];}
  if(stack.length>65536)return [];
  return [...stack.matchAll(/freshness-k1-original-full-input-contract\.mjs:(\d{1,6}):(\d{1,6})/g)]
    .slice(0,8).map(match=>[Number(match[1]),Number(match[2])]).filter(pair=>pair.every(value=>value>0));
}
/** Best-effort diagnostics must never interrupt the original refusal or accounting cleanup. */
function retainInputRefusalLocations(error){
  try{process.stderr.write("K1_SCOPED_INPUT_CONTRACT_REFUSAL_LOCATIONS "+JSON.stringify({locations:originalFullInputRefusalLocations(error)})+"\n");}
  catch{/* Preserve the original refusal and cleanup when diagnostic output is unavailable. */}
}
const exact = (v, fields) => v && typeof v === "object" && !Array.isArray(v)
  && Object.keys(v).sort().join() === [...fields].sort().join();
const METHOD_PINS = Object.freeze({
  "acquire": "ecc420d3676dfa23ba5f87f231e945a06d95ef2e6fb12432342cf0f5139dfb65",
  "release": "8510d6dfcbafb60fc174ba0e9a9fa0311e881c49cd13cc31b2aa034d6faec10f",
  "beginAttempt": "7566bbb78cc43c530e00db460aacf7ea769869df400fa3437c22c5889b0d9460",
  "recordObservation": "cadb8b45d2dd14aab7dda39de8211c7732df8f33a81f70d27eddfbb7c7904ef7",
  "recordArtifact": "68d66c0108d4d01ab075bd1d08118b92409c59cdcf53cee596e2a4059b421d9d",
  "recordSurfaceCheckpoint": "d632f8758ef3c4164e81b3e45de2a30847547564173e92008255f9777295b199",
  "recordCensus": "2ee809238a0237e59f1cb02616783e6bb6e36ecd2991e1f57dbb9551af523933",
  "retentionPins": "f1456c800d699b3f8e684fe5ed0a543ec96bbf1e1d64e0b25cf7e85c644f72f5",
  "enqueueControlEvent": "4f11fe0508ac667ab43a8d998c0009b254a2424d95653b3406dcc5406b2f88a8",
  "buildWorkPlan": "694a14d29982408b1c0ea9051832fc5bfccd1b729fbab9cf183bc20152d99084",
  "previewAttemptCommitState": "90d315a5353c4d9c6fcbb6138170cbdb15feabdb5cbf1a91c6ee1296746f44e3",
  "commitAttempt": "bf62d1ede1fe12a9e90a95aae318d7bd7b84a44358ed35679c4d6025369483d0",
  "markPublished": "54ecd53113c4f82bad718e0f95478391529f9b939fe75458f58946eb27049f1b",
  "upsertRemoteDelivery": "857365f08a74cd8616dc1a8672529908cd504cfc9f9c6df3e5b8b609af334fde",
  "failAttempt": "810e8291a4ceca66fc677d2d36910ba3755bf95c9159b97ff99a65c3dcb4d6a0",
  "close": "eae9ccef63ebeb802fc27613feff8ee17e76c57283243d94f6b159ec8362aa7e",
  "begin": "12d6962f336c4fef99ebe3a3698c49b74f67f6da17e65d1cce421de51f77707c",
  "writeArtifact": "055f4749e626a33e567fe930a8051f48cb57ca652d241c9a8d07e3e1d7520323",
  "publish": "5677a4af6c559bf20dc65b0547bc36d00e447828fb4f7be871dbb033ea242944"
});
const DOMAIN = "ORIGINAL_SCOPED_PRODUCTION_OBSERVATION_V1";
const MAXIMUM_TRACE_BYTES = 2 * 1024 * 1024; // Reserve another 2 MiB for terminal envelope/refusal metadata.
let live = null;
function privatePath(file, folder = false) {
  if (typeof file !== "string" || fs.realpathSync(file) !== file || path.resolve(file) !== file) fail();
  const st = fs.lstatSync(file);
  if (st.uid !== process.getuid() || (st.mode & 0o077) || st.isSymbolicLink()
    || !(folder ? st.isDirectory() : st.isFile() && st.nlink === 1)) fail();
}
function copy(value) {
  const bytes = JSON.stringify(copyOriginalFullInputData(value ?? null));
  if (Buffer.byteLength(bytes) > MAXIMUM_TRACE_BYTES) fail();
  return JSON.parse(bytes);
}
/** Installed by the original accounting preload, before run.mjs is evaluated. */
export async function installK1ProductionOriginalScopedProbe() {
  const encoded = process.env.CC_K1_ORIGINAL_SCOPED_PRODUCTION;
  if (arguments.length || live || !isMainThread || !process.connected || typeof process.send !== "function"
    || typeof encoded !== "string" || Buffer.byteLength(encoded) > 4096 || process.env.NODE_OPTIONS
    || Object.keys(process.env).some(key => key.startsWith("CC_") && /TEST|PROFILE|OVERLAY/.test(key))) fail();
  let request;
  try { request = JSON.parse(encoded); } catch { fail(); }
  const digest = value => typeof value === "string" && /^[a-f0-9]{64}$/.test(value);
  if (!exact(request, ["schemaVersion", "domain", "runtimeRoot", "runtimeRootHash", "stateRoot", "ledgerPath",
    "sourceIds", "sourceUrls", "nonce", "openingStarts", "observationProtocolHash", "scopedOccurrence", "canonicalClaimSha256"])
    || request.schemaVersion !== 1 || request.domain !== DOMAIN || !digest(request.nonce)
    || !digest(request.runtimeRootHash) || !digest(request.observationProtocolHash) || !digest(request.canonicalClaimSha256)
    || !Number.isSafeInteger(request.openingStarts) || request.openingStarts < 0
    || !Array.isArray(request.sourceIds) || request.sourceIds.length !== 2 || new Set(request.sourceIds).size !== 2
    || request.sourceIds.some(id => typeof id !== "string" || !/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/.test(id))
    || !Array.isArray(request.sourceUrls) || request.sourceUrls.length !== 2
    || new Set(request.sourceUrls.map(item => item?.sourceId)).size !== 2
    || new Set(request.sourceUrls.map(item => item?.url)).size !== 2) fail();
  for (const item of request.sourceUrls) {
    if (!exact(item, ["sourceId", "url"]) || !request.sourceIds.includes(item.sourceId) || typeof item.url !== "string") fail();
    let url; try { url = new URL(item.url); } catch { fail(); }
    if (url.protocol !== "https:" || url.href !== item.url || url.username || url.password || url.hash || url.port) fail();
  }
  privatePath(request.runtimeRoot, true); privatePath(request.stateRoot, true); privatePath(request.ledgerPath);
  if (request.runtimeRoot === request.stateRoot || process.argv[1] !== path.join(request.runtimeRoot, "run.mjs")
    || fileURLToPath(import.meta.url) !== path.join(request.runtimeRoot, "lib/k1-production-scoped-observer.mjs")
    || process.env.WATCHER_STATE_DIR !== request.stateRoot || process.env.CC_ACQUISITION_LEDGER !== request.ledgerPath
    || process.env.CC_K1_ORIGINAL_FULL_PRODUCTION !== undefined || process.env.CATALYST_ANCHOR_ACCOUNTING_PROOF !== undefined
    || !exact(request.scopedOccurrence, ["occurrence","claimToken","owner","ownerEpoch","authorityHash","authorityEpoch","cohortHash","selectionHash"])
    || !/^daily:\d{4}-\d\d-\d\d$/.test(request.scopedOccurrence.occurrence)
    || ![request.scopedOccurrence.claimToken,request.scopedOccurrence.owner].every(value => typeof value === "string" && /^[A-Za-z0-9][A-Za-z0-9._:-]{0,159}$/.test(value))
    || ![request.scopedOccurrence.ownerEpoch,request.scopedOccurrence.authorityEpoch].every(value => Number.isSafeInteger(value) && value > 0)
    || ![request.scopedOccurrence.authorityHash,request.scopedOccurrence.cohortHash,request.scopedOccurrence.selectionHash].every(digest)) fail();
  const contextPath = process.env.CATALOG_SCOPED_OCCURRENCE_CONTEXT_PATH;
  privatePath(contextPath);
  if (path.dirname(path.dirname(contextPath)) !== request.stateRoot
    || JSON.stringify(JSON.parse(fs.readFileSync(contextPath,"utf8"))) !== JSON.stringify(request.scopedOccurrence)) fail();
  const packaged = await readK1ProductionFullPackage(request.runtimeRoot);
  if (packaged.runtimeRootHash !== request.runtimeRootHash || packaged.observationProtocolHash !== request.observationProtocolHash) fail();
  const { AtomicRunLock, CatalogLedger, AttemptPublisher } = await import(pathToFileURL(path.join(request.runtimeRoot, "lib/control-plane.mjs")).href);
  const methods = { acquire: [AtomicRunLock, "acquire"], release: [AtomicRunLock, "release"],
    ...Object.fromEntries(["beginAttempt", "recordObservation", "recordArtifact", "recordSurfaceCheckpoint", "recordCensus", "retentionPins",
      "enqueueControlEvent", "buildWorkPlan", "previewAttemptCommitState", "commitAttempt", "markPublished", "upsertRemoteDelivery", "failAttempt", "close"]
      .map(name => [name, [CatalogLedger, name]])), ...Object.fromEntries(["begin", "writeArtifact", "publish"].map(name => [name, [AttemptPublisher, name]])) };
  for (const [name, [type, member]] of Object.entries(methods)) if (hash(type.prototype[member].toString()) !== METHOD_PINS[name]) fail();
  const state = { request, phase: "INSTALLED", lock: null, ledger: null, publisher: null,
    attempt: null, namespace: null, paused: false, acknowledged: false, ackCount: 0, closed: false, released: false,
    error: null, trace: [], traceBytes: 0, inputTrace: [], inputPrefix: null, journal: new Map(), receiveAck: null };
  live = state;
  process.on("message", (frame, handle) => {
    if (state.receiveAck) state.receiveAck(frame, handle);
    else { handle?.destroy?.(); state.error ??= "UNSOLICITED_IPC"; process.exitCode = 79; }
  });
  process.once("disconnect", () => {
    if (!state.released) { state.error ??= "EARLY_DISCONNECT"; process.exitCode = 79; }
  });
  const stack = [], clockOwners = new WeakMap(), uuid = crypto.randomUUID;
  const refusal = code => { state.error ??= code; process.exitCode = 79; };
  const add = (entry, field, value) => {
    const bytes = Buffer.byteLength(JSON.stringify(value)) + 16;
    if (state.traceBytes + bytes > MAXIMUM_TRACE_BYTES) { refusal("TRACE_LIMIT"); fail(); }
    state.traceBytes += bytes; entry[field].push(value);
  };
  const terminal = () => {
    if (!state.error) {
      try { inspectOriginalScopedHttpsInputTrace({ inputTrace: state.inputTrace, trace: state.trace, attemptId: state.attempt?.attemptId,
        stateRoot: request.stateRoot, prefix: state.inputPrefix, terminal: true, starts: null, bindings: request.sourceUrls }); }
      catch (error) { retainInputRefusalLocations(error); refusal("INPUT_TRACE_INCOMPLETE"); }
    }
    try { state.accounting?.close(); }
    catch { refusal("ACCOUNTING_CLOSE_REFUSED"); }
    state.released = true; state.phase = "TERMINAL";
    const frame = { schemaVersion: 1, type: "K1_ORIGINAL_SCOPED_OBSERVATION_PRODUCTION", nonce: request.nonce, pid: process.pid,
      ppid: process.ppid, atRestRuntimeRootHash: request.runtimeRootHash, observationProtocolHash: request.observationProtocolHash,
      attempt: state.attempt, namespace: state.namespace, trace: state.trace, inputTrace: state.inputTrace,
      inputPrefix: state.inputPrefix, diagnosticError: state.error,
      scopedOccurrence: request.scopedOccurrence, canonicalClaimSha256: request.canonicalClaimSha256,
      ledgerClosed: state.closed, released: true,
      retentionAcknowledgments: state.ackCount, completedAt: new Date().toISOString(),
      executionAuthority: false, captureAllowed: false, counted: false };
    const timer = setTimeout(() => process.exit(79), 2000); timer.unref();
    process.send(frame, error => { if (error) process.exitCode = 79; process.disconnect(); });
  };
  crypto.randomUUID = function (...args) {
    const value = uuid.apply(crypto, args);
    if (stack.length) add(stack.at(-1), "uuids", value);
    return value;
  };
  for (const [name, [type, member]] of Object.entries(methods)) {
    const original = type.prototype[member];
    type.prototype[member] = function (...args) {
      // Diagnostics may fail; the original finally operations must always get their cleanup turn.
      if (name === "close" || name === "release") {
        const expected = name === "close" ? state.ledger : state.lock;
        if (this !== expected || args.length || state.released) refusal("CLEANUP_ASSOCIATION_REFUSED");
        const wasReleased = state.released;
        const value = original.apply(this, args);
        if (this === expected && !wasReleased) {
          if (name === "close") state.closed = true;
          else { if (!state.closed || !state.acknowledged) refusal("INCOMPLETE_TERMINAL"); terminal(); }
        }
        return value;
      }
      if (name === "failAttempt" && state.error && !state.released) {
        if (this !== state.ledger || !state.attempt || args[0] !== state.attempt.attemptId) fail();
        return original.apply(this, args); // Preserve the owned native failure transaction; the sticky diagnostic refusal remains.
      }
      if (state.error || state.released || state.trace.length >= 256) { refusal("TRACE_OR_LIFETIME_REFUSED"); fail(); }
      if (name === "acquire") { if (state.lock || this.root !== request.stateRoot) fail(); state.lock = this; }
      else if (name === "beginAttempt") {
        if (!state.lock || state.attempt || this.stateRoot !== request.stateRoot
          || args[0]?.runKind !== "SCOPED" || !Array.isArray(args[0]?.sourceIds)
          || JSON.stringify([...args[0].sourceIds].sort()) !== JSON.stringify([...request.sourceIds].sort())) fail();
        state.ledger = this;
      } else if (name === "begin") {
        if (!state.attempt || state.publisher || this.ledger !== state.ledger || args[0] !== state.attempt.attemptId
          || this.root !== path.join(request.stateRoot, "artifacts")) fail();
        state.publisher = this;
      } else if (["writeArtifact", "publish"].includes(name)) {
        if (this !== state.publisher || args[0] !== state.attempt?.attemptId) fail();
      } else {
        if (this !== state.ledger || !state.attempt) fail();
        if (["recordObservation", "recordArtifact", "recordSurfaceCheckpoint", "recordCensus", "previewAttemptCommitState", "commitAttempt", "markPublished", "failAttempt"].includes(name)
          && args[0] !== state.attempt.attemptId) fail();
        if (name === "recordObservation" && !request.sourceIds.includes(args[1]?.sourceId)) fail();
        if (name === "upsertRemoteDelivery" && args[0] !== state.attempt.attemptId) fail();
      }
      let entry;
      try {
        entry = { index: state.trace.length, method: name, arguments: copy(args), clocks: [], uuids: [], returned: null, completed: false };
        const bytes = Buffer.byteLength(JSON.stringify(entry));
        if (state.traceBytes + bytes > MAXIMUM_TRACE_BYTES) fail();
        state.traceBytes += bytes;
      } catch { refusal("ARGUMENT_TRACE_LIMIT"); fail(); }
      state.trace.push(entry); stack.push(entry);
      let owner = clockOwners.get(this);
      if (!owner && typeof this.clock === "function") {
        const clock = this.clock; owner = { clock, depth: 0 }; clockOwners.set(this, owner);
        this.clock = function () {
          const value = clock.call(this);
          if (stack.length) add(stack.at(-1), "clocks", value.toISOString());
          return value;
        };
      }
      if (owner) owner.depth++;
      let value;
      try {
        value = original.apply(this, args);
        if (value && typeof value.then === "function") fail();
        const returned = copy(value), bytes = Buffer.byteLength(JSON.stringify(returned));
        if (state.traceBytes + bytes > MAXIMUM_TRACE_BYTES) fail();
        state.traceBytes += bytes; entry.returned = returned; entry.completed = true;
        if (name === "beginAttempt") state.attempt = copy(value);
        if (name === "begin") state.namespace = value;
        if (name === "failAttempt") refusal("ORIGINAL_SCOPED_FAILED");
      } catch (error) { refusal("ORIGINAL_OPERATION_OR_RETURN_REFUSED"); throw error; }
      finally { stack.pop(); if (owner && --owner.depth === 0) { this.clock = owner.clock; clockOwners.delete(this); } }
      return value;
    };
  }
  return Object.freeze({ bindAccounting(installation) {
    if (state.accounting || state.phase !== "INSTALLED" || typeof installation?.close !== "function") fail();
    state.accounting = installation;
  }, executionAuthority: false, captureAllowed: false });
}
/** Identity observer: invalid diagnostics latch refusal without changing native return/cleanup behavior. */
export function observeK1ProductionOriginalScopedInput(kind, value) {
  const state = live;
  if (!state || state.error) return value;
  try {
    if (arguments.length !== 2 || state.released || state.closed || state.inputTrace.length >= 512) throw new Error("INPUT_OWNER_REFUSED");
    let observed = value;
    if (kind === "https-hop-input" || kind === "https-final-input") {
      const hop = kind === "https-hop-input";
      if (!exact(value, hop ? ["hopUrl", "status", "headers", "rawBodyHash", "rawBodyByteLength"]
        : ["rawFinalUrl", "rawRedirectHosts", "rawBodyHash", "rawBodyByteLength"])) fail();
      const url = hop ? value.hopUrl : value.rawFinalUrl;
      const found = [...state.journal.values()].filter(entry => entry.url === url
        && (hop ? !entry.settled && !entry.hop : entry.settled && entry.hop && !entry.final));
      if (found.length !== 1) fail();
      const owner = found[0];
      observed = { attemptId: state.attempt.attemptId, sourceId: owner.sourceId, phase: "FIRST_PASS",
        admissionId: owner.id, attempt: 1, hop: 0, requestedUrl: owner.url, ...value };
      if (hop) owner.hop = true; else owner.final = true;
    }
    const data = parseOriginalScopedInput(kind, observed);
    if (kind === "admission-journal-prewrite") {
      if (!state.attempt || data.attemptId !== state.attempt.attemptId || data.kind !== "SCOPED"
        || data.namespace !== state.namespace) fail();
      if (data.eventType === "STARTED") {
        if (state.paused || state.journal.has(data.id) || state.journal.size >= 2
          || data.id !== state.journal.size + 1
          || !state.request.sourceUrls.some(item => item.sourceId === data.sourceId && item.url === data.url)) fail();
        state.journal.set(data.id, { id: data.id, sourceId: data.sourceId, url: data.url, settled: false, hop: false, final: false });
      } else if (data.eventType === "SETTLED") {
        const owner = state.journal.get(data.id);
        if (!owner || owner.settled || !owner.hop || owner.sourceId !== data.sourceId || owner.url !== data.url) fail();
        owner.settled = true;
      } else if (data.eventType !== "LIMITS" || state.journal.size) fail();
    }
    const row = { index: state.inputTrace.length, methodCount: state.trace.length,
      attemptId: state.attempt?.attemptId ?? null, afterAck: state.acknowledged, kind, value: data };
    const bytes = Buffer.byteLength(JSON.stringify(row)) + 16;
    if (state.traceBytes + bytes > MAXIMUM_TRACE_BYTES) throw new Error("INPUT_TRACE_LIMIT");
    state.traceBytes += bytes; state.inputTrace.push(row);
  } catch { state.error ??= "INPUT_OBSERVATION_REFUSED"; process.exitCode = 79; }
  return value;
}
/** Fixed packaged observation pause. An ACK confirms a parent snapshot and supplies no permission. */
export async function pauseK1ProductionOriginalScopedRetention() {
  const s = live;
  if (arguments.length || !s || s.error || s.paused || !s.attempt || !s.namespace || s.closed
    || s.trace.filter(row => row.method === "recordObservation" && row.completed).length !== 2
    || s.trace.at(-1)?.method !== "retentionPins") fail();
  try {
    s.inputPrefix = originalFullInputPrefix(s.inputTrace);
    inspectOriginalScopedHttpsInputTrace({ inputTrace: s.inputTrace, trace: s.trace, attemptId: s.attempt.attemptId,
      stateRoot: s.request.stateRoot, prefix: s.inputPrefix, terminal: false, starts: null, bindings: s.request.sourceUrls });
  } catch (error) { retainInputRefusalLocations(error); s.error ??= "INPUT_PREFIX_REFUSED"; fail(); }
  s.paused = true; s.phase = "WAITING_RETENTION_OBSERVATION";
  const message = { schemaVersion: 1, type: "K1_ORIGINAL_SCOPED_RETENTION_PAUSE_PRODUCTION", nonce: s.request.nonce,
    pid: process.pid, ppid: process.ppid, attemptId: s.attempt.attemptId, atRestRuntimeRootHash: s.request.runtimeRootHash,
    observationProtocolHash: s.request.observationProtocolHash, scopedOccurrence: s.request.scopedOccurrence,
    canonicalClaimSha256: s.request.canonicalClaimSha256, inputPrefix: s.inputPrefix,
    attempt: copy(s.attempt), namespace: s.namespace, trace: copy(s.trace), inputTrace: copy(s.inputTrace),
    pausedAt: new Date().toISOString(), executionAuthority: false };
  await new Promise((resolve, reject) => {
    let done = false;
    const refuse = code => { s.error ??= code; process.exitCode = 79; };
    const finish = error => {
      if (done) return; done = true; clearTimeout(timer);
      if (error) { refuse(error.message); reject(error); } else resolve();
    };
    const disconnected = () => {
      s.receiveAck = null;
      if (!s.released) { refuse("EARLY_DISCONNECT"); finish(new Error("K1_PRODUCTION_SCOPED_OBSERVATION_DISCONNECTED")); }
    };
    const receive = (ack, handle) => {
      s.ackCount++;
      if (handle || s.ackCount !== 1 || s.phase !== "WAITING_RETENTION_OBSERVATION"
        || !exact(ack, ["schemaVersion", "type", "nonce", "attemptId"]) || ack.schemaVersion !== 1
        || ack.type !== "K1_ORIGINAL_SCOPED_RETENTION_OBSERVED_PRODUCTION" || ack.nonce !== s.request.nonce || ack.attemptId !== s.attempt.attemptId) {
        handle?.destroy?.(); refuse("ACK_REFUSED"); finish(new Error("K1_PRODUCTION_SCOPED_OBSERVATION_ACK_REFUSED")); return;
      }
      s.acknowledged = true; s.phase = "OBSERVATION_RECORDED"; finish();
    };
    const timer = setTimeout(() => finish(new Error("K1_PRODUCTION_SCOPED_OBSERVATION_ACK_TIMEOUT")), 10000);
    // Keep the message guard through terminal disconnect: duplicate and late ACKs invalidate diagnostics.
    s.receiveAck = receive; process.once("disconnect", disconnected);
    process.send(message, error => { if (error) finish(error); });
  });
}
