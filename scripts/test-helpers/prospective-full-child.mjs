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
dns.promises.lookup = async hostname => {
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
    const results = [];
    for (const sourceId of descriptor.sourceIds) {
      const source = ledger.sourceSnapshot(sourceId).registry;
      results.push(await admission.source(sourceId, () => observeSource(ledger, descriptor.attemptId, descriptor.registryHash,
        source, null, null, context)));
    }
    console.log("C103_CHILD_FULL " + JSON.stringify({ results, requests, starts: starts(), producerRoot: descriptor.producerRoot }));
  } finally { ledger.close(); }
}
