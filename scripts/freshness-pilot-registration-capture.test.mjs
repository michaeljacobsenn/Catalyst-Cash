// P3b: the registration fetch path is accounted. Every request start of a registration capture —
// first attempt and redirect hop alike (the ingress makes one attempt per hop) — is admitted against
// the cumulative acquisition ledger, durably and attributed to its attempt, before the transport
// touches DNS or a socket; inside the entrypoint no transport starts without its own admission; the
// runtime ingress refuses a capture with no scheduler; and an attempt interrupted after admission
// is never repeated. The ordering evidence is observed at the transport (the simulated network reads
// the ledger when DNS and the request are called), never reported by the scheduler itself.
//
// Everything here is disposable: acquisition ledgers under a temporary directory, never the real
// ledger; the network simulated in process (and, for the kill and concurrency cases, in a child
// process with the same simulation). No issuer is fetched.
import crypto from "node:crypto";
import { execFile, spawn } from "node:child_process";
import dnsPromises from "node:dns/promises";
import { EventEmitter } from "node:events";
import fs from "node:fs";
import https from "node:https";
import os from "node:os";
import path from "node:path";
import { PassThrough } from "node:stream";
import { promisify } from "node:util";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildCatalogRecordWatchPlan } from "./catalog-record-watch-plan.mjs";
import { pilotCohortFromManifest, projectPilotRecordWatchPlan } from "./freshness-pilot-plan-projection.mjs";
import { validatePilotProofSpec } from "./freshness-pilot-proof-spec.mjs";
import http from "node:http";
import net from "node:net";
import tls from "node:tls";
import {
  acquisitionState, createAccountedRequestScheduler, installAcquisitionAccounting, reconcileAccountedCaptures,
} from "./acquisition-grant-ledger.mjs";
import {
  REGISTRATION_CAPTURE_AUTHORIZATIONS, captureReviewedRegistration, installAdmittedTransportGuard, reconcileRegistrationJournal,
  REGISTRATION_RECOVERY_WINDOW_MS, recoverInterruptedRegistrationAttempt, registrationAttemptKey, registrationAttemptStatus,
} from "./freshness-pilot-registration-capture.mjs";
import { createDisposableNativeRewards, registrationCaptureTemplate } from "./test-helpers/disposable-native-rewards.mjs";

const PAYPAL_ID = "rewards-card:paypal-cashback-mastercard";
const MANIFEST = JSON.parse(fs.readFileSync("catalog/option-b-pilot-manifest.json", "utf8"));
const SPEC = validatePilotProofSpec(JSON.parse(fs.readFileSync("catalog/pilot-record-proof-spec.json", "utf8")));
const POLICY_HASH = crypto.createHash("sha256").update(fs.readFileSync("catalog/pilot-real-page-registration.json")).digest("hex");
const r1 = (() => {
  const response = JSON.parse(fs.readFileSync("scripts/test-fixtures/retained-evidence/paypal-cashback-diagnostic-v2-round-1-5.json", "utf8")).captures[0];
  return { bytes: Buffer.from(response.bodyBase64, "base64"), observedAt: response.observedAt };
})();
const URL_ = "https://www.paypal.com/us/digital-wallet/manage-money/paypal-cashback-mastercard";
const grant = (approvalReference, maximumStarts = 6) => ({ approvalReference, sourceUrl: URL_, registrationPolicyHash: POLICY_HASH,
  maximumStarts, expiresAt: "2026-10-01T00:00:00.000Z" });
const clock = () => new Date(r1.observedAt);
const startLine = (index) => JSON.stringify({ type: "START", at: "2026-09-20T00:00:00.000Z", campaign: "seed", host: "seed.invalid", transport: "seed-" + index });

let tmp, f;
const ledgerAt = (name, starts) => {
  const file = path.join(tmp, name);
  fs.writeFileSync(file, Array.from({ length: starts }, (_, index) => startLine(index) + "\n").join(""), { mode: 0o600 });
  return file;
};
const ledgerLines = (file) => fs.readFileSync(file, "utf8").split("\n").filter(Boolean).map((line) => JSON.parse(line));

// The network, simulated: responses in order; DNS and every request read the ledger at the moment
// they are called, so admission-before-transport is measured at the transport, not assumed. Each
// request also records the attribution of the last START on the ledger when it began.
async function withNetwork(responses, ledgerPath, run) {
  const { lookup } = dnsPromises, { request } = https;
  const seen = [];
  dnsPromises.lookup = async () => { seen.push({ dns: true, startsOnLedger: ledgerLines(ledgerPath).length }); return [{ address: "93.184.216.34", family: 4 }]; };
  https.request = (options, callback) => {
    const next = responses[seen.filter((entry) => !entry.dns).length] ?? responses.at(-1);
    const lines = ledgerLines(ledgerPath);
    seen.push({ url: options.hostname + options.path, startsOnLedger: lines.length, lastStart: lines.at(-1)?.transport ?? null });
    const outgoing = new EventEmitter();
    outgoing.destroy = (error) => { if (error) outgoing.emit("error", error); };
    outgoing.end = () => queueMicrotask(() => {
      const response = new PassThrough();
      response.statusCode = next.status ?? 200;
      response.headers = { "content-type": "text/html; charset=utf-8", ...(next.location ? { location: next.location } : {}) };
      response.setTimeout = () => response;
      callback(response);
      response.end(next.bytes ?? Buffer.alloc(0));
    });
    return outgoing;
  };
  try {
    return { result: await run(), seen };
  } catch (error) {
    return { error, seen };
  } finally {
    dnsPromises.lookup = lookup;
    https.request = request;
  }
}

// Pacing is real in production (5 s per host); here every requested wait is recorded, not slept.
const waits = [];
const pacing = { wait: async (milliseconds) => { waits.push(milliseconds); }, clock: () => 0 };
const capture = async (acquisitionLedgerPath, authorizations, journal = fs.mkdtempSync(path.join(tmp, "journal-"))) => ({
  journal,
  run: async () => captureReviewedRegistration({ ingress: await f.native("lib/candidate-capture.mjs"), runtimeLedger: f.ledger,
    source: registrationCaptureTemplate(f.sources[0]), url: URL_, registrationPolicyHash: POLICY_HASH, acquisitionLedgerPath, journalDirectory: journal,
    authorizations, clock, pacing }),
});
const attemptIdFor = (approvalReference) => registrationAttemptKey({ sourceId: f.sources[0].sourceId, url: URL_,
  registrationPolicyHash: POLICY_HASH, approvalReference }).slice(0, 32);

beforeAll(async () => {
  tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "registration-capture-")));
  f = await createDisposableNativeRewards({ now: r1.observedAt, parent: tmp, selected: [PAYPAL_ID],
    registrationPages: { [PAYPAL_ID]: r1.bytes }, realPages: { [PAYPAL_ID]: r1.bytes }, proofSpecRecords: SPEC.records,
    planFactory: async ({ hashJson }) => projectPilotRecordWatchPlan({ appPlan: await buildCatalogRecordWatchPlan({ generatedAt: r1.observedAt }),
      cohort: pilotCohortFromManifest(MANIFEST), hashJson, generatedAt: r1.observedAt }).plan,
    testReplayVerifier: false });
}, 180_000);
afterAll(() => { f?.cleanup(); if (tmp) fs.rmSync(tmp, { recursive: true, force: true }); });

describe("no grant, no request", () => {
  it("the repository records exactly Michael's two approved grants (2026-10-02), and without a grant nothing is journalled, admitted or sent", async () => {
    expect(REGISTRATION_CAPTURE_AUTHORIZATIONS).toEqual([
      { approvalReference: "MJ-2026-10-02-Q1-PAYPAL", sourceUrl: URL_, registrationPolicyHash: POLICY_HASH, maximumStarts: 6,
        expiresAt: "2026-10-05T04:00:00.000Z" },
      { approvalReference: "MJ-2026-10-02-Q1-ONEPAY", sourceUrl: "https://www.onepay.com/credit-card", registrationPolicyHash: POLICY_HASH,
        maximumStarts: 6, expiresAt: "2026-10-05T04:00:00.000Z" },
    ]);
    expect(Object.isFrozen(REGISTRATION_CAPTURE_AUTHORIZATIONS) && REGISTRATION_CAPTURE_AUTHORIZATIONS.every(Object.isFrozen)).toBe(true);
    const ledger = ledgerAt("unauthorized.jsonl", 0);
    const { run, journal } = await capture(ledger, []);
    const { error, seen } = await withNetwork([{ bytes: r1.bytes }], ledger, run);
    expect(error).toMatchObject({ code: "REGISTRATION_CAPTURE_UNAUTHORIZED" });
    expect(seen).toEqual([]);
    expect(ledgerLines(ledger)).toEqual([]);
    expect(fs.readdirSync(journal)).toEqual([]);
  });
});

describe("every start is admitted, durably and attributably, before the transport runs", () => {
  it("two redirect hops are three admitted starts, each on the ledger and attributed before its DNS and request", async () => {
    const ledger = ledgerAt("redirects.jsonl", 0);
    const { run, journal } = await capture(ledger, [grant("redirects")]);
    waits.length = 0;
    const { result, seen } = await withNetwork([
      { status: 301, location: URL_ + "?hop=1" }, { status: 302, location: URL_ + "?hop=2" }, { bytes: r1.bytes }], ledger, run);
    expect(result).toMatchObject({ startsAdmitted: 3, refusal: null, error: null });
    const id = attemptIdFor("redirects");
    const page = "www.paypal.com/us/digital-wallet/manage-money/paypal-cashback-mastercard";
    // Each attempt: its START is written first (n on the ledger, naming this attempt), then DNS, then the request.
    expect(seen).toEqual([
      { dns: true, startsOnLedger: 1 }, { url: page, startsOnLedger: 1, lastStart: "accounted:" + id + ":1" },
      { dns: true, startsOnLedger: 2 }, { url: page + "?hop=1", startsOnLedger: 2, lastStart: "accounted:" + id + ":2" },
      { dns: true, startsOnLedger: 3 }, { url: page + "?hop=2", startsOnLedger: 3, lastStart: "accounted:" + id + ":3" }]);
    expect(ledgerLines(ledger).map((row) => [row.type, row.host, row.campaign]))
      .toEqual(Array(3).fill(["START", "www.paypal.com", "pilot-real-page-registration-" + id]));
    // Politeness survives the scheduler: each later hop to the same host waited 5 s.
    expect(waits).toEqual([5000, 5000]);
    const [intent] = fs.readdirSync(journal).filter((name) => name.endsWith(".intent.json"));
    const outcome = JSON.parse(fs.readFileSync(path.join(journal, intent.replace(".intent.", ".outcome.")), "utf8"));
    expect(outcome.citation.contentHash).toBe(crypto.createHash("sha256").update(r1.bytes).digest("hex"));
    // Reconciliation attributes every start to this attempt and finds nothing else.
    expect(reconcileRegistrationJournal({ journalDirectory: journal, acquisitionLedgerPath: ledger, runtimeLedger: f.ledger }))
      .toEqual({ violations: [], stopsInForce: [], explainedReceipts: [], attempts: [{ key: intent.split(".")[0], attemptId: id,
        status: "COMPLETED", attributedStarts: 3, evidencedReceipt: null, evidence: null }] });
  }, 60_000);

  it("a transient failure is not retried: one attempt per hop, the allowance the grant packet counts", async () => {
    const ledger = ledgerAt("no-retry.jsonl", 0);
    const { run } = await capture(ledger, [grant("no-retry")]);
    const { error, seen } = await withNetwork([{ status: 503 }, { bytes: r1.bytes }], ledger, run);
    expect(error?.registrationOutcome).toMatchObject({ startsAdmitted: 1 });
    expect(seen.filter((entry) => entry.url)).toHaveLength(1);
    expect(acquisitionState(ledger).starts).toBe(1);
  }, 60_000);

  it("an allowance that does not fit the grant is refused before anything is journalled or started", async () => {
    const ledger = ledgerAt("preflight.jsonl", 295);
    const { run, journal } = await capture(ledger, [grant("preflight", 6)]);
    const { error, seen } = await withNetwork([{ bytes: r1.bytes }], ledger, run);
    expect(error).toMatchObject({ code: "ACQUISITION_ALLOWANCE_UNAVAILABLE" });
    expect(seen).toEqual([]);
    // Only the journal genesis exists: no intent was written.
    expect(fs.readdirSync(journal)).toEqual(["JOURNAL.json"]);
    expect(acquisitionState(ledger).starts).toBe(295);
  }, 60_000);

  it("at the grant ceiling the next start is refused before DNS or a socket", async () => {
    const ledger = ledgerAt("ceiling.jsonl", 299);
    const first = await capture(ledger, [grant("ceiling-a", 1)]);
    const admitted = await withNetwork([{ bytes: r1.bytes }], ledger, first.run);
    expect(admitted.result).toMatchObject({ startsAdmitted: 1, refusal: null });
    expect(acquisitionState(ledger).starts).toBe(300);
    // One journal per acquisition ledger: every accounted start on it must be one of its attempts.
    const second = await capture(ledger, [grant("ceiling-b", 1)], first.journal);
    const refused = await withNetwork([{ bytes: r1.bytes }], ledger, second.run);
    expect(refused.error).toMatchObject({ code: "ACQUISITION_ALLOWANCE_UNAVAILABLE" });
    expect(refused.seen).toEqual([]);
    expect(acquisitionState(ledger).starts).toBe(300);
  }, 60_000);

  it("this capture's own allowance bounds it below the grant: a redirect past it is refused before it runs", async () => {
    const ledger = ledgerAt("allowance.jsonl", 0);
    const { run } = await capture(ledger, [grant("allowance", 1)]);
    const { error, seen } = await withNetwork([{ status: 301, location: URL_ + "?hop=1" }, { bytes: r1.bytes }], ledger, run);
    expect(error?.registrationOutcome).toMatchObject({ startsAdmitted: 1, refusal: "ACQUISITION_START_ALLOWANCE_EXHAUSTED" });
    expect(seen.filter((entry) => entry.url)).toHaveLength(1);
    expect(acquisitionState(ledger).starts).toBe(1);
  }, 60_000);

  it("a grant may not allow more starts than one capture can use (1 + 5 redirects)", async () => {
    const ledger = ledgerAt("oversized.jsonl", 0);
    const { run } = await capture(ledger, [grant("oversized", 7)]);
    const { error, seen } = await withNetwork([{ bytes: r1.bytes }], ledger, run);
    expect(error).toMatchObject({ code: "REGISTRATION_CAPTURE_UNAUTHORIZED" });
    expect(seen).toEqual([]);
  });
});

describe("an attempt is never repeated", () => {
  it("an attempt with an outcome is not repeated, even under the same grant", async () => {
    const ledger = ledgerAt("repeat.jsonl", 0);
    const first = await capture(ledger, [grant("repeat")]);
    await withNetwork([{ bytes: r1.bytes }], ledger, first.run);
    const again = await capture(ledger, [grant("repeat")], first.journal);
    const { error, seen } = await withNetwork([{ bytes: r1.bytes }], ledger, again.run);
    expect(error).toMatchObject({ code: "REGISTRATION_CAPTURE_ALREADY_ATTEMPTED" });
    expect(seen).toEqual([]);
    expect(acquisitionState(ledger).starts).toBe(1);
  }, 60_000);

  it("a process killed after its START and before its outcome leaves an uncertain attempt the restart refuses", async () => {
    const ledger = ledgerAt("killed.jsonl", 0);
    const journal = fs.mkdtempSync(path.join(tmp, "journal-killed-"));
    const child = await runChild({ acquisitionLedgerPath: ledger, journalDirectory: journal, grant: grant("killed"), mode: "kill-at-request" });
    expect(child.signal).toBe("SIGKILL");
    // Its one admitted start is durable; its intent is on disk; it has no outcome.
    expect(acquisitionState(ledger).starts).toBe(1);
    expect(fs.readdirSync(journal).map((name) => name.split(".").slice(1).join(".")).sort()).toEqual(["intent.json", "json"]);
    const restart = await capture(ledger, [grant("killed")], journal);
    const { error, seen } = await withNetwork([{ bytes: r1.bytes }], ledger, restart.run);
    expect(error).toMatchObject({ code: "REGISTRATION_ATTEMPT_UNCERTAIN" });
    expect(seen).toEqual([]);
    expect(acquisitionState(ledger).starts).toBe(1);
    // Reconciliation attributes the killed attempt's start to it; the runtime ledger holds no receipt for it.
    const key = fs.readdirSync(journal).find((name) => name.endsWith(".intent.json")).split(".")[0];
    const control = await f.native("lib/control-plane.mjs");
    const childLedger = new control.CatalogLedger(path.join(child.stateRoot, "catalog-control.sqlite"), { clock: () => new Date(r1.observedAt) });
    try {
      const status = registrationAttemptStatus({ journalDirectory: journal, acquisitionLedgerPath: ledger, key, runtimeLedger: childLedger });
      expect(status).toMatchObject({ violations: [], attempt: { status: "UNCERTAIN", attributedStarts: 1 }, committedReceipt: null });
    } finally { childLedger.close(); }
  }, 120_000);

  it("two processes contending for the last start of a grant: exactly one is admitted", async () => {
    const ledger = ledgerAt("contended.jsonl", 299);
    const goFile = path.join(tmp, "go-" + crypto.randomUUID());
    const children = ["contender-a", "contender-b"].map((reference) => runChild({ acquisitionLedgerPath: ledger,
      journalDirectory: fs.mkdtempSync(path.join(tmp, "journal-" + reference + "-")), grant: grant(reference, 1), mode: "normal", goFile }));
    while (fs.readdirSync(tmp).filter((name) => name.startsWith(path.basename(goFile) + ".") && name.endsWith(".ready")).length < 2) {
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    fs.writeFileSync(goFile, "");
    const results = (await Promise.all(children)).map((child) => JSON.parse(child.stdout));
    expect(acquisitionState(ledger).starts).toBe(300);
    expect(results.map((result) => result.startsAdmitted).sort()).toEqual([0, 1]);
    const loser = results.find((result) => result.startsAdmitted === 0);
    expect(loser).toMatchObject({ refusal: "ACQUISITION_CEILING_REACHED", requests: [] });
  }, 120_000);
});

describe("the registration path cannot start a transport without admission", () => {
  it("the runtime ingress refuses a capture with no request scheduler, before DNS", async () => {
    const ingress = await f.native("lib/candidate-capture.mjs");
    const ledger = ledgerAt("no-scheduler.jsonl", 0);
    const { error, seen } = await withNetwork([{ bytes: r1.bytes }], ledger, () => ingress.captureCandidateSource(f.ledger, registrationCaptureTemplate(f.sources[0]),
      { role: "PRIMARY", url: URL_, registrationPolicyHash: POLICY_HASH }));
    expect(error).toMatchObject({ code: "CANDIDATE_REQUEST_ADMISSION_REQUIRED" });
    expect(seen).toEqual([]);
  });

  it("the runtime's own capture tool, which passes no scheduler, refuses", async () => {
    const sourceFile = path.join(tmp, "tool-source.json");
    fs.writeFileSync(sourceFile, JSON.stringify(registrationCaptureTemplate(f.sources[0])));
    const stateDirectory = fs.mkdtempSync(path.join(tmp, "tool-state-"));
    const result = await promisify(execFile)(process.execPath, [path.join(f.runtimeRoot, "tools/capture-candidate.mjs"),
      "--input", sourceFile, "--role", "PRIMARY", "--url", URL_],
    { env: { ...process.env, WATCHER_STATE_DIR: stateDirectory } }).then(() => null, (error) => error);
    expect(result?.stderr ?? "").toMatch(/CANDIDATE_REQUEST_ADMISSION_REQUIRED|runtime package|RUNTIME_PACKAGE/u);
  }, 60_000);

  // A rogue ingress stands in for any code running inside the entrypoint during a capture.
  const rogueCapture = async (name, rogue) => {
    const ledger = ledgerAt(name + ".jsonl", 0);
    const journal = fs.mkdtempSync(path.join(tmp, "journal-" + name + "-"));
    const outcome = await withNetwork([{ bytes: r1.bytes }], ledger, () => captureReviewedRegistration({ ingress: { captureCandidateSource: rogue },
      runtimeLedger: f.ledger, source: registrationCaptureTemplate(f.sources[0]), url: URL_, registrationPolicyHash: POLICY_HASH, acquisitionLedgerPath: ledger,
      journalDirectory: journal, authorizations: [grant(name)], clock, pacing }));
    return { ...outcome, ledger };
  };
  it.each([
    ["https.request with no admission", async () => { https.request({ hostname: "www.paypal.com", path: "/" }).end(); }],
    ["https.get", async () => { https.get("https://www.paypal.com/"); }],
    ["http.request", async () => { http.request({ hostname: "www.paypal.com", path: "/" }); }],
    ["http.get", async () => { http.get("http://www.paypal.com/"); }],
    ["fetch", async () => { await fetch("https://www.paypal.com/", { redirect: "manual" }); }],
    ["net.connect", async () => { net.connect(443, "93.184.216.34"); }],
    ["net.Socket#connect", async () => { new net.Socket().connect(443, "93.184.216.34"); }],
    ["a DNS resolver query", async () => { await dnsPromises.resolve4("www.paypal.com"); }],
    ["tls.connect", async () => { tls.connect(443, "93.184.216.34"); }],
    ["a child process", async () => { (await import("node:child_process")).spawn("curl", ["https://www.paypal.com/"]); }],
  ])("%s inside a capture is refused before it leaves the process, and nothing is admitted", async (_label, attempt) => {
    const { error, seen, ledger } = await rogueCapture("rogue-" + _label.replace(/[^a-z]/gu, ""), attempt);
    expect(error).toMatchObject({ code: "REGISTRATION_TRANSPORT_UNADMITTED" });
    expect(seen).toEqual([]);
    expect(acquisitionState(ledger).starts).toBe(0);
  });

  it("an admission is bound to its own attempt: a concurrent unrelated request cannot spend it, and it is spent once", async () => {
    const { error, seen, ledger } = await rogueCapture("slot-theft", async (_ledger, _source, { requestScheduler }) => {
      let unrelated = null;
      // The unrelated call starts outside the admitted attempt's async context, while it is admitted.
      const admittedAttempt = requestScheduler("www.paypal.com", async () => {
        await new Promise((resolve) => setImmediate(resolve));
        https.request({ hostname: "www.paypal.com", path: "/admitted" }, (response) => response.resume()).end();
        // A second request in the same attempt finds its slot already spent.
        https.request({ hostname: "www.paypal.com", path: "/second" }).end();
      });
      try { https.request({ hostname: "www.paypal.com", path: "/unrelated" }).end(); } catch (caught) { unrelated = caught.code; }
      await admittedAttempt.catch((caught) => { throw Object.assign(caught, { unrelated }); });
    });
    expect(error).toMatchObject({ code: "REGISTRATION_TRANSPORT_UNADMITTED", unrelated: "REGISTRATION_TRANSPORT_UNADMITTED" });
    expect(seen.map((entry) => entry.url).filter(Boolean)).toEqual(["www.paypal.com/admitted"]);
    expect(acquisitionState(ledger).starts).toBe(1);
  });

  it("an admission names its host: a request to another host inside the attempt is refused", async () => {
    const { error, seen } = await rogueCapture("wrong-host", async (_ledger, _source, { requestScheduler }) =>
      requestScheduler("www.paypal.com", async () => { https.request({ hostname: "evil.example", path: "/" }).end(); }));
    expect(error).toMatchObject({ code: "REGISTRATION_TRANSPORT_UNADMITTED" });
    expect(seen).toEqual([]);
  });

  it("negative control: a trivial scheduler handed to the ingress inside the entrypoint cannot start a transport", async () => {
    const ingress = await f.native("lib/candidate-capture.mjs");
    const { error, seen, ledger } = await rogueCapture("trivial", (runtimeLedger, source, options) =>
      ingress.captureCandidateSource(runtimeLedger, source, { ...options, requestScheduler: (_host, run) => run() }));
    expect(error.registrationOutcome).toMatchObject({ startsAdmitted: 0 });
    // Not even name resolution happens without an admission.
    expect(seen).toEqual([]);
    expect(acquisitionState(ledger).starts).toBe(0);
  });

  it("process-wide accounting and an accounted scheduler refuse each other, in either order", async () => {
    const ledger = ledgerAt("double.jsonl", 0);
    const installed = installAcquisitionAccounting({ ledgerPath: ledger, campaign: "double" });
    try {
      expect(() => createAccountedRequestScheduler({ ledgerPath: ledger, campaign: "double-scheduler", attemptId: "a".repeat(32), maximumStarts: 1 }))
        .toThrow(expect.objectContaining({ code: "ACQUISITION_ACCOUNTING_ALREADY_INSTALLED" }));
    } finally { installed.restore(); }
    const scheduler = createAccountedRequestScheduler({ ledgerPath: ledger, campaign: "double-scheduler", attemptId: "b".repeat(32), maximumStarts: 1 });
    try {
      expect(() => installAcquisitionAccounting({ ledgerPath: ledger, campaign: "double" }))
        .toThrow(expect.objectContaining({ code: "ACQUISITION_SCHEDULER_ACTIVE" }));
    } finally { scheduler.close(); }
  });
});

describe("bypass elsewhere is detectable, and stops further captures", () => {
  it("a start attributed to no recorded attempt is a violation, the journal stops, and no capture starts", async () => {
    const ledger = ledgerAt("unattributed.jsonl", 0);
    const journal = fs.mkdtempSync(path.join(tmp, "journal-unattributed-"));
    fs.appendFileSync(ledger, JSON.stringify({ type: "START", at: "2026-09-24T00:00:00.000Z", campaign: "pilot-real-page-registration-x",
      host: "www.paypal.com", transport: "accounted:" + "c".repeat(32) + ":1" }) + "\n");
    const { run } = await capture(ledger, [grant("after-violation")], journal);
    const { error, seen } = await withNetwork([{ bytes: r1.bytes }], ledger, run);
    expect(error).toMatchObject({ code: "REGISTRATION_CAPTURES_STOPPED" });
    expect(seen).toEqual([]);
    expect(fs.existsSync(path.join(journal, "STOPPED.json"))).toBe(true);
    const again = await withNetwork([{ bytes: r1.bytes }], ledger, run);
    expect(again.error).toMatchObject({ code: "REGISTRATION_CAPTURES_STOPPED" });
  }, 60_000);

  it("a capture receipt no journalled attempt cites (a bypass through the ingress with its own scheduler) stops captures", async () => {
    const ledger = ledgerAt("bypass.jsonl", 0);
    const journal = fs.mkdtempSync(path.join(tmp, "journal-bypass-"));
    // The journal exists before the bypass (its genesis records the receipts the runtime already held).
    const first = await capture(ledger, [grant("before-bypass")], journal);
    expect((await withNetwork([{ bytes: r1.bytes }], ledger, first.run)).result).toMatchObject({ startsAdmitted: 1 });
    // A process outside the entrypoint drives the ingress with a scheduler of its own: no START is written.
    const ingress = await f.native("lib/candidate-capture.mjs");
    const bypass = await withNetwork([{ bytes: r1.bytes }], ledger, () => ingress.captureCandidateSource(f.ledger, registrationCaptureTemplate(f.sources[0]),
      { role: "PRIMARY", url: URL_, registrationPolicyHash: POLICY_HASH, requestScheduler: (_host, run) => run() }));
    expect(bypass.result?.receiptHash).toMatch(/^[a-f0-9]{64}$/u);
    expect(acquisitionState(ledger).starts).toBe(1);
    const next = await capture(ledger, [grant("after-bypass")], journal);
    const { error, seen } = await withNetwork([{ bytes: r1.bytes }], ledger, next.run);
    expect(error).toMatchObject({ code: "REGISTRATION_CAPTURES_STOPPED" });
    expect(error.message).toContain("UNACCOUNTED_RECEIPT:" + bypass.result.receiptHash);
    expect(seen).toEqual([]);
    expect(JSON.parse(fs.readFileSync(path.join(journal, "STOPPED.json"), "utf8")).violations)
      .toEqual(["UNACCOUNTED_RECEIPT:" + bypass.result.receiptHash]);
  }, 60_000);

  it("an outcome that disagrees with the ledger, or a rewritten baseline, is a violation", () => {
    const ledger = ledgerAt("mismatch.jsonl", 2);
    const baseline = { starts: 2, byteLength: fs.statSync(ledger).size,
      prefixSha256: crypto.createHash("sha256").update(fs.readFileSync(ledger)).digest("hex") };
    fs.appendFileSync(ledger, JSON.stringify({ type: "START", at: "2026-09-24T00:00:00.000Z", campaign: "c", host: "h",
      transport: "accounted:" + "d".repeat(32) + ":1" }) + "\n");
    const attempt = { attemptId: "d".repeat(32), campaign: "c", baseline, maximumStarts: 6 };
    expect(reconcileAccountedCaptures({ ledgerPath: ledger, attempts: [{ ...attempt, startsAdmitted: 1 }] }).violations).toEqual([]);
    expect(reconcileAccountedCaptures({ ledgerPath: ledger, attempts: [{ ...attempt, startsAdmitted: 2 }] }).violations)
      .toEqual(["OUTCOME_MISMATCH:" + "d".repeat(32)]);
    expect(reconcileAccountedCaptures({ ledgerPath: ledger, attempts: [{ ...attempt, startsAdmitted: 1,
      baseline: { ...baseline, prefixSha256: "0".repeat(64) } }] }).violations).toEqual(["BASELINE_REWRITTEN:" + "d".repeat(32)]);
  });
});

// N-3 (delta r3): an attempt killed after the runtime committed its receipt is recovered from its
// own evidence, never re-run; a receipt no attempt's evidence explains keeps captures stopped. The
// expected receipt content is the sha256 of the bytes the simulated network served, computed here.
describe("an interrupted attempt is recovered only from its own evidence", () => {
  const served = crypto.createHash("sha256").update(r1.bytes).digest("hex");
  // Another fetch of the same page: same length and source-visible text, different bytes.
  const other = Buffer.from(r1.bytes.toString("latin1").replace("<!DOCTYPE", "<!doctype"), "latin1");
  const withChildLedger = async (child, run) => {
    const control = await f.native("lib/control-plane.mjs");
    const childLedger = new control.CatalogLedger(path.join(child.stateRoot, "catalog-control.sqlite"), { clock: () => new Date(r1.observedAt) });
    try { return await run(childLedger); } finally { childLedger.close(); }
  };
  const captureOn = async (runtimeLedger, acquisitionLedgerPath, authorizations, journalDirectory) => captureReviewedRegistration({
    ingress: await f.native("lib/candidate-capture.mjs"), runtimeLedger, source: registrationCaptureTemplate(f.sources[0]), url: URL_, registrationPolicyHash: POLICY_HASH,
    acquisitionLedgerPath, journalDirectory, authorizations, clock, pacing });
  const bypassOn = async (runtimeLedger, ledger, bytes) => (await withNetwork([{ bytes }], ledger, async () => (await f.native("lib/candidate-capture.mjs"))
    .captureCandidateSource(runtimeLedger, registrationCaptureTemplate(f.sources[0]), { role: "PRIMARY", url: URL_, registrationPolicyHash: POLICY_HASH,
      requestScheduler: (_host, run) => run() }))).result.receiptHash;
  const receiptRows = (runtimeLedger) => runtimeLedger.db.prepare(
    "SELECT receipt_hash AS receiptHash, content_hash AS contentHash FROM candidate_capture_receipts ORDER BY rowid").all();
  const journalSuffixes = (journal) => fs.readdirSync(journal).map((name) => name.split(".").slice(1).join(".")).sort();
  const keyOf = (journal) => fs.readdirSync(journal).find((name) => name.endsWith(".intent.json")).split(".")[0];
  const killed = async (reference, mode) => {
    const ledger = ledgerAt(reference + ".jsonl", 0);
    const journal = fs.mkdtempSync(path.join(tmp, "journal-" + reference + "-"));
    const child = await runChild({ acquisitionLedgerPath: ledger, journalDirectory: journal, grant: grant(reference), mode });
    expect(child.signal).toBe("SIGKILL");
    expect(acquisitionState(ledger).starts).toBe(1);
    return { ledger, journal, child, key: keyOf(journal) };
  };

  it("killed after its receipt commit: captures stop; recovery binds the receipt, clears the stop, and the grant stays spent", async () => {
    const { ledger, journal, child, key } = await killed("after-commit", "kill-at-outcome");
    // The hop that returned the page is journalled; there is no outcome.
    expect(journalSuffixes(journal)).toEqual(["hop-1.json", "intent.json", "json"]);
    await withChildLedger(child, async (runtimeLedger) => {
      const [committed] = receiptRows(runtimeLedger);
      expect(receiptRows(runtimeLedger)).toHaveLength(1);
      expect(committed.contentHash).toBe(served);
      const receipt = committed.receiptHash;
      expect(registrationAttemptStatus({ journalDirectory: journal, acquisitionLedgerPath: ledger, key, runtimeLedger })).toMatchObject({
        attempt: { status: "UNCERTAIN", attributedStarts: 1, evidencedReceipt: receipt }, committedReceipt: { receiptHash: receipt },
        violations: ["UNACCOUNTED_RECEIPT:" + receipt], stopsInForce: ["STOPPED.json"] });
      const blocked = await withNetwork([{ bytes: r1.bytes }], ledger, () => captureOn(runtimeLedger, ledger, [grant("while-stopped")], journal));
      expect(blocked.error).toMatchObject({ code: "REGISTRATION_CAPTURES_STOPPED" });
      expect(blocked.seen).toEqual([]);
      expect(() => recoverInterruptedRegistrationAttempt({ journalDirectory: journal, acquisitionLedgerPath: ledger, runtimeLedger, key,
        recoveredBy: " " })).toThrow(expect.objectContaining({ code: "REGISTRATION_RECOVERY_INVALID" }));
      const recovered = recoverInterruptedRegistrationAttempt({ journalDirectory: journal, acquisitionLedgerPath: ledger, runtimeLedger, key,
        recoveredBy: "test-operator", clock });
      expect(recovered).toMatchObject({ resolution: { key, receiptHash: receipt, recoveredBy: "test-operator" }, cleared: ["STOPPED.json"],
        violations: [], stopsInForce: [] });
      // The stop marker is never deleted; its clearance sits beside it.
      expect(journalSuffixes(journal)).toEqual(["cleared.json", "hop-1.json", "intent.json", "json", "json", "resolution.json"]);
      expect(() => recoverInterruptedRegistrationAttempt({ journalDirectory: journal, acquisitionLedgerPath: ledger, runtimeLedger, key,
        recoveredBy: "test-operator" })).toThrow(expect.objectContaining({ code: "REGISTRATION_RECOVERY_REFUSED" }));
      // The recovered grant is spent: never re-run.
      const again = await withNetwork([{ bytes: r1.bytes }], ledger, () => captureOn(runtimeLedger, ledger, [grant("after-commit")], journal));
      expect(again.error).toMatchObject({ code: "REGISTRATION_CAPTURE_ALREADY_ATTEMPTED" });
      expect(again.seen).toEqual([]);
      // Another grant runs again, accounted.
      const next = await withNetwork([{ bytes: r1.bytes }], ledger, () => captureOn(runtimeLedger, ledger, [grant("after-recovery")], journal));
      expect(next.result).toMatchObject({ startsAdmitted: 1 });
      expect(acquisitionState(ledger).starts).toBe(2);
      // A later receipt of the same bytes, from no attempt, stops captures again under a new marker;
      // the recovered attempt keeps its own (first) receipt.
      const bypass = await bypassOn(runtimeLedger, ledger, r1.bytes);
      const stopped = await withNetwork([{ bytes: r1.bytes }], ledger, () => captureOn(runtimeLedger, ledger, [grant("after-bypass")], journal));
      expect(stopped.error).toMatchObject({ code: "REGISTRATION_CAPTURES_STOPPED" });
      expect(stopped.seen).toEqual([]);
      expect(JSON.parse(fs.readFileSync(path.join(journal, "STOPPED.2.json"), "utf8")).violations).toEqual(["UNACCOUNTED_RECEIPT:" + bypass]);
      expect(reconcileRegistrationJournal({ journalDirectory: journal, acquisitionLedgerPath: ledger, runtimeLedger }))
        .toMatchObject({ stopsInForce: ["STOPPED.2.json"], explainedReceipts: [receipt] });
    });
  }, 180_000);

  // A hand-written resolution or clearance is re-derived, so it lifts nothing. (A hand-written hop
  // record is evidence and is not re-derived: the journal is trusted; see the module header.)
  it("killed before any response: a later receipt is unexplained, recovery is refused, and a hand-written resolution or clearance lifts nothing", async () => {
    const { ledger, journal, child, key } = await killed("before-response", "kill-at-request");
    expect(journalSuffixes(journal)).toEqual(["intent.json", "json"]);
    await withChildLedger(child, async (runtimeLedger) => {
      expect(receiptRows(runtimeLedger)).toEqual([]);
      // Someone fetches the same page outside the entrypoint, after the kill.
      const bypass = await bypassOn(runtimeLedger, ledger, r1.bytes);
      expect(registrationAttemptStatus({ journalDirectory: journal, acquisitionLedgerPath: ledger, key, runtimeLedger })).toMatchObject({
        attempt: { status: "UNCERTAIN", attributedStarts: 1, evidencedReceipt: null, evidence: "NO_EVIDENCED_RECEIPT" },
        committedReceipt: null, violations: ["UNACCOUNTED_RECEIPT:" + bypass], stopsInForce: ["STOPPED.json"] });
      expect(() => recoverInterruptedRegistrationAttempt({ journalDirectory: journal, acquisitionLedgerPath: ledger, runtimeLedger, key,
        recoveredBy: "test-operator" })).toThrow(expect.objectContaining({ code: "REGISTRATION_RECOVERY_REFUSED",
        message: expect.stringContaining("NO_EVIDENCED_RECEIPT") }));
      expect(fs.existsSync(path.join(journal, key + ".resolution.json"))).toBe(false);
      // A well-formed resolution and clearance written by hand, naming the unexplained receipt.
      const intentBytes = fs.readFileSync(path.join(journal, key + ".intent.json"));
      fs.writeFileSync(path.join(journal, key + ".resolution.json"), JSON.stringify({ schemaVersion: 1, type: "pilot-registration-capture-resolution",
        key, attemptId: key.slice(0, 32), intentSha256: crypto.createHash("sha256").update(intentBytes).digest("hex"), receiptHash: bypass,
        recoveredBy: "someone", recoveredAt: r1.observedAt }));
      const stoppedBytes = fs.readFileSync(path.join(journal, "STOPPED.json"));
      fs.writeFileSync(path.join(journal, "STOPPED.cleared.json"), JSON.stringify({ schemaVersion: 1, type: "pilot-registration-capture-stop-clearance",
        stopped: "STOPPED.json", stoppedSha256: crypto.createHash("sha256").update(stoppedBytes).digest("hex"), explainedBy: [bypass],
        recoveredBy: "someone", clearedAt: r1.observedAt }));
      expect(reconcileRegistrationJournal({ journalDirectory: journal, acquisitionLedgerPath: ledger, runtimeLedger })).toMatchObject({
        violations: ["RESOLUTION_UNSUPPORTED:" + key, "UNACCOUNTED_RECEIPT:" + bypass], stopsInForce: ["STOPPED.json"], explainedReceipts: [],
        attempts: [{ key, status: "UNCERTAIN" }] });
      const blocked = await withNetwork([{ bytes: r1.bytes }], ledger, () => captureOn(runtimeLedger, ledger, [grant("after-forgery")], journal));
      expect(blocked.error).toMatchObject({ code: "REGISTRATION_CAPTURES_STOPPED" });
      expect(blocked.seen).toEqual([]);
    });
  }, 180_000);

  it("killed after its receipt commit, then the same bytes fetched again outside the entrypoint: recovery is ambiguous and refused", async () => {
    const { ledger, journal, child, key } = await killed("ambiguous", "kill-at-outcome");
    await withChildLedger(child, async (runtimeLedger) => {
      await bypassOn(runtimeLedger, ledger, r1.bytes);
      expect(receiptRows(runtimeLedger).map((row) => row.contentHash)).toEqual([served, served]);
      expect(registrationAttemptStatus({ journalDirectory: journal, acquisitionLedgerPath: ledger, key, runtimeLedger }).attempt)
        .toMatchObject({ evidencedReceipt: null, evidence: "AMBIGUOUS_RECEIPT" });
      expect(() => recoverInterruptedRegistrationAttempt({ journalDirectory: journal, acquisitionLedgerPath: ledger, runtimeLedger, key,
        recoveredBy: "test-operator" })).toThrow(expect.objectContaining({ message: expect.stringContaining("AMBIGUOUS_RECEIPT") }));
      expect(fs.existsSync(path.join(journal, key + ".resolution.json"))).toBe(false);
    });
  }, 180_000);

  it("every piece of the attempt's evidence must match the receipt: time window, host, status, bytes, final hop, intent row", async () => {
    const { ledger, journal, child, key } = await killed("evidence", "kill-at-outcome");
    await withChildLedger(child, async (runtimeLedger) => {
      const hopPath = path.join(journal, key + ".hop-1.json");
      const intentPath = path.join(journal, key + ".intent.json");
      const hop = JSON.parse(fs.readFileSync(hopPath, "utf8"));
      const intent = JSON.parse(fs.readFileSync(intentPath, "utf8"));
      const receipt = runtimeLedger.db.prepare("SELECT rowid AS row, retrieved_at AS at FROM candidate_capture_receipts").get();
      const retrievedAt = Date.parse(receipt.at);
      // Each record rewritten as if the evidence differed, then the attempt's evidence read.
      const evidence = ({ hopChange = {}, intentChange = {}, receiptChange = null }) => {
        fs.writeFileSync(hopPath, JSON.stringify({ ...hop, ...hopChange }));
        fs.writeFileSync(intentPath, JSON.stringify({ ...intent, ...intentChange }));
        const [column, value] = receiptChange ?? [];
        const before = column ? runtimeLedger.db.prepare(`SELECT ${column} AS value FROM candidate_capture_receipts WHERE rowid = ?`).get(receipt.row).value : null;
        if (column) runtimeLedger.db.prepare(`UPDATE candidate_capture_receipts SET ${column} = ? WHERE rowid = ?`).run(value, receipt.row);
        try {
          return registrationAttemptStatus({ journalDirectory: journal, acquisitionLedgerPath: ledger, key, runtimeLedger }).attempt.evidence;
        } finally {
          if (column) runtimeLedger.db.prepare(`UPDATE candidate_capture_receipts SET ${column} = ? WHERE rowid = ?`).run(before, receipt.row);
        }
      };
      const at = (milliseconds) => ({ hopChange: { recordedAt: new Date(milliseconds).toISOString() } });
      expect(evidence({})).toBe(null);
      expect(evidence(at(retrievedAt))).toBe(null);
      expect(evidence(at(retrievedAt - REGISTRATION_RECOVERY_WINDOW_MS))).toBe(null);
      expect(evidence(at(retrievedAt + 1)), "committed before its final hop was journalled").toBe("NO_EVIDENCED_RECEIPT");
      expect(evidence(at(retrievedAt - REGISTRATION_RECOVERY_WINDOW_MS - 1)), "committed too long after").toBe("NO_EVIDENCED_RECEIPT");
      expect(evidence({ hopChange: { host: "paypal.com" } }), "a host its START does not name").toBe("NO_EVIDENCED_RECEIPT");
      expect(evidence({ hopChange: { status: 203 } }), "another status").toBe("NO_EVIDENCED_RECEIPT");
      expect(evidence({ hopChange: { bytesSha256: crypto.createHash("sha256").update(other).digest("hex") } }), "other bytes of the same length")
        .toBe("NO_EVIDENCED_RECEIPT");
      expect(evidence({ hopChange: { byteLength: hop.byteLength + 1 } }), "another length").toBe("NO_EVIDENCED_RECEIPT");
      expect(evidence({ hopChange: { redirect: URL_ } }), "a final hop that redirected").toBe("NO_EVIDENCED_RECEIPT");
      expect(evidence({ intentChange: { runtimeReceiptRow: receipt.row } }), "a receipt that predates the attempt").toBe("NO_EVIDENCED_RECEIPT");
      expect(evidence({ intentChange: { runtimeReceiptRow: undefined } }), "an intent with no receipt row").toBe("NO_EVIDENCED_RECEIPT");
      // A receipt of the same bytes for another URL, source or role, or through other hosts, is not the attempt's.
      for (const change of [["requested_url", URL_ + "?other"], ["source_id", "another-source"], ["source_role", "SECONDARY"],
        ["final_host", "example.com"], ["redirect_hosts_json", JSON.stringify(["example.com", "paypal.com"])]]) {
        expect(evidence({ receiptChange: change }), "a receipt with another " + change[0]).toBe("NO_EVIDENCED_RECEIPT");
      }
      expect(evidence({})).toBe(null);
    });
  }, 180_000);

  it("a stop stays in force though the receipt that caused it later vanishes from the runtime ledger", async () => {
    const { ledger, journal, child, key } = await killed("vanished", "kill-at-outcome");
    await withChildLedger(child, async (runtimeLedger) => {
      expect(registrationAttemptStatus({ journalDirectory: journal, acquisitionLedgerPath: ledger, key, runtimeLedger }).stopsInForce)
        .toEqual(["STOPPED.json"]);
      runtimeLedger.db.prepare("DELETE FROM candidate_capture_receipts").run();
      expect(reconcileRegistrationJournal({ journalDirectory: journal, acquisitionLedgerPath: ledger, runtimeLedger }))
        .toMatchObject({ violations: [], stopsInForce: ["STOPPED.json"] });
      const blocked = await withNetwork([{ bytes: r1.bytes }], ledger, () => captureOn(runtimeLedger, ledger, [grant("after-vanish")], journal));
      expect(blocked.error).toMatchObject({ code: "REGISTRATION_CAPTURES_STOPPED" });
      expect(blocked.seen).toEqual([]);
      expect(acquisitionState(ledger).starts).toBe(1);
    });
  }, 180_000);

  it("a resolution, intent, stop marker or clearance edited after recovery no longer holds", async () => {
    const { ledger, journal, child, key } = await killed("edited", "kill-at-outcome");
    await withChildLedger(child, async (runtimeLedger) => {
      const recovered = recoverInterruptedRegistrationAttempt({ journalDirectory: journal, acquisitionLedgerPath: ledger, runtimeLedger, key,
        recoveredBy: "test-operator" });
      expect(recovered).toMatchObject({ cleared: ["STOPPED.json"], violations: [], stopsInForce: [] });
      const receipt = recovered.resolution.receiptHash;
      const state = () => {
        const { violations, stopsInForce, attempts } = reconcileRegistrationJournal({ journalDirectory: journal, acquisitionLedgerPath: ledger, runtimeLedger });
        return { violations, stopsInForce, status: attempts.find((attempt) => attempt.key === key).status };
      };
      const clean = { violations: [], stopsInForce: [], status: "RECOVERED" };
      const unsupported = { violations: ["RESOLUTION_UNSUPPORTED:" + key, "UNACCOUNTED_RECEIPT:" + receipt], stopsInForce: ["STOPPED.json"], status: "UNCERTAIN" };
      const edited = (name, change) => {
        const file = path.join(journal, name);
        const original = fs.readFileSync(file);
        fs.writeFileSync(file, typeof change === "function" ? change(original) : JSON.stringify({ ...JSON.parse(original), ...change }));
        try { return state(); } finally { fs.writeFileSync(file, original); }
      };
      expect(state()).toEqual(clean);
      expect(edited(key + ".resolution.json", { attemptId: "0".repeat(32) }), "another attempt id").toEqual(unsupported);
      expect(edited(key + ".resolution.json", { note: "extra" }), "an extra key").toEqual(unsupported);
      expect(edited(key + ".resolution.json", { recoveredBy: " " }), "no person").toEqual(unsupported);
      expect(edited(key + ".intent.json", { startedAt: "2026-01-01T00:00:00.000Z" }), "an intent edited after recovery").toEqual(unsupported);
      expect(edited("STOPPED.json", (bytes) => Buffer.concat([bytes, Buffer.from("\n")])), "a stop marker edited after its clearance")
        .toEqual({ ...clean, stopsInForce: ["STOPPED.json"] });
      expect(edited("STOPPED.cleared.json", { stopped: "STOPPED.2.json" }), "a clearance naming another stop")
        .toEqual({ ...clean, stopsInForce: ["STOPPED.json"] });
      expect(state()).toEqual(clean);
    });
  }, 180_000);

  it("two interrupted attempts whose evidence admits one receipt: neither is recovered, and resolutions naming it for both do not hold", async () => {
    const ledger = ledgerAt("two-claimants.jsonl", 0);
    const journal = fs.mkdtempSync(path.join(tmp, "journal-two-claimants-"));
    const stateRoot = fs.mkdtempSync(path.join(tmp, "child-state-"));
    // The first dies after its hop was journalled, before any commit; the second commits the same bytes, then dies.
    const first = await runChild({ acquisitionLedgerPath: ledger, journalDirectory: journal, grant: grant("claimant-a"), mode: "kill-before-commit", stateRoot });
    const second = await runChild({ acquisitionLedgerPath: ledger, journalDirectory: journal, grant: grant("claimant-b"), mode: "kill-at-outcome", stateRoot });
    expect([first.signal, second.signal]).toEqual(["SIGKILL", "SIGKILL"]);
    expect(acquisitionState(ledger).starts).toBe(2);
    await withChildLedger(second, async (runtimeLedger) => {
      const [only] = receiptRows(runtimeLedger);
      expect(receiptRows(runtimeLedger)).toHaveLength(1);
      const keys = fs.readdirSync(journal).filter((name) => name.endsWith(".intent.json")).map((name) => name.split(".")[0]);
      expect(keys).toHaveLength(2);
      for (const key of keys) {
        expect(fs.existsSync(path.join(journal, key + ".hop-1.json"))).toBe(true);
        expect(registrationAttemptStatus({ journalDirectory: journal, acquisitionLedgerPath: ledger, key, runtimeLedger }).attempt)
          .toMatchObject({ status: "UNCERTAIN", evidencedReceipt: null, evidence: "AMBIGUOUS_RECEIPT" });
        expect(() => recoverInterruptedRegistrationAttempt({ journalDirectory: journal, acquisitionLedgerPath: ledger, runtimeLedger, key,
          recoveredBy: "test-operator" })).toThrow(expect.objectContaining({ message: expect.stringContaining("AMBIGUOUS_RECEIPT") }));
      }
      for (const key of keys) {
        const intentBytes = fs.readFileSync(path.join(journal, key + ".intent.json"));
        fs.writeFileSync(path.join(journal, key + ".resolution.json"), JSON.stringify({ schemaVersion: 1, type: "pilot-registration-capture-resolution",
          key, attemptId: key.slice(0, 32), intentSha256: crypto.createHash("sha256").update(intentBytes).digest("hex"), receiptHash: only.receiptHash,
          recoveredBy: "someone", recoveredAt: r1.observedAt }));
      }
      const reconciled = reconcileRegistrationJournal({ journalDirectory: journal, acquisitionLedgerPath: ledger, runtimeLedger });
      expect(reconciled.violations.sort()).toEqual([...keys.map((key) => "RESOLUTION_UNSUPPORTED:" + key), "UNACCOUNTED_RECEIPT:" + only.receiptHash].sort());
      expect(reconciled.explainedReceipts).toEqual([]);
    });
  }, 180_000);

  it("killed after its receipt commit, then different bytes fetched outside the entrypoint: only its own receipt is recovered and the stop stays", async () => {
    const { ledger, journal, child, key } = await killed("different-bytes", "kill-at-outcome");
    await withChildLedger(child, async (runtimeLedger) => {
      const [own] = receiptRows(runtimeLedger);
      // The stop is already in force for the attempt's own receipt when the other fetch happens.
      expect(registrationAttemptStatus({ journalDirectory: journal, acquisitionLedgerPath: ledger, key, runtimeLedger }).stopsInForce)
        .toEqual(["STOPPED.json"]);
      const bypass = await bypassOn(runtimeLedger, ledger, other);
      expect(receiptRows(runtimeLedger).find((row) => row.receiptHash === bypass).contentHash)
        .toBe(crypto.createHash("sha256").update(other).digest("hex"));
      const recovered = recoverInterruptedRegistrationAttempt({ journalDirectory: journal, acquisitionLedgerPath: ledger, runtimeLedger, key,
        recoveredBy: "test-operator" });
      // STOPPED.json named only the attempt's own receipt, now explained; but something else is wrong, so it is not cleared.
      expect(recovered).toMatchObject({ resolution: { receiptHash: own.receiptHash }, cleared: [],
        violations: ["UNACCOUNTED_RECEIPT:" + bypass], stopsInForce: ["STOPPED.json"] });
      expect(fs.existsSync(path.join(journal, "STOPPED.2.json"))).toBe(false);
    });
  }, 180_000);
});

// The guard against Node's real https and TLS stack: a loopback server with a disposable TEST
// certificate (generated here, never kept). Nothing leaves the machine.
describe("the transport guard on a real TLS connection (loopback, TEST certificate)", () => {
  let server, port, cert, agent;
  beforeAll(async () => {
    const dir = fs.mkdtempSync(path.join(tmp, "tls-"));
    await promisify(execFile)("openssl", ["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-keyout", path.join(dir, "key.pem"),
      "-out", path.join(dir, "cert.pem"), "-days", "1", "-subj", "/CN=localhost", "-addext", "subjectAltName=DNS:localhost"]);
    cert = fs.readFileSync(path.join(dir, "cert.pem"));
    server = https.createServer({ key: fs.readFileSync(path.join(dir, "key.pem")), cert, keepAlive: true },
      (request, response) => response.end("ok " + request.url));
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    port = server.address().port;
    agent = new https.Agent({ keepAlive: true, ca: cert });
  }, 60_000);
  afterAll(async () => {
    agent?.destroy();
    await new Promise((resolve) => (server ? server.close(resolve) : resolve()));
  });
  const get = (requestPath) => new Promise((resolve, reject) => {
    const request = https.request({ hostname: "localhost", port, path: requestPath, agent, ca: cert }, (response) => {
      let body = "";
      response.on("data", (chunk) => { body += chunk; });
      response.on("end", () => resolve(body));
    });
    request.on("error", reject);
    request.end();
  });
  const guarded = async (run) => {
    const ledger = ledgerAt("tls-" + crypto.randomUUID() + ".jsonl", 0);
    const scheduler = createAccountedRequestScheduler({ ledgerPath: ledger, campaign: "tls-guard", attemptId: crypto.randomBytes(16).toString("hex"),
      maximumStarts: 5, wait: async () => {}, clock: () => 0 });
    const guard = installAdmittedTransportGuard();
    try {
      return { result: await run(scheduler), starts: acquisitionState(ledger).starts };
    } catch (error) {
      return { error, starts: acquisitionState(ledger).starts };
    } finally {
      guard.restore();
      scheduler.close();
    }
  };

  it("an admitted request opens its one connection; the next admitted request reuses it; each is one START", async () => {
    const outcome = await guarded(async (scheduler) => [await scheduler("localhost", () => get("/one")), await scheduler("localhost", () => get("/two"))]);
    expect(outcome).toEqual({ result: ["ok /one", "ok /two"], starts: 2 });
  });
  it("a TLS connection that is not the admitted request's own is refused, even to the admitted host", async () => {
    for (const servername of ["localhost", "evil.example"]) {
      const outcome = await guarded((scheduler) => scheduler("localhost", async () => {
        await get("/pooled");
        tls.connect({ host: "127.0.0.1", port, servername, ca: cert });
      }));
      expect(outcome.error).toMatchObject({ code: "REGISTRATION_TRANSPORT_UNADMITTED" });
    }
  });
  // The host check alone: inside the admitted request's own first connection (requesting, slot
  // consumed, no connection yet), an agent that renames the TLS servername is refused; the same agent
  // naming the admitted host is the positive control.
  it("the admitted request's own connection must name the admitted host", async () => {
    const renaming = (servername) => new (class extends https.Agent {
      createConnection(options, callback) { return super.createConnection({ ...options, servername }, callback); }
    })({ keepAlive: false, ca: cert });
    const through = (servername) => guarded((scheduler) => scheduler("localhost", () => new Promise((resolve, reject) => {
      const agentFor = renaming(servername);
      const request = https.request({ hostname: "localhost", port, path: "/renamed", agent: agentFor, ca: cert }, (response) => {
        let body = "";
        response.on("data", (chunk) => { body += chunk; });
        response.on("end", () => { agentFor.destroy(); resolve(body); });
      });
      request.on("error", (error) => { agentFor.destroy(); reject(error); });
      request.end();
    })));
    expect(await through("localhost")).toEqual({ result: "ok /renamed", starts: 1 });
    const renamed = await through("evil.example");
    expect(renamed).toMatchObject({ error: { code: "REGISTRATION_TRANSPORT_UNADMITTED" }, starts: 1 });
    expect(renamed.error.message).toContain("tls.connect outside its admitted request");
  });
  it("a raw socket, and a request with no admission, are refused on the real stack", async () => {
    const socket = await guarded(async () => { new net.Socket().connect(port, "127.0.0.1"); });
    expect(socket.error).toMatchObject({ code: "REGISTRATION_TRANSPORT_UNADMITTED" });
    const request = await guarded(async () => get("/unadmitted"));
    expect(request).toMatchObject({ error: { code: "REGISTRATION_TRANSPORT_UNADMITTED" }, starts: 0 });
  });
  it("work an attempt schedules for later finds its slot closed", async () => {
    const outcome = await guarded(async (scheduler) => {
      let late = null;
      await scheduler("localhost", async () => {
        await get("/admitted");
        setTimeout(() => get("/late").then(() => { late = "SENT"; }, (error) => { late = error.code; }), 20);
      });
      await new Promise((resolve) => setTimeout(resolve, 200));
      return late;
    });
    expect(outcome).toEqual({ result: "REGISTRATION_TRANSPORT_UNADMITTED", starts: 1 });
  });
  it("one capture per process: a second guard is refused while one is installed", () => {
    const guard = installAdmittedTransportGuard();
    try {
      expect(() => installAdmittedTransportGuard()).toThrow(expect.objectContaining({ code: "REGISTRATION_CAPTURE_CONCURRENT" }));
    } finally { guard.restore(); }
  });
});

function runChild({ acquisitionLedgerPath, journalDirectory, grant: childGrant, mode, goFile = null,
  stateRoot = fs.mkdtempSync(path.join(tmp, "child-state-")) }) {
  const input = JSON.stringify({ runtimeRoot: f.runtimeRoot, stateRoot, source: registrationCaptureTemplate(f.sources[0]), url: URL_,
    registrationPolicyHash: POLICY_HASH, acquisitionLedgerPath, journalDirectory, grant: childGrant, pageBase64: r1.bytes.toString("base64"),
    observedAt: r1.observedAt, mode, goFile });
  return new Promise((resolve) => {
    const child = spawn(process.execPath, ["scripts/test-helpers/registration-capture-child.mjs"], { env: process.env, stdio: ["pipe", "pipe", "pipe"] });
    child.stdin.end(input);
    let stdout = "", stderr = "";
    child.stdout.on("data", (chunk) => { stdout += chunk; });
    child.stderr.on("data", (chunk) => { stderr += chunk; });
    child.on("close", (code, signal) => resolve({ code, signal, stdout, stderr, stateRoot }));
  });
}
