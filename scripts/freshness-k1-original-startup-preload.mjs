// Confined instrumented original-child TEST refusal. Never releases a source START or production authority.
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { isMainThread } from "node:worker_threads";

const hash = value => crypto.createHash("sha256").update(value).digest("hex");
const fail = () => { throw new Error("K1_TEST_STARTUP_PROBE_REFUSED"); };
const HELD = "K1_TEST_STARTUP_HELD";
const METHOD_PINS = Object.freeze({
  "acquire": "ecc420d3676dfa23ba5f87f231e945a06d95ef2e6fb12432342cf0f5139dfb65",
  "release": "8510d6dfcbafb60fc174ba0e9a9fa0311e881c49cd13cc31b2aa034d6faec10f",
  "beginAttempt": "7566bbb78cc43c530e00db460aacf7ea769869df400fa3437c22c5889b0d9460",
  "failAttempt": "810e8291a4ceca66fc677d2d36910ba3755bf95c9159b97ff99a65c3dcb4d6a0",
  "close": "eae9ccef63ebeb802fc27613feff8ee17e76c57283243d94f6b159ec8362aa7e",
  "begin": "12d6962f336c4fef99ebe3a3698c49b74f67f6da17e65d1cce421de51f77707c"
});
const exact = (value, names) => value && typeof value === "object" && !Array.isArray(value)
  && Object.keys(value).sort().join("|") === [...names].sort().join("|");
function privatePath(file, directory = false) {
  if (typeof file !== "string" || !file.startsWith(fs.realpathSync(os.tmpdir()) + path.sep)
    || path.resolve(file) !== file || fs.realpathSync(file) !== file) fail();
  const stat = fs.lstatSync(file);
  if (stat.uid !== process.getuid() || (stat.mode & 0o077) || stat.isSymbolicLink()
    || !(directory ? stat.isDirectory() : stat.isFile() && stat.nlink === 1)) fail();
  return stat;
}
function tapValues(receiver, operation) {
  const clock = receiver.clock, uuid = crypto.randomUUID, times = [], uuids = [];
  receiver.clock = function () { const value = clock.call(receiver); times.push(value.toISOString()); return value; };
  crypto.randomUUID = function (...args) { const value = uuid.apply(crypto, args); uuids.push(value); return value; };
  try { return { value: operation(), times, uuids }; }
  finally { receiver.clock = clock; crypto.randomUUID = uuid; }
}
/** Called only by the existing accounting preload. Absence is an unchanged, side-effect-free fallback. */
export async function installK1TestOriginalStartupProbe() {
  const encoded = process.env.CC_K1_ORIGINAL_STARTUP_TEST;
  if (encoded === undefined) return;
  if (!isMainThread || typeof process.send !== "function" || !process.connected
    || typeof encoded !== "string" || Buffer.byteLength(encoded) > 4096 || process.env.NODE_OPTIONS) fail();
  const request = JSON.parse(encoded);
  if (!exact(request, ["schemaVersion", "domain", "runtimeRoot", "runtimeRootHash", "stateRoot", "ledgerPath",
    "proofPath", "sourceIds", "nonce", "instrumentationSha256", "openingStarts"])
    || request.schemaVersion !== 1 || request.domain !== "ORIGINAL_FAILED_STARTUP_TEST_ONLY"
    || !/^[a-f0-9]{64}$/.test(request.runtimeRootHash) || !/^[a-f0-9]{64}$/.test(request.nonce)
    || !/^[a-f0-9]{64}$/.test(request.instrumentationSha256)
    || !Number.isSafeInteger(request.openingStarts) || request.openingStarts < 0
    || !Array.isArray(request.sourceIds) || request.sourceIds.length !== 2
    || new Set(request.sourceIds).size !== 2 || request.sourceIds.some(id => typeof id !== "string" || !/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/.test(id))) fail();
  privatePath(request.runtimeRoot, true); privatePath(request.stateRoot, true); privatePath(request.ledgerPath);
  if (request.stateRoot === request.runtimeRoot || !request.proofPath.startsWith(request.stateRoot + path.sep)
    || path.dirname(request.proofPath) !== path.join(request.stateRoot, "pilot-anchor-renewal", "capture-proofs")
    || !/^accounting-proof-[0-9TZ.-]+-[a-f0-9]{8}\.json$/.test(path.basename(request.proofPath))
    || process.argv[1] !== path.join(request.runtimeRoot, "run.mjs")
    || process.env.WATCHER_STATE_DIR !== request.stateRoot || process.env.CC_ACQUISITION_LEDGER !== request.ledgerPath
    || process.env.CATALYST_ANCHOR_ACCOUNTING_PROOF !== request.proofPath) fail();
  const own = fs.readFileSync(new URL(import.meta.url));
  if (hash(own) !== request.instrumentationSha256) fail();
  const verifierFile = path.join(request.runtimeRoot, "lib/runtime-package-integrity.mjs");
  if (hash(fs.readFileSync(verifierFile)) !== "7332985025c7a528a2c1aa70cdc4927f10a7eabab61560818039c04f4e9e97bd") fail();
  const verifier = await import(pathToFileURL(verifierFile).href);
  if (verifier.verifyRuntimePackageIntegrity({ root: request.runtimeRoot }).rootHash !== request.runtimeRootHash) fail();
  const { AtomicRunLock, CatalogLedger, AttemptPublisher } = await import(pathToFileURL(path.join(request.runtimeRoot, "lib/control-plane.mjs")).href);
  const methods = { acquire: [AtomicRunLock, "acquire"], release: [AtomicRunLock, "release"],
    beginAttempt: [CatalogLedger, "beginAttempt"], failAttempt: [CatalogLedger, "failAttempt"],
    close: [CatalogLedger, "close"], begin: [AttemptPublisher, "begin"] };
  for (const [name, [type, member]] of Object.entries(methods))
    if (hash(type.prototype[member].toString()) !== METHOD_PINS[name]) fail();
  let lock = null, ledger = null, lockInput = null, attemptInput = null, attempt = null, failureAt = null;
  let namespace = null, failureSucceeded = false, ledgerClosed = false, released = false, proofBytes = null, emitted = false;
  const originals = Object.fromEntries(Object.entries(methods).map(([name, [type, member]]) => [name, type.prototype[member]]));
  const write = fs.writeFileSync;
  fs.writeFileSync = function (target, data, ...args) {
    if (target === request.proofPath) {
      if (proofBytes !== null || typeof data !== "string" || Buffer.byteLength(data) > 2048) fail();
      const proof = JSON.parse(data);
      if (!exact(proof, ["schemaVersion", "type", "installedAt", "pid", "ledgerPath", "campaign", "accountingModule", "maximumStarts", "openingStarts"])
        || proof.schemaVersion !== 1 || proof.type !== "anchor-child-accounting-proof" || proof.pid !== process.pid
        || proof.ledgerPath !== request.ledgerPath || proof.campaign !== "pilot-record-anchor-capture"
        || proof.accountingModule !== path.join(request.runtimeRoot, "lib/acquisition-grant-ledger.mjs")
        || proof.maximumStarts !== 4 || proof.openingStarts !== request.openingStarts) fail();
      proofBytes = data; // Original operation input captured before its exclusive write, never learned from the file.
    }
    return write.call(fs, target, data, ...args);
  };
  AtomicRunLock.prototype.acquire = function (...args) {
    if (lock || this.root !== request.stateRoot || fs.existsSync(this.lockDirectory)) fail();
    const captured = tapValues(this, () => originals.acquire.apply(this, args));
    if (captured.uuids.length !== 2 || captured.times.length !== 2 || captured.value.token !== captured.uuids[0]) fail();
    lock = this; lockInput = { pid: process.pid, token: captured.uuids[0], acquiredAt: captured.times[0] };
    return captured.value;
  };
  CatalogLedger.prototype.beginAttempt = function (input, ...args) {
    if (!lock || attempt || this.stateRoot !== request.stateRoot || !exact(input, ["runKind", "epoch", "sourceIds"])
      || input.runKind !== "FULL" || JSON.stringify([...input.sourceIds].sort()) !== JSON.stringify([...request.sourceIds].sort())) fail();
    const captured = tapValues(this, () => originals.beginAttempt.call(this, input, ...args));
    if (captured.times.length !== 1 || captured.uuids.length !== 1
      || captured.value.attemptId !== "full-" + captured.uuids[0] || captured.value.startedAt !== captured.times[0]) fail();
    ledger = this; attemptInput = { runKind: input.runKind, epoch: input.epoch, sourceIds: [...input.sourceIds] };
    attempt = captured.value;
    return captured.value;
  };
  AttemptPublisher.prototype.begin = function (id, ...args) {
    if (!attempt || namespace || this.ledger !== ledger || id !== attempt.attemptId
      || this.root !== path.join(request.stateRoot, "artifacts")) fail();
    namespace = originals.begin.call(this, id, ...args);
    throw Object.assign(new Error(HELD), { code: HELD }); // Original main performs its own failed-attempt transaction and cleanup.
  };
  CatalogLedger.prototype.failAttempt = function (id, code, ...args) {
    if (this !== ledger || !namespace || id !== attempt.attemptId || code !== HELD || failureSucceeded) fail();
    const captured = tapValues(this, () => originals.failAttempt.call(this, id, code, ...args));
    if (captured.times.length !== 1 || captured.uuids.length !== 0) fail();
    failureAt = captured.times[0]; failureSucceeded = true;
    return captured.value;
  };
  CatalogLedger.prototype.close = function (...args) {
    const value = originals.close.apply(this, args);
    if (this === ledger) ledgerClosed = true;
    return value;
  };
  AtomicRunLock.prototype.release = function (...args) {
    const value = originals.release.apply(this, args);
    if (this !== lock || released || !failureSucceeded || !ledgerClosed || !proofBytes || emitted) fail();
    released = true; emitted = true;
    const frame = { schemaVersion: 1, type: "K1_ORIGINAL_FAILED_STARTUP_TEST", nonce: request.nonce,
      pid: process.pid, ppid: process.ppid, runtimeRootHash: request.runtimeRootHash,
      lockInput, attemptInput, attempt, failureAt, namespace, proofBytes,
      failureSucceeded, ledgerClosed, released, executionAuthority: false, captureAllowed: false };
    if (Buffer.byteLength(JSON.stringify(frame)) > 4096) fail();
    let sent = false;
    const deadline = setTimeout(() => process.exit(79), 2000);
    deadline.unref();
    process.once("beforeExit", () => process.exit(sent ? 78 : 79));
    process.once("disconnect", () => { if (!sent) process.exit(79); });
    process.send(frame, error => {
      if (error) process.exit(79);
      sent = true; process.disconnect();
    });
    return value;
  };
}
