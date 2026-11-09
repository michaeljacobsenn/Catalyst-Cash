// Fixed accounting TEST entry only; permission-denied real files, closed children and transport.
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import http from "node:http";
import https from "node:https";
import net from "node:net";
import tls from "node:tls";
import dns from "node:dns";
import dnsPromises from "node:dns/promises";
import dgram from "node:dgram";
import childProcess from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";
import { registerHooks, syncBuiltinESMExports } from "node:module";
import { mock } from "node:test";
import { buildCurrent884TestData, validateCurrent884TestData, CURRENT884_TEST_DATA_PINS } from "./current884-test-data.mjs";
import { sha256Canonical } from "../catalog-maintenance-adapter-contracts.mjs";
import { current884AccountingSandboxProfile } from "./current884-accounting-context.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const ENTRY = path.join(ROOT, "scripts/current884-accounting-boundary.node-test.mjs");
const PRELOAD = fileURLToPath(import.meta.url);
const hash = bytes => crypto.createHash("sha256").update(bytes).digest("hex");
const fail = code => { throw Object.assign(new Error("current884 accounting TEST: " + code), { code }); };
const file = process.env.CC_CURRENT884_ACCOUNTING_CONTEXT;
if (process.argv.length !== 2 || process.argv[1] !== ENTRY || !file || !path.isAbsolute(file)
  || path.basename(file) !== "accounting-context.json" || process.env.NODE_OPTIONS || process.env.NODE_PATH) {
  fail("CURRENT884_TEST_ENTRY_REFUSED");
}
const root = path.dirname(file);
const expectedArgs = ["--experimental-test-module-mocks", "--import", PRELOAD];
if (process.execArgv.join("\0") !== expectedArgs.join("\0") || process.permission) fail("CURRENT884_TEST_PERMISSIONS_REFUSED");
const stat = fs.lstatSync(file);
if (!stat.isFile() || stat.isSymbolicLink() || stat.nlink !== 1 || stat.uid !== process.getuid()
  || (stat.mode & 0o077) || fs.realpathSync(file) !== file) fail("CURRENT884_TEST_CONTEXT_REFUSED");
const bytes = fs.readFileSync(file), context = JSON.parse(bytes), { contextDigest, ...body } = context;
if (contextDigest !== sha256Canonical(body) || body.schemaVersion !== 1
  || body.type !== "current884-accounting-test-context" || body.mode !== "OFFLINE_QUALIFICATION"
  || body.operationalAuthorization !== false || body.counted !== false || body.authorizedStarts !== 0
  || body.implementationRoot !== ROOT || body.root !== root
  || body.entry !== path.relative(ROOT, ENTRY) || body.preload !== path.relative(ROOT, PRELOAD)) fail("CURRENT884_TEST_CONTEXT_REFUSED");
const boundary = body.boundary;
if (boundary?.mechanism !== "macOS sandbox-exec" || boundary.status !== 0 || boundary.realFsync !== true
  || boundary.profile !== current884AccountingSandboxProfile(root) || boundary.profileSha256 !== hash(Buffer.from(boundary.profile))
  || boundary.externalWrite !== "DENIED" || boundary.protectedReadCanary !== "DENIED"
  || boundary.localNetwork !== "DENIED") fail("CURRENT884_TEST_BOUNDARY_REFUSED");
const canary = root + "-forbidden.txt", canaryStat = fs.lstatSync(canary);
if (!canaryStat.isFile() || canaryStat.isSymbolicLink() || canaryStat.nlink !== 1
  || canaryStat.uid !== process.getuid() || (canaryStat.mode & 0o777) !== 0o600
  || fs.realpathSync(canary) !== canary) fail("CURRENT884_TEST_BOUNDARY_REFUSED");
for (const readOrWrite of [() => fs.readFileSync(canary), () => fs.openSync(canary, fs.constants.O_WRONLY | fs.constants.O_NOFOLLOW)]) {
  let denied = false;
  try { readOrWrite(); } catch (error) { if (error.code === "EPERM") denied = true; }
  if (!denied) fail("CURRENT884_TEST_BOUNDARY_REFUSED");
}
const { digest, ...implementation } = body.implementation;
if (digest !== sha256Canonical(implementation) || !/^[a-f0-9]{40}$/.test(implementation.commit)
  || !/^[a-f0-9]{40}$/.test(implementation.tree)) fail("CURRENT884_TEST_SOURCE_REFUSED");
for (const [name, pin] of Object.entries(implementation.files)) {
  if (path.isAbsolute(name) || name.split("/").some(part => ["", ".", ".."].includes(part))
    || !["100644", "100755"].includes(pin.mode)) fail("CURRENT884_TEST_SOURCE_REFUSED");
  const source = path.join(ROOT, name), info = fs.lstatSync(source);
  if (!info.isFile() || info.isSymbolicLink() || fs.realpathSync(source) !== source
    || Boolean(info.mode & 0o100) !== (pin.mode === "100755") || hash(fs.readFileSync(source)) !== pin.sha256) {
    fail("CURRENT884_TEST_SOURCE_REFUSED");
  }
}
for (const name of [path.relative(ROOT, ENTRY), path.relative(ROOT, PRELOAD),
  "scripts/test-helpers/current884-test-data.mjs", "scripts/test-helpers/current884-accounting-context.mjs",
  "scripts/acquisition-grant-ledger.mjs", "scripts/a6-bounded-watcher-admission.mjs",
  "scripts/acquisition-freshness-reservation.mjs", "shared/a6PilotAllocation.js", "shared/a6PilotScopes.js",
  "scripts/test-fixtures/approved-ledger-prefix-884.jsonl", ...Object.keys(CURRENT884_TEST_DATA_PINS)]) {
  if (!implementation.files[name]) fail("CURRENT884_TEST_SOURCE_REFUSED");
}
const sources = Object.fromEntries(Object.keys(CURRENT884_TEST_DATA_PINS).map(name => [name, fs.readFileSync(path.join(ROOT, name))]));
const ledgerBytes = fs.readFileSync(path.join(root, "shared-acquisition-ledger.jsonl"));
const options = { sources, ledgerBytes, root, at: body.data.descriptor.fixtureAt };
validateCurrent884TestData(body.data, options);
const data = buildCurrent884TestData(options);
const modulePaths = new Map(Object.keys(CURRENT884_TEST_DATA_PINS).map(name => [pathToFileURL(path.join(ROOT, name)).href, name]));
registerHooks({ load(url, loadContext, nextLoad) {
  const loaded = nextLoad(url, loadContext), name = modulePaths.get(url);
  if (!name) return loaded;
  if (hash(Buffer.from(loaded.source)) !== CURRENT884_TEST_DATA_PINS[name]) fail("CURRENT884_TEST_SOURCE_REFUSED");
  return { ...loaded, source: data.modules[name] };
} });
const refuseTransport = () => fail("CURRENT884_TEST_TRANSPORT_REFUSED");
globalThis.fetch = refuseTransport;
for (const object of [http, https]) for (const method of ["request", "get"]) object[method] = refuseTransport;
for (const method of ["connect", "createConnection"]) net[method] = refuseTransport;
net.Socket.prototype.connect = refuseTransport; tls.connect = refuseTransport; dgram.createSocket = refuseTransport;
for (const object of [dns, dnsPromises]) for (const method of Object.keys(object)) {
  if ((method === "lookup" || method === "lookupService" || method.startsWith("resolve"))
    && typeof object[method] === "function") object[method] = refuseTransport;
}
for (const method of ["spawn", "spawnSync", "exec", "execSync", "execFile", "execFileSync", "fork"]) {
  childProcess[method] = () => fail("CURRENT884_TEST_CHILD_REFUSED");
}
syncBuiltinESMExports();
const admissionUrl = pathToFileURL(path.join(ROOT, "scripts/a6-bounded-watcher-admission.mjs")).href;
const actualAdmission = await import(admissionUrl);
function qualified(input) {
  if (!input || input.qualification !== true || input.ledgerPath !== data.descriptor.ledgerPath) {
    fail("CURRENT884_TEST_ADMISSION_REFUSED");
  }
}
mock.module(admissionUrl, { namedExports: { ...actualAdmission, createBoundedWatcherAdmission(dependencies) {
  const admission = actualAdmission.createBoundedWatcherAdmission(dependencies);
  return { ...admission, admitBoundedWatcherStart(input) { qualified(input); return admission.admitBoundedWatcherStart(input); },
    recoverBoundedWatcherAppend(input) { qualified(input); return admission.recoverBoundedWatcherAppend(input); },
    safeAcquisitionLedgerAggregate(ledgerPath, options) {
      if (ledgerPath !== data.descriptor.ledgerPath) fail("CURRENT884_TEST_ADMISSION_REFUSED");
      return admission.safeAcquisitionLedgerAggregate(ledgerPath, options);
    } };
} } });
globalThis[Symbol.for("CatalystCash.current884.accountingTest")] = Object.freeze({
  contextDigest, descriptor: data.descriptor, implementationCommit: implementation.commit, boundary,
  operationalAuthorization: false, authorizedStarts: 0, counted: false,
});
