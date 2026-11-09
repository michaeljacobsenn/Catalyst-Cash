// The boundary shared by every accounted acquisition consumer of one ledger: each consumer's
// campaign namespace, reconciliation of a consumer's own attempts, and the admitted-transport guard.
//
// This module is deliberately not part of the prepared freshness runtime: the ledger module the
// runtime copies (`acquisition-grant-ledger.mjs`) is unchanged, and the consumer filter below is
// a pure post-filter of its reconciliation.
//
// The guard moved here unchanged from the registration capture (which re-exports it under its own
// codes). Two additions, both inert for the registration capture: a consumer names its own error
// codes, and `inProcessOnly` refuses every TLS connection and socket connect outright, so an
// offline TEST can be answered only by an in-process transport substitute. Every refusal is also
// recorded in `violations()`, so a caller can abort even when a library swallowed the refusal.

import childProcess from "node:child_process";
import dns from "node:dns";
import http from "node:http";
import http2 from "node:http2";
import https from "node:https";
import { syncBuiltinESMExports } from "node:module";
import net from "node:net";
import tls from "node:tls";
import { types } from "node:util";

import { currentAccountedAdmission, prospectiveAccountedDispatch, consumeProspectiveAccountedDispatch, readAcquisitionLedger, reconcileAccountedCaptures } from "./acquisition-grant-ledger.mjs";

/** Each accounted consumer's campaign namespace. No prefix may begin another. */
export const ACCOUNTED_CONSUMER_CAMPAIGN_PREFIXES = Object.freeze({
  registration: "pilot-real-page-registration-",
  rewardsEvidence: "rewards-evidence-acquisition/v1:",
});
for (const [name, prefix] of Object.entries(ACCOUNTED_CONSUMER_CAMPAIGN_PREFIXES)) {
  for (const [other, otherPrefix] of Object.entries(ACCOUNTED_CONSUMER_CAMPAIGN_PREFIXES)) {
    if (name !== other && otherPrefix.startsWith(prefix)) throw new Error("accounted consumer namespaces overlap");
  }
}

function consumerOf(campaign) {
  const entry = Object.entries(ACCOUNTED_CONSUMER_CAMPAIGN_PREFIXES)
    .find(([, prefix]) => typeof campaign === "string" && campaign.startsWith(prefix));
  return entry ? entry[0] : null;
}

/**
 * `reconcileAccountedCaptures` for one consumer. Exactly one kind of violation is dropped: an
 * UNATTRIBUTED_START (which names an attempt this consumer does not know) whose every START
 * carries *another registered* consumer's campaign. A START naming one of this consumer's own
 * attempts is judged exactly as before, whatever its campaign (CAMPAIGN_MISMATCH still fires), and
 * a START in no namespace is still unattributed. Each of this consumer's attempts must carry its
 * own namespace.
 */
export function reconcileAccountedCapturesForConsumer({ ledgerPath, attempts, consumer }) {
  const prefix = ACCOUNTED_CONSUMER_CAMPAIGN_PREFIXES[consumer];
  if (!Object.hasOwn(ACCOUNTED_CONSUMER_CAMPAIGN_PREFIXES, consumer)) {
    throw Object.assign(new Error("accounted consumer: ACQUISITION_CONSUMER_INVALID"), { code: "ACQUISITION_CONSUMER_INVALID" });
  }
  const report = reconcileAccountedCaptures({ ledgerPath, attempts });
  const records = readAcquisitionLedger(report.ledgerPath).records;
  const foreignOnly = (transport) => {
    const starts = records.filter((record) => record.type === "START" && record.transport === transport);
    return starts.length > 0 && starts.every((record) => {
      const owner = consumerOf(record.campaign);
      return owner !== null && owner !== consumer;
    });
  };
  const violations = report.violations.filter((violation) => !(violation.startsWith("UNATTRIBUTED_START:")
    && foreignOnly(violation.slice("UNATTRIBUTED_START:".length))));
  for (const attempt of attempts) {
    if (typeof attempt.campaign !== "string" || !attempt.campaign.startsWith(prefix)) {
      violations.push("CAMPAIGN_OUTSIDE_NAMESPACE:" + attempt.attemptId);
    }
  }
  return { ...report, violations };
}

// One guard per process, whichever consumer installed it: two consumers' guards would wrap each other.
let guardInstalled = null;

function refusal(label, code, message) {
  return Object.assign(new Error(label + ": " + code + (message ? ": " + message : "")), { code });
}

/**
 * While a capture runs, this process can reach the network only through an admitted attempt:
 * https.request consumes the open slot of the attempt it runs in (and must name its host); the one
 * TLS connection that request opens, synchronously inside it, must name the same host; a socket
 * connects only from inside that TLS connection; every other entry point is refused before it
 * leaves the process.
 */
export function installSharedAdmittedTransportGuard({ label, codes, inProcessOnly = false, registrationServices = null }) {
  if (typeof label !== "string" || !label || typeof codes?.unadmitted !== "string" || typeof codes?.concurrent !== "string") {
    throw new TypeError("an admitted transport guard needs a label and its consumer's codes");
  }
  if (guardInstalled !== null) {
    throw refusal(label, codes.concurrent, guardInstalled.label === label
      ? "one " + label + " runs per process" : "another consumer's guard is installed");
  }
  const installation = { label };
  guardInstalled = installation;
  const violations = [];
  const refuse = (entry) => () => {
    const error = refusal(label, codes.unadmitted, entry + " is not an admitted transport");
    violations.push(entry);
    throw error;
  };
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
    if (!slot) return null;
    const dispatch = prospectiveAccountedDispatch(slot);
    return dispatch ? !dispatch.closed && violations.length === 0 ? slot : null : !slot.closed ? slot : null;
  };
  // Name resolution for the admitted host, inside its open attempt, only.
  const admittedLookup = (real, owner) => function admittedLookup(hostname, ...rest) {
    const slot = openSlot();
    const dispatch = slot && prospectiveAccountedDispatch(slot);
    if (!slot || (dispatch ? dispatch.closed || dispatch.consumed || dispatch.hostname !== String(hostname).toLowerCase()
      : slot.hostname !== String(hostname).toLowerCase())) refuse("DNS outside an admitted attempt")();
    const result = real.call(owner, hostname, ...rest);
    if (dispatch?.profile === "registration-body") {
      if (owner !== dns.promises || !registrationServices) refuse("original promises DNS required")();
      return Promise.resolve(result).then(rows => { registrationServices.registrationDns(slot, rows); return rows; });
    }
    return result;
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
    const dispatch = slot && prospectiveAccountedDispatch(slot);
    const registration = dispatch?.profile === "registration-body";
    let registrationOptions;
    if (registration) {
      if (!registrationServices) refuse("registration issuer missing")();
      try { registrationOptions = registrationServices.registrationRequest(slot, input, typeof options === "function" ? undefined : options); }
      catch (error) { violations.push("registration dispatch differs"); throw error; }
    }
    if (dispatch && !registration && (typeof input !== "string" || types.isProxy(options)
      || types.isProxy(Object.getOwnPropertyDescriptor(options || {}, "headers")?.value)))
      refuse("prospective request requires plain data")();
    const hostname = dispatch && !registration ? new URL(input).hostname : String((typeof input === "object" && !(input instanceof URL) ? input : options)?.hostname
      ?? (typeof input === "string" || input instanceof URL ? new URL(String(input)).hostname : "")).toLowerCase();
    if (!slot || (dispatch ? dispatch.closed || dispatch.consumed || dispatch.hostname !== hostname : slot.consumed || slot.hostname !== hostname)) refuse("https.request without its own admission")();
    if (dispatch && !registration) {
      const bound = dispatch;
      // This optional slot exists only in the original prospective integration issuer.
      // No general scheduler accepts URL/method/options or can mint one.
      const allowed = ["agent", "autoSelectFamily", "headers", "lookup", "maxHeaderSize", "method", "rejectUnauthorized", "signal"];
      const safeOptions = options && Object.getPrototypeOf(options) === Object.prototype
        && Reflect.ownKeys(options).length === allowed.length && allowed.every(key => Object.hasOwn(options, key)
          && Object.hasOwn(Object.getOwnPropertyDescriptor(options, key), "value"));
      const headerKeys = bound.method === "GET" ? ["accept", "range", "user-agent"] : ["accept", "user-agent"];
      const safeHeaders = safeOptions && options.headers && Object.getPrototypeOf(options.headers) === Object.prototype
        && Reflect.ownKeys(options.headers).length === headerKeys.length
        && headerKeys.every(key => Object.hasOwn(options.headers, key)
          && Object.hasOwn(Object.getOwnPropertyDescriptor(options.headers, key), "value"));
      if (!(typeof input === "string" || input instanceof URL) || String(input) !== bound.url
        || !safeOptions || !safeHeaders || options.method !== bound.method || options.agent !== false
        || options.rejectUnauthorized !== true || options.autoSelectFamily !== false
        || options.maxHeaderSize !== 65536 || options.lookup !== bound.lookup || !bound.lookup
        || !(options.signal instanceof AbortSignal)
        || options.headers.accept !== "text/html,application/xhtml+xml,application/pdf;q=0.9,*/*;q=0.1"
        || options.headers["user-agent"] !== "CatalystCash-CancellationLinkAudit/1.0 (+https://catalystcash.app)"
        || (bound.method === "GET" && options.headers.range !== "bytes=0-4095"))
        refuse("https.request differs from its prospective URL/method/options")();
    }
    if (dispatch) consumeProspectiveAccountedDispatch(slot);
    slot.consumed = true;
    slot.connections = 0;
    requesting += 1;
    try {
      if (!registration) return realRequest.call(https, input, options, callback);
      const producerCallback = typeof options === "function" ? options : callback;
      if (typeof producerCallback !== "function") refuse("original response callback required")();
      let request;
      request = realRequest.call(https, registrationOptions, response => {
        try { registrationServices.registrationResponse(slot, response); }
        catch (error) { response.destroy(); request.destroy(error); return; }
        producerCallback(response);
      });
      return request;
    } finally {
      requesting -= 1;
    }
  });
  // The request's own connection is opened synchronously inside https.request; a pooled socket
  // opens none. No other TLS connection is allowed, whatever host it names.
  let requesting = 0;
  let connecting = 0;
  replace(tls, "connect", function admittedTlsConnect(...args) {
    if (inProcessOnly) refuse("tls.connect in an in-process-only acquisition")();
    const slot = openSlot();
    const options = args.find((argument) => argument && typeof argument === "object") ?? {};
    const host = String(options.servername ?? options.host ?? (typeof args[1] === "string" ? args[1] : "")).toLowerCase();
    const dispatch = slot && prospectiveAccountedDispatch(slot);
    if (requesting < 1 || !slot || (dispatch
      ? dispatch.closed || !dispatch.consumed || dispatch.connections !== 0 || host !== dispatch.hostname
      : !slot.consumed || slot.connections !== 0 || host !== slot.hostname)) {
      refuse("tls.connect outside its admitted request")();
    }
    slot.connections += 1;
    if (dispatch) consumeProspectiveAccountedDispatch(slot, true);
    connecting += 1;
    try {
      return realTlsConnect.apply(tls, args);
    } finally {
      connecting -= 1;
    }
  });
  // A raw socket connects only as part of the admitted TLS connection above.
  replace(net.Socket.prototype, "connect", function admittedSocketConnect(...args) {
    if (inProcessOnly) refuse("net.Socket#connect in an in-process-only acquisition")();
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
    violations: () => [...violations],
    restore() {
      if (guardInstalled !== installation) return;
      for (const [target, name, original] of originals.reverse()) target[name] = original;
      syncBuiltinESMExports();
      guardInstalled = null;
    },
  };
}
