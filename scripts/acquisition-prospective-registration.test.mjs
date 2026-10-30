import crypto from "node:crypto";
import dns from "node:dns";
import fs from "node:fs";
import https from "node:https";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { EventEmitter } from "node:events";
import { PassThrough } from "node:stream";
import { pathToFileURL } from "node:url";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createProspectiveRegistrationCapture, createProspectiveRegistrationCaptureUnder,
  createProspectiveIntegrationCaptureUnder, readAcquisitionLedger, currentAccountedAdmission,
  prospectiveAccountedDispatch, consumeProspectiveAccountedDispatch } from "./acquisition-grant-ledger.mjs";
import { RECORDED_PROSPECTIVE_REGISTRATION_ADOPTIONS } from "./acquisition-prospective-registration.mjs";
import { PROSPECTIVE_TRANSPORT_POLICY_SHA256 } from "./acquisition-prospective-transport-policy.mjs";
import { A6_FRESHNESS_CAPACITY, A6_PROSPECTIVE_WINDOW_DESIGN, A6_PROSPECTIVE_WINDOW_RECORD_TYPE,
  A6_PROSPECTIVE_WINDOW_DECISION } from "../shared/a6FreshnessCapacity.js";
import { registrationAuthorizationFor, REGISTRATION_CAPTURE_AUTHORIZATIONS } from "./freshness-pilot-registration-capture.mjs";
const baseline = fs.readFileSync(new URL("./test-fixtures/approved-ledger-prefix-884.jsonl", import.meta.url));
const initialUrl = "https://www.paypal.com/us/digital-wallet/manage-money/paypal-cashback-mastercard";
const onepay = "https://www.onepay.com/credit-card";
const body = Buffer.from(JSON.parse(fs.readFileSync(new URL("./test-fixtures/retained-evidence/paypal-cashback-diagnostic-v2-round-1-5.json", import.meta.url))).captures[0].bodyBase64, "base64");
const hash = bytes => crypto.createHash("sha256").update(bytes).digest("hex");
const record = () => ({ schemaVersion: 1, type: A6_PROSPECTIVE_WINDOW_RECORD_TYPE,
  windowId: "approved-prospective-freshness-window-C100-TEST", approvalDecision: A6_PROSPECTIVE_WINDOW_DECISION,
  approvalReference: "TEST ONLY hypothetical metadata, never an approval", approvalReceiptSha256: "a".repeat(64),
  transportPolicySha256: PROSPECTIVE_TRANSPORT_POLICY_SHA256, approvedAt: "2026-10-14T13:00:00.000Z",
  effectiveFrom: "2026-10-14T13:00:00.000Z", expiresAt: "2026-10-15T13:00:00.000Z",
  ledgerPath: A6_FRESHNESS_CAPACITY.ledgerPath, baselineLines: 884, baselineStarts: 884,
  baselineSha256: A6_PROSPECTIVE_WINDOW_DESIGN.baselineSha256, baselineProgrammeStarts: 0,
  sourceIntakeSha256: A6_PROSPECTIVE_WINDOW_DESIGN.sourceIntakeSha256,
  cancellationUrlSetSha256: A6_PROSPECTIVE_WINDOW_DESIGN.cancellationUrlSetSha256,
  operatingCeilingBefore: 913, operatingCeiling: 1133, globalCeiling: 1250, reservationStarts: 103,
  programmeStarts: 72, reserveStarts: 31, scope: A6_FRESHNESS_CAPACITY.scope,
  phaseMaxima: { ...A6_PROSPECTIVE_WINDOW_DESIGN.phaseMaxima, scopedGroups: [2, 2] } });
let root, ledger, journal, time, replies, seen, attack;
const events = () => fs.readFileSync(journal, "utf8").trim().split("\n").map(line => JSON.parse(line));
const input = (overrides = {}) => ({ root, record: record(), initialUrl, clock: () => time,
  wait: async ms => { time += ms; }, ...overrides });
const capture = overrides => createProspectiveRegistrationCaptureUnder(input(overrides));
beforeEach(() => {
  root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "prospective-integration-TEST-")));
  fs.chmodSync(root, 0o700); ledger = path.join(root, "TEST-acquisition-ledger.jsonl");
  journal = path.join(root, "TEST-integration-attempts.jsonl");
  fs.writeFileSync(ledger, baseline, { mode: 0o600 });
  time = Date.parse("2026-10-14T14:00:00.000Z"); replies = [{ status: 200, bytes: body }]; seen = []; attack = null;
  vi.spyOn(dns.promises, "lookup").mockImplementation(async hostname => {
    seen.push({ kind: "DNS", hostname, starts: readAcquisitionLedger(ledger).starts });
    attack?.();
    return [{ address: "8.8.8.8", family: 4 }];
  });
  vi.spyOn(https, "request").mockImplementation((options, callback) => {
    let pinned;
    options.lookup(options.hostname, { all: true }, (error, rows) => { expect(error).toBe(null); pinned = rows; });
    expect(pinned).toEqual([{ address: "8.8.8.8", family: 4 }]);
    seen.push({ kind: "HTTPS", options, starts: readAcquisitionLedger(ledger).starts });
    const request = new EventEmitter(), next = replies.shift() || { status: 200, bytes: body };
    request.destroy = error => queueMicrotask(() => request.emit("error", error));
    request.end = () => queueMicrotask(() => {
      const response = new PassThrough();
      response.statusCode = next.status; response.headers = { "content-type": "text/html", ...(next.location ? { location: next.location } : {}) };
      response.setTimeout = (_ms, timeout) => { if (next.timeout) queueMicrotask(timeout); };
      callback(response);
      expect(response.readableFlowing).not.toBe(true);
      seen.push({ kind: "HEADERS", types: events().map(row => row.type) });
      queueMicrotask(() => {
        if (next.error) response.destroy(new Error("TEST body failed"));
        else if (!next.timeout) response.end(next.bytes || Buffer.alloc(0));
      });
    });
    return request;
  });
});
afterEach(() => { vi.restoreAllMocks(); fs.rmSync(root, { recursive: true, force: true }); });
describe("finite pilot source registration is initial-only", () => {
  it.each(["pending", "missing-outcome", "torn"])("%s prior-window journal holds successor before DNS", async fault => {
    const { finitePilotWindowsForTest } = await import("./test-helpers/finite-pilot-window-fixture.mjs");
    const records = finitePilotWindowsForTest(); time = Date.parse(records[0].effectiveFrom) + 60000;
    const configuration = { root, records, initialUrl, clock: () => time, wait: async ms => { time += ms; } };
    await (await createProspectiveRegistrationCaptureUnder(configuration)).run();
    const retained = events(), prefix = fs.readFileSync(ledger), beforeDNS = seen.filter(x => x.kind === "DNS").length;
    if (fault === "torn") fs.appendFileSync(journal, '{"type":');
    else fs.writeFileSync(journal, retained.slice(0, fault === "pending" ? 2 : -1).map(row => JSON.stringify(row) + "\n").join(""));
    time = Date.parse(records[1].effectiveFrom) + 60000;
    await expect(createProspectiveRegistrationCaptureUnder(configuration)).rejects.toThrow(/unresolved|torn journal/);
    expect(fs.readFileSync(ledger)).toEqual(prefix);
    expect(seen.filter(x => x.kind === "DNS")).toHaveLength(beforeDNS);
  });
  it("original registration consumes one initial-window START and successor registration refuses before DNS", async () => {
    const { finitePilotWindowsForTest } = await import("./test-helpers/finite-pilot-window-fixture.mjs");
    const records = finitePilotWindowsForTest(); time = Date.parse(records[0].effectiveFrom) + 60000;
    const prepared = await createProspectiveRegistrationCaptureUnder({ root, records, initialUrl,
      clock: () => time, wait: async ms => { time += ms; } });
    expect((await prepared.run()).startsAdmitted).toBe(1);
    const prefix = fs.readFileSync(ledger), beforeDNS = seen.filter(x => x.kind === "DNS").length;
    time = Date.parse(records[1].effectiveFrom) + 60000;
    const next = await createProspectiveRegistrationCaptureUnder({ root, records, initialUrl,
      clock: () => time, wait: async ms => { time += ms; } });
    await expect(next.run()).rejects.toThrow("transport failed closed");
    expect(fs.readFileSync(ledger)).toEqual(prefix);
    expect(seen.filter(x => x.kind === "DNS")).toHaveLength(beforeDNS);
  });
  it("an uninvoked old permit cannot cross into a successor window", async () => {
    const { finitePilotWindowsForTest } = await import("./test-helpers/finite-pilot-window-fixture.mjs");
    const records = finitePilotWindowsForTest(); time = Date.parse(records[0].effectiveFrom) + 60000;
    const prepared = await createProspectiveRegistrationCaptureUnder({ root, records, initialUrl,
      clock: () => time, wait: async ms => { time += ms; } });
    time = Date.parse(records[1].effectiveFrom) + 60000;
    await expect(prepared.run()).rejects.toThrow("old window");
    expect(seen.filter(x => x.kind === "DNS")).toEqual([]);
    expect(fs.readFileSync(ledger)).toEqual(baseline);
  });
  it.each([403, 429])("programme-wide%s STOP persists through successor selection", async status => {
    const { finitePilotWindowsForTest } = await import("./test-helpers/finite-pilot-window-fixture.mjs");
    const records = finitePilotWindowsForTest(); time = Date.parse(records[0].effectiveFrom) + 60000;
    replies = [{ status, error: true }];
    const first = await createProspectiveRegistrationCaptureUnder({ root, records, initialUrl,
      clock: () => time, wait: async ms => { time += ms; } });
    await first.run().catch(() => {}); const before = fs.readFileSync(ledger);
    time = Date.parse(records[1].effectiveFrom) + 60000;
    const next = await createProspectiveRegistrationCaptureUnder({ root, records, initialUrl,
      clock: () => time, wait: async ms => { time += ms; } });
    await expect(next.run()).rejects.toThrow(/stopped|unresolved|transport failed closed/);
    expect(fs.readFileSync(ledger)).toEqual(before);
  });
});

describe("C100 original registration body under one held GENERAL window", () => {
  it("production registries stay empty and refuse before staging, state or transport", async () => {
    expect(RECORDED_PROSPECTIVE_REGISTRATION_ADOPTIONS).toEqual([]);
    const open = vi.spyOn(fs, "openSync"), mkdir = vi.spyOn(fs, "mkdirSync");
    await expect(createProspectiveRegistrationCapture({ initialUrl })).rejects.toMatchObject({ code: "ACQUISITION_WINDOW_NOT_AUTHORIZED" });
    expect(open).not.toHaveBeenCalled(); expect(mkdir).not.toHaveBeenCalled(); expect(seen).toEqual([]);
  });
  it("original ingress keeps complete original bytes and a genuine source-bound immutable receipt", async () => {
    const prepared = await capture(), result = await prepared.run();
    expect(result).toMatchObject({ actualSourceAuthority: false, startsAdmitted: 1,
      citation: { contentHash: hash(body), objectHash: hash(body), byteLength: body.length } });
    expect(seen.filter(row => ["DNS", "HTTPS"].includes(row.kind)).map(row => row.starts)).toEqual([885, 885]);
    expect(seen.find(row => row.kind === "HEADERS").types).toEqual(["REGISTRATION_CLAIM", "REQUEST", "HEADERS"]);
    const rows = events(), outcome = rows.at(-1);
    expect(rows.map(row => row.type)).toEqual(["REGISTRATION_CLAIM", "REQUEST", "HEADERS", "RESPONSE_BODY", "REGISTRATION_OUTCOME"]);
    expect(outcome).toMatchObject({ phase: "registrationPayPal", bodySha256: hash(body), byteLength: body.length,
      receiptSha256: result.citation.receiptHash, policySha256: PROSPECTIVE_TRANSPORT_POLICY_SHA256, schemaVersion: 1 });
    expect(outcome.windowId).toBe(record().windowId);
    expect(outcome.recordSha256).toMatch(/^[a-f0-9]{64}$/);
    const proofParent = path.join(process.cwd(), "tmp/C100-registration");
    fs.mkdirSync(proofParent, { recursive: true });
    const proofDirectory = fs.mkdtempSync(path.join(proofParent, "run-"));
    fs.writeFileSync(path.join(proofDirectory, "original-success-proof.json"), JSON.stringify({
      qualification: "TEST_ONLY_ORIGINAL_MOCK_NO_ACTUAL_CYCLE_CREDIT", originalBodySha256: hash(body),
      originalBodyByteLength: body.length, ledgerPrefixSha256: hash(fs.readFileSync(ledger).subarray(0, baseline.length)),
      windowOutcome: outcome, originalCitation: result.citation,
      stagedManifestRootHash: JSON.parse(fs.readFileSync(path.join(root, "registration-window-package/runtime-package-manifest-v19.1.json"))).rootHash,
    }, null, 2) + "\n", { flag: "wx", mode: 0o600 });
    const options = seen.find(row => row.kind === "HTTPS").options;
    expect(options).toMatchObject({ agent: false, rejectUnauthorized: true, method: "GET", port: 443,
      hostname: "www.paypal.com", path: new URL(initialUrl).pathname });
    expect(Object.keys(options.headers).sort()).toEqual(["accept", "accept-language", "user-agent"]);
    await expect(prepared.run()).rejects.toThrow(/one invocation/);
    await expect((await capture()).run()).rejects.toMatchObject({ code: "CANDIDATE_FETCH_FAILED" });
    expect(readAcquisitionLedger(ledger).starts).toBe(885);
  });
  it.each([403, 429])("header %s STOP survives body failure and blocks integration/registration after reopen", async status => {
    replies = [{ status, error: true }];
    await expect((await capture()).run()).rejects.toThrow();
    expect(events().map(row => row.type)).toEqual(["REGISTRATION_CLAIM", "REQUEST", "HEADERS", "STOP", "RESPONSE_BODY", "REGISTRATION_OUTCOME"]);
    expect(events().find(row => row.type === "RESPONSE_BODY")).toMatchObject({ status, complete: false, bytesSha256: null });
    await expect((await createProspectiveIntegrationCaptureUnder(input({ initialUrl: "https://account.adobe.com/plans" }))).run()).rejects.toThrow(/whole window stopped/);
    await expect((await capture({ initialUrl: onepay })).run()).rejects.toMatchObject({ code: "CANDIDATE_FETCH_FAILED" });
    expect(readAcquisitionLedger(ledger).starts).toBe(885);
  });
  it.each(["oversize", "timeout", "redirect-oversize", "redirect-cap"])("terminates %s without retry or a third START", async kind => {
    if (kind === "oversize") replies = [{ status: 200, bytes: Buffer.alloc(25 * 1024 * 1024 + 1, 65) }];
    if (kind === "timeout") replies = [{ status: 200, timeout: true }];
    if (kind === "redirect-oversize") replies = [{ status: 302, location: "/hop", bytes: Buffer.alloc(65537) }];
    if (kind === "redirect-cap") replies = [{ status: 302, location: "/hop", bytes: Buffer.from("redirect") },
      { status: 302, location: "/third", bytes: Buffer.from("redirect") }];
    await expect((await capture()).run()).rejects.toThrow();
    expect(readAcquisitionLedger(ledger).starts).toBe(kind === "redirect-cap" ? 886 : 885);
    await expect((await capture()).run()).rejects.toMatchObject({ code: "CANDIDATE_FETCH_FAILED" });
  });
  it("a real redirect stays in the same attempt with fixed GET and two STARTs", async () => {
    replies = [{ status: 302, location: "/hop", bytes: Buffer.from("redirect") }, { status: 200, bytes: body }];
    const result = await (await capture()).run();
    expect(result).toMatchObject({ startsAdmitted: 2, citation: { contentHash: hash(body) } });
    const starts = readAcquisitionLedger(ledger).records.slice(884);
    expect(starts.map(row => row.acquisition.ordinal)).toEqual([1, 2]);
    expect(new Set(starts.map(row => row.acquisition.attemptId)).size).toBe(1);
    expect(starts[1].acquisition.url).toBe("https://www.paypal.com/hop");
    expect(Date.parse(starts[1].at) - Date.parse(starts[0].at)).toBe(5000);
  });
  it("unknown/copied slots cannot mint permission; retained permission is spent", async () => {
    let retained;
    attack = () => {
      const slot = currentAccountedAdmission(); retained = slot;
      expect(prospectiveAccountedDispatch({ ...slot })).toBe(null);
      expect(() => consumeProspectiveAccountedDispatch({ ...slot })).toThrow(/spent or retired/);
      expect(prospectiveAccountedDispatch(slot).lookup).toBe(null);
    };
    await (await capture()).run();
    expect(prospectiveAccountedDispatch(retained).closed).toBe(true);
    expect(() => consumeProspectiveAccountedDispatch(retained)).toThrow(/spent or retired/);
    expect(readAcquisitionLedger(ledger).starts).toBe(885);
  });
  it.each(["method", "path", "agent", "tls", "headers", "lookup"])("forged %s cannot consume an original body dispatch", async kind => {
    attack = () => {
      const wrong = { agent: false, rejectUnauthorized: true, protocol: "https:", hostname: "www.paypal.com",
        port: 443, path: new URL(initialUrl).pathname, method: "GET", servername: "www.paypal.com",
        headers: { "user-agent": "CatalystCash-Catalog-Control/19.1", accept: "text/html,application/xhtml+xml;q=0.9,*/*;q=0.1",
          "accept-language": "en-US,en;q=0.9" }, lookup() {}, timeout: 45000 };
      if (kind === "method") wrong.method = "HEAD";
      if (kind === "path") wrong.path = "/unapproved";
      if (kind === "agent") wrong.agent = new https.Agent();
      if (kind === "tls") wrong.rejectUnauthorized = false;
      if (kind === "headers") wrong.headers.authorization = "TEST fake authority";
      if (kind === "lookup") {
        wrong.lookup = (_host, _options, callback) => callback(null, [{ address: "8.8.4.4", family: 4 }]);
        queueMicrotask(() => queueMicrotask(() => { expect(() => https.request(wrong, () => {})).toThrow(/original DNS pin/u); }));
      } else expect(() => https.request(wrong, () => {})).toThrow();
    };
    await expect((await capture()).run()).rejects.toThrow();
    expect(seen.filter(row => row.kind === "HTTPS")).toEqual([]);
    expect(readAcquisitionLedger(ledger).starts).toBe(885);
  });
  it("an unknown staged-hook identity cannot use another original slot", async () => {
    const prepared = await capture();
    const hook = await import(pathToFileURL(path.join(root, "registration-window-package/lib/registration-window-context.mjs")).href);
    attack = () => hook.withRegistrationIdentity(Object.freeze({}), () => {
      expect(() => https.request({}, () => {})).toThrow(/unissued body dispatch/u);
    });
    await expect(prepared.run()).rejects.toThrow();
    expect(seen.filter(row => row.kind === "HTTPS")).toEqual([]);
    expect(readAcquisitionLedger(ledger).starts).toBe(885);
  });
  it("header persistence failure destroys/refuses before producer callback and retains uncertainty", async () => {
    const prepared = await capture(), originalWrite = fs.writeSync;
    vi.spyOn(fs, "writeSync").mockImplementation((fd, bytes, ...rest) => {
      if (Buffer.isBuffer(bytes) && bytes.toString().includes('"type":"HEADERS"'))
        throw Object.assign(new Error("TEST durable header failure"), { code: "EIO" });
      return originalWrite(fd, bytes, ...rest);
    });
    await expect(prepared.run()).rejects.toThrow();
    expect(events().map(row => row.type)).toEqual(["REGISTRATION_CLAIM", "REQUEST"]);
    expect(JSON.parse(fs.readFileSync(path.join(ledger + ".lock", "owner.json"))).pending.prospectiveRegistration).toBe(true);
    expect(readAcquisitionLedger(ledger).starts).toBe(885);
  });
  it("pinned package drift refuses even with a rebuilt self-consistent manifest", async () => {
    const prepared = await capture(), runtime = path.join(root, "registration-window-package");
    fs.appendFileSync(path.join(runtime, "lib/candidate-capture.mjs"), "\n// TEST mutation\n");
    const verifier = await import(pathToFileURL(path.join(runtime, "lib/runtime-package-integrity.mjs")).href);
    fs.writeFileSync(path.join(runtime, "runtime-package-manifest-v19.1.json"), JSON.stringify(verifier.buildRuntimePackageManifest(runtime), null, 2) + "\n");
    await expect(prepared.run()).rejects.toThrow(/inventory drift/);
    expect(seen).toEqual([]); expect(readAcquisitionLedger(ledger).starts).toBe(884);
  });
  it("reused package refuses matching proof-spec source/staged drift and rebuilt manifest", async () => {
    await capture();
    const runtime = path.join(root, "registration-window-package");
    const sourceFile = path.resolve("scripts/freshness-pilot-proof-spec.mjs");
    const originalRead = fs.readFileSync;
    const originalBytes = originalRead(sourceFile);
    const changed = Buffer.concat([originalBytes, Buffer.from("\n// TEST matching proof-spec drift\n")]);
    fs.writeFileSync(path.join(runtime, "lib/pilot-proof-spec.mjs"), changed);
    const verifier = await import(pathToFileURL(path.join(runtime, "lib/runtime-package-integrity.mjs")).href);
    fs.writeFileSync(path.join(runtime, "runtime-package-manifest-v19.1.json"),
      JSON.stringify(verifier.buildRuntimePackageManifest(runtime), null, 2) + "\n");
    vi.spyOn(fs, "readFileSync").mockImplementation((file, ...options) => {
      if (file === sourceFile) return options[0] === "utf8" ? changed.toString("utf8") : changed;
      return originalRead(file, ...options);
    });
    await expect(capture()).rejects.toThrow(/implementation closure drift: scripts\/freshness-pilot-proof-spec.mjs/u);
    expect(seen).toEqual([]); expect(readAcquisitionLedger(ledger).starts).toBe(884);
    expect(fs.existsSync(journal)).toBe(false);
    expect(originalRead(sourceFile).equals(originalBytes)).toBe(true);
  });
  it("pending body survives reopen and blocks every other phase", async () => {
    await (await capture()).run();
    const rows = events().slice(0, 3);
    fs.writeFileSync(journal, rows.map(row => JSON.stringify(row)).join("\n") + "\n");
    await expect((await createProspectiveIntegrationCaptureUnder(input({ initialUrl: "https://account.adobe.com/plans" }))).run()).rejects.toThrow(/response unresolved/);
    await expect((await capture({ initialUrl: onepay })).run()).rejects.toMatchObject({ code: "CANDIDATE_FETCH_FAILED" });
    expect(readAcquisitionLedger(ledger).starts).toBe(885);
    const child = spawnSync(process.execPath, ["--input-type=module", "-e", `
      import { createProspectiveIntegrationCaptureUnder, readAcquisitionLedger } from "./scripts/acquisition-grant-ledger.mjs";
      import dns from "node:dns"; import https from "node:https";
      dns.promises.lookup = () => { throw Error("TEST unexpected DNS"); };
      https.request = () => { throw Error("TEST unexpected HTTPS"); };
      const input = JSON.parse(process.argv[1]);
      input.clock = () => ${time}; input.wait = async () => {};
      try { await (await createProspectiveIntegrationCaptureUnder(input)).run(); process.exit(2); }
      catch (error) { console.log(JSON.stringify({ code: error.code, starts: readAcquisitionLedger(input.root + "/TEST-acquisition-ledger.jsonl").starts })); }
    `, JSON.stringify({ root, record: record(), initialUrl: "https://account.adobe.com/plans" })],
      { cwd: process.cwd(), encoding: "utf8" });
    expect(child.status).toBe(0);
    expect(JSON.parse(child.stdout)).toEqual({ code: "ACQUISITION_WINDOW_REFUSED", starts: 885 });
  });
  it("registration-only package remains outside accepted ordinary native/FULL/SCOPED roots", async () => {
    await capture();
    const { verifyAcceptedNativeRuntimeRoot } = await import("./rewards-native-record-consumer-compiler.mjs");
    expect(() => verifyAcceptedNativeRuntimeRoot(path.join(root, "registration-window-package"))).toThrow(/native verifier bytes drift.*secure-transport/u);
  });
  it.each(["symlink", "hardlink"])("TEST state %s cannot point the original ledger outside its private tree", async kind => {
    const prepared = await capture(), state = path.join(root, "registration-window-state");
    fs.mkdirSync(state, { mode: 0o700 });
    const sentinel = path.join(root, "TEST-untouched-sentinel");
    fs.writeFileSync(sentinel, "TEST do not open", { mode: 0o600 });
    const database = path.join(state, "catalog-control.sqlite");
    if (kind === "symlink") fs.symlinkSync(sentinel, database); else fs.linkSync(sentinel, database);
    await expect(prepared.run()).rejects.toThrow(/private canonical TEST state file/u);
    expect(fs.readFileSync(sentinel, "utf8")).toBe("TEST do not open");
    expect(readAcquisitionLedger(ledger).starts).toBe(884); expect(seen).toEqual([]);
  });
  it("expired original grants remain unusable and cannot be renewed by this adapter", () => {
    expect(() => registrationAuthorizationFor({ authorizations: REGISTRATION_CAPTURE_AUTHORIZATIONS,
      sourceUrl: initialUrl, registrationPolicyHash: "6b3d95ce0986bf74ccaf742a8d2518de43ecfa0342b77faabd40d2ce02c22ebf",
      now: new Date(time) })).toThrow();
  });
});
