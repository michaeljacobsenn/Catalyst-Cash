#!/usr/bin/env node
// Offline analysis of a completed fresh-capture diagnostic run.
//
// Kept apart from `freshness-fresh-capture-diagnostic.mjs` on purpose: an approved plan pins that
// module's bytes, so the code that ran stays exactly what was approved, and the reporting built on
// top of it can be corrected afterwards without touching a capture.
//
// What the retained captures can and cannot say about URLs (review s2c F-1). The release-evidence
// transport records each hop's request URL with its query and fragment removed, and keeps no
// Location header. So:
//   * a fetch that was NOT redirected requested a reviewed URL without a query and ended there: its
//     final URL is fully known and has no query (ABSENT_KNOWN);
//   * after any redirect the final URL's query is not recorded anywhere (UNAVAILABLE): only its
//     scheme, host and path are known. Equality of such URLs is path-level, never full-URL equality.
// The governed SCOPED comparison compares full final URLs; this analysis says UNCHANGED only when
// the full final URL is known on both sides.
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import zlib from "node:zlib";
import { fileURLToPath, pathToFileURL } from "node:url";
import { analyzeDiagnosticRecord, analyzeDiscoveryCandidate, finalBody, finalUrlOf } from "./freshness-fresh-capture-diagnostic.mjs";

export const QUERY_ABSENT_KNOWN = "ABSENT_KNOWN";
export const QUERY_UNAVAILABLE = "UNAVAILABLE_REDACTED_BY_TRANSPORT";
export const NO_RESPONSE = "NO_RESPONSE";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const sha256 = (bytes) => crypto.createHash("sha256").update(bytes).digest("hex");
// The diagnostic's own canonical JSON, so manifest digests recompute exactly.
const canonical = (value) => Array.isArray(value) ? "[" + value.map(canonical).join(",") + "]"
  : value && typeof value === "object" ? "{" + Object.keys(value).sort().map((key) => JSON.stringify(key) + ":" + canonical(value[key])).join(",") + "}"
    : JSON.stringify(value);
const fail = (code, detail) => {
  throw Object.assign(new Error("fresh capture analysis: " + code + (detail ? ": " + detail : "")), { code });
};

/**
 * What one retained fetch proves about its final URL. The requested URL is the plan's, never a
 * caller-supplied string, and the final URL is the last hop's (review D-1, F-4).
 */
export function finalUrlEvidence(fetchRecord) {
  const captures = Array.isArray(fetchRecord?.captures) ? fetchRecord.captures : [];
  const final = captures.at(-1);
  if (typeof final?.sourceUrl !== "string") return { finalUrlRedacted: null, hops: captures.length, redirected: null, query: NO_RESPONSE };
  const requested = typeof fetchRecord?.fetch?.sourceUrl === "string" ? new URL(fetchRecord.fetch.sourceUrl) : null;
  const redirected = captures.length > 1;
  const knownWithoutQuery = !redirected && requested !== null && requested.search === "" && requested.hash === ""
    && final.sourceUrl === requested.href;
  // `finalUrlRedacted`: scheme, host and path as recorded; the query is whatever `query` says it is.
  return { finalUrlRedacted: finalUrlOf(fetchRecord), hops: captures.length, redirected, query: knownWithoutQuery ? QUERY_ABSENT_KNOWN : QUERY_UNAVAILABLE };
}

/** The retained 2026-09-12 package's final URL evidence: same rules, requested URL = its first hop. */
export function retainedFinalUrlEvidence(retainedPackage) {
  const first = retainedPackage?.captures?.[0]?.sourceUrl;
  return finalUrlEvidence({ captures: retainedPackage?.captures, fetch: { sourceUrl: typeof first === "string" ? first : null } });
}

const fullUrlKnown = (evidence) => evidence.query === QUERY_ABSENT_KNOWN;

/**
 * One measured record across its two rounds, with URL claims limited to what the bytes prove.
 * `rounds` are the two retained fetch records (or null for a missing round).
 */
export function analyzeMeasuredRecord({ html, plan, spec, recordId, cardName, rounds, retainedPackage, registrationPin = null }) {
  if (!Array.isArray(rounds) || rounds.length !== 2) fail("ANALYSIS_ROUNDS_INVALID", recordId);
  for (const record of rounds) {
    if (record && (record.fetch?.phase !== "MEASUREMENT" || record.fetch.recordId !== recordId)) fail("ANALYSIS_RECORD_MISMATCH", recordId);
  }
  const [first, second] = rounds;
  const sourceUrl = first?.fetch?.sourceUrl ?? second?.fetch?.sourceUrl;
  if (first && second && first.fetch.sourceUrl !== second.fetch.sourceUrl) fail("ANALYSIS_RECORD_MISMATCH", recordId);
  const retainedBytes = retainedPackage ? finalBody(retainedPackage) : null;
  const urls = rounds.map((record) => (record ? finalUrlEvidence(record) : { finalUrlRedacted: null, hops: 0, redirected: null, query: NO_RESPONSE }));
  const retainedUrl = retainedPackage ? retainedFinalUrlEvidence(retainedPackage) : null;
  const base = analyzeDiagnosticRecord({ html, plan, spec, recordId, cardName, sourceUrl, retainedBytes,
    rounds: rounds.map((record) => (record ? finalBody(record) : null)), registrationPin,
    roundFinalUrls: urls.map((url) => url.finalUrlRedacted), retainedFinalUrl: retainedUrl?.finalUrlRedacted ?? null });
  const {
    finalUrls: _finalUrls, finalUrlComparison: _finalUrlComparison, finalUrlEqualBetweenRounds, finalUrlEqualToRetained, consequences, ...rest
  } = base;
  const bothFullyKnown = urls.every(fullUrlKnown);
  const scopedComparison = consequences.scopedComparison === "UNCHANGED" && !bothFullyKnown
    ? "UNCHANGED_EXCEPT_FINAL_URL_QUERY_UNAVAILABLE" : consequences.scopedComparison;
  const rawRounds = rest.rounds.map((round) => round.rawSha256 ?? null);
  return {
    ...rest,
    round1RawEqualToRetained: rawRounds[0] !== null && retainedBytes ? rawRounds[0] === sha256(retainedBytes) : null,
    finalUrl: {
      rounds: urls,
      retained: retainedUrl,
      pathEqualBetweenRounds: finalUrlEqualBetweenRounds,
      pathEqualToRetained: finalUrlEqualToRetained,
      // Full-URL equality is asserted only where both full URLs are known; otherwise it is unknown.
      fullEqualBetweenRounds: bothFullyKnown ? finalUrlEqualBetweenRounds : null,
    },
    consequences: { ...consequences, scopedComparison },
  };
}

/** One discovery candidate, with its final URL reported as far as the bytes prove it. */
export function analyzeDiscoveryRecord({ html, plan, recordId, cardName, fetchRecord }) {
  const { finalUrl: _finalUrl, statusChain, ...report } = analyzeDiscoveryCandidate({ html, plan, recordId, cardName, fetchRecord });
  return { ...report, finalUrl: finalUrlEvidence(fetchRecord),
    statusChain: statusChain.map(({ status, url }) => ({ status, urlPath: url })) };
}

/**
 * The run's retained files, checked before any analysis: `result.json` is the expected bytes (when a
 * hash is given), names this manifest and the approved plan, and its index matches every retained
 * file; the manifest's own digests recompute; and each fetch record is exactly the plan's fetch.
 */
export function verifiedRunFiles(outputDirectory, { expectedPlanHash = null, expectedResultSha256 = null } = {}) {
  const read = (name) => fs.readFileSync(path.join(outputDirectory, name));
  const resultBytes = read("result.json");
  if (expectedResultSha256 !== null && sha256(resultBytes) !== expectedResultSha256) fail("ANALYSIS_RUN_MISMATCH", "result.json");
  const result = JSON.parse(resultBytes);
  const manifest = JSON.parse(read("manifest.json"));
  if (result.manifestHash !== manifest.manifestHash || result.planHash !== manifest.planHash) fail("ANALYSIS_RUN_MISMATCH");
  if (expectedPlanHash !== null && manifest.planHash !== expectedPlanHash) fail("ANALYSIS_RUN_MISMATCH", "plan");
  const { manifestHash, ...body } = manifest;
  if (sha256(canonical(body)) !== manifestHash || sha256(canonical(body.plan)) !== manifest.planHash) fail("ANALYSIS_RUN_MISMATCH", "manifest digest");
  const index = result.retainedFiles ?? {};
  const present = fs.readdirSync(outputDirectory).filter((name) => name.endsWith(".json") && name !== "result.json").sort();
  if (JSON.stringify(present) !== JSON.stringify(Object.keys(index).sort())) fail("ANALYSIS_RETAINED_FILES_DRIFT", "file set");
  for (const [name, hash] of Object.entries(index)) {
    if (sha256(read(name)) !== hash) fail("ANALYSIS_RETAINED_FILES_DRIFT", name);
  }
  const records = new Map(manifest.plan.fetches.map((fetch) => [fetch.key,
    index[`${fetch.key}.json`] ? JSON.parse(read(`${fetch.key}.json`)) : null]));
  for (const fetch of manifest.plan.fetches) {
    const record = records.get(fetch.key);
    if (record && canonical(record.fetch) !== canonical(fetch)) fail("ANALYSIS_RECORD_MISMATCH", fetch.key);
  }
  return { result, manifest, records };
}

/** The whole run: discovery candidates and measured records, from verified files only. */
export function analyzeDiagnosticRun({ outputDirectory, html, plan, spec, manifest: pilotManifest, retainedPackages, registration,
  expectedPlanHash = null, expectedResultSha256 = null }) {
  const { result, manifest, records } = verifiedRunFiles(outputDirectory, { expectedPlanHash, expectedResultSha256 });
  const cardName = (recordId) => pilotManifest.selectedRecords.find((row) => row.recordId === recordId)?.cardName
    ?? fail("DIAGNOSTIC_RECORD_OUTSIDE_PLAN", recordId);
  const fetches = manifest.plan.fetches;
  const discovery = fetches.filter((fetch) => fetch.phase === "DISCOVERY").map((fetch) => {
    const record = records.get(fetch.key);
    return record ? analyzeDiscoveryRecord({ html, plan, recordId: fetch.recordId, cardName: cardName(fetch.recordId), fetchRecord: record })
      : { recordId: fetch.recordId, candidateUrl: fetch.sourceUrl, available: false, verdict: "NOT_RETAINED", verified: false };
  });
  const measured = [...new Set(fetches.filter((fetch) => fetch.phase === "MEASUREMENT").map((fetch) => fetch.recordId))];
  const measurement = measured.map((recordId) => {
    const rounds = [1, 2].map((round) => records.get(fetches.find((fetch) => fetch.phase === "MEASUREMENT"
      && fetch.round === round && fetch.recordId === recordId).key));
    const failures = rounds.map((record) => (record ? { starts: record.starts, error: record.error,
      fetchStatus: record.observations?.[0]?.fetchStatus ?? null, captured: (record.captures ?? []).length > 0 } : null));
    const registered = registration.records.find((row) => row.recordId === recordId);
    return { ...analyzeMeasuredRecord({ html, plan, spec, recordId, cardName: cardName(recordId), rounds,
      retainedPackage: retainedPackages[recordId] ?? null, registrationPin: registered?.historicalExample?.rawSha256 ?? null }), fetches: failures };
  });
  return { planHash: manifest.planHash, manifestHash: manifest.manifestHash, startsUsed: result.startsUsed, stop: result.stop,
    blockedHosts: result.blockedHosts, complete: result.complete, provenance: "UNSIGNED_DIAGNOSTIC_ENGINEERING_EVIDENCE",
    urlEvidence: "Per hop: scheme, host and path, status, content headers and body. Query and fragment removed at capture and no Location header kept: a redirected final URL's query is UNAVAILABLE, never inferred.",
    discovery, measurement };
}

// The 2026-09-12 retained packages the pilot's specs were authored against (verbatim fixtures).
export const RETAINED_FIXTURES = Object.freeze({
  "rewards-card:american-airlines-aadvantage-mileup-card": "aadvantage-mileup-capture-1.json",
  "rewards-card:costco-anywhere-visa-business-card-by-citi": "costco-anywhere-visa-business-capture-6.json",
  "rewards-card:costco-anywhere-visa-card-by-citi": "costco-anywhere-visa-capture-7.json",
  "rewards-card:l-l-bean-mastercard": "llbean-capture-9.json",
  "rewards-card:onepay-cashrewards-world-mastercard": "onepay-cashrewards-capture-10.json",
  "rewards-card:paypal-cashback-mastercard": "paypal-cashback-capture-11.json",
  "rewards-card:synchrony-premier-world-mastercard": "synchrony-mastercards-capture-13.json",
  "rewards-card:t-mobile-visa": "t-mobile-visa-capture-14.json",
});

async function main(args) {
  const outputDirectory = args.find((arg) => arg.startsWith("--output="))?.slice("--output=".length);
  const reportPath = args.find((arg) => arg.startsWith("--report="))?.slice("--report=".length);
  const expectedPlanHash = args.find((arg) => arg.startsWith("--plan-hash="))?.slice("--plan-hash=".length) ?? null;
  const expectedResultSha256 = args.find((arg) => arg.startsWith("--result-sha256="))?.slice("--result-sha256=".length) ?? null;
  if (!outputDirectory || !path.isAbsolute(outputDirectory) || !reportPath || !/^[a-f0-9]{64}$/u.test(expectedPlanHash ?? "")) {
    fail("ANALYSIS_USAGE", "--output=<absolute run dir> --report=<path> --plan-hash=<approved plan> [--result-sha256=<hash>]");
  }
  const readJson = (relative) => JSON.parse(fs.readFileSync(path.join(ROOT, relative), "utf8"));
  const { validatePilotProofSpec } = await import("./freshness-pilot-proof-spec.mjs");
  const { buildCatalogRecordWatchPlan } = await import("./catalog-record-watch-plan.mjs");
  const { pilotCohortFromManifest, projectPilotRecordWatchPlan } = await import("./freshness-pilot-plan-projection.mjs");
  const { applyRecordProofRenderedPatch } = await import("./runtime-patches/record-proof-rendered.mjs");
  const { applySourceVisibleHtmlLayer } = await import("./runtime-patches/source-visible-html-layer.mjs");
  const runtime = fs.mkdtempSync(path.join(os.tmpdir(), "fresh-capture-analysis-"));
  try {
    for (const [name, encoded] of JSON.parse(zlib.gunzipSync(fs.readFileSync(path.join(ROOT, "scripts/runtime-patches/base-runtime.json.gz"))))) {
      fs.mkdirSync(path.dirname(path.join(runtime, name)), { recursive: true });
      fs.writeFileSync(path.join(runtime, name), Buffer.from(encoded, "base64"));
    }
    applyRecordProofRenderedPatch(runtime);
    await applySourceVisibleHtmlLayer(runtime);
    const html = await import(pathToFileURL(path.join(runtime, "lib/catalog-record-html-proof.mjs")).href);
    const { hashJson } = await import(pathToFileURL(path.join(runtime, "lib/control-plane.mjs")).href);
    const pilotManifest = readJson("catalog/option-b-pilot-manifest.json");
    const generatedAt = "2026-09-12T02:08:15.601Z";
    const plan = projectPilotRecordWatchPlan({ appPlan: await buildCatalogRecordWatchPlan({ generatedAt }),
      cohort: pilotCohortFromManifest(pilotManifest), hashJson, generatedAt }).plan;
    const retainedPackages = Object.fromEntries(Object.entries(RETAINED_FIXTURES).map(([recordId, name]) =>
      [recordId, readJson(path.join("scripts/test-fixtures/retained-evidence", name))]));
    const report = analyzeDiagnosticRun({ outputDirectory, html, plan, spec: validatePilotProofSpec(readJson("catalog/pilot-record-proof-spec.json")),
      manifest: pilotManifest, retainedPackages, registration: readJson("catalog/pilot-real-page-registration.json"), expectedPlanHash, expectedResultSha256 });
    fs.writeFileSync(reportPath, JSON.stringify(report, null, 2) + "\n");
    console.log(reportPath + " " + sha256(fs.readFileSync(reportPath)));
  } finally {
    fs.rmSync(runtime, { recursive: true, force: true });
  }
}

if (process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url) {
  main(process.argv.slice(2)).catch((error) => { console.error(error.message); process.exitCode = 1; });
}
