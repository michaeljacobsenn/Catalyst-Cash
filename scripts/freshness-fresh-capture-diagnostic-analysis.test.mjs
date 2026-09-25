// The post-run analysis of the fresh-capture diagnostic, exercised offline on the authentic retained
// 2026-09-12 pages. URL claims are limited to what the transport recorded (review s2c F-1/F-4), and
// the run's files are checked against result.json before anything is read.
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import zlib from "node:zlib";
import { pathToFileURL } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  NO_RESPONSE, QUERY_ABSENT_KNOWN, QUERY_UNAVAILABLE, RETAINED_FIXTURES, analyzeMeasuredRecord, finalUrlEvidence, verifiedRunFiles,
} from "./freshness-fresh-capture-diagnostic-analysis.mjs";
import { buildCatalogRecordWatchPlan } from "./catalog-record-watch-plan.mjs";
import { pilotCohortFromManifest, projectPilotRecordWatchPlan } from "./freshness-pilot-plan-projection.mjs";
import { validatePilotProofSpec } from "./freshness-pilot-proof-spec.mjs";
import { applyRecordProofRenderedPatch } from "./runtime-patches/record-proof-rendered.mjs";
import { applySourceVisibleHtmlLayer } from "./runtime-patches/source-visible-html-layer.mjs";

const sha256 = (bytes) => crypto.createHash("sha256").update(bytes).digest("hex");
const MANIFEST = JSON.parse(fs.readFileSync("catalog/option-b-pilot-manifest.json", "utf8"));
const SPEC = validatePilotProofSpec(JSON.parse(fs.readFileSync("catalog/pilot-record-proof-spec.json", "utf8")));
const retained = (recordId) => JSON.parse(fs.readFileSync(path.join("scripts/test-fixtures/retained-evidence", RETAINED_FIXTURES[recordId]), "utf8"));
const COSTCO = "rewards-card:costco-anywhere-visa-card-by-citi";
const COSTCO_URL = "https://www.citi.com/credit-cards/citi-costco-anywhere-visa-credit-card";
const COSTCO_FINAL = "https://www.citi.com/credit-cards/costco-anywhere-visa-card";
const PAYPAL = "rewards-card:paypal-cashback-mastercard";
const PAYPAL_URL = "https://www.paypal.com/us/digital-wallet/manage-money/paypal-cashback-mastercard";
// A measured fetch record as the runner writes it, carrying a retained package's hops.
const record = (recordId, sourceUrl, round, pkg) => ({ fetch: { phase: "MEASUREMENT", round, key: `round-${round}-0`, recordId, sourceUrl },
  captures: pkg.captures, starts: pkg.captures.length });

let tmp;
beforeAll(() => { tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "fresh-capture-analysis-"))); });
afterAll(() => { if (tmp) fs.rmSync(tmp, { recursive: true, force: true }); });

describe("final URL evidence", () => {
  it("knows an unredirected final URL in full and its query absent, and never a redirect target's query", () => {
    const paypal = finalUrlEvidence(record(PAYPAL, PAYPAL_URL, 1, retained(PAYPAL)));
    expect(paypal).toEqual({ finalUrlRedacted: PAYPAL_URL, hops: 1, redirected: false, query: QUERY_ABSENT_KNOWN });
    const costcoPackage = retained(COSTCO);
    expect(costcoPackage.captures.map((capture) => capture.status)).toEqual([301, 200]);
    // The final URL is the last hop's (the in-host 301 target), and its query was never recorded.
    expect(finalUrlEvidence(record(COSTCO, COSTCO_URL, 1, costcoPackage)))
      .toEqual({ finalUrlRedacted: COSTCO_FINAL, hops: 2, redirected: true, query: QUERY_UNAVAILABLE });
    // A redirect back to the same path (say, to add a query) records the same redacted URL twice: still unknown.
    const [hop] = retained(PAYPAL).captures;
    expect(finalUrlEvidence({ fetch: { sourceUrl: PAYPAL_URL }, captures: [{ ...hop, status: 302 }, hop] }).query).toBe(QUERY_UNAVAILABLE);
    // A requested URL that itself carried a query is not "known absent", even unredirected.
    expect(finalUrlEvidence({ ...record(PAYPAL, PAYPAL_URL, 1, retained(PAYPAL)), fetch: { sourceUrl: PAYPAL_URL + "?a=1" } }).query).toBe(QUERY_UNAVAILABLE);
    expect(finalUrlEvidence({ fetch: { sourceUrl: PAYPAL_URL }, captures: [] })).toEqual({ finalUrlRedacted: null, hops: 0, redirected: null, query: NO_RESPONSE });
  });
});

describe("measured records on the authentic retained pages", () => {
  let html, plan;
  beforeAll(async () => {
    const runtime = path.join(tmp, "runtime");
    for (const [name, encoded] of JSON.parse(zlib.gunzipSync(fs.readFileSync("scripts/runtime-patches/base-runtime.json.gz")))) {
      fs.mkdirSync(path.dirname(path.join(runtime, name)), { recursive: true });
      fs.writeFileSync(path.join(runtime, name), Buffer.from(encoded, "base64"));
    }
    applyRecordProofRenderedPatch(runtime);
    await applySourceVisibleHtmlLayer(runtime);
    html = await import(pathToFileURL(path.join(runtime, "lib/catalog-record-html-proof.mjs")).href);
    const { hashJson } = await import(pathToFileURL(path.join(runtime, "lib/control-plane.mjs")).href);
    const generatedAt = "2026-09-12T02:08:15.601Z";
    plan = projectPilotRecordWatchPlan({ appPlan: await buildCatalogRecordWatchPlan({ generatedAt }),
      cohort: pilotCohortFromManifest(MANIFEST), hashJson, generatedAt }).plan;
  }, 180_000);

  it("Costco: equal bytes and equal redirect-target paths are UNCHANGED only up to the unrecorded query", () => {
    const pkg = retained(COSTCO);
    const report = analyzeMeasuredRecord({ html, plan, spec: SPEC, recordId: COSTCO, cardName: "Costco Anywhere Visa Card by Citi",
      rounds: [record(COSTCO, COSTCO_URL, 1, pkg), record(COSTCO, COSTCO_URL, 2, pkg)], retainedPackage: pkg });
    expect([report.rawEqualBetweenRounds, report.round1RawEqualToRetained, report.extractEqualBetweenRounds]).toEqual([true, true, true]);
    expect(report.finalUrl.pathEqualBetweenRounds).toBe(true);
    expect(report.finalUrl.fullEqualBetweenRounds).toBeNull();
    expect(report.finalUrl.rounds.map((url) => url.query)).toEqual([QUERY_UNAVAILABLE, QUERY_UNAVAILABLE]);
    expect(report.consequences.scopedComparison).toBe("UNCHANGED_EXCEPT_FINAL_URL_QUERY_UNAVAILABLE");
    // No field of the report claims full-URL equality from path-only evidence.
    expect(Object.keys(report)).not.toContain("finalUrlEqualBetweenRounds");
    expect(Object.keys(report)).not.toContain("finalUrls");
  });

  it("PayPal: an unredirected page is compared in full; a missing round is UNDETERMINED; a foreign record refuses", () => {
    const pkg = retained(PAYPAL);
    const report = analyzeMeasuredRecord({ html, plan, spec: SPEC, recordId: PAYPAL, cardName: "PayPal Cashback Mastercard",
      rounds: [record(PAYPAL, PAYPAL_URL, 1, pkg), record(PAYPAL, PAYPAL_URL, 2, pkg)], retainedPackage: pkg, registrationPin: sha256(Buffer.from(pkg.captures[0].bodyBase64, "base64")) });
    expect([report.finalUrl.fullEqualBetweenRounds, report.consequences.scopedComparison, report.consequences.registration])
      .toEqual([true, "UNCHANGED", "PINNED_BYTES_MATCH"]);
    const missing = analyzeMeasuredRecord({ html, plan, spec: SPEC, recordId: PAYPAL, cardName: "PayPal Cashback Mastercard",
      rounds: [record(PAYPAL, PAYPAL_URL, 1, pkg), null], retainedPackage: pkg });
    expect([missing.consequences.scopedComparison, missing.finalUrl.rounds[1].query]).toEqual(["UNDETERMINED", NO_RESPONSE]);
    expect(() => analyzeMeasuredRecord({ html, plan, spec: SPEC, recordId: PAYPAL, cardName: "PayPal Cashback Mastercard",
      rounds: [record(COSTCO, COSTCO_URL, 1, retained(COSTCO)), null], retainedPackage: pkg })).toThrow("ANALYSIS_RECORD_MISMATCH");
  });
});

describe("the run's files", () => {
  const canonical = (value) => Array.isArray(value) ? "[" + value.map(canonical).join(",") + "]"
    : value && typeof value === "object" ? "{" + Object.keys(value).sort().map((key) => JSON.stringify(key) + ":" + canonical(value[key])).join(",") + "}"
      : JSON.stringify(value);
  const FETCH = Object.freeze({ phase: "MEASUREMENT", round: 1, position: 0, key: "round-1-0", recordId: PAYPAL, sourceUrl: PAYPAL_URL });
  // A run directory shaped as the runner writes it: digests that recompute, and a result.json index.
  const writeRun = (name, { recordFetch = FETCH } = {}) => {
    const directory = path.join(tmp, name);
    fs.mkdirSync(directory);
    const plan = { fetches: [FETCH] };
    const body = { kind: "PILOT_FRESH_CAPTURE_DIAGNOSTIC", planHash: sha256(canonical(plan)), plan };
    const manifest = { ...body, manifestHash: sha256(canonical(body)) };
    fs.writeFileSync(path.join(directory, "manifest.json"), JSON.stringify(manifest));
    fs.writeFileSync(path.join(directory, "round-1-0.json"), JSON.stringify({ ...record(PAYPAL, PAYPAL_URL, 1, retained(PAYPAL)), fetch: recordFetch }));
    const retainedFiles = Object.fromEntries(["manifest.json", "round-1-0.json"].map((file) => [file, sha256(fs.readFileSync(path.join(directory, file)))]));
    fs.writeFileSync(path.join(directory, "result.json"), JSON.stringify({ planHash: manifest.planHash, manifestHash: manifest.manifestHash, retainedFiles }));
    return { directory, planHash: manifest.planHash, resultSha256: sha256(fs.readFileSync(path.join(directory, "result.json"))) };
  };

  it("reads only files whose bytes match result.json's index, and refuses a changed, added or foreign file", () => {
    const good = writeRun("good");
    expect(verifiedRunFiles(good.directory, { expectedPlanHash: good.planHash, expectedResultSha256: good.resultSha256 })
      .records.get("round-1-0").fetch.recordId).toBe(PAYPAL);
    const changed = writeRun("changed");
    fs.appendFileSync(path.join(changed.directory, "round-1-0.json"), " ");
    expect(() => verifiedRunFiles(changed.directory)).toThrow("ANALYSIS_RETAINED_FILES_DRIFT: round-1-0.json");
    const added = writeRun("added");
    fs.writeFileSync(path.join(added.directory, "extra.json"), "{}");
    expect(() => verifiedRunFiles(added.directory)).toThrow("ANALYSIS_RETAINED_FILES_DRIFT: file set");
    const mismatched = writeRun("mismatched");
    const result = JSON.parse(fs.readFileSync(path.join(mismatched.directory, "result.json"), "utf8"));
    fs.writeFileSync(path.join(mismatched.directory, "result.json"), JSON.stringify({ ...result, planHash: "q".repeat(64) }));
    expect(() => verifiedRunFiles(mismatched.directory)).toThrow("ANALYSIS_RUN_MISMATCH");
  });

  it("binds the approved plan, the expected result bytes, the manifest's own digests and each record to its planned fetch", () => {
    const run = writeRun("bound");
    expect(() => verifiedRunFiles(run.directory, { expectedPlanHash: "0".repeat(64) })).toThrow("ANALYSIS_RUN_MISMATCH: plan");
    expect(() => verifiedRunFiles(run.directory, { expectedResultSha256: "0".repeat(64) })).toThrow("ANALYSIS_RUN_MISMATCH: result.json");
    // A self-consistent run whose record claims a different URL than the plan's fetch is refused.
    const foreign = writeRun("foreign", { recordFetch: { ...FETCH, sourceUrl: COSTCO_URL } });
    expect(() => verifiedRunFiles(foreign.directory)).toThrow("ANALYSIS_RECORD_MISMATCH: round-1-0");
    // A manifest edited together with its index (plan digest no longer recomputes) is refused.
    const edited = writeRun("edited");
    const manifest = JSON.parse(fs.readFileSync(path.join(edited.directory, "manifest.json"), "utf8"));
    fs.writeFileSync(path.join(edited.directory, "manifest.json"), JSON.stringify({ ...manifest, kind: "OTHER" }));
    const retainedFiles = Object.fromEntries(["manifest.json", "round-1-0.json"].map((file) => [file, sha256(fs.readFileSync(path.join(edited.directory, file)))]));
    fs.writeFileSync(path.join(edited.directory, "result.json"), JSON.stringify({ planHash: manifest.planHash, manifestHash: manifest.manifestHash, retainedFiles }));
    expect(() => verifiedRunFiles(edited.directory)).toThrow("ANALYSIS_RUN_MISMATCH: manifest digest");
    // A plan edited under an unchanged plan hash, with the manifest hash and index recomputed to match, is refused.
    const replanned = writeRun("replanned");
    const original = JSON.parse(fs.readFileSync(path.join(replanned.directory, "manifest.json"), "utf8"));
    const { manifestHash: _old, ...originalBody } = original;
    const body = { ...originalBody, plan: { fetches: [{ ...FETCH, sourceUrl: COSTCO_URL }] } };
    fs.writeFileSync(path.join(replanned.directory, "manifest.json"), JSON.stringify({ ...body, manifestHash: sha256(canonical(body)) }));
    const reindexed = Object.fromEntries(["manifest.json", "round-1-0.json"].map((file) => [file, sha256(fs.readFileSync(path.join(replanned.directory, file)))]));
    fs.writeFileSync(path.join(replanned.directory, "result.json"), JSON.stringify({ planHash: body.planHash, manifestHash: sha256(canonical(body)), retainedFiles: reindexed }));
    expect(() => verifiedRunFiles(replanned.directory)).toThrow("ANALYSIS_RUN_MISMATCH: manifest digest");
  });
});
