// A separate process that runs one accounted registration capture against a disposable runtime
// state and a disposable acquisition ledger, with the network simulated in process (no socket is
// ever opened). Used to prove behaviour a single process cannot show: a kill between the durable
// START and the outcome, a kill after the final hop was journalled and before the runtime commits
// its receipt, a kill after the receipt commit and before the outcome, and two processes contending
// for the last start of a grant.
//
// Input (env REGISTRATION_CHILD, JSON): runtimeRoot, stateRoot, source, url, registrationPolicyHash,
// acquisitionLedgerPath, journalDirectory, grant, pageBase64, observedAt, mode ("kill-at-request" |
// "kill-before-commit" | "kill-at-outcome" | "normal"), goFile (optional barrier).
import dnsPromises from "node:dns/promises";
import { EventEmitter } from "node:events";
import fs from "node:fs";
import https from "node:https";
import path from "node:path";
import { PassThrough } from "node:stream";
import { pathToFileURL } from "node:url";
import { captureReviewedRegistration } from "../freshness-pilot-registration-capture.mjs";

const input = JSON.parse(process.env.REGISTRATION_CHILD);
const page = Buffer.from(input.pageBase64, "base64");
const requests = [];
dnsPromises.lookup = async () => [{ address: "93.184.216.34", family: 4 }];
https.request = (options, callback) => {
  requests.push(options.hostname + options.path);
  // A kill here happens after admission made its START durable and before any response.
  if (input.mode === "kill-at-request") process.kill(process.pid, "SIGKILL");
  const outgoing = new EventEmitter();
  outgoing.destroy = (error) => { if (error) outgoing.emit("error", error); };
  outgoing.end = () => queueMicrotask(() => {
    const response = new PassThrough();
    response.statusCode = 200;
    response.headers = { "content-type": "text/html; charset=utf-8" };
    response.setTimeout = () => response;
    callback(response);
    response.end(page);
  });
  return outgoing;
};

// "kill-at-outcome": after the ingress returned (its receipt is committed), before the outcome exists.
// "kill-before-commit": after the final hop record is written and fsync'd (at its directory sync),
// before the ingress can commit a receipt.
if (input.mode === "kill-at-outcome" || input.mode === "kill-before-commit") {
  const { openSync } = fs;
  let hopWritten = false;
  fs.openSync = (file, ...rest) => {
    if (input.mode === "kill-at-outcome" && String(file).endsWith(".outcome.json")) process.kill(process.pid, "SIGKILL");
    if (input.mode === "kill-before-commit" && hopWritten && String(file) === input.journalDirectory) process.kill(process.pid, "SIGKILL");
    if (String(file).includes(".hop-")) hopWritten = true;
    return openSync(file, ...rest);
  };
}

const load = (relative) => import(pathToFileURL(path.join(input.runtimeRoot, relative)).href);
const control = await load("lib/control-plane.mjs");
const ingress = await load("lib/candidate-capture.mjs");
const ledger = new control.CatalogLedger(path.join(input.stateRoot, "catalog-control.sqlite"), { clock: () => new Date(input.observedAt) });
if (input.goFile) {
  fs.writeFileSync(input.goFile + "." + process.pid + ".ready", "");
  while (!fs.existsSync(input.goFile)) await new Promise((resolve) => setTimeout(resolve, 5));
}
let result;
try {
  const outcome = await captureReviewedRegistration({ ingress, runtimeLedger: ledger, source: input.source, url: input.url,
    registrationPolicyHash: input.registrationPolicyHash, acquisitionLedgerPath: input.acquisitionLedgerPath,
    journalDirectory: input.journalDirectory, authorizations: [input.grant], clock: () => new Date(input.observedAt),
    pacing: { wait: async () => {}, clock: () => 0 } });
  result = { ok: true, startsAdmitted: outcome.startsAdmitted, refusal: outcome.refusal, requests };
} catch (error) {
  result = { ok: false, code: error.code ?? null, refusal: error.registrationOutcome?.refusal ?? null,
    startsAdmitted: error.registrationOutcome?.startsAdmitted ?? null, requests };
} finally {
  ledger.close();
}
process.stdout.write(JSON.stringify(result) + "\n");
