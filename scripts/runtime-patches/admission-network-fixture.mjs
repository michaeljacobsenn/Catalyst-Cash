// Controlled network seam for admission-gate tests. No sockets are opened:
// public DNS and HTTPS are replaced with deterministic streams.
//
// Importing this module replaces the network. A preload can never be silently
// inert: ADMISSION_NETWORK_LOG only decides whether requests are also recorded.
// In-process tests call installControlledNetwork(t) to take the calls directly
// and to restore the real modules when the test ends.
import dns from "node:dns/promises";
import fs from "node:fs";
import https from "node:https";
import { EventEmitter } from "node:events";
import { PassThrough } from "node:stream";

const realRequest = https.request;
const realLookup = dns.lookup;
export const DEFAULT_BODY = "offer-a 100 USD public program terms " + "terms ".repeat(100);

// Child-process tests force one behaviour for every request, because the URLs a
// discovery batch may name come from the allowlist and cannot encode it.
const forced = process.env.ADMISSION_NETWORK_FORCE || "";

function behaviour(requestPath) {
  // A forced redirect is one hop: its own target answers normally, so a test
  // sees exactly one redirect rather than the transport's redirect ceiling.
  if (requestPath === "/final") return 200;
  const subject = forced || requestPath;
  if (subject.includes("retry")) return 503;
  if (subject.includes("redirect")) return 302;
  return 200;
}

export function fixtureDocument(body) {
  return `<html><body>${body}</body></html>`;
}

function install(record, body) {
  dns.lookup = async () => [{ address: "8.8.8.8", family: 4 }];
  https.request = (options, callback) => {
    const request = new EventEmitter();
    request.end = () => {
      record({ at: Date.now(), host: options.hostname, path: options.path });
      const response = new PassThrough();
      response.setTimeout = () => response;
      response.statusCode = behaviour(options.path);
      response.headers = { "content-type": "text/html", etag: '"fixture"' };
      if (response.statusCode === 302) response.headers.location = "/final";
      request.destroy = (error) => { response.destroy(error); request.emit("error", error); };
      queueMicrotask(() => {
        callback(response);
        if (!(forced || options.path).includes("stall")) {
          response.end(fixtureDocument(body));
        }
      });
    };
    request.destroy = (error) => request.emit("error", error);
    return request;
  };
}

export function installControlledNetwork(t, { body = DEFAULT_BODY } = {}) {
  const calls = [];
  install((call) => calls.push(call), body);
  t.after(() => {
    https.request = realRequest;
    dns.lookup = realLookup;
  });
  return calls;
}

const log = process.env.ADMISSION_NETWORK_LOG;
install(
  log ? (call) => fs.appendFileSync(log, JSON.stringify(call) + "\n") : () => {},
  process.env.ADMISSION_NETWORK_BODY || DEFAULT_BODY,
);
