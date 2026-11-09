// Synthetic format/refusal qualification only; no installed owner, native FULL or production cycle.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { it, describe } from "vitest";
import { originalFullTestInputOverlayPackage } from "./freshness-k1-original-full-input-overlays.mjs";
import { copyOriginalFullInputData, parseOriginalFullInput, originalFullInputPrefix, inspectOriginalFullInputTrace, assertOriginalFullJournalSources, inspectOriginalFullHttpsInputTrace, parseOriginalFullHttpsTransportProfile, ORIGINAL_FULL_HTTPS_PROFILE, inspectOriginalScopedHttpsInputTrace, parseOriginalScopedInput, parseOriginalScopedHttpsTransportProfile } from "./freshness-k1-original-full-input-contract.mjs";
import { observeK1OriginalFullInput } from "./freshness-k1-original-full-preload.mjs";
import { registeredSources, registeredPrimarySourceUrls } from "./freshness-pilot-environment.mjs";
const id = "full-11111111-1111-4111-8111-111111111111", stateRoot = "/TEST/private/state";
function fixture() {
  const trace = ["acquire", "beginAttempt", "begin", "recordObservation", "recordObservation", "retentionPins", "buildWorkPlan", "previewAttemptCommitState", "writeArtifact", "publish", "markPublished", "upsertRemoteDelivery"]
    .map((method, index) => ({ method, index, completed: true, returned: method === "retentionPins" ? { attemptIds: [id] } : null }));
  trace[11].arguments = [id, { nextRetryAt: new Date(12500 + 15 * 60 * 1000).toISOString() }];
  trace[3].arguments = [id, { sourceId: "source-onepay", evidence: { documents: [{ role: "PRIMARY" }] } }];
  trace[4].arguments = [id, { sourceId: "source-paypal", evidence: { documents: [{ role: "PRIMARY" }] } }];
  const inputTrace = [], add = (kind, value, methodCount = 3, afterAck = false) => inputTrace.push({ index: inputTrace.length,
    methodCount, attemptId: inputTrace.length ? id : null, afterAck, kind, value });
  add("run-start-clock", 9000, 0);
  add("admission-journal-prewrite", { namespace: stateRoot + "/artifacts/inflight/" + id, kind: "FULL", attemptId: id, eventType: "LIMITS", id: null, sourceId: null, url: null, at: new Date(9001).toISOString() });
  add("scheduler-created", { minimumDelayMs: 2000, maximumDelayMs: 2000, maximumCooldownMs: 60000 });
  for (const [requestId, key] of [[1, "www.onepay.com"], [2, "www.paypal.com"]]) {
    add("scheduler-request", { requestId, hostname: key, key, deadlineAt: 50000 }); add("scheduler-queue-installed", { requestId, key });
  }
  function request(requestId, key, wait) {
    const event = (kind, value = {}) => add("scheduler-" + kind, { requestId, ...value });
    event("admitted", { key }); event("random", { value: 0 });
    event("times", { phase: "LOOP", loop: 1, wall: requestId === 1 ? 10000 : 10011, elapsed: requestId === 1 ? 10 : 20.285 });
    if (wait) { event("wait-enter", { remaining: 500 - (20.285 - 20) }); event("wait-settled", { status: "FULFILLED" });
      event("times", { phase: "LOOP", loop: 2, wall: 10511, elapsed: 520.4 }); }
    event("times", { phase: "BEFORE_OPERATION", loop: wait ? 2 : 1, wall: requestId === 1 ? 10001 : 10512, elapsed: requestId === 1 ? 11 : 521 });
    event("operation-enter", { key });
    const base = { namespace: stateRoot + "/artifacts/inflight/" + id, kind: "FULL", attemptId: id, id: requestId,
      sourceId: requestId === 1 ? "source-onepay" : "source-paypal", url: "https://" + key + "/TEST" };
    add("admission-journal-prewrite", { ...base, eventType: "STARTED", at: new Date(requestId === 1 ? 10002 : 10513).toISOString() });
    add("admission-journal-prewrite", { ...base, eventType: "SETTLED", at: new Date(requestId === 1 ? 10005 : 10515).toISOString() });
    event("operation-settled", { status: "FULFILLED" });
    event("times", { phase: "COMPLETION", loop: wait ? 2 : 1, wall: requestId === 1 ? 10010 : 10520, elapsed: requestId === 1 ? 20 : 530 });
    event("completion-updated", { key }); event("released", { key }); event("cleanup", { key, activeHostQueues: requestId === 1 ? 1 : 0 });
  }
  request(1, "www.onepay.com", false); request(2, "www.paypal.com", true);
  add("cache-persist-clock", 10600, 5); add("scheduler-stats-begin", null, 5);
  add("scheduler-stats-result", { requests: 2, waitCount: 1, totalWaitMs: 500 - (20.285 - 20), cooldownDeferrals: 0,
    cooldownWaits: 0, totalCooldownWaitMs: 0, maximumObservedCooldownMs: 0, activeHostQueues: 0, activeHostCooldowns: 0 }, 5);
  const prefix = originalFullInputPrefix(inputTrace), prefixTrace = structuredClone(inputTrace);
  const capture = { removedAttempts: 0, removedMetadataFiles: 0, removedObjects: 0, retainedPins: { metadataFiles: 2, objectHashes: 15 }, missingPins: 0, unsafeEntries: 0,
    objectPruneDeferred: false, retainedBytes: { attemptMetadata: 3006, captureObjects: 266365, total: 269371 },
    quota: { status: "WITHIN_LIMIT", softQuotaBytes: 2 * 1024 ** 3, hardQuotaBytes: 4 * 1024 ** 3, overageBytes: 0 } };
  const operational = { removedAttempts: 0, removedDiagnostics: 0, removedInflight: 0, removedGatewayPackets: 0, removedRollbackBundles: 0,
    retainedPins: { attemptIds: 1, gatewayPackets: 8, rollbackBundles: 0 }, missingPins: 0, unresolvedInflight: { namespaces: 0, associationInvalid: 0, journalUnreadable: 0, lifecycleInvalid: 0, openRequests: 0, schemaUnsupported: 0 }, unsafeEntries: 0, pruneDeferred: false,
    retainedBytes: { attemptArtifacts: 0, diagnostics: 0, inflight: 5288, gatewayPackets: 16346, rollbackBundles: 0, sqlite: 661384, total: 683018 },
    quota: { status: "WITHIN_LIMIT", softQuotaBytes: 1024 ** 3, hardQuotaBytes: 2 * 1024 ** 3, overageBytes: 0 } };
  add("retention-capture-input", { stateRoot, nowMs: 11000, captureRetentionDays: 45, softQuotaBytes: 2 * 1024 ** 3, hardQuotaBytes: 4 * 1024 ** 3, pins: trace[5].returned }, 6, true);
  add("retention-capture-result", capture, 6, true);
  add("retention-operational-input", { stateRoot, nowMs: 11001, attemptRetentionDays: 400, diagnosticRetentionDays: 90, inflightRetentionDays: 7,
    gatewayRetentionDays: 400, rollbackRetentionDays: 90, softQuotaBytes: 1024 ** 3, hardQuotaBytes: 2 * 1024 ** 3, pins: trace[5].returned, activeAttemptIds: [id] }, 6, true);
  add("retention-operational-result", operational, 6, true);
  add("retention-health-input", { attemptId: id, checkedAt: new Date(11002).toISOString(), capture, operational }, 6, true);
  add("run-summary-clock", 12000, 8, true); add("remote-heartbeat-clock", 12500, 11, true); add("run-output-clock", 13000, 12, true);
  return { inputTrace, trace, attemptId: id, stateRoot, prefix, terminal: true,
    starts: [{ host: "onepay.com", at: new Date(10002).toISOString() }, { host: "paypal.com", at: new Date(10513).toISOString() }], prefixTrace };
}
const resign = f => { f.prefix = originalFullInputPrefix(f.inputTrace.slice(0, f.inputTrace.findIndex(row => row.kind === "retention-capture-input"))); return f; };
const inspect = f => { const { prefixTrace: unused, ...input } = f; void unused; return inspectOriginalFullInputTrace(input); };
it("independently replays original spacing, queued cleanup, empty cooldown stats and exact retention association", () => {
  const f = fixture(), result = inspect(f); assert.equal(result.requestCount, 2); assert.equal(result.sqlAndFilesExact, false);
  assert.equal(result.executionAuthority, false); assert.equal(result.counted, false);
  assert.equal(inspectOriginalFullInputTrace({ ...f, inputTrace: f.prefixTrace, terminal: false, prefix: null }).inputCount, f.prefix.count);
});
it.each([
  ["wrong factory", "scheduler-created", row => { row.value.minimumDelayMs = 1200; }],
  ["foreign attempt", "scheduler-request", row => { row.attemptId = "full-foreign"; }],
  ["random not zero", "scheduler-random", row => { row.value.value = 0.5; }],
  ["monotonic regression", "scheduler-times", row => { row.value.elapsed = -1; }],
  ["physical wait changed", "scheduler-wait-enter", row => { row.value.remaining = 500; }],
  ["wait rejected", "scheduler-wait-settled", row => { row.value.status = "REJECTED"; }],
  ["operation rejected", "scheduler-operation-settled", row => { row.value.status = "REJECTED"; }],
  ["cleanup mismatch", "scheduler-cleanup", row => { row.value.activeHostQueues = 17; }],
  ["stats changed", "scheduler-stats-result", row => { row.value.totalWaitMs++; }],
  ["retention before ack", "retention-capture-input", row => { row.afterAck = false; }],
  ["changed state root", "retention-capture-input", row => { row.value.stateRoot += "/other"; }],
  ["changed quota", "retention-capture-input", row => { row.value.hardQuotaBytes++; }],
  ["foreign pins", "retention-capture-input", row => { row.value.pins = { attemptIds: [] }; }],
  ["missing active attempt", "retention-operational-input", row => { row.value.activeAttemptIds = []; }],
  ["health result association", "retention-health-input", row => { row.value.capture = {}; }],
  ["early summary", "run-summary-clock", row => { row.methodCount = 6; }],
  ["early output", "run-output-clock", row => { row.methodCount = 9; }],
])("refuses %s", (label, kind, mutate) => { const f = fixture(); mutate(f.inputTrace.find(row => row.kind === kind)); resign(f); assert.throws(() => inspect(f)); });
it.each(["scheduler-created", "scheduler-admitted", "scheduler-operation-enter", "scheduler-cleanup", "cache-persist-clock", "scheduler-stats-begin", "retention-operational-result", "run-output-clock"])(
  "refuses missing %s", kind => { const f = fixture(); f.inputTrace.splice(f.inputTrace.findIndex(row => row.kind === kind), 1); f.inputTrace.forEach((row, i) => { row.index = i; }); resign(f); assert.throws(() => inspect(f)); });
it("rejects a changed authenticated pause prefix and mismatched counted START host/time", () => {
  const f = fixture(); f.prefix = { ...f.prefix, sha256: "a".repeat(64) }; assert.throws(() => inspect(f));
  const g = fixture(); g.starts[0].host = "paypal.com"; assert.throws(() => inspect(g));
  const h = fixture(); h.starts[0].at = new Date(9000).toISOString(); assert.throws(() => inspect(h));
});
it("copies only bounded data without invoking getters or proxy traps", () => {
  let calls = 0; const getter = Object.defineProperty({}, "value", { get() { calls++; return 1; } });
  const proxy = new Proxy({}, { ownKeys() { calls++; return []; } });
  assert.throws(() => copyOriginalFullInputData(getter)); assert.throws(() => copyOriginalFullInputData(proxy)); assert.equal(calls, 0);
  const data = { a: [1, "value", null] }, copy = copyOriginalFullInputData(data); assert.notEqual(copy, data); assert.equal(Object.isFrozen(copy.a), true); assert.equal(Object.isFrozen(data), false);
});
it.each([undefined, NaN, Infinity, 1n, new Date(), () => {}, Array(2), "x".repeat(8193)])("refuses unsupported data %s", value => {
  assert.throws(() => copyOriginalFullInputData(value));
});
it("refuses unknown kinds and extra event fields", () => {
  assert.throws(() => parseOriginalFullInput("caller-authorized", {}));
  assert.throws(() => parseOriginalFullInput("scheduler-created", { minimumDelayMs: 2000, maximumDelayMs: 2000, maximumCooldownMs: 60000, authority: true }));
});
it("cold observer is synchronous identity even for hostile values and cannot create an owner", () => {
  let calls = 0; const value = new Proxy({}, { get() { calls++; throw new Error("unused"); } });
  assert.equal(observeK1OriginalFullInput("unknown", value), value); assert.equal(calls, 0);
  assert.equal(observeK1OriginalFullInput("run-start-clock", 1), 1);
});

it("replays cooldown insertion, original defer clock and one stats filter clock per entry", () => {
  const f = fixture(), beforeCache = f.inputTrace.findIndex(row => row.kind === "cache-persist-clock");
  const base = { methodCount: 3, attemptId: id, afterAck: false };
  f.inputTrace.splice(beforeCache, 0,
    { ...base, kind: "scheduler-defer-input", value: { hostname: "www.onepay.com", key: "www.onepay.com", requestedDelayMs: 17.1 } },
    { ...base, kind: "scheduler-defer-clock", value: 10530 },
    { ...base, kind: "scheduler-defer-result", value: { key: "www.onepay.com", delayMs: 18, cooldownUntil: 10548 } });
  const stats = f.inputTrace.find(row => row.kind === "scheduler-stats-result");
  stats.value.cooldownDeferrals = 1; stats.value.maximumObservedCooldownMs = 18;
  f.inputTrace.splice(f.inputTrace.indexOf(stats), 0, { ...base, methodCount: 5, kind: "scheduler-stats-clock", value: 10600 });
  f.inputTrace.forEach((row, index) => { row.index = index; });
  f.prefix = originalFullInputPrefix(f.inputTrace.slice(0, f.inputTrace.findIndex(row => row.afterAck)));
  assert.equal(inspect(f).requestCount, 2);
  f.inputTrace.splice(f.inputTrace.findIndex(row => row.kind === "scheduler-stats-clock"), 1); assert.throws(() => inspect(f));
});
it("parent replay rejects hostile records before reading behavior", () => {
  let calls = 0; const f = fixture(); f.inputTrace[0] = Object.defineProperty({}, "kind", { get() { calls++; return "run-start-clock"; } });
  assert.throws(() => inspect(f)); assert.equal(calls, 0);
});
describe.runIf(Boolean(process.env.CURRENT884_C149_RUNTIME_ROOT))("exact six-module package without runtime evaluation", () => {
  it("binds every executed byte plus builder/observer/contract, keeping request and pause within 4096 bytes", () => {
    const root = process.env.CURRENT884_C149_RUNTIME_ROOT, result = originalFullTestInputOverlayPackage(root);
    const sha = bytes => crypto.createHash("sha256").update(bytes).digest("hex");
    assert.deepEqual(result.descriptor.modules.map(item => item.relativePath), ["run.mjs", "lib/secure-transport.mjs", "lib/transport-cache.mjs", "lib/retention.mjs", "lib/request-admission.mjs", "lib/control-plane.mjs"]);
    for (const item of result.modules) {
      assert.equal(sha(item.original), item.descriptor.atRestSha256); assert.equal(sha(item.bytes), item.descriptor.executingTestSha256);
      assert.deepEqual(item.original, fs.readFileSync(path.join(root, item.relativePath)));
      assert.equal(result.descriptor.modules.find(row => row.relativePath === item.relativePath).executingTestSha256, sha(item.bytes));
    }
    const runtime = "/private/var/folders/nd/tmqtrvx55mzcf7qdk9th9q100000gn/T/bounded-offline-current884-TESTXX/anchor-stage/runtime";
    const request = { schemaVersion: 1, domain: "ORIGINAL_FULL_DIAGNOSTIC_TEST_ONLY", runtimeRoot: runtime, runtimeRootHash: "a".repeat(64),
      stateRoot: stateRoot.repeat(10), ledgerPath: (stateRoot + "/ledger.jsonl").repeat(10), proofPath: (stateRoot + "/proof.json").repeat(10),
      sourceIds: ["pilot-registration:" + "a".repeat(48), "pilot-registration:" + "b".repeat(48)], nonce: "c".repeat(64), openingStarts: 884, runOverlay: result.descriptor };
    const pause = { schemaVersion: 1, type: "K1_ORIGINAL_FULL_RETENTION_PAUSE_TEST", nonce: request.nonce, pid: 1, ppid: 2, attemptId: id,
      atRestRuntimeRootHash: request.runtimeRootHash, runOverlay: result.descriptor, inputPrefix: fixture().prefix, pausedAt: new Date(0).toISOString(), executionAuthority: false };
    assert.ok(Buffer.byteLength(JSON.stringify(request)) < 4096); assert.ok(Buffer.byteLength(JSON.stringify(pause)) < 4096);
    assert.equal(result.descriptor.inputContractSha256, sha(fs.readFileSync(new URL("./freshness-k1-original-full-input-contract.mjs", import.meta.url))));
    result.modules[0].bytes[0] ^= 1; assert.notEqual(sha(result.modules[0].bytes), result.modules[0].descriptor.executingTestSha256);
    assert.equal(result.descriptor.executionAuthority, false); assert.equal(result.descriptor.counted, false);
  });
});

it("refuses reversing admission of two already installed native global FIFO tails", () => {
  const f = fixture();
  for (const row of f.inputTrace) if (row.kind.startsWith("scheduler-") && row.kind !== "scheduler-request" && row.kind !== "scheduler-queue-installed" && row.value?.requestId) {
    row.value.requestId = 3 - row.value.requestId;
    if (row.value.key) row.value.key = row.value.key === "www.onepay.com" ? "www.paypal.com" : "www.onepay.com";
  }
  f.starts[0].host = "paypal.com"; f.starts[1].host = "onepay.com"; resign(f); assert.throws(() => inspect(f));
});
it.each(["LOOP", "BEFORE_OPERATION"])("refuses exact native deadline equality at %s independently of prefix", phase => {
  const f = fixture(), request = f.inputTrace.find(row => row.kind === "scheduler-request");
  request.value.deadlineAt = phase === "LOOP" ? 10000 : 10001;
  if (phase === "LOOP") f.inputTrace.find(row => row.kind === "scheduler-times" && row.value.phase === "BEFORE_OPERATION").value.wall = 9999;
  resign(f); assert.throws(() => inspect(f));
});
it("refuses scheduler construction after observations and summary after publication", () => {
  const f = fixture(); for (const row of f.inputTrace.slice(1, f.prefix.count)) row.methodCount = 5;
  resign(f); assert.throws(() => inspect(f));
  const g = fixture(); g.inputTrace.find(row => row.kind === "run-summary-clock").methodCount = 10; assert.throws(() => inspect(g));
});
it.each([
  ["negative removal", value => { value.removedAttempts = -1; }],
  ["nonboolean deferred", value => { value.objectPruneDeferred = "false"; }],
  ["missing retained pins", value => { value.retainedPins = {}; }],
  ["extra byte key", value => { value.retainedBytes.other = 0; }],
  ["wrong byte total", value => { value.retainedBytes.total++; }],
  ["wrong quota state", value => { value.quota.status = "HARD_EXCEEDED"; }],
  ["extra quota key", value => { value.quota.authority = true; }],
  ["wrong overage", value => { value.quota.overageBytes = 1; }],
])("refuses malformed nested native retention result: %s", (label, mutate) => {
  const f = fixture(), row = f.inputTrace.find(row => row.kind === "retention-capture-result"); mutate(row.value); assert.throws(() => inspect(f));
});
it("refuses malformed operational unresolved journal counts", () => {
  const f = fixture(); f.inputTrace.find(row => row.kind === "retention-operational-result").value.unresolvedInflight.namespaces = 1; assert.throws(() => inspect(f));
});

it.each(["LIMITS", "STARTED", "SETTLED"])("refuses missing original journal %s clock without relying on prefix mismatch", type => {
  const f = fixture(), index = f.inputTrace.findIndex(row => row.kind === "admission-journal-prewrite" && row.value.eventType === type);
  f.inputTrace.splice(index, 1); f.inputTrace.forEach((row, i) => { row.index = i; }); resign(f); assert.throws(() => inspect(f));
});
it.each([
  ["foreign namespace", value => { value.namespace += "-foreign"; }],
  ["foreign source", value => { value.sourceId = "source-foreign"; }],
  ["foreign journal id", value => { value.id = 4; }],
  ["clock outside operation", value => { value.at = new Date(14000).toISOString(); }],
])("refuses %s in an original journal prewrite", (label, mutate) => {
  const f = fixture(); mutate(f.inputTrace.find(row => row.kind === "admission-journal-prewrite" && row.value.eventType === "STARTED").value);
  resign(f); assert.throws(() => inspect(f));
});
it("refuses missing heartbeat clock or retry deadline not derived from its exact original scalar", () => {
  const f = fixture(); f.inputTrace.splice(f.inputTrace.findIndex(row => row.kind === "remote-heartbeat-clock"), 1); f.inputTrace.forEach((row, i) => { row.index = i; }); assert.throws(() => inspect(f));
  const g = fixture(); g.trace.at(-1).arguments[1].nextRetryAt = new Date(12501 + 15 * 60 * 1000).toISOString(); assert.throws(() => inspect(g));
});

const sourceBindings = () => [{ sourceId: "source-onepay", url: "https://www.onepay.com/TEST" }, { sourceId: "source-paypal", url: "https://www.paypal.com/TEST" }];
it("parent binds exact journal URL through private registry mapping, without an invented document URL", () => {
  const f = fixture(); assert.equal(Object.hasOwn(f.trace[3].arguments[1].evidence.documents[0], "requestedUrl"), false);
  assert.doesNotThrow(() => { inspect(f); assertOriginalFullJournalSources(f.inputTrace, sourceBindings()); });
  f.inputTrace.find(row => row.kind === "admission-journal-prewrite" && row.value.eventType === "STARTED").value.url += "-different";
  assert.throws(() => assertOriginalFullJournalSources(f.inputTrace, sourceBindings()));
});
it("rejects foreign, duplicate or incomplete parent registry associations", () => {
  const f = fixture(), foreign = sourceBindings(); foreign[0].sourceId = "foreign"; assert.throws(() => assertOriginalFullJournalSources(f.inputTrace, foreign));
  assert.throws(() => assertOriginalFullJournalSources(f.inputTrace, [sourceBindings()[0], sourceBindings()[0]]));
  assert.throws(() => assertOriginalFullJournalSources(f.inputTrace, sourceBindings().slice(0, 1)));
});
it.runIf(Boolean(process.env.CURRENT884_C149_EVIDENCE_ROOT))("replays genuine retained native document shapes with no requestedUrl field", () => {
  const publicDiagnostic = JSON.parse(fs.readFileSync(path.join(process.env.CURRENT884_C149_EVIDENCE_ROOT, "C149-original-full-public-diagnostic-v8.json"), "utf8"));
  const observations = publicDiagnostic.diagnostic.frame.trace.filter(row => row.method === "recordObservation");
  const f = fixture();
  for (const [index, key] of ["onepay.com", "paypal.com"].entries()) {
    const observed = observations.find(row => row.arguments[1].evidence.finalHost === key).arguments[1];
    assert.ok(observed.evidence.documents.every(document => !Object.hasOwn(document, "requestedUrl")));
    f.trace[index + 3].arguments[1].evidence.documents = observed.evidence.documents;
  }
  assert.doesNotThrow(() => { inspect(f); assertOriginalFullJournalSources(f.inputTrace, sourceBindings()); });
});

it("uses the real registeredSources nested result in the FULL preparation mapping", () => {
  const rows = sourceBindings().map(source => ({ source_id: source.sourceId, registry_json: JSON.stringify({ sourceId: source.sourceId,
    urls: [{ role: "PRIMARY", url: source.url }] }) }));
  const ledger = { db: { prepare(query) { assert.equal(query, "SELECT source_id, registry_json FROM sources WHERE active=1 ORDER BY source_id"); return { all: () => rows }; } } };
  const registered = registeredSources(ledger); assert.equal(registered[0].urls, undefined);
  const bindings = registeredPrimarySourceUrls(registered); assert.deepEqual(bindings, sourceBindings());
  assert.equal(Object.isFrozen(bindings), true); assert.equal(Object.isFrozen(bindings[0]), true);
  assert.doesNotThrow(() => assertOriginalFullJournalSources(fixture().inputTrace, bindings));
  rows[0].registry_json = "{"; assert.throws(() => registeredPrimarySourceUrls(registeredSources(ledger)), /ORIGINAL_FULL_SOURCE_URL_SCOPE_REFUSED/);
});
it.each([null, [], [{ sourceId: "wrong", definition: null }], sourceBindings().map(source => ({ ...source, definition: { sourceId: source.sourceId, urls: [] } }))])(
  "refuses unregistered or missing nested PRIMARY definitions %j", sources => { assert.throws(() => registeredPrimarySourceUrls(sources), /ORIGINAL_FULL_SOURCE_URL_SCOPE_REFUSED/); });

it("projects original lexical inputs only after terminal validation, with independently replayed scheduler counters", () => {
  const f = fixture(), result = inspect(f), o = result.originalInputs;
  assert.deepEqual(Object.keys(o).sort(), ["cachePersistMs","captureInput","captureResult","healthCheckedAt","journalTimes","operationalInput","operationalResult","remoteRetryMs","runStartedMs","schedulerStats","summaryMs"].sort());
  assert.equal(o.runStartedMs, 9000); assert.equal(o.cachePersistMs, 10600); assert.equal(o.summaryMs, 12000); assert.equal(o.remoteRetryMs, 12500);
  assert.deepEqual(o.journalTimes, f.inputTrace.filter(row => row.kind === "admission-journal-prewrite").map(row => row.value.at));
  assert.deepEqual(o.schedulerStats, f.inputTrace.find(row => row.kind === "scheduler-stats-result").value);
  assert.notEqual(o.schedulerStats, f.inputTrace.find(row => row.kind === "scheduler-stats-result").value);
  assert.equal(o.healthCheckedAt, new Date(11002).toISOString());
  assert.equal(o.captureInput.nowMs, 11000); assert.equal(o.operationalInput.nowMs, 11001);
  for (const value of [o, o.schedulerStats, o.journalTimes, o.captureInput, o.captureResult, o.operationalInput, o.operationalResult]) assert.equal(Object.isFrozen(value), true);
  f.inputTrace.find(row => row.kind === "scheduler-stats-result").value.requests = 99;
  assert.equal(o.schedulerStats.requests, 2); assert.throws(() => inspect(f));
});
it("does not expose a terminal projection from an authenticated pre-retention prefix", () => {
  const f = fixture(); assert.equal(inspectOriginalFullInputTrace({ ...f, inputTrace: f.prefixTrace, terminal: false, prefix: null }).originalInputs, null);
});

const retainedC170Prefix=()=>JSON.parse(fs.readFileSync(new URL("./test-fixtures/current884-full-input-prefix-c170.json",import.meta.url),"utf8"));
it("replays the unchanged 37 original C170 prefix events with native www scheduler keys",()=>{
  const f=retainedC170Prefix();assert.equal(f.origin.qualifying,false);
  const result=inspectOriginalFullInputTrace({inputTrace:f.inputTrace,trace:f.trace,attemptId:f.attemptId,stateRoot:f.stateRoot});
  assert.equal(result.inputCount,37);assert.equal(result.requestCount,2);assert.equal(result.executionAuthority,false);assert.equal(result.originalInputs,null);
  assert.deepEqual(f.inputTrace.filter(r=>r.kind==="scheduler-request").map(r=>r.value.key),["www.onepay.com","www.paypal.com"]);
});
it.each(["bare-key-for-www","foreign-host","wrong-journal-host"])("refuses a changed native C170 host association: %s",fault=>{
  const f=retainedC170Prefix(),request=f.inputTrace.find(r=>r.kind==="scheduler-request");
  if(fault==="bare-key-for-www")request.value.key="onepay.com";
  if(fault==="foreign-host"){request.value.hostname="www.foreign.example";request.value.key="www.foreign.example";}
  if(fault==="wrong-journal-host")f.inputTrace.find(r=>r.kind==="admission-journal-prewrite"&&r.value.eventType==="STARTED").value.url="https://onepay.com/TEST";
  assert.throws(()=>inspectOriginalFullInputTrace({inputTrace:f.inputTrace,trace:f.trace,attemptId:f.attemptId,stateRoot:f.stateRoot}));
});

function httpsFixture() {
  const f = fixture(), rows = [];
  f.bindings = f.inputTrace.filter(row => row.kind === "admission-journal-prewrite" && row.value.eventType === "STARTED")
    .map(row => ({ sourceId: row.value.sourceId, url: row.value.url }));
  for (const row of f.inputTrace) {
    if (row.kind === "admission-journal-prewrite" && row.value.eventType === "SETTLED") {
      const common = { attemptId: id, sourceId: row.value.sourceId, phase: "FIRST_PASS", admissionId: row.value.id,
        attempt: 1, hop: 0, requestedUrl: row.value.url, rawBodyHash: "a".repeat(64), rawBodyByteLength: 42 };
      rows.push({ ...row, kind: "https-hop-input", value: { ...common, hopUrl: row.value.url, status: 200,
        headers: { "content-type": "text/html; charset=utf-8", "content-length": null,
          location: null, etag: null, "last-modified": null, "retry-after": null } } });
      rows.push(row);
      rows.push({ ...row, kind: "https-final-input", value: { ...common, rawFinalUrl: row.value.url,
        rawRedirectHosts: [new URL(row.value.url).hostname] } });
    } else rows.push(row);
  }
  f.inputTrace = rows; f.inputTrace.forEach((row, index) => { row.index = index; }); resign(f);
  return f;
}
const inspectHttps = f => { const { prefixTrace: unused, ...input } = f; void unused; return inspectOriginalFullHttpsInputTrace(input); };
const resignHttps = f => { f.inputTrace.forEach((row, index) => { row.index = index; }); return resign(f); };
describe("C213 strict HTTPS lexical facts (synthetic format only)", () => {
  it("replays two exact admissions, raw header/body/final facts and original scheduler with no provenance or authority", () => {
    const f = httpsFixture(), result = inspectHttps(f);
    assert.equal(result.requestCount, 2); assert.equal(result.transportProfile.profile, ORIGINAL_FULL_HTTPS_PROFILE);
    assert.equal(result.transportProfile.records[0].rawRedirectHosts[0], "www.onepay.com");
    assert.equal(Object.isFrozen(result.transportProfile.records[0].headers), true);
    for (const key of ["inputOwnerProvenanceQualified", "ownerContinuationAllowed", "executionAuthority", "counted"]) assert.equal(result[key], false);
    assert.throws(() => inspectOriginalFullInputTrace(f)); // Historical replay never silently consumes the new branch.
  });
  it("C214 validates the exact pre-retention HTTPS prefix without fabricating terminal clocks or continuation", () => {
    const f=httpsFixture(); f.inputTrace=f.inputTrace.slice(0,f.prefix.count);
    f.trace=f.trace.slice(0,f.trace.findIndex(row=>row.method==="retentionPins")+1);f.terminal=false;
    const result=inspectHttps(f);assert.equal(result.requestCount,2);assert.equal(result.originalInputs,null);
    assert.equal(result.transportProfile.records.length,2);assert.equal(result.ownerContinuationAllowed,false);
    assert.equal(result.executionAuthority,false);
    const missing=structuredClone(f);missing.inputTrace.pop();missing.prefix=originalFullInputPrefix(missing.inputTrace);
    assert.throws(()=>inspectHttps(missing));
    const premature=structuredClone(f);premature.terminal=true;assert.throws(()=>inspectHttps(premature));
  });
  it("accepts only absent or exact canonical content length without changing original journal/model inputs", () => {
    const f = httpsFixture(), original = inspectHttps(f);
    f.inputTrace.find(row => row.kind === "https-hop-input").value.headers["content-length"] = "42";
    resign(f);
    const result = inspectHttps(f); assert.deepEqual(result.originalInputs, original.originalInputs);
    assert.equal(result.transportProfile.records[0].headers["content-length"], "42");
  });
  it.each(["missing-header", "extra-header", "etag", "last-modified", "retry-after", "location", "array-header",
    "media", "length", "padded-length", "status", "source", "admission", "retry", "redirect", "body-hash", "body-length",
    "raw-www", "raw-url", "extra-hop", "missing-final"])("refuses %s without changing signed receipt assumptions", fault => {
      const f = httpsFixture(), hop = f.inputTrace.find(row => row.kind === "https-hop-input"),
        final = f.inputTrace.find(row => row.kind === "https-final-input");
      if (fault === "missing-header") delete hop.value.headers.etag;
      if (fault === "extra-header") hop.value.headers["set-cookie"] = "DO_NOT_COLLECT";
      if (["etag", "last-modified", "retry-after", "location"].includes(fault)) hop.value.headers[fault] = "unsupported";
      if (fault === "array-header") hop.value.headers["content-type"] = ["text/html; charset=utf-8"];
      if (fault === "media") hop.value.headers["content-type"] = "TEXT/HTML";
      if (fault === "length") hop.value.headers["content-length"] = "43";
      if (fault === "padded-length") hop.value.headers["content-length"] = "042";
      if (fault === "status") hop.value.status = 304;
      if (fault === "source") hop.value.sourceId = "foreign-source";
      if (fault === "admission") hop.value.admissionId = 2;
      if (fault === "retry") hop.value.attempt = 2;
      if (fault === "redirect") hop.value.hop = 1;
      if (fault === "body-hash") final.value.rawBodyHash = "b".repeat(64);
      if (fault === "body-length") final.value.rawBodyByteLength = 43;
      if (fault === "raw-www") final.value.rawRedirectHosts = ["onepay.com"];
      if (fault === "raw-url") final.value.rawFinalUrl = "https://onepay.com/TEST";
      if (fault === "extra-hop") f.inputTrace.splice(f.inputTrace.indexOf(hop), 0, structuredClone(hop));
      if (fault === "missing-final") f.inputTrace.splice(f.inputTrace.indexOf(final), 1);
      resignHttps(f); assert.throws(() => inspectHttps(f));
    });
  it.each(["before-start", "after-settlement", "early-final", "after-observation", "after-ack"])("refuses %s lexical ordering", fault => {
    const f = httpsFixture(), hop = f.inputTrace.find(row => row.kind === "https-hop-input"),
      final = f.inputTrace.find(row => row.kind === "https-final-input");
    if (fault === "before-start") { f.inputTrace.splice(f.inputTrace.indexOf(hop), 1); f.inputTrace.splice(3, 0, hop); }
    if (fault === "after-settlement") {
      f.inputTrace.splice(f.inputTrace.indexOf(hop), 1);
      const end = f.inputTrace.findIndex(row => row.kind === "admission-journal-prewrite" && row.value.eventType === "SETTLED");
      f.inputTrace.splice(end + 1, 0, hop);
    }
    if (fault === "early-final") { f.inputTrace.splice(f.inputTrace.indexOf(final), 1); f.inputTrace.splice(f.inputTrace.indexOf(hop) + 1, 0, final); }
    if (fault === "after-observation") { final.methodCount = 4; f.inputTrace.filter(row => row.index > final.index && row.methodCount < 4).forEach(row => { row.methodCount = 4; }); }
    if (fault === "after-ack") final.afterAck = true;
    resignHttps(f); assert.throws(() => inspectHttps(f));
  });
  it("rejects a changed authenticated prefix and hostile profile values without invoking accessors", () => {
    const f = httpsFixture(); f.prefix = { ...f.prefix, sha256: "b".repeat(64) }; assert.throws(() => inspectHttps(f));
  });
  it("keeps header data descriptor-only and profile hash-shaped values strictly typed", () => {
    const profile = structuredClone(inspectHttps(httpsFixture()).transportProfile); let calls = 0;
    Object.defineProperty(profile.records[0].headers, "etag", { enumerable: true, get() { calls++; return null; } });
    assert.throws(() => parseOriginalFullHttpsTransportProfile(profile)); assert.equal(calls, 0);
    const bad = structuredClone(inspectHttps(httpsFixture()).transportProfile); bad.records[0].rawBodyHash = ["a".repeat(64)];
    assert.throws(() => parseOriginalFullHttpsTransportProfile(bad));
  });
});

describe("C217 fixed SCOPED domain (synthetic format only)",()=>{
  const scoped=()=>{
    const f=JSON.parse(JSON.stringify(httpsFixture()).replaceAll(id,id.replace("full-","scoped-")));
    f.inputTrace=f.inputTrace.filter(row=>row.kind!=="remote-heartbeat-clock");
    f.trace.pop();
    f.inputTrace.forEach((row,index)=>{row.index=index;if(row.kind==="admission-journal-prewrite")row.value.kind="SCOPED";
      if(row.kind==="run-output-clock")row.methodCount=f.trace.length;});
    return resignHttps(f);
  };
  const inspectScoped=f=>{const{prefixTrace:unused,...input}=f;void unused;return inspectOriginalScopedHttpsInputTrace(input);};
  it("replays exact scoped journal/HTTPS/publication without a FULL heartbeat",()=>{
    const f=scoped(),result=inspectScoped(f);assert.equal(result.requestCount,2);assert.equal(result.counted,false);
    assert.equal(parseOriginalScopedHttpsTransportProfile(result.transportProfile).attemptId,f.attemptId);
    const hop=f.inputTrace.find(row=>row.kind==="https-hop-input").value;
    assert.equal(JSON.stringify(parseOriginalScopedInput("https-hop-input",hop)),JSON.stringify(hop));
    assert.throws(()=>parseOriginalFullInput("https-hop-input",hop));
    assert.throws(()=>parseOriginalFullHttpsTransportProfile(result.transportProfile));
    assert.throws(()=>inspectHttps(f));
  });
  for(const fault of ["fulljournal","fullidentity","heartbeat","missingterminal"]){
    it("refuses scoped "+fault,()=>{
      const f=scoped();
      if(fault==="fulljournal")f.inputTrace.find(row=>row.kind==="admission-journal-prewrite").value.kind="FULL";
      if(fault==="fullidentity")f.inputTrace.find(row=>row.kind==="https-hop-input").value.attemptId=id;
      if(fault==="heartbeat")f.inputTrace.splice(-1,0,{...f.inputTrace.at(-1),kind:"remote-heartbeat-clock",value:12500});
      if(fault==="missingterminal")f.inputTrace.pop();
      resignHttps(f);assert.throws(()=>inspectScoped(f));
    });
  }
});
