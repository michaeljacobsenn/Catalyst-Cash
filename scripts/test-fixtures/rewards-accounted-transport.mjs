// Offline transport for accounted rewards-evidence acquisition tests and their fresh-process
// driver: the retained issuer responses of the 2026-09-11/12 release-evidence package, by URL, and
// an in-process `https.request` / DNS substitute installed *before* the admitted-transport guard
// (which then wraps it and refuses every real TLS connection and socket).
//
// Alliant's PDF is RECONSTRUCTED: no raw issuer PDF was retained, so it is rebuilt from the
// retained normalized capture and read by the real `pdftotext`. Every other body is the exact
// retained issuer response.

import dnsModule from "node:dns";
import { EventEmitter } from "node:events";
import fs from "node:fs";
import https from "node:https";
import path from "node:path";
import { Readable } from "node:stream";
import { fileURLToPath } from "node:url";

import { accountedStartAttribution, currentAccountedAdmission, readAcquisitionLedger } from "../acquisition-grant-ledger.mjs";
import { buildRewardsEvidenceTargets } from "../catalog-rewards-evidence-audit.mjs";
import { decodeNormalizedEvidenceCapture } from "../catalog-rewards-evidence-security.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const PARENT = JSON.parse(fs.readFileSync(path.join(ROOT, "catalog/evidence/rewards-evidence-observations.json"), "utf8"));
const CATALOG = JSON.parse(fs.readFileSync(path.join(ROOT, "public/data/catalog.json"), "utf8"));
const ALLIANT = "Alliant Cashback Visa Signature Credit Card";
const ALLIANT_URL = buildRewardsEvidenceTargets(CATALOG).find((target) => target.cardName === ALLIANT).sourceUrl;

// Retained issuer responses, by URL. A retained redirect kept no Location header (redacted), so it
// is rebuilt from the next retained hop's URL.
export function retainedResponses(fixture) {
  const bytes = fs.readFileSync(path.join(ROOT, "scripts/test-fixtures/retained-evidence", fixture));
  const captures = JSON.parse(bytes).captures;
  return captures.map((capture, index) => [capture.sourceUrl, {
    status: capture.status,
    headers: { "content-type": capture.headers?.["content-type"] || "text/html",
      ...(capture.status >= 300 && capture.status < 400 ? { location: captures[index + 1].sourceUrl } : {}) },
    body: Buffer.from(capture.bodyBase64 || "", "base64"),
  }]);
}

// A PDF carrying Alliant's retained normalized capture text: synthetic bytes, real extractor.
export function alliantPdf() {
  const capture = decodeNormalizedEvidenceCapture(PARENT.observations.find((observation) => observation.cardName === ALLIANT).evidenceCapture);
  const lines = [];
  for (const block of capture.blocks) {
    let line = "";
    for (const word of block.text.split(/\s+/u)) {
      if ((line + " " + word).length > 95) { lines.push(line); line = word; } else line = line ? line + " " + word : word;
    }
    if (line) lines.push(line);
    lines.push("");
  }
  const objects = [];
  const add = (body) => { objects.push(body); return objects.length; };
  const catalogId = add(null);
  const pagesId = add(null);
  const fontId = add("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>");
  const pageIds = [];
  for (let index = 0; index < lines.length; index += 60) {
    const escape = (text) => text.replace(/[^\x20-\x7e]/gu, " ").replace(/([\\()])/gu, "\\$1");
    const content = "BT /F1 9 Tf 12 TL 36 756 Td " + lines.slice(index, index + 60).map((line) => "(" + escape(line) + ") Tj T*").join(" ") + " ET";
    const contentId = add(`<< /Length ${Buffer.byteLength(content)} >>\nstream\n${content}\nendstream`);
    pageIds.push(add(`<< /Type /Page /Parent ${pagesId} 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 ${fontId} 0 R >> >> /Contents ${contentId} 0 R >>`));
  }
  objects[catalogId - 1] = `<< /Type /Catalog /Pages ${pagesId} 0 R >>`;
  objects[pagesId - 1] = `<< /Type /Pages /Kids [${pageIds.map((id) => id + " 0 R").join(" ")}] /Count ${pageIds.length} >>`;
  let out = "%PDF-1.4\n";
  const offsets = [];
  objects.forEach((body, index) => { offsets.push(Buffer.byteLength(out)); out += `${index + 1} 0 obj\n${body}\nendobj\n`; });
  const xref = Buffer.byteLength(out);
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n` + offsets.map((offset) => String(offset).padStart(10, "0") + " 00000 n \n").join("");
  out += `trailer\n<< /Size ${objects.length + 1} /Root ${catalogId} 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(out, "latin1");
}

export const RESPONSES = new Map([
  ...retainedResponses("costco-anywhere-visa-capture-7.json"),
  ...retainedResponses("aadvantage-mileup-capture-1.json"),
  ...retainedResponses("becu-cash-back-capture-5.json"),
  ...retainedResponses("paypal-cashback-capture-11.json"),
  ...retainedResponses("synchrony-mastercards-capture-13.json"),
  ...retainedResponses("llbean-capture-9.json"),
  // The rest of the ten pilot records (S3h-ops pilot workload): exact retained issuer responses.
  ...retainedResponses("costco-anywhere-visa-business-capture-6.json"),
  ...retainedResponses("fnbo-credit-cards-capture-8.json"),
  ...retainedResponses("onepay-cashrewards-capture-10.json"),
  ...retainedResponses("t-mobile-visa-capture-14.json"),
  [ALLIANT_URL, { status: 200, headers: { "content-type": "application/pdf" }, body: alliantPdf() }],
]);

// The in-process transport substitute, installed before the guard (which then wraps it). It records,
// at call time, whether the ledger already held this hop's START.
export function installTransport({ ledgerPath, behaviours = {} }) {
  const calls = [];
  const realRequest = https.request;
  const realLookup = dnsModule.promises.lookup;
  https.request = function retainedIssuer(url, options, callback) {
    const key = String(url);
    const slot = currentAccountedAdmission();
    calls.push({ url: key, at: Date.now(), startedBeforeRequest: Boolean(slot) && readAcquisitionLedger(ledgerPath).records
      .some((record) => record.type === "START" && record.transport === accountedStartAttribution(slot.attemptId, slot.index)) });
    const request = new EventEmitter();
    // Run synchronously inside the admitted request, where a TLS connection of its own is possible.
    behaviours[key]?.duringRequest?.();
    let settled = false;
    const fail = (error) => { if (!settled) { settled = true; request.emit("error", error); } };
    options?.signal?.addEventListener("abort", () => fail(Object.assign(new Error("aborted"), { name: "AbortError" })));
    request.end = () => {
      const behaviour = behaviours[key] || {};
      setTimeout(() => {
        try { behaviour.before?.(); } catch (error) { fail(error); return; }
        if (settled) return;
        const fixture = behaviour.response || RESPONSES.get(key);
        if (!fixture) { fail(new Error("no retained response for " + key)); return; }
        settled = true;
        const response = Readable.from([fixture.body]);
        response.statusCode = fixture.status;
        response.headers = { ...fixture.headers };
        callback(response);
      }, behaviour.delayMs ?? 0);
      return request;
    };
    return request;
  };
  dnsModule.promises.lookup = async () => [{ address: "93.184.216.34", family: 4 }];
  return { calls, restore() { https.request = realRequest; dnsModule.promises.lookup = realLookup; } };
}
