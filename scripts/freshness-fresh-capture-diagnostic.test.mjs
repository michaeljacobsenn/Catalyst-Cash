// The fresh-capture diagnostic, exercised offline: no network, no real ledger, no approval.
//
// Budget, pacing and stop rules run against a disposable ledger and an injected transport that
// appends the starts a real fetch would. The analysis runs on the authentic retained 2026-09-12 pages
// (verbatim test fixtures) with labelled mutations standing in for a second response.
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import zlib from "node:zlib";
import { pathToFileURL } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  DIAGNOSTIC_LIMITS, allowedStartsForFetch, analyzeDiagnosticRecord, diagnosticFetchPlan, diagnosticPlanHash, finalBody,
  prepareFreshCaptureDiagnostic, runFreshCaptureDiagnostic,
} from "./freshness-fresh-capture-diagnostic.mjs";
import { DIAGNOSTIC_AUTHORIZATIONS } from "./freshness-fresh-capture-diagnostic-authorizations.mjs";
import { buildCatalogRecordWatchPlan } from "./catalog-record-watch-plan.mjs";
import { pilotCohortFromManifest, projectPilotRecordWatchPlan } from "./freshness-pilot-plan-projection.mjs";
import { validatePilotProofSpec } from "./freshness-pilot-proof-spec.mjs";
import { applyRecordProofRenderedPatch } from "./runtime-patches/record-proof-rendered.mjs";

const sha256 = (bytes) => crypto.createHash("sha256").update(bytes).digest("hex");
const MANIFEST = JSON.parse(fs.readFileSync("catalog/option-b-pilot-manifest.json", "utf8"));
const CATALOG = JSON.parse(fs.readFileSync("public/data/catalog.json", "utf8"));
const SPEC = validatePilotProofSpec(JSON.parse(fs.readFileSync("catalog/pilot-record-proof-spec.json", "utf8")));
const COSTCO_HOPS = new Set(["https://www.citi.com/credit-cards/citi-costco-anywhere-visa-credit-card",
  "https://www.citi.com/credit-cards/citi-costco-anywhere-visa-business-credit-card"]);
const T0 = Date.parse("2026-09-25T14:00:00.000Z");

let tmp;
beforeAll(() => { tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "fresh-capture-diagnostic-"))); });
afterAll(() => { if (tmp) fs.rmSync(tmp, { recursive: true, force: true }); });

describe("the plan and the start budget", () => {
  it("fetches the ten approved URLs twice, in the same host-interleaved order, on the reviewed hosts only", () => {
    const plan = diagnosticFetchPlan({ manifest: MANIFEST, catalog: CATALOG });
    expect(plan).toHaveLength(DIAGNOSTIC_LIMITS.nominalFetches);
    const round = (number) => plan.filter((fetch) => fetch.round === number);
    expect(new Set(round(1).map((fetch) => fetch.sourceUrl))).toEqual(new Set(MANIFEST.selectedRecords.map((row) => row.sourceUrl)));
    expect(round(2).map((fetch) => fetch.sourceUrl)).toEqual(round(1).map((fetch) => fetch.sourceUrl));
    for (const fetch of plan) {
      expect(fetch.allowedHosts).toEqual([...MANIFEST.selectedRecords.find((row) => row.sourceUrl === fetch.sourceUrl).allowedHosts].sort());
    }
    const hosts = round(1).map((fetch) => new URL(fetch.sourceUrl).hostname);
    expect(hosts.some((host, index) => index > 0 && host === hosts[index - 1])).toBe(false);
  });

  it("refuses a cohort whose host policy disagrees with the catalog's reviewed targets", () => {
    const drifted = structuredClone(MANIFEST);
    drifted.selectedRecords[0].allowedHosts = [...drifted.selectedRecords[0].allowedHosts, "cdn.example.test"];
    expect(() => diagnosticFetchPlan({ manifest: drifted, catalog: CATALOG })).toThrow("DIAGNOSTIC_HOST_POLICY_MISMATCH");
  });

  it("never allows a fetch more than three starts, nor so many that a later fetch loses its first", () => {
    expect(allowedStartsForFetch({ used: 0, pendingAfter: 19 })).toBe(3);
    expect(allowedStartsForFetch({ used: 10, pendingAfter: 19 })).toBe(1);
    expect(allowedStartsForFetch({ used: 11, pendingAfter: 19 })).toBe(0);
    expect(allowedStartsForFetch({ used: 28, pendingAfter: 0 })).toBe(2);
    expect(allowedStartsForFetch({ used: 30, pendingAfter: 0 })).toBe(0);
    expect(() => allowedStartsForFetch({ used: -1, pendingAfter: 0 })).toThrow("DIAGNOSTIC_ALLOCATION_INVALID");
  });
});

/** A disposable ledger at a fixed baseline, a fake clock, and a transport that appends real START rows. */
function harness(label, { starts = 100 } = {}) {
  const directory = path.join(tmp, label);
  fs.mkdirSync(directory);
  const ledgerPath = path.join(directory, "ledger.jsonl");
  const row = (at) => JSON.stringify({ type: "START", at: new Date(at).toISOString(), campaign: "baseline", host: "example.test", transport: "https.request" });
  fs.writeFileSync(ledgerPath, Array.from({ length: starts }, (_, index) => row(T0 - 86_400_000 + index)).join("\n") + "\n", { mode: 0o600 });
  let now = T0;
  const clock = () => new Date(now);
  const sleep = async (ms) => { now += ms; };
  const requests = [];
  const append = (count, url) => {
    for (let index = 0; index < count; index += 1) {
      fs.appendFileSync(ledgerPath, JSON.stringify({ type: "START", at: new Date(now).toISOString(), campaign: "pilot-fresh-capture-diagnostic",
        host: new URL(url).hostname, transport: "https.request" }) + "\n");
      requests.push({ at: now, url });
      now += 250;
    }
  };
  const baseline = { ledgerPath, ledgerStarts: starts, ledgerSha256: sha256(fs.readFileSync(ledgerPath)), grantId: "test-grant", grantCeiling: 300 };
  const output = path.join(directory, "diagnostic");
  const prepared = prepareFreshCaptureDiagnostic({ outputDirectory: output, now: clock(), ledgerPath, baseline });
  const authorization = { planHash: prepared.planHash, approvalReference: "TEST-ONLY offline qualification",
    approvedAt: new Date(T0 - 60_000).toISOString(), notAfter: new Date(T0 + 6 * 3_600_000).toISOString() };
  const run = (behaviour, extra = {}) => runFreshCaptureDiagnostic({ outputDirectory: output, authorizations: [authorization],
    ledgerPath, clock, sleep, installAccounting: () => ({ restore() {} }), catalog: CATALOG,
    acquire: async (group, { maximumStarts }) => behaviour({ url: group[0].sourceUrl, maximumStarts, append }), ...extra });
  return { directory, ledgerPath, output, prepared, authorization, run, requests, clock, sleep, append, baseline };
}

const page = (url, status = 200) => ({ sourceUrl: url, status, complete: true, bodyBase64: Buffer.from("<html>" + url + "</html>").toString("base64") });

describe("an approved run, offline", () => {
  it("prepares without fetching and refuses to run without a recorded approval of that exact manifest", async () => {
    expect(DIAGNOSTIC_AUTHORIZATIONS).toEqual([]);
    const h = harness("unauthorized");
    expect(h.prepared.plan.fetches).toHaveLength(20);
    expect(h.prepared.planHash).toBe(diagnosticPlanHash({ ledgerPath: h.ledgerPath, baseline: h.baseline }));
    expect(h.prepared.accountingAfterBound).toEqual({ maximumStartsAfter: 130, remainingUnderGrantAfterBound: 170 });
    // Never the real transport from a test: a regression past the authority check must fail here, not fetch.
    const offline = { ledgerPath: h.ledgerPath, catalog: CATALOG, installAccounting: () => { throw new Error("TEST_MUST_NOT_ACCOUNT"); },
      acquire: async () => { throw new Error("TEST_MUST_NOT_FETCH"); } };
    await expect(runFreshCaptureDiagnostic({ outputDirectory: h.output, clock: h.clock, ...offline }))
      .rejects.toThrow("DIAGNOSTIC_NOT_AUTHORIZED");
    await expect(runFreshCaptureDiagnostic({ outputDirectory: h.output, clock: h.clock, ...offline,
      authorizations: [{ ...h.authorization, planHash: "0".repeat(64) }] })).rejects.toThrow("DIAGNOSTIC_NOT_AUTHORIZED");
    await expect(runFreshCaptureDiagnostic({ outputDirectory: h.output, clock: () => new Date(T0 + 7 * 3_600_000), ...offline,
      authorizations: [h.authorization] })).rejects.toThrow("DIAGNOSTIC_NOT_AUTHORIZED");
    await expect(runFreshCaptureDiagnostic({ outputDirectory: h.output, clock: h.clock, ...offline,
      authorizations: [{ ...h.authorization, notAfter: new Date(T0 + 8 * 86_400_000).toISOString() }] })).rejects.toThrow("DIAGNOSTIC_NOT_AUTHORIZED");
    await expect(runFreshCaptureDiagnostic({ outputDirectory: h.output, clock: () => new Date(T0 + 86_400_000), ...offline,
      authorizations: [h.authorization] })).rejects.toThrow("DIAGNOSTIC_MANIFEST_EXPIRED");
    expect(h.requests).toHaveLength(0);
    expect(() => prepareFreshCaptureDiagnostic({ outputDirectory: h.output, now: h.clock(), ledgerPath: h.ledgerPath,
      baseline: h.baseline })).toThrow(/EEXIST/u);
  });

  it("refuses a ledger that moved since preparation: unexplained, foreign or rewritten starts", async () => {
    const unexplained = harness("drift");
    unexplained.append(1, "https://unrelated.example.test/");
    await expect(unexplained.run(async () => ({}))).rejects.toThrow("DIAGNOSTIC_LEDGER_BASELINE_DRIFT");
    expect(() => prepareFreshCaptureDiagnostic({ outputDirectory: path.join(unexplained.directory, "again"), now: unexplained.clock(),
      ledgerPath: unexplained.ledgerPath, baseline: unexplained.baseline })).toThrow("DIAGNOSTIC_LEDGER_BASELINE_DRIFT");
    const foreign = harness("foreign");
    fs.appendFileSync(foreign.ledgerPath, JSON.stringify({ type: "START", at: new Date(T0).toISOString(), campaign: "another-campaign",
      host: "example.test", transport: "https.request" }) + "\n");
    await expect(foreign.run(async () => ({}))).rejects.toThrow("DIAGNOSTIC_LEDGER_FOREIGN_START");
    const rewritten = harness("rewritten");
    const lines = fs.readFileSync(rewritten.ledgerPath, "utf8").split("\n");
    lines[0] = lines[0].replace("baseline", "rewritten");
    fs.writeFileSync(rewritten.ledgerPath, lines.join("\n"));
    await expect(rewritten.run(async () => ({}))).rejects.toThrow("DIAGNOSTIC_LEDGER_BASELINE_DRIFT");
    // Same count, different bytes: preparation checks the hash, not only the count.
    expect(() => prepareFreshCaptureDiagnostic({ outputDirectory: path.join(rewritten.directory, "again"), now: rewritten.clock(),
      ledgerPath: rewritten.ledgerPath, baseline: rewritten.baseline })).toThrow("DIAGNOSTIC_LEDGER_BASELINE_DRIFT");
  });

  it("completes with 24 starts when only the two Costco URLs redirect, five minutes apart per URL, paced per host", async () => {
    const h = harness("nominal");
    const result = await h.run(async ({ url, append }) => {
      const hops = COSTCO_HOPS.has(url) ? 2 : 1;
      append(hops, url);
      return { sourceUrl: url, captures: hops === 2 ? [page(url, 301), page(url.replace("citi-", ""))] : [page(url)], observations: [] };
    });
    expect([result.complete, result.stop, result.startsUsed, result.ledgerAfter]).toEqual([true, null, 24, 124]);
    const firstStart = (round, url) => Date.parse(result.outcomes.find((outcome) => outcome.round === round && outcome.sourceUrl === url).startedAt);
    for (const row of MANIFEST.selectedRecords) {
      expect(firstStart(2, row.sourceUrl) - firstStart(1, row.sourceUrl)).toBeGreaterThanOrEqual(DIAGNOSTIC_LIMITS.minimumRoundSeparationMs);
    }
    const byHost = new Map();
    for (const request of h.requests.filter((_, index, all) => index === 0 || all[index - 1].url !== all[index].url)) {
      const host = new URL(request.url).hostname;
      if (byHost.has(host)) expect(request.at - byHost.get(host)).toBeGreaterThanOrEqual(DIAGNOSTIC_LIMITS.sameHostSpacingMs);
      byHost.set(host, request.at);
    }
    const capture = JSON.parse(fs.readFileSync(path.join(h.output, "round-1-0.json"), "utf8"));
    expect(capture.manifestHash).toBe(h.prepared.manifestHash);
    expect(finalBody(capture)?.toString("utf8")).toMatch(/^<html>/u);
  });

  it("a redirect-heavy run stays inside 30 starts and ends as an honest partial", async () => {
    const h = harness("redirect-heavy");
    const allowances = [];
    const result = await h.run(async ({ url, maximumStarts, append }) => {
      allowances.push(maximumStarts);
      append(Math.min(3, maximumStarts), url);
      if (maximumStarts < 3) throw new Error("source capture local request allowance exhausted");
      return { sourceUrl: url, captures: [page(url, 301), page(url, 301), page(url)], observations: [] };
    });
    expect(result.startsUsed).toBe(30);
    expect(result.ledgerAfter - 100).toBe(30);
    expect(Math.max(...allowances)).toBeLessThanOrEqual(3);
    expect(result.complete).toBe(false);
    expect(result.outcomes.filter((outcome) => outcome.state === "FAILED").length).toBeGreaterThan(0);
    expect(result.outcomes.every((outcome) => ["RETAINED", "FAILED"].includes(outcome.state))).toBe(true);
  });

  it.each([[403, "onepay"], [429, "synchrony"], [401, "becu"]])("stops fetching a host that answers %s, also after a resume", async (status, marker) => {
    const blocked = harness("blocked-" + status);
    let calls = 0;
    const behaviour = async ({ url, append }) => {
      calls += 1;
      append(1, url);
      return { sourceUrl: url, captures: [page(url, url.includes(marker) ? status : 200)], observations: [] };
    };
    const result = await blocked.run(behaviour);
    const hit = result.outcomes.filter((outcome) => outcome.sourceUrl.includes(marker));
    expect(hit.map((outcome) => [outcome.state, outcome.reason ?? null])).toEqual([["RETAINED", null], ["NOT_ATTEMPTED", "HOST_BLOCKED"]]);
    expect(result.blockedHosts).toEqual([new URL(hit[0].sourceUrl).hostname]);
    expect(calls).toBe(19);
    const resumed = await blocked.run(behaviour);
    expect(calls).toBe(19);
    expect(resumed.outcomes.find((outcome) => outcome.sourceUrl.includes(marker) && outcome.round === 2).reason).toBe("HOST_BLOCKED");
  });

  it.each([
    ["a fetch that exceeded its allowance", "ACCOUNTING_BOUND_VIOLATED", async ({ url, maximumStarts, append }) => {
      append(maximumStarts + 1, url); return { sourceUrl: url, captures: [page(url)] };
    }],
    ["an accounting error", "ACQUISITION_ACCOUNTING_ERROR", async ({ url, append }) => {
      append(1, url); throw Object.assign(new Error("ACQUISITION_LEDGER_LOCKED"), { code: "ACQUISITION_LEDGER_LOCKED" });
    }],
  ])("stops everything after %s, durably: a later invocation fetches nothing", async (_label, code, behaviour) => {
    const h = harness("halt-" + code);
    const stopped = await h.run(behaviour);
    expect(stopped.stop).toBe(code);
    expect(stopped.outcomes.filter((outcome) => outcome.state === "NOT_ATTEMPTED")).toHaveLength(19);
    expect(fs.existsSync(path.join(h.output, "stopped.json"))).toBe(true);
    await expect(h.run(async () => { throw new Error("TEST_MUST_NOT_FETCH"); })).rejects.toThrow("DIAGNOSTIC_STOPPED_EARLIER");
    fs.rmSync(path.join(h.output, "stopped.json"));
    await expect(h.run(async () => { throw new Error("TEST_MUST_NOT_FETCH"); })).rejects.toThrow("DIAGNOSTIC_STOPPED_EARLIER");
  });

  it("never repeats an interrupted fetch on resume, and counts its starts from the ledger", async () => {
    const h = harness("resume");
    let calls = 0;
    // The process dies after the first fetch's attempt and starts, before its capture is written.
    await expect(h.run(async ({ url, append }) => { calls += 1; append(1, url); return { sourceUrl: url, captures: [page(url)] }; },
      { sleep: async () => { throw new Error("SIMULATED_CRASH"); } })).rejects.toThrow("SIMULATED_CRASH");
    expect(calls).toBe(1);
    fs.rmSync(path.join(h.output, "round-1-0.json"));
    const resumed = await h.run(async ({ url, append }) => { calls += 1; append(1, url); return { sourceUrl: url, captures: [page(url)] }; });
    expect(resumed.outcomes[0].state).toBe("INTERRUPTED_NOT_RETRIED");
    expect(calls).toBe(20);
    expect(resumed.startsUsed).toBe(20);
  });
});

describe("offline analysis on the authentic retained pages", () => {
  let html, plan;
  const retained = (name) => {
    const packageJson = JSON.parse(fs.readFileSync(path.join("scripts/test-fixtures/retained-evidence", name)));
    return Buffer.from(packageJson.captures.find((capture) => capture.status === 200).bodyBase64, "base64");
  };
  const renewNonces = (bytes, salt = "first") => {
    const text = bytes.toString("utf8");
    const nonces = [...new Set([...text.matchAll(/\bnonce="([^"]{8,})"/gu)].map((match) => match[1]))];
    return Buffer.from(nonces.reduce((current, nonce, index) => current.split(nonce).join(sha256("renewed-" + salt + "-" + index).slice(0, nonce.length)), text));
  };

  beforeAll(async () => {
    const runtime = path.join(tmp, "runtime");
    for (const [name, encoded] of JSON.parse(zlib.gunzipSync(fs.readFileSync("scripts/runtime-patches/base-runtime.json.gz")))) {
      fs.mkdirSync(path.dirname(path.join(runtime, name)), { recursive: true });
      fs.writeFileSync(path.join(runtime, name), Buffer.from(encoded, "base64"));
    }
    applyRecordProofRenderedPatch(runtime);
    html = await import(pathToFileURL(path.join(runtime, "lib/catalog-record-html-proof.mjs")).href);
    const { hashJson } = await import(pathToFileURL(path.join(runtime, "lib/control-plane.mjs")).href);
    const generatedAt = "2026-09-12T02:08:15.601Z";
    plan = projectPilotRecordWatchPlan({ appPlan: await buildCatalogRecordWatchPlan({ generatedAt }),
      cohort: pilotCohortFromManifest(MANIFEST), hashJson, generatedAt }).plan;
  }, 180_000);

  it("PayPal: renewed nonces change the raw bytes, not the extract; the SCOPED comparison is unchanged and registration needs review", () => {
    const bytes = retained("paypal-cashback-capture-11.json");
    const renewed = renewNonces(bytes);
    const report = analyzeDiagnosticRecord({ html, plan, spec: SPEC, recordId: "rewards-card:paypal-cashback-mastercard",
      cardName: "PayPal Cashback Mastercard",
      sourceUrl: "https://www.paypal.com/us/digital-wallet/manage-money/paypal-cashback-mastercard", retainedBytes: bytes,
      rounds: [renewed, renewNonces(renewed, "second")], registrationPin: sha256(bytes) });
    expect(report.rounds[0].nonceAttributes).toBe(45);
    expect([report.rawEqualBetweenRounds, report.extractEqualBetweenRounds, report.extractEqualToRetained]).toEqual([false, true, true]);
    expect(report.semanticChangesBetweenRounds).toEqual([]);
    expect(report.semanticChangesSinceRetained).toEqual([]);
    expect(report.specCoverage).toEqual({ state: "COMPLETE" });
    expect(report.consequences).toEqual({ scopedComparison: "UNCHANGED", registration: "REVIEW_REQUIRED_CHANGED_BYTES" });
    expect(report.v5EqualBetweenRounds).toBe(true);
    expect(report.rounds[0].v5.semanticStatus).toBe("VERIFIED");
    const same = analyzeDiagnosticRecord({ html, plan, spec: SPEC, recordId: "rewards-card:paypal-cashback-mastercard",
      cardName: "PayPal Cashback Mastercard", sourceUrl: report.sourceUrl, retainedBytes: bytes, rounds: [bytes, bytes], registrationPin: sha256(bytes) });
    expect(same.consequences).toEqual({ scopedComparison: "UNCHANGED", registration: "PINNED_BYTES_MATCH" });
  });

  it("Costco: a changed visible rate between rounds is a semantic change and SCOPED debt (labelled mutation)", () => {
    const bytes = retained("costco-anywhere-visa-capture-7.json");
    const changed = Buffer.from(bytes.toString("utf8").replaceAll("<strong>4% cash back </strong>on other eligible gas", "<strong>3% cash back </strong>on other eligible gas"));
    expect(changed.equals(bytes)).toBe(false);
    const report = analyzeDiagnosticRecord({ html, plan, spec: SPEC, recordId: "rewards-card:costco-anywhere-visa-card-by-citi",
      cardName: "Costco Anywhere Visa Card by Citi", sourceUrl: "https://www.citi.com/credit-cards/citi-costco-anywhere-visa-credit-card", retainedBytes: bytes, rounds: [renewNonces(bytes), changed] });
    expect(report.semanticChangesBetweenRounds).toEqual(["/gas"]);
    expect(report.rounds[1].facts["/gas"]).toMatchObject({ outcome: "PILOT_PROOF_FACT_CONTRADICTORY" });
    expect(report.consequences).toEqual({ scopedComparison: "SCOPED_FULL_EVIDENCE_CHANGED", registration: "NO_REVIEWED_REGISTRATION" });
  });

  it("PayPal: hiding the page's blocks leaves the extract but not the V5 view, so the SCOPED comparison refuses (labelled mutation)", () => {
    const bytes = retained("paypal-cashback-capture-11.json");
    const hidden = Buffer.from(bytes.toString("utf8").replaceAll("<div", "<div hidden"));
    expect(hidden.equals(bytes)).toBe(false);
    const report = analyzeDiagnosticRecord({ html, plan, spec: SPEC, recordId: "rewards-card:paypal-cashback-mastercard",
      cardName: "PayPal Cashback Mastercard", sourceUrl: "https://www.paypal.com/us/digital-wallet/manage-money/paypal-cashback-mastercard",
      retainedBytes: bytes, rounds: [bytes, hidden] });
    expect(report.extractEqualBetweenRounds).toBe(true);
    expect(report.v5EqualBetweenRounds).toBe(false);
    expect(report.consequences.scopedComparison).toBe("SCOPED_FULL_EVIDENCE_CHANGED");
  });

  it("OnePay: an unresolved identity is reported, and facts are labelled as read from the unscoped page", () => {
    const bytes = retained("onepay-cashrewards-capture-10.json");
    const report = analyzeDiagnosticRecord({ html, plan, spec: SPEC, recordId: "rewards-card:onepay-cashrewards-world-mastercard",
      cardName: "OnePay CashRewards World Mastercard", sourceUrl: "https://www.onepay.com/credit-card", retainedBytes: bytes, rounds: [bytes, null] });
    expect(report.rounds[0].scopeErrors).toEqual(["SOURCE_LOCATOR_SCOPE_ANCHOR_UNRESOLVED"]);
    expect(report.rounds[0].factsScope).toBe("WHOLE_PAGE_UNSCOPED");
    expect(report.rounds[1]).toEqual({ available: false });
    expect(report.specCoverage).toEqual({ state: "PARTIAL", unspecified: ["/cardKey"] });
    expect(report.consequences.scopedComparison).toBe("UNDETERMINED");
  });
});
