// TEST network for the real anchor capture child (qualification only; never on a production path).
//
// Importing this module replaces public DNS and `https.request` in the process with deterministic
// in-memory responses, exactly at the edge the network would be: the runtime's admission gate,
// secure transport, transport receipts, the launcher's accounting and its start cap all run
// unchanged above it, and every request still passes through them (the accounting preload is
// installed after this module, so it wraps this request function). No socket is opened.
//
// `ANCHOR_PAGE_NETWORK` names a JSON file mapping an exact URL to one response:
//   { "https://www.example.com/page": { "file": "/abs/body.html" } }       200 with those bytes
//   { "...": { "status": 503 } }                                            an error status
//   { "...": { "status": 302, "location": "https://..." } }                a redirect hop
// Any other URL answers 404. `ANCHOR_PAGE_NETWORK_LOG`, when set, records each lookup and request.
import dns from "node:dns/promises";
import fs from "node:fs";
import https from "node:https";
import { EventEmitter } from "node:events";
import { PassThrough } from "node:stream";

const table = JSON.parse(fs.readFileSync(process.env.ANCHOR_PAGE_NETWORK, "utf8"));
const log = process.env.ANCHOR_PAGE_NETWORK_LOG || null;

dns.lookup = async (hostname) => {
  if (log) fs.appendFileSync(log, JSON.stringify({ at: new Date().toISOString(), dns: hostname }) + "\n");
  return [{ address: "8.8.8.8", family: 4 }];
};
https.request = (options, callback) => {
  const request = new EventEmitter();
  request.end = () => {
    const url = `https://${options.hostname}${options.path}`;
    const entry = table[url] ?? { status: 404 };
    if (log) fs.appendFileSync(log, JSON.stringify({ at: new Date().toISOString(), url, status: entry.status ?? 200 }) + "\n");
    const response = new PassThrough();
    response.setTimeout = () => response;
    response.statusCode = entry.status ?? 200;
    response.headers = { "content-type": "text/html; charset=utf-8" };
    if (entry.location) response.headers.location = entry.location;
    request.destroy = (error) => { response.destroy(error); request.emit("error", error); };
    queueMicrotask(() => {
      callback(response);
      response.end(entry.file ? fs.readFileSync(entry.file) : Buffer.alloc(0));
    });
  };
  request.destroy = (error) => request.emit("error", error);
  return request;
};
