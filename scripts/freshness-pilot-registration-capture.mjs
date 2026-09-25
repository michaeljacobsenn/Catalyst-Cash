#!/usr/bin/env node
// The accounted entrypoint for one reviewed real-page registration capture (P3b).
//
// A registration capture fetches an issuer page, so it spends the cumulative acquisition grant
// exactly as every other acquisition does. The runtime's candidate ingress refuses to start a
// transport without a request scheduler; this entrypoint is the one place a scheduler bound to the
// acquisition ledger is made. Every attempt of every hop (first attempt and redirect alike; the
// ingress makes one attempt per hop) is admitted under the ledger's lock and its START is durable,
// attributed to this attempt, before DNS or a socket is touched.
//
// What is guaranteed, and where. Inside this process, while a capture runs, no transport can start
// unadmitted: DNS and https.request need the open admission slot of the attempt they run in
// (bound to that attempt's async context, naming its host, closed when the attempt ends); the
// request consumes the slot once, and the one TLS connection it may open must name the same host;
// a socket connects only from inside that TLS connection. Every other entry point this process
// could use to reach the network or another process (https.get, http.request, http.get, fetch,
// http2.connect, net.connect, net.createConnection, net.Socket#connect, the DNS resolvers, and
// child_process) is refused, and only one capture runs per process. Code that captured a
// transport function before the guard was installed, a native addon, a worker thread and a
// dns.Resolver instance are not covered.
//
// Outside this process nothing is prevented: a caller that hands the ingress its own scheduler
// bypasses the acquisition ledger. It is detected, not prevented, and only here: the journal
// records the runtime ledger's capture receipts when it is created, and before every capture
// (and on demand) every later receipt must be the citation of a completed journalled attempt,
// and every accounted START must belong to a journalled attempt. A violation stops all further
// captures. The runtime's gateway does not consult this journal.
//
// It never repeats an uncertain attempt. An intent record is written exclusively before any
// transport; after every hop that returns a response, a hop record (its host, status, redirect and
// the sha256 of its bytes) is written durably, before the runtime can commit a receipt; an outcome
// record closes the attempt. An intent without an outcome (a crash, a kill, a lost power) is
// uncertain and never re-run: its starts are already on the ledger.
//
// An interrupted attempt is recoverable only from its own evidence. If it died after the runtime
// committed its receipt, that receipt is uncited, so reconciliation stops captures. A person may
// then recover the attempt: a resolution is written only when exactly one receipt made after the
// attempt's intent matches its URL, its accounted STARTs (one per journalled hop, host for host) and
// its final hop's bytes, status and time, and no other interrupted attempt could claim it; every
// later reconciliation re-derives that binding rather than trusting the record. A stop is cleared
// (by a clearance record; the stop marker is never deleted) only when every violation it lists is
// such an explained receipt and nothing else is wrong. Anything else stops captures for good under
// this journal, needing a new journal and a new acquisition ledger: an attempt that died before its
// final hop was journalled, a receipt no attempt's evidence explains (a bypass, or any other writer
// of candidate receipts in this runtime state), an unattributed START, a rewritten ledger, or a
// resolution the evidence no longer supports. Nothing here deletes a journal record.
//
// The journal itself is trusted. Its records are written only by this entrypoint, but nothing binds
// them to the transport: whoever can write the journal directory can write an outcome citing any
// receipt (true since outcomes were first journalled), and equally a hop record matching any
// receipt, which recovery then accepts. Journal integrity is an operating assumption (a private
// 0700 directory), not something reconciliation proves; only the acquisition ledger (prefix-hashed
// baselines, attributed STARTs) and the runtime ledger are checked independently. Residual even for
// an honest journal: another capture of the same URL with the same bytes from the same hosts (a
// bypass, or any other writer of candidate receipts for this URL) within the recovery window,
// after an attempt that died between its final hop record and its commit, is indistinguishable
// from that attempt's own receipt.
//
// Nothing here is an authorization. A capture runs only against a written grant naming this exact
// source URL, registration policy and start allowance; none is recorded in this repository.
import childProcess from "node:child_process";
import crypto from "node:crypto";
import dns from "node:dns";
import fs from "node:fs";
import http from "node:http";
import http2 from "node:http2";
import https from "node:https";
import { syncBuiltinESMExports } from "node:module";
import net from "node:net";
import path from "node:path";
import tls from "node:tls";
import { pathToFileURL } from "node:url";
import {
  accountedStartAttribution, createAccountedRequestScheduler, currentAccountedAdmission, readAcquisitionLedger,
  reconcileAccountedCaptures,
} from "./acquisition-grant-ledger.mjs";

// Written grants for registration captures. Empty: no registration fetch is authorized.
export const REGISTRATION_CAPTURE_AUTHORIZATIONS = Object.freeze([]);
export const REGISTRATION_CAPTURE_CAMPAIGN_PREFIX = "pilot-real-page-registration-";
// The ingress makes one attempt per hop and follows at most five redirects: six starts at most.
export const REGISTRATION_CAPTURE_MAXIMUM_STARTS = 6;
const GENESIS = "JOURNAL.json";
const HASH = /^[a-f0-9]{64}$/u;
// Stop markers, in order: STOPPED.json, then STOPPED.2.json, ... Each stays; a clearance beside it
// (STOPPED.cleared.json, STOPPED.2.cleared.json, ...) lifts it only while the evidence still holds.
const STOP_MARKER = /^STOPPED(?:\.([1-9][0-9]*))?\.json$/u;
const stopMarkerName = (ordinal) => (ordinal === 1 ? "STOPPED.json" : "STOPPED." + ordinal + ".json");
const clearanceName = (marker) => marker.replace(/\.json$/u, ".cleared.json");
// A receipt is committed milliseconds after its final response is read and journalled (the
// interpretation of one page and a durable write); one committed later than this after the
// attempt's final hop record is not its receipt. A wider window only widens the residual above.
export const REGISTRATION_RECOVERY_WINDOW_MS = 60_000;

function fail(code, message) {
  throw Object.assign(new Error("registration capture: " + code + (message ? ": " + message : "")), { code });
}

const sha256 = (value) => crypto.createHash("sha256").update(value).digest("hex");

function canonical(value) {
  if (Array.isArray(value)) return "[" + value.map(canonical).join(",") + "]";
  if (value && typeof value === "object") {
    return "{" + Object.keys(value).sort().map((key) => JSON.stringify(key) + ":" + canonical(value[key])).join(",") + "}";
  }
  return JSON.stringify(value);
}

function syncDirectory(directory) {
  const descriptor = fs.openSync(directory, fs.constants.O_RDONLY);
  try { fs.fsyncSync(descriptor); } finally { fs.closeSync(descriptor); }
}

function writeDurableExclusive(file, value) {
  const descriptor = fs.openSync(file, "wx", 0o600);
  try {
    fs.writeSync(descriptor, JSON.stringify(value, null, 2) + "\n");
    fs.fsyncSync(descriptor);
  } finally {
    fs.closeSync(descriptor);
  }
  syncDirectory(path.dirname(file));
}

const readJson = (file) => JSON.parse(fs.readFileSync(file, "utf8"));

/** The grant that covers this exact capture, or a refusal. */
export function registrationAuthorizationFor({ authorizations, sourceUrl, registrationPolicyHash, now }) {
  const matching = authorizations.filter((grant) => grant.sourceUrl === sourceUrl
    && grant.registrationPolicyHash === registrationPolicyHash);
  if (matching.length !== 1) fail("REGISTRATION_CAPTURE_UNAUTHORIZED", "no single written grant names this source and policy");
  const [grant] = matching;
  if (typeof grant.approvalReference !== "string" || !grant.approvalReference
    || !Number.isSafeInteger(grant.maximumStarts) || grant.maximumStarts < 1
    || grant.maximumStarts > REGISTRATION_CAPTURE_MAXIMUM_STARTS
    || !(Date.parse(grant.expiresAt) > now.getTime())) {
    fail("REGISTRATION_CAPTURE_UNAUTHORIZED", "the grant is malformed or expired");
  }
  return grant;
}

/** The journal key of one grant's capture: campaign, source, role, URL, policy and approval. */
export function registrationAttemptKey({ sourceId, url, registrationPolicyHash, approvalReference }) {
  return sha256(canonical({ campaign: REGISTRATION_CAPTURE_CAMPAIGN_PREFIX, sourceId, role: "PRIMARY", url,
    registrationPolicyHash, approvalReference }));
}

function journalAttempts(journalDirectory) {
  if (!fs.existsSync(journalDirectory)) return [];
  const names = fs.readdirSync(journalDirectory);
  return names.filter((name) => name.endsWith(".intent.json")).sort().map((name) => {
    const intentBytes = fs.readFileSync(path.join(journalDirectory, name));
    const intent = JSON.parse(intentBytes.toString("utf8"));
    const optional = (suffix) => {
      const file = path.join(journalDirectory, intent.key + suffix);
      return fs.existsSync(file) ? readJson(file) : null;
    };
    const hops = names.filter((other) => other.startsWith(intent.key + ".hop-") && other.endsWith(".json"))
      .map((other) => readJson(path.join(journalDirectory, other))).sort((a, b) => a.index - b.index);
    return { intent, intentSha256: sha256(intentBytes), outcome: optional(".outcome.json"), resolution: optional(".resolution.json"), hops };
  });
}

// Receipts the runtime ledger committed after the journal began, with what binds one to an attempt.
const receiptsSince = (runtimeLedger, baselineRow) => runtimeLedger.db.prepare(`
  SELECT rowid AS row, receipt_hash AS receiptHash, source_id AS sourceId, source_role AS sourceRole,
    requested_url AS requestedUrl, final_host AS finalHost, redirect_hosts_json AS redirectHostsJson,
    http_status AS httpStatus, content_hash AS contentHash, byte_length AS byteLength, retrieved_at AS retrievedAt
  FROM candidate_capture_receipts WHERE rowid > ? ORDER BY rowid`).all(baselineRow);

// The accounted STARTs the acquisition ledger attributes to one attempt, by admission index.
function attributedStartRecords(ledgerRecords, attemptId) {
  const prefix = accountedStartAttribution(attemptId, "");
  return ledgerRecords.filter((record) => record.type === "START" && typeof record.transport === "string"
    && record.transport.startsWith(prefix)).map((record) => ({ index: Number(record.transport.slice(prefix.length)),
    host: record.host, at: record.at })).sort((a, b) => a.index - b.index);
}

/**
 * The receipts an interrupted attempt's own evidence admits (usually none or one): every admitted
 * START has its hop record, host for host; the final hop returned bytes (no redirect); and the
 * receipt was committed after the attempt's intent, for its URL and source, carrying exactly the
 * final hop's bytes, status and host and the hops' host chain, within the recovery window after
 * the final hop was journalled. An attempt that died before its final hop was journalled admits none.
 */
function receiptsEvidencedBy({ intent, hops, starts }, receipts) {
  if (!Number.isSafeInteger(intent.runtimeReceiptRow) || starts.length < 1 || hops.length !== starts.length) return [];
  const aligned = starts.every((start, position) => start.index === position + 1 && hops[position]?.index === position + 1
    && hops[position].key === intent.key && hops[position].host === start.host);
  const final = hops.at(-1);
  if (!aligned || hops.slice(0, -1).some((hop) => typeof hop.redirect !== "string") || final.redirect !== null
    || !HASH.test(final.bytesSha256 || "")) return [];
  const finalAt = Date.parse(final.recordedAt);
  // A receipt names hosts as the runtime's candidate ingress normalizes them (a leading "www." dropped).
  const receiptHost = (host) => String(host).toLowerCase().replace(/^www\./u, "");
  const hosts = [...new Set(hops.map((hop) => receiptHost(hop.host)))];
  return receipts.filter((receipt) => {
    const retrievedAt = Date.parse(receipt.retrievedAt);
    return receipt.row > intent.runtimeReceiptRow && receipt.requestedUrl === intent.url
      && receipt.sourceId === intent.sourceId && receipt.sourceRole === "PRIMARY"
      && receipt.contentHash === final.bytesSha256 && receipt.byteLength === final.byteLength
      && receipt.httpStatus === final.status && receipt.finalHost === receiptHost(final.host)
      && receipt.redirectHostsJson === JSON.stringify(hosts)
      && Number.isFinite(finalAt) && retrievedAt >= finalAt && retrievedAt - finalAt <= REGISTRATION_RECOVERY_WINDOW_MS;
  });
}

const RESOLUTION_KEYS = ["schemaVersion", "type", "key", "attemptId", "intentSha256", "receiptHash", "recoveredBy", "recoveredAt"];

/**
 * Bind interrupted attempts to receipts, from evidence only. An attempt's candidates are the
 * receipts its evidence admits, less any an outcome cites, in commit order. Recovery needs exactly
 * one, claimed by no other interrupted attempt. A resolution holds while its receipt is still the
 * first its attempt's evidence admits and no other resolution cites it: a dead attempt committed at
 * most one receipt, and any other receipt stays unaccounted unless something else explains it.
 */
function bindInterruptedAttempts(attempts, receipts, ledgerRecords) {
  const outcomeCited = new Set(attempts.map(({ outcome }) => outcome?.citation?.receiptHash).filter(Boolean));
  const open = receipts.filter((receipt) => !outcomeCited.has(receipt.receiptHash));
  const candidates = new Map(attempts.filter(({ outcome }) => !outcome).map((attempt) => [attempt.intent.key,
    receiptsEvidencedBy({ ...attempt, starts: attributedStartRecords(ledgerRecords, attempt.intent.attemptId) }, open)]));
  const claimants = new Map();
  for (const found of candidates.values()) {
    for (const receipt of found) claimants.set(receipt.receiptHash, (claimants.get(receipt.receiptHash) || 0) + 1);
  }
  const recoverable = new Map([...candidates].map(([key, found]) => [key,
    found.length === 1 && claimants.get(found[0].receiptHash) === 1
      ? { receipt: found[0], reason: null }
      : { receipt: null, reason: found.length === 0 ? "NO_EVIDENCED_RECEIPT" : "AMBIGUOUS_RECEIPT" }]));
  return { outcomeCited, candidates, recoverable };
}

function resolutionHolds({ intent, intentSha256, resolution, outcome }, candidates, resolutionCitations) {
  return !outcome && resolution && typeof resolution === "object"
    && Object.keys(resolution).sort().join() === [...RESOLUTION_KEYS].sort().join()
    && resolution.schemaVersion === 1 && resolution.type === "pilot-registration-capture-resolution"
    && resolution.key === intent.key && resolution.attemptId === intent.attemptId && resolution.intentSha256 === intentSha256
    && typeof resolution.recoveredBy === "string" && resolution.recoveredBy.trim().length > 0
    && candidates.get(intent.key)?.[0]?.receiptHash === resolution.receiptHash
    && resolutionCitations.get(resolution.receiptHash) === 1;
}

function stopMarkers(journalDirectory) {
  return fs.readdirSync(journalDirectory).map((name) => ({ name, match: STOP_MARKER.exec(name) })).filter(({ match }) => match)
    .map(({ name, match }) => ({ name, ordinal: match[1] ? Number(match[1]) : 1 })).sort((a, b) => a.ordinal - b.ordinal);
}

// A stop is lifted while its clearance names its exact bytes and every violation it lists is a
// receipt a valid resolution still explains.
function stopCleared(journalDirectory, marker, explained) {
  const clearancePath = path.join(journalDirectory, clearanceName(marker.name));
  if (!fs.existsSync(clearancePath)) return false;
  const bytes = fs.readFileSync(path.join(journalDirectory, marker.name));
  const { violations } = JSON.parse(bytes.toString("utf8"));
  const clearance = readJson(clearancePath);
  return clearance?.type === "pilot-registration-capture-stop-clearance" && clearance.stopped === marker.name
    && clearance.stoppedSha256 === sha256(bytes) && Array.isArray(violations) && violations.length > 0
    && violations.every((violation) => typeof violation === "string" && violation.startsWith("UNACCOUNTED_RECEIPT:")
      && explained.has(violation.slice("UNACCOUNTED_RECEIPT:".length)));
}

const lastReceiptRow = (runtimeLedger) =>
  runtimeLedger.db.prepare("SELECT coalesce(max(rowid), 0) AS row FROM candidate_capture_receipts").get().row;

/**
 * The journal's genesis: the acquisition ledger it accounts against, and the last capture receipt
 * the runtime ledger held when it was created. One journal per acquisition ledger and runtime state.
 */
export function openRegistrationJournal({ journalDirectory, acquisitionLedgerPath, runtimeLedger }) {
  fs.mkdirSync(journalDirectory, { recursive: true, mode: 0o700 });
  const file = path.join(journalDirectory, GENESIS);
  if (!fs.existsSync(file)) {
    if (fs.readdirSync(journalDirectory).some((name) => name.endsWith(".intent.json"))) {
      fail("REGISTRATION_JOURNAL_INVALID", "a journal with attempts has no genesis");
    }
    try {
      writeDurableExclusive(file, { schemaVersion: 1, type: "pilot-registration-capture-journal",
        acquisitionLedgerPath, runtimeReceiptBaselineRow: lastReceiptRow(runtimeLedger) });
    } catch (error) {
      if (error?.code !== "EEXIST") throw error;
    }
  }
  const genesis = readJson(file);
  if (genesis.acquisitionLedgerPath !== acquisitionLedgerPath || !Number.isSafeInteger(genesis.runtimeReceiptBaselineRow)) {
    fail("REGISTRATION_JOURNAL_INVALID", "this journal accounts against another acquisition ledger");
  }
  return genesis;
}

/**
 * Reconcile every journalled attempt with the acquisition ledger and the runtime ledger
 * (read-only): accounted STARTs against attempts, and every capture receipt made since the journal
 * began against the completed attempts that cite it or the recovered attempts whose evidence still
 * binds it. Any violation, while no stop is in force, writes the next durable stop marker; while a
 * stop is in force (not cleared by evidence) no capture starts.
 */
export function reconcileRegistrationJournal({ journalDirectory, acquisitionLedgerPath, runtimeLedger }) {
  const genesis = openRegistrationJournal({ journalDirectory, acquisitionLedgerPath, runtimeLedger });
  const attempts = journalAttempts(journalDirectory);
  const report = reconcileAccountedCaptures({ ledgerPath: acquisitionLedgerPath, attempts: attempts.map(({ intent, outcome }) => ({
    attemptId: intent.attemptId, campaign: intent.campaign, baseline: intent.ledgerBaseline,
    maximumStarts: intent.maximumStarts, startsAdmitted: outcome ? outcome.startsAdmitted : null })) });
  const receipts = receiptsSince(runtimeLedger, genesis.runtimeReceiptBaselineRow);
  const { outcomeCited, candidates, recoverable } = bindInterruptedAttempts(attempts, receipts,
    readAcquisitionLedger(report.ledgerPath).records);
  const resolutionCitations = new Map();
  for (const { resolution } of attempts) {
    if (resolution?.receiptHash) resolutionCitations.set(resolution.receiptHash, (resolutionCitations.get(resolution.receiptHash) || 0) + 1);
  }
  const explained = new Set();
  for (const attempt of attempts.filter(({ resolution }) => resolution !== null)) {
    if (resolutionHolds(attempt, candidates, resolutionCitations)) explained.add(attempt.resolution.receiptHash);
    else report.violations.push("RESOLUTION_UNSUPPORTED:" + attempt.intent.key);
  }
  for (const { receiptHash } of receipts) {
    if (!outcomeCited.has(receiptHash) && !explained.has(receiptHash)) report.violations.push("UNACCOUNTED_RECEIPT:" + receiptHash);
  }
  const statuses = attempts.map(({ intent, outcome, resolution }) => {
    const attributedStarts = report.attempts.find((entry) => entry.attemptId === intent.attemptId).attributedStarts;
    const status = outcome ? "COMPLETED" : resolution && explained.has(resolution.receiptHash) ? "RECOVERED"
      : attributedStarts === 0 ? "ABANDONED_NO_SPEND" : "UNCERTAIN";
    return { key: intent.key, attemptId: intent.attemptId, status, attributedStarts,
      evidencedReceipt: recoverable.get(intent.key)?.receipt?.receiptHash ?? null, evidence: recoverable.get(intent.key)?.reason ?? null };
  });
  const markers = stopMarkers(journalDirectory);
  let inForce = markers.filter((marker) => !stopCleared(journalDirectory, marker, explained)).map(({ name }) => name);
  if (report.violations.length > 0 && inForce.length === 0) {
    const name = stopMarkerName((markers.at(-1)?.ordinal ?? 0) + 1);
    writeDurableExclusive(path.join(journalDirectory, name), { schemaVersion: 1, type: "pilot-registration-capture-stopped",
      violations: report.violations, ledgerStarts: report.totalStarts });
    inForce = [name];
  }
  return { violations: report.violations, attempts: statuses, stopsInForce: inForce, explainedReceipts: [...explained] };
}

let guardInstalled = false;

/**
 * While a capture runs, this process can reach the network only through an admitted attempt:
 * https.request consumes the open slot of the attempt it runs in (and must name its host); the one
 * TLS connection that request opens, synchronously inside it, must name the same host; a socket
 * connects only from inside that TLS connection; every other entry point is refused before it
 * leaves the process.
 * Exported for its tests.
 */
export function installAdmittedTransportGuard() {
  if (guardInstalled) fail("REGISTRATION_CAPTURE_CONCURRENT", "one registration capture runs per process");
  guardInstalled = true;
  const refuse = (entry) => () => fail("REGISTRATION_TRANSPORT_UNADMITTED", entry + " is not an admitted transport");
  const originals = [];
  const replace = (target, name, replacement) => {
    originals.push([target, name, target[name]]);
    target[name] = replacement;
  };
  const realRequest = https.request;
  const realTlsConnect = tls.connect;
  const realSocketConnect = net.Socket.prototype.connect;
  const openSlot = () => {
    const slot = currentAccountedAdmission();
    return slot && !slot.closed ? slot : null;
  };
  // Name resolution for the admitted host, inside its open attempt, only.
  const admittedLookup = (real, owner) => function admittedLookup(hostname, ...rest) {
    const slot = openSlot();
    if (!slot || slot.hostname !== String(hostname).toLowerCase()) refuse("DNS outside an admitted attempt")();
    return real.call(owner, hostname, ...rest);
  };
  replace(dns.promises, "lookup", admittedLookup(dns.promises.lookup, dns.promises));
  replace(dns, "lookup", admittedLookup(dns.lookup, dns));
  for (const owner of [dns, dns.promises]) {
    for (const name of Object.keys(owner).filter((key) => /^(resolve|reverse)/u.test(key) && typeof owner[key] === "function")) {
      replace(owner, name, refuse("dns." + name));
    }
  }
  replace(https, "request", function admittedRequest(input, options, callback) {
    const slot = openSlot();
    const hostname = String((typeof input === "object" && !(input instanceof URL) ? input : options)?.hostname
      ?? (typeof input === "string" || input instanceof URL ? new URL(String(input)).hostname : "")).toLowerCase();
    if (!slot || slot.consumed || slot.hostname !== hostname) refuse("https.request without its own admission")();
    slot.consumed = true;
    slot.connections = 0;
    requesting += 1;
    try {
      return realRequest.call(https, input, options, callback);
    } finally {
      requesting -= 1;
    }
  });
  // The request's own connection is opened synchronously inside https.request; a pooled socket
  // opens none. No other TLS connection is allowed, whatever host it names.
  let requesting = 0;
  let connecting = 0;
  replace(tls, "connect", function admittedTlsConnect(...args) {
    const slot = openSlot();
    const options = args.find((argument) => argument && typeof argument === "object") ?? {};
    const host = String(options.servername ?? options.host ?? (typeof args[1] === "string" ? args[1] : "")).toLowerCase();
    if (requesting < 1 || !slot?.consumed || slot.connections !== 0 || host !== slot.hostname) {
      refuse("tls.connect outside its admitted request")();
    }
    slot.connections += 1;
    connecting += 1;
    try {
      return realTlsConnect.apply(tls, args);
    } finally {
      connecting -= 1;
    }
  });
  // A raw socket connects only as part of the admitted TLS connection above.
  replace(net.Socket.prototype, "connect", function admittedSocketConnect(...args) {
    if (connecting < 1) refuse("net.Socket#connect outside an admitted TLS connection")();
    return realSocketConnect.apply(this, args);
  });
  replace(https, "get", refuse("https.get"));
  replace(http, "request", refuse("http.request"));
  replace(http, "get", refuse("http.get"));
  replace(http2, "connect", refuse("http2.connect"));
  replace(net, "connect", refuse("net.connect"));
  replace(net, "createConnection", refuse("net.createConnection"));
  replace(globalThis, "fetch", async () => refuse("fetch")());
  for (const name of ["spawn", "spawnSync", "exec", "execSync", "execFile", "execFileSync", "fork"]) {
    replace(childProcess, name, refuse("child_process." + name));
  }
  // Named ESM imports of built-in modules see the replacements too.
  syncBuiltinESMExports();
  return {
    restore() {
      for (const [target, name, original] of originals.reverse()) target[name] = original;
      syncBuiltinESMExports();
      guardInstalled = false;
    },
  };
}

// Every hop that returns a response is journalled durably before the ingress sees it, so before the
// runtime can commit a receipt: the evidence an interrupted attempt is later recovered from.
function journallingScheduler(scheduler, journalDirectory, key) {
  return async function journallingRequestScheduler(hostname, runAttempt) {
    const hop = await scheduler(hostname, runAttempt);
    const index = scheduler.startsAdmitted();
    const bytes = Buffer.isBuffer(hop?.bytes) ? hop.bytes : null;
    writeDurableExclusive(path.join(journalDirectory, key + ".hop-" + index + ".json"), { schemaVersion: 1,
      type: "pilot-registration-capture-hop", key, index, host: String(hostname).trim().toLowerCase().replace(/\.$/u, ""),
      status: Number(hop?.status ?? 0), redirect: typeof hop?.redirect === "string" ? hop.redirect : null,
      bytesSha256: bytes ? sha256(bytes) : null, byteLength: bytes ? bytes.length : null, recordedAt: new Date().toISOString() });
    return hop;
  };
}

/**
 * Capture one reviewed registration page through the runtime's production ingress with every
 * request start admitted against the acquisition ledger. Returns the outcome record.
 */
export async function captureReviewedRegistration({ ingress, runtimeLedger, source, url, registrationPolicyHash,
  acquisitionLedgerPath, journalDirectory, authorizations = REGISTRATION_CAPTURE_AUTHORIZATIONS,
  clock = () => new Date(), pacing = {} }) {
  if (typeof ingress?.captureCandidateSource !== "function") fail("REGISTRATION_INGRESS_INVALID");
  if (!HASH.test(registrationPolicyHash || "")) fail("REGISTRATION_POLICY_HASH_INVALID");
  if (typeof acquisitionLedgerPath !== "string" || !path.isAbsolute(acquisitionLedgerPath)) fail("REGISTRATION_LEDGER_REQUIRED");
  if (typeof journalDirectory !== "string" || !path.isAbsolute(journalDirectory)) fail("REGISTRATION_JOURNAL_REQUIRED");
  const grant = registrationAuthorizationFor({ authorizations, sourceUrl: url, registrationPolicyHash, now: clock() });
  const key = registrationAttemptKey({ sourceId: source.sourceId, url, registrationPolicyHash, approvalReference: grant.approvalReference });
  const attemptId = key.slice(0, 32);
  openRegistrationJournal({ journalDirectory, acquisitionLedgerPath, runtimeLedger });
  const intentPath = path.join(journalDirectory, key + ".intent.json");
  const outcomePath = path.join(journalDirectory, key + ".outcome.json");
  if (fs.existsSync(outcomePath) || fs.existsSync(path.join(journalDirectory, key + ".resolution.json"))) {
    fail("REGISTRATION_CAPTURE_ALREADY_ATTEMPTED", "this grant's capture has an outcome or a recovery; it is never repeated");
  }
  if (fs.existsSync(intentPath)) fail("REGISTRATION_ATTEMPT_UNCERTAIN", "an earlier attempt started and has no outcome; its starts are on the ledger");
  const reconciliation = reconcileRegistrationJournal({ journalDirectory, acquisitionLedgerPath, runtimeLedger });
  if (reconciliation.violations.length > 0 || reconciliation.stopsInForce.length > 0) {
    fail("REGISTRATION_CAPTURES_STOPPED", [...reconciliation.stopsInForce, ...reconciliation.violations].join(","));
  }
  const campaign = REGISTRATION_CAPTURE_CAMPAIGN_PREFIX + attemptId;
  // The allowance must fit under the grant before anything is written or started.
  const scheduler = createAccountedRequestScheduler({ ledgerPath: acquisitionLedgerPath, campaign, attemptId,
    maximumStarts: grant.maximumStarts, ...pacing });
  let guard = null;
  let citation = null;
  let error = null;
  const startedAt = clock().toISOString();
  try {
    // Exclusive and durable before any transport: a concurrent entrypoint for the same grant fails
    // here, and a crash after this point leaves the attempt visible as uncertain.
    try {
      writeDurableExclusive(intentPath, { schemaVersion: 3, type: "pilot-registration-capture-intent", key, attemptId, campaign,
        sourceId: source.sourceId, role: "PRIMARY", url, registrationPolicyHash, approvalReference: grant.approvalReference,
        maximumStarts: grant.maximumStarts, ledgerBaseline: scheduler.baseline(), runtimeReceiptRow: lastReceiptRow(runtimeLedger),
        startedAt });
    } catch (caught) {
      if (caught?.code === "EEXIST") fail("REGISTRATION_ATTEMPT_UNCERTAIN", "another attempt holds this grant's intent");
      throw caught;
    }
    guard = installAdmittedTransportGuard();
    try {
      citation = await ingress.captureCandidateSource(runtimeLedger, source,
        { role: "PRIMARY", url, registrationPolicyHash, requestScheduler: journallingScheduler(scheduler, journalDirectory, key) });
    } catch (caught) {
      error = caught;
    }
  } finally {
    guard?.restore();
    scheduler.close();
  }
  const outcome = { schemaVersion: 2, type: "pilot-registration-capture-outcome", key, attemptId, campaign, startedAt,
    completedAt: clock().toISOString(), startsAdmitted: scheduler.startsAdmitted(), refusal: scheduler.refusal(),
    citation, error: error ? String(error.code || error.message) : null };
  writeDurableExclusive(outcomePath, outcome);
  if (error) throw Object.assign(error, { registrationOutcome: outcome });
  return outcome;
}

/**
 * The state of one grant's attempt: its journal status, the STARTs the ledger attributes to it,
 * and the receipt its own evidence binds it to, if exactly one (so an interrupted attempt can be
 * recovered from evidence, never re-run). Reconciling may write a stop marker; nothing else.
 */
export function registrationAttemptStatus({ journalDirectory, acquisitionLedgerPath, key, runtimeLedger }) {
  const reconciliation = reconcileRegistrationJournal({ journalDirectory, acquisitionLedgerPath, runtimeLedger });
  const attempt = reconciliation.attempts.find((entry) => entry.key === key) ?? null;
  return { attempt, committedReceipt: attempt?.evidencedReceipt ? { receiptHash: attempt.evidencedReceipt } : null,
    violations: reconciliation.violations, stopsInForce: reconciliation.stopsInForce };
}

/**
 * Recover one interrupted attempt from evidence: write a resolution binding it to the one receipt
 * its evidence admits (refused when there is none, or it is ambiguous), then clear any stop whose
 * every violation is now an explained receipt, if nothing else is wrong. A person names themself in
 * `recoveredBy`. Never deletes a record, never re-runs a fetch, and grants nothing: the recovered
 * grant is spent.
 */
export function recoverInterruptedRegistrationAttempt({ journalDirectory, acquisitionLedgerPath, runtimeLedger, key, recoveredBy,
  clock = () => new Date() }) {
  if (typeof recoveredBy !== "string" || recoveredBy.trim().length === 0) fail("REGISTRATION_RECOVERY_INVALID", "recoveredBy names the person recovering");
  const intentPath = path.join(journalDirectory, key + ".intent.json");
  if (!HASH.test(key || "") || !fs.existsSync(intentPath)) fail("REGISTRATION_RECOVERY_REFUSED", "no journalled attempt has this key");
  if (fs.existsSync(path.join(journalDirectory, key + ".outcome.json"))) fail("REGISTRATION_RECOVERY_REFUSED", "the attempt has an outcome");
  const resolutionPath = path.join(journalDirectory, key + ".resolution.json");
  if (fs.existsSync(resolutionPath)) fail("REGISTRATION_RECOVERY_REFUSED", "the attempt already has a resolution");
  const before = reconcileRegistrationJournal({ journalDirectory, acquisitionLedgerPath, runtimeLedger });
  const attempt = before.attempts.find((entry) => entry.key === key);
  if (!attempt.evidencedReceipt) fail("REGISTRATION_RECOVERY_REFUSED", attempt.evidence + ": the attempt's evidence binds no single receipt");
  const intentBytes = fs.readFileSync(intentPath);
  const resolution = { schemaVersion: 1, type: "pilot-registration-capture-resolution", key, attemptId: attempt.attemptId,
    intentSha256: sha256(intentBytes), receiptHash: attempt.evidencedReceipt, recoveredBy, recoveredAt: clock().toISOString() };
  writeDurableExclusive(resolutionPath, resolution);
  const after = reconcileRegistrationJournal({ journalDirectory, acquisitionLedgerPath, runtimeLedger });
  const explained = new Set(after.explainedReceipts);
  const cleared = [];
  if (after.violations.length === 0) {
    for (const name of after.stopsInForce) {
      const bytes = fs.readFileSync(path.join(journalDirectory, name));
      const { violations } = JSON.parse(bytes.toString("utf8"));
      if (!Array.isArray(violations) || !violations.every((violation) => typeof violation === "string" && violation.startsWith("UNACCOUNTED_RECEIPT:")
        && explained.has(violation.slice("UNACCOUNTED_RECEIPT:".length)))) continue;
      writeDurableExclusive(path.join(journalDirectory, clearanceName(name)), { schemaVersion: 1,
        type: "pilot-registration-capture-stop-clearance", stopped: name, stoppedSha256: sha256(bytes),
        explainedBy: violations.map((violation) => violation.slice("UNACCOUNTED_RECEIPT:".length)), recoveredBy,
        clearedAt: clock().toISOString() });
      cleared.push(name);
    }
  }
  const final = reconcileRegistrationJournal({ journalDirectory, acquisitionLedgerPath, runtimeLedger });
  return { resolution, cleared, violations: final.violations, stopsInForce: final.stopsInForce };
}

async function main(args) {
  const option = (name) => args.find((argument) => argument.startsWith(`--${name}=`))?.slice(name.length + 3);
  const runtimeRoot = option("runtime-root");
  const stateDirectory = option("state-dir");
  const sourcePath = option("source");
  const url = option("url");
  const registrationPolicyHash = option("policy-hash");
  const acquisitionLedgerPath = option("acquisition-ledger");
  const journalDirectory = option("journal-dir");
  if (![runtimeRoot, stateDirectory, sourcePath, url, registrationPolicyHash, acquisitionLedgerPath, journalDirectory]
    .every((value) => typeof value === "string" && value.length > 0)) {
    fail("REGISTRATION_USAGE", "--runtime-root --state-dir --source --url --policy-hash --acquisition-ledger --journal-dir are all required");
  }
  const load = (relative) => import(pathToFileURL(path.join(path.resolve(runtimeRoot), relative)).href);
  const { openVerifiedRuntimeLedger } = await load("lib/runtime-ledger.mjs");
  const ingress = await load("lib/candidate-capture.mjs");
  const source = JSON.parse(fs.readFileSync(path.resolve(sourcePath), "utf8"));
  // Opening the ledger verifies the sealed runtime package before anything is fetched or written.
  const { ledger } = openVerifiedRuntimeLedger(path.join(path.resolve(stateDirectory), "catalog-control.sqlite"),
    { runtimePackageRoot: path.resolve(runtimeRoot) });
  try {
    const outcome = await captureReviewedRegistration({ ingress, runtimeLedger: ledger, source, url, registrationPolicyHash,
      acquisitionLedgerPath: path.resolve(acquisitionLedgerPath), journalDirectory: path.resolve(journalDirectory) });
    process.stdout.write(JSON.stringify(outcome, null, 2) + "\n");
  } finally {
    ledger.close();
  }
}

if (process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url) {
  main(process.argv.slice(2)).catch((error) => { console.error(error.message); process.exitCode = 1; });
}
