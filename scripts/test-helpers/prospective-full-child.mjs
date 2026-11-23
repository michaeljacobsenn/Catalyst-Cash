// Fixed offline original-entry child. Preload installs these substitutes before the accounting guard.
import fs from "node:fs";
import dns from "node:dns";
import https from "node:https";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { EventEmitter } from "node:events";
import { PassThrough } from "node:stream";
import { readAcquisitionLedger } from "../acquisition-grant-ledger.mjs";
const file = process.env.C103_FULL_CHILD_DESCRIPTOR;
if (!file) throw new Error("C103_FIXED_CHILD_DESCRIPTOR_REQUIRED");
const descriptor = JSON.parse(fs.readFileSync(file));
const starts = () => readAcquisitionLedger(descriptor.ledgerPath).starts;
const requests = [];
let inspectedLedger = null;
if (descriptor.scoped) {
  Object.defineProperty(dns.promises, "lookup", { configurable: true,
    get() { return async () => { throw new Error("C109_OFFLINE_INSTALL_REQUIRED"); }; },
    set(lookup) {
      Object.defineProperty(dns.promises, "lookup", { configurable: true, writable: true,
        value: async (...args) => {
          requests.push({ type: "DNS", hostname: args[0], starts: starts() });
          if (descriptor.testControl === "crash-before-dns") process.exit(96);
          return lookup(...args);
        } });
    } });
}
if (!descriptor.scoped) dns.promises.lookup = async hostname => {
  requests.push({ type: "DNS", hostname, starts: starts() });
  return [{ address: "8.8.8.8", family: 4 }];
};
https.request = (options, callback) => {
  requests.push({ type: "HTTPS", hostname: options.hostname, starts: starts() });
  const request = new EventEmitter();
  request.destroy = error => queueMicrotask(() => request.emit("error", error));
  request.end = () => queueMicrotask(() => {
    const name = options.hostname === "www.paypal.com" ? "paypal-cashback-diagnostic-v2-round-2-5.json"
      : options.hostname === "www.onepay.com" ? "onepay-cashrewards-diagnostic-v2-round-2-3.json" : null;
    if (!name) throw new Error("C103_FIXED_OFFLINE_TARGET_REQUIRED");
    const page = JSON.parse(fs.readFileSync(new URL("../test-fixtures/retained-evidence/" + name, import.meta.url)));
    const response = new PassThrough(); response.statusCode = 200; response.headers = { "content-type": "text/html" };
    response.setTimeout = () => {}; callback(response);
    queueMicrotask(() => response.end(Buffer.from(page.captures[0].bodyBase64, "base64")));
  });
  return request;
};
if (descriptor.scoped) {
  const beforeOffline = https.request;
  Object.defineProperty(https, "request", { configurable: true, get() { return beforeOffline; },
    set(request) {
      Object.defineProperty(https, "request", { configurable: true, writable: true,
        value: (options, callback) => {
          requests.push({ type: "HTTPS", hostname: options.hostname, starts: starts() });
          return request(options, response => {
            if (Number.isInteger(descriptor.testControl)) response.statusCode = descriptor.testControl;
            if (requests.filter(row => row.type === "HTTPS").length === 1) response.once("end", () => {
              if (descriptor.testControl === "registry-drift") inspectedLedger.setMeta("registry_hash", "d".repeat(64));
              if (descriptor.testControl === "source-drift") {
                const source = structuredClone(descriptor.scoped.sources[0]); source.urls[0].url += "?TEST-drift";
                inspectedLedger.db.prepare("UPDATE sources SET registry_json=? WHERE source_id=?")
                  .run(JSON.stringify(source), source.sourceId);
              }
            });
            callback(response);
          });
        } });
    } });
}
export async function runChild() {
  const native = name => import(pathToFileURL(path.join(descriptor.nativeRoot, name)).href);
  const producer = name => import(pathToFileURL(path.join(descriptor.runtimeRoot, name)).href);
  const { CatalogLedger } = await native("lib/control-plane.mjs");
  const ledger = new CatalogLedger(path.join(descriptor.stateRoot, "catalog-control.sqlite"), descriptor.ledgerOptions);
  try {
    const { loadWatcherTransportProvenanceContext } = await producer("lib/watcher-transport-provenance.mjs");
    const context = loadWatcherTransportProvenanceContext({ environment: descriptor.environment, stateRoot: descriptor.stateRoot,
      forbiddenRoots: [path.join(descriptor.stateRoot, "artifacts")], runtimePackageRootHash: descriptor.producerRoot });
    if (!context.available) throw new Error(context.reasonCode);
    const { createRequestAdmissionControl } = await producer("lib/request-admission.mjs");
    const admission = createRequestAdmissionControl(descriptor.namespace, { kind: "FULL", requestLimit: 4 });
    const { observeSource } = await producer("run.mjs");
    const { createHostRequestScheduler } = await producer("lib/secure-transport.mjs");
    const scheduler = createHostRequestScheduler();
    const results = [];
    for (const sourceId of descriptor.sourceIds) {
      const source = ledger.sourceSnapshot(sourceId).registry;
      results.push(await admission.source(sourceId, () => observeSource(ledger, descriptor.attemptId, descriptor.registryHash,
        source, scheduler, null, context)));
    }
    console.log("C103_CHILD_FULL " + JSON.stringify({ results, requests, starts: starts(),
      producerRoot: descriptor.producerRoot, scheduler: scheduler.stats() }));
  } finally { ledger.close(); }
}

export async function runScopedChild() {
  const { createProspectiveScopedCaptureUnder } = await import("../acquisition-grant-ledger.mjs");
  let time = Date.parse(descriptor.windowAt);
  const prepared = await createProspectiveScopedCaptureUnder({ root: descriptor.root, ...(descriptor.windowRecords ? { records: descriptor.windowRecords } : { record: descriptor.windowRecord }),
    initialUrl: "https://www.paypal.com/us/digital-wallet/manage-money/paypal-cashback-mastercard",
    nativeRuntimeRoot: descriptor.nativeRoot, clock: () => time, wait: async ms => { time += ms; },
    scoped: { ...descriptor.scoped, context: (await import(pathToFileURL(path.join(descriptor.runtimeRoot,
      "lib/watcher-transport-provenance.mjs")).href)).loadWatcherTransportProvenanceContext({
        environment: descriptor.environment, stateRoot: descriptor.stateRoot, forbiddenRoots: [],
        runtimePackageRootHash: descriptor.producerRoot }) } });
  const native = name => import(pathToFileURL(path.join(descriptor.nativeRoot, name)).href);
  const producer = name => import(pathToFileURL(path.join(prepared.runtimeRoot, name)).href);
  const { CatalogLedger } = await native("lib/control-plane.mjs");
  const ledger = new CatalogLedger(path.join(descriptor.stateRoot, "catalog-control.sqlite"), descriptor.ledgerOptions);
  try {
    const { loadWatcherTransportProvenanceContext } = await producer("lib/watcher-transport-provenance.mjs");
    const context = loadWatcherTransportProvenanceContext({ environment: descriptor.environment,
      stateRoot: descriptor.stateRoot, forbiddenRoots: [], runtimePackageRootHash: descriptor.producerRoot });
    inspectedLedger = ledger;
    const { createRequestAdmissionControl } = await producer("lib/request-admission.mjs");
    const { AttemptPublisher } = await native("lib/control-plane.mjs");
    const publisher = new AttemptPublisher(path.join(descriptor.stateRoot, "artifacts"), ledger);
    prepared.campaign.bindAttempt(descriptor.attempt.attemptId);
    const namespace = path.join(descriptor.stateRoot, "artifacts", "inflight", descriptor.attempt.attemptId);
    const admission = createRequestAdmissionControl(namespace, { kind: "SCOPED",
      campaign: prepared.campaign, attemptId: descriptor.attempt.attemptId, sourceLimits: null, requestLimit: 4 });
    const results = [];
    for (const source of descriptor.scoped.sources) results.push(await admission.source(source.sourceId,
      () => prepared.observeSource(ledger, descriptor.attempt.attemptId, descriptor.attempt.registryHash, source, null, null, context)));
    // Publish the original run helper's own signed-reference artifacts and journal.
    const attemptBinding = publisher.writeArtifact(descriptor.attempt.attemptId, "bounded-scoped-attempt-binding.json", prepared.campaign.attemptBinding);
    const dispatchBindings = publisher.writeArtifact(descriptor.attempt.attemptId, "bounded-dispatch-bindings.json", prepared.campaign.bindings);
    publisher.writeArtifact(descriptor.attempt.attemptId, "bounded-scoped-provenance-references.json", {
      schemaVersion: 1, type: "bounded-scoped-provenance-references", attemptId: descriptor.attempt.attemptId,
      manifestDigest: prepared.campaign.manifestDigest, appSnapshotCommit: prepared.campaign.appSnapshotCommit,
      scopedOccurrence: prepared.campaign.scopedOccurrence, artifacts: [
        { name: "bounded-scoped-attempt-binding.json", sha256: attemptBinding.sha256 },
        { name: "bounded-dispatch-bindings.json", sha256: dispatchBindings.sha256 }] });
    const workPlan = ledger.buildWorkPlan({ discoveredSurfaceIds: descriptor.surfaceIds });
    const totals = {};
    for (const result of results) { totals[result.status] = (totals[result.status] || 0) + 1;
      totals.BINDING_MISS = (totals.BINDING_MISS || 0) + result.bindingMisses; }
    const summary = { durationMs: 0, totals, fullCurrent: workPlan.currentness.fullyCurrent, backlogCount: workPlan.events.length };
    publisher.writeArtifact(descriptor.attempt.attemptId, "work-plan.json", workPlan);
    publisher.writeArtifact(descriptor.attempt.attemptId, "run-summary.json", summary);
    publisher.writeArtifact(descriptor.attempt.attemptId, "request-admission.txt", fs.readFileSync(admission.journalPath, "utf8"), "text/plain");
    ledger.commitAttempt(descriptor.attempt.attemptId, summary); publisher.publish(descriptor.attempt.attemptId);
    console.log("C109_CHILD_SCOPED " + JSON.stringify({ results, requests, starts: starts(),
      producerRoot: prepared.runtimeRootHash, scopedOccurrence: prepared.campaign.scopedOccurrence }));
  } finally { ledger.close(); prepared.close(); }
}
