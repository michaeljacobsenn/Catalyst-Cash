import crypto from "node:crypto";
import dns from "node:dns";
import fs from "node:fs";
import https from "node:https";
import os from "node:os";
import path from "node:path";
import { EventEmitter } from "node:events";
import { spawn } from "node:child_process";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createProspectiveIntegrationCapture, createProspectiveIntegrationCaptureUnder,
  readAcquisitionLedger, currentAccountedAdmission, prospectiveAccountedDispatch, createAccountedRequestScheduler } from "./acquisition-grant-ledger.mjs";
import { RECORDED_PROSPECTIVE_INTEGRATION_ADOPTIONS } from "./acquisition-prospective-integration.mjs";
import { RECORDED_PROSPECTIVE_ACQUISITION_WINDOWS, validateProspectiveWindowLedger } from "./acquisition-prospective-window.mjs";
import { PROSPECTIVE_TRANSPORT_POLICY_SHA256, PROSPECTIVE_TRANSPORT_POLICY } from "./acquisition-prospective-transport-policy.mjs";
import { A6_FRESHNESS_CAPACITY, A6_PROSPECTIVE_WINDOW_DESIGN, A6_PROSPECTIVE_WINDOW_RECORD_TYPE,
  A6_PROSPECTIVE_WINDOW_DECISION } from "../shared/a6FreshnessCapacity.js";
const baseline = fs.readFileSync(new URL("./test-fixtures/approved-ledger-prefix-884.jsonl", import.meta.url));
const initialUrl = "https://account.adobe.com/plans";
const anotherUrl = "https://account.microsoft.com/services";
const record = () => ({ schemaVersion: 1, type: A6_PROSPECTIVE_WINDOW_RECORD_TYPE,
  windowId: "approved-prospective-freshness-window-C96-TEST", approvalDecision: A6_PROSPECTIVE_WINDOW_DECISION,
  approvalReference: "TEST ONLY hypothetical source and operating decision, never a human approval.",
  approvalReceiptSha256: "a".repeat(64), transportPolicySha256: PROSPECTIVE_TRANSPORT_POLICY_SHA256,
  approvedAt: "2026-10-14T13:00:00.000Z", effectiveFrom: "2026-10-14T13:00:00.000Z", expiresAt: "2026-10-15T13:00:00.000Z",
  ledgerPath: A6_FRESHNESS_CAPACITY.ledgerPath, baselineLines: 884, baselineStarts: 884,
  baselineSha256: A6_PROSPECTIVE_WINDOW_DESIGN.baselineSha256, baselineProgrammeStarts: 0,
  sourceIntakeSha256: A6_PROSPECTIVE_WINDOW_DESIGN.sourceIntakeSha256,
  cancellationUrlSetSha256: A6_PROSPECTIVE_WINDOW_DESIGN.cancellationUrlSetSha256,
  operatingCeilingBefore: 913, operatingCeiling: 1133, globalCeiling: 1250, reservationStarts: 103,
  programmeStarts: 72, reserveStarts: 31, scope: A6_FRESHNESS_CAPACITY.scope,
  phaseMaxima: { ...A6_PROSPECTIVE_WINDOW_DESIGN.phaseMaxima, scopedGroups: [2, 2] } });
let root, ledger, journal, time, responses, seen, children;
beforeEach(() => {
  root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "prospective-integration-TEST-")));
  fs.chmodSync(root, 0o700); ledger = path.join(root, "TEST-acquisition-ledger.jsonl");
  journal = path.join(root, "TEST-integration-attempts.jsonl");
  fs.writeFileSync(ledger, baseline, { mode: 0o600 });
  time = Date.parse("2026-10-14T14:00:00.000Z"); responses = [{ status: 200 }]; seen = []; children = [];
  vi.spyOn(dns.promises, "lookup").mockImplementation(async hostname => {
    seen.push({ kind: "DNS", host: hostname, starts: readAcquisitionLedger(ledger).starts });
    return [{ address: "8.8.8.8", family: 4 }];
  });
  vi.spyOn(https, "request").mockImplementation((url, options, callback) => {
    seen.push({ kind: "HTTPS", url, method: options.method, starts: readAcquisitionLedger(ledger).starts, options });
    const request = new EventEmitter();
    request.end = () => queueMicrotask(() => {
      const next = responses.shift() || { status: 200 };
      if (next.error) { request.emit("error", new Error("TEST connection failed")); return; }
      callback({ statusCode: next.status, headers: next.location ? { location: next.location } : {}, destroy() {} });
    });
    return request;
  });
});
afterEach(() => {
  for (const child of children) if (child.exitCode === null) child.kill("SIGKILL");
  vi.restoreAllMocks(); fs.rmSync(root, { recursive: true, force: true });
});
const input = (overrides = {}) => ({ root, record: record(), initialUrl, clock: () => time,
  wait: async ms => { time += ms; }, ...overrides });
const capture = overrides => createProspectiveIntegrationCaptureUnder(input(overrides));
const events = () => fs.readFileSync(journal, "utf8").trim().split("\n").map(line => JSON.parse(line));
const hash = bytes => crypto.createHash("sha256").update(bytes).digest("hex");

describe("C96 original locked prospective integration path (TEST only)", () => {
  it("production has no authenticated adoption and refuses before operational file/network access", async () => {
    expect(RECORDED_PROSPECTIVE_ACQUISITION_WINDOWS).toEqual([]);
    expect(RECORDED_PROSPECTIVE_INTEGRATION_ADOPTIONS).toEqual([]);
    expect(Object.isFrozen(RECORDED_PROSPECTIVE_INTEGRATION_ADOPTIONS)).toBe(true);
    const open = vi.spyOn(fs, "openSync");
    await expect(createProspectiveIntegrationCapture({ initialUrl })).rejects.toMatchObject({ code: "ACQUISITION_WINDOW_NOT_AUTHORIZED" });
    expect(open).not.toHaveBeenCalled(); expect(seen).toEqual([]);
    await expect(createProspectiveIntegrationCapture({ initialUrl, record: record(), root })).rejects.toThrow();
    expect(open).not.toHaveBeenCalled();
  });
  it("rejects proxy/getter/foreign authority inputs without invoking their hooks", async () => {
    let hooks = 0;
    const proxy = new Proxy({}, { getPrototypeOf() { hooks++; throw Error("hook"); }, ownKeys() { hooks++; throw Error("hook"); } });
    await expect(createProspectiveIntegrationCapture(proxy)).rejects.toThrow();
    const getter = { get initialUrl() { hooks++; return initialUrl; } };
    await expect(createProspectiveIntegrationCapture(getter)).rejects.toThrow();
    await expect(capture({ record: proxy })).rejects.toThrow();
    expect(hooks).toBe(0); expect(seen).toEqual([]); expect(fs.existsSync(journal)).toBe(false);
  });
  it.each(["foreign", "public", "alias", "replaced", "ledger-replaced"])("refuses %s TEST identity", async kind => {
    if (kind === "foreign") await expect(capture({ root: path.dirname(A6_FRESHNESS_CAPACITY.ledgerPath) })).rejects.toThrow();
    if (kind === "public") { fs.chmodSync(root, 0o755); await expect(capture()).rejects.toThrow(); }
    if (kind === "alias") {
      const alias = root + "-alias"; fs.symlinkSync(root, alias);
      try { await expect(capture({ root: alias })).rejects.toThrow(); } finally { fs.unlinkSync(alias); }
    }
    if (kind === "replaced") {
      const prepared = await capture(), old = root + "-old";
      fs.renameSync(root, old); fs.mkdirSync(root, { mode: 0o700 });
      try { await expect(prepared.run()).rejects.toThrow(); } finally {
        fs.rmSync(root, { recursive: true }); fs.renameSync(old, root);
      }
    }
    if (kind === "ledger-replaced") {
      const prepared = await capture(); fs.renameSync(ledger, ledger + "-old"); fs.writeFileSync(ledger, baseline, { mode: 0o600 });
      await expect(prepared.run()).rejects.toThrow();
    }
    expect(seen).toEqual([]); expect(fs.existsSync(journal)).toBe(false);
  });
  it("appends exactly one typed START before original DNS/HTTPS and preserves baseline/reservation attribution", async () => {
    const result = await (await capture()).run();
    expect(result).toMatchObject({ status: 200, method: "HEAD", startsAdmitted: 1, actualSourceAuthority: false });
    expect(seen.map(row => row.starts)).toEqual([885, 885]);
    const bytes = fs.readFileSync(ledger);
    expect(hash(bytes.subarray(0, baseline.length))).toBe(hash(baseline));
    expect(readAcquisitionLedger(ledger)).toMatchObject({ starts: 885, malformed: 0 });
    expect(events().map(row => row.type)).toEqual(["CLAIM", "REQUEST", "RESPONSE"]);
    const row = readAcquisitionLedger(ledger).records.at(-1);
    expect(row.acquisition).toMatchObject({ phase: "integration", initialUrl, url: initialUrl,
      policySha256: PROSPECTIVE_TRANSPORT_POLICY_SHA256, ordinal: 1 });
    expect(seen[1].options).toMatchObject({ agent: false, rejectUnauthorized: true, autoSelectFamily: false });
    expect(fs.statSync(journal).mode & 0o777).toBe(0o600);
  });
  it("completion and fresh invocation cannot retry a durably claimed target", async () => {
    const prepared = await capture(); await prepared.run();
    const bytes = fs.readFileSync(ledger), history = fs.readFileSync(journal);
    await expect(prepared.run()).rejects.toThrow(/one invocation/);
    await expect((await capture()).run()).rejects.toThrow(/already attempted/);
    expect(fs.readFileSync(ledger).equals(bytes)).toBe(true); expect(fs.readFileSync(journal).equals(history)).toBe(true);
  });
  it("a real response Location alone continues the same attempt and fixed method, one START per hop", async () => {
    responses = [{ status: 302, location: "/plans?hop=2" }, { status: 200 }];
    const result = await (await capture()).run();
    expect(result).toMatchObject({ status: 200, redirectCount: 1, startsAdmitted: 2 });
    const rows = readAcquisitionLedger(ledger).records.slice(884);
    expect(rows.map(row => row.acquisition.ordinal)).toEqual([1, 2]);
    expect(new Set(rows.map(row => row.acquisition.attemptId)).size).toBe(1);
    expect(rows[1].acquisition.url).toBe(initialUrl + "?hop=2");
    expect(Date.parse(rows[1].at) - Date.parse(rows[0].at)).toBe(5000);
    expect(seen.filter(row => row.kind === "HTTPS").map(row => row.method)).toEqual(["HEAD", "HEAD"]);
  });
  it("a retained GET target never falls back or retries its failure", async () => {
    const getUrl = "https://www.amazon.com/mc"; responses = [{ status: 404 }];
    const result = await (await capture({ initialUrl: getUrl })).run();
    expect(result).toMatchObject({ method: "GET", status: 404, startsAdmitted: 1 });
    expect(seen[1].options.headers.range).toBe("bytes=0-4095");
    await expect((await capture({ initialUrl: getUrl })).run()).rejects.toThrow(/already attempted/);
  });
  it.each([403, 429])("durably stops the whole window on %s, including another target after restart", async status => {
    responses = [{ status }]; await (await capture()).run();
    expect(events().map(row => row.type)).toEqual(["CLAIM", "REQUEST", "STOP", "RESPONSE"]);
    const bytes = fs.readFileSync(ledger), history = fs.readFileSync(journal);
    await expect((await capture({ initialUrl: anotherUrl })).run()).rejects.toThrow(/whole window stopped/);
    expect(fs.readFileSync(ledger).equals(bytes)).toBe(true); expect(fs.readFileSync(journal).equals(history)).toBe(true);
  });
  it.each(["private-dns", "connection", "foreign-redirect", "seventh-hop"])("terminates %s without another unapproved request", async kind => {
    if (kind === "private-dns") dns.promises.lookup.mockImplementation(async () => [{ address: "127.0.0.1", family: 4 }]);
    if (kind === "connection") responses = [{ error: true }];
    if (kind === "foreign-redirect") responses = [{ status: 302, location: "https://foreign.example/other" }];
    if (kind === "seventh-hop") responses = Array.from({ length: 6 }, (_, i) => ({ status: 302, location: "/plans?hop=" + (i + 2) }));
    const prepared = await capture();
    if (["private-dns", "connection"].includes(kind)) await expect(prepared.run()).rejects.toThrow();
    else {
      const result = await prepared.run(); expect(result.startsAdmitted).toBe(kind === "seventh-hop" ? 6 : 1);
    }
    await expect((await capture()).run()).rejects.toThrow(/already attempted/);
    expect(readAcquisitionLedger(ledger).starts).toBe(kind === "seventh-hop" ? 890 : 885);
  });
  it("expiry and clock rollback refuse new STARTs and a rolled-back clock cannot reopen a durable lapse", async () => {
    time = Date.parse(record().expiresAt);
    await expect((await capture()).run()).rejects.toThrow(/not open/);
    expect(readAcquisitionLedger(ledger).starts).toBe(884); expect(seen).toEqual([]);
    time = Date.parse("2026-10-14T14:00:00.000Z");
    await expect((await capture()).run()).rejects.toThrow(/not open/);
    expect(fs.existsSync(journal)).toBe(false);
  });
  it("clock rollback within a window is refused rather than skipping durable pacing", async () => {
    await (await capture()).run(); time -= 1;
    await expect((await capture({ initialUrl: anotherUrl })).run()).rejects.toThrow(/rollback/);
    expect(readAcquisitionLedger(ledger).starts).toBe(885);
  });
  it.each(["path", "method", "headers", "agent", "tls", "lookup", "proxy"])("exact dispatch refuses a hostile %s call from the DNS context", async kind => {
    let hooks = 0;
    dns.promises.lookup.mockImplementation(async _hostname => {
      const slot = currentAccountedAdmission();
      const options = { method: "HEAD", signal: AbortSignal.timeout(1000), autoSelectFamily: false, maxHeaderSize: 65536,
        lookup: () => {}, agent: false, rejectUnauthorized: true,
        headers: { accept: "text/html,application/xhtml+xml,application/pdf;q=0.9,*/*;q=0.1",
          "user-agent": "CatalystCash-CancellationLinkAudit/1.0 (+https://catalystcash.app)" } };
      const bound = prospectiveAccountedDispatch(slot);
      expect(Object.isFrozen(bound)).toBe(true);
      expect(bound.url).toBe(initialUrl);
      if (kind === "method") options.method = "GET";
      if (kind === "headers") options.headers.authorization = "TEST placeholder";
      if (kind === "agent") options.agent = {};
      if (kind === "tls") options.rejectUnauthorized = false;
      if (kind === "lookup") options.lookup = () => {};
      const actual = kind === "proxy" ? new Proxy(options, { get() { hooks++; throw Error("hook"); } }) : options;
      expect(() => https.request(kind === "path" ? initialUrl + "/foreign" : initialUrl, actual, () => {})).toThrow();
      expect(hooks).toBe(0);
      return [{ address: "8.8.8.8", family: 4 }];
    });
    await expect((await capture()).run()).rejects.toThrow();
    expect(seen.filter(row => row.kind === "HTTPS")).toEqual([]);
    expect(readAcquisitionLedger(ledger).starts).toBe(885);
  });
  it.each(["short", "append-failure", "fsync-failure"])("original START persistence handles %s before any DNS", async kind => {
    const realWrite = fs.writeSync, realSync = fs.fsyncSync; let first = true;
    const ledgerIno = fs.statSync(ledger).ino;
    if (kind !== "fsync-failure") vi.spyOn(fs, "writeSync").mockImplementation((fd, data, ...rest) => {
      if (fs.fstatSync(fd).ino === ledgerIno && first) {
        first = false;
        if (kind === "append-failure") { realWrite(fd, data, rest[0], 9); throw Object.assign(Error("TEST no space"), { code: "ENOSPC" }); }
        return realWrite(fd, data, rest[0], 9);
      }
      return realWrite(fd, data, ...rest);
    });
    else vi.spyOn(fs, "fsyncSync").mockImplementation(fd => {
      if (fs.fstatSync(fd).ino === ledgerIno) throw Error("TEST ledger fsync failed");
      return realSync(fd);
    });
    const prepared = await capture();
    if (kind === "short") {
      await prepared.run(); expect(readAcquisitionLedger(ledger)).toMatchObject({ starts: 885, malformed: 0 });
    } else {
      await expect(prepared.run()).rejects.toThrow(); expect(seen).toEqual([]);
      expect(fs.existsSync(ledger + ".lock")).toBe(true);
      expect(JSON.parse(fs.readFileSync(path.join(ledger + ".lock", "owner.json"))).pending).toBeTruthy();
    }
  });
  it("response journaling failure retains the original lock and uncertainty after one START", async () => {
    const realSync = fs.fsyncSync;
    vi.spyOn(fs, "fsyncSync").mockImplementation(fd => {
      if (fs.existsSync(journal) && fs.fstatSync(fd).ino === fs.statSync(journal).ino
        && fs.readFileSync(journal, "utf8").includes('"type":"RESPONSE"')) throw Error("TEST response fsync failed");
      return realSync(fd);
    });
    await expect((await capture()).run()).rejects.toThrow(/fsync/);
    expect(readAcquisitionLedger(ledger).starts).toBe(885);
    const owner = JSON.parse(fs.readFileSync(path.join(ledger + ".lock", "owner.json")));
    expect(owner.pending).toMatchObject({ prospectiveJournal: true, ordinal: 1 });
  });
  it.each(["torn", "missing", "public", "hardlink"])("journal %s cannot reset claimed usage", async kind => {
    await (await capture()).run();
    if (kind === "torn") fs.appendFileSync(journal, "{");
    if (kind === "missing") fs.unlinkSync(journal); // Disposable TEST only; no operational evidence is removed.
    if (kind === "public") fs.chmodSync(journal, 0o644);
    if (kind === "hardlink") fs.linkSync(journal, journal + "-alias");
    await expect((await capture({ initialUrl: anotherUrl })).run()).rejects.toThrow();
    expect(readAcquisitionLedger(ledger).starts).toBe(885);
  });
  it("later legacy usage remains charged and cannot become prospective window history", async () => {
    const later = Array.from({ length: 249 }, () => ({ type: "START", at: "2026-10-14T13:30:00.000Z",
      campaign: "TEST:GENERAL", host: "public.example", transport: "TEST" }));
    fs.appendFileSync(ledger, later.map(row => JSON.stringify(row)).join("\n") + "\n");
    await expect((await capture()).run()).rejects.toMatchObject({ code: "ACQUISITION_WINDOW_INVALID" });
    expect(readAcquisitionLedger(ledger).starts).toBe(1133); expect(seen).toEqual([]);
  });
  it("private host identity rejects raw hostname substitution before DNS", async () => {
    dns.promises.lookup.mockImplementation(async () => {
      const slot = currentAccountedAdmission();
      slot.hostname = "foreign.example";
      expect(() => dns.lookup("foreign.example", () => {})).toThrow(/not an admitted transport/);
      return [{ address: "8.8.8.8", family: 4 }];
    });
    const realLookup = vi.spyOn(dns, "lookup");
    await expect((await capture()).run()).rejects.toThrow();
    expect(realLookup).not.toHaveBeenCalled();
    expect(seen.filter(row => row.kind === "HTTPS")).toEqual([]);
    expect(readAcquisitionLedger(ledger).starts).toBe(885);
  });
  it("retired async contexts cannot revive old private permission after guard reinstallation", async () => {
    let releaseTail, tail, oldSlot;
    const gate = new Promise(resolve => { releaseTail = resolve; });
    const firstRequest = https.request.getMockImplementation();
    https.request.mockImplementation((...args) => {
      oldSlot = currentAccountedAdmission();
      tail = (async () => {
        await gate;
        expect(currentAccountedAdmission()).toBe(oldSlot);
        oldSlot.closed = false; oldSlot.consumed = false; oldSlot.connections = 0;
        const retired = prospectiveAccountedDispatch(oldSlot);
        expect(retired).toMatchObject({ closed: true, consumed: true });
        expect(Object.isFrozen(retired)).toBe(true);
        expect(() => dns.lookup(retired.hostname, () => {})).toThrow();
        expect(() => https.request(retired.url, { method: retired.method }, () => {})).toThrow();
      })();
      return firstRequest(...args);
    });
    await (await capture()).run();
    expect(prospectiveAccountedDispatch(oldSlot).closed).toBe(true);
    https.request.mockImplementation(firstRequest);
    dns.promises.lookup.mockImplementation(async () => {
      releaseTail(); await tail; return [{ address: "8.8.8.8", family: 4 }];
    });
    await expect((await capture({ initialUrl: anotherUrl })).run()).rejects.toThrow();
    await tail;
    expect(seen.filter(row => row.kind === "HTTPS")).toHaveLength(1);
    expect(readAcquisitionLedger(ledger).starts).toBe(886); // One first START plus one genuine second admission; zero replay STARTs.
  });
  it("a genuine fresh slot succeeds after the first slot is permanently retired", async () => {
    await (await capture()).run(); time += 5000;
    const next = await (await capture({ initialUrl: anotherUrl })).run();
    expect(next).toMatchObject({ status: 200, startsAdmitted: 1, actualSourceAuthority: false });
    expect(seen.filter(row => row.kind === "HTTPS")).toHaveLength(2);
    expect(readAcquisitionLedger(ledger).starts).toBe(886);
  });
  it("phase237 is an independent ceiling even with global/operating headroom", async () => {
    const window = record(), recordSha256 = validateProspectiveWindowLedger(window, baseline, window.ledgerPath).recordSha256;
    const targets = PROSPECTIVE_TRANSPORT_POLICY.targets.filter(target => target.phase === "integration" && target.initialUrl !== initialUrl);
    const rows = [], history = []; let index = 0;
    for (const target of targets) {
      if (index >= 237) break;
      const count = Math.min(6, 237 - index), attemptId = (index + 1).toString(16).padStart(32, "0");
      const campaign = "prospective-integration/v1:" + window.windowId + ":" + hash(target.initialUrl);
      const claimAt = new Date(Date.parse(window.effectiveFrom) + index * 5000).toISOString();
      history.push({ type: "CLAIM", at: claimAt, windowId: window.windowId, recordSha256, attemptId, initialUrl: target.initialUrl });
      for (let ordinal = 1; ordinal <= count; ordinal++) {
        const at = new Date(Date.parse(window.effectiveFrom) + index++ * 5000).toISOString();
        const row = { type: "START", at, campaign, host: new URL(target.initialUrl).hostname,
          transport: "accounted:" + attemptId + ":" + ordinal,
          acquisition: { schemaVersion: 1, windowId: window.windowId, recordSha256,
            policySha256: PROSPECTIVE_TRANSPORT_POLICY_SHA256, phase: "integration", initialUrl: target.initialUrl,
            url: target.initialUrl, method: target.method, attemptId, ordinal } };
        rows.push(row);
        history.push({ type: "REQUEST", at, windowId: window.windowId, recordSha256, record: row });
        history.push({ type: "RESPONSE", at, windowId: window.windowId, recordSha256, attemptId, ordinal,
          status: ordinal === count ? 200 : 302, nextUrl: ordinal === count ? null : target.initialUrl });
      }
    }
    fs.appendFileSync(ledger, rows.map(row => JSON.stringify(row)).join("\n") + "\n");
    fs.writeFileSync(journal, history.map(row => JSON.stringify(row)).join("\n") + "\n", { mode: 0o600 });
    expect(readAcquisitionLedger(ledger).starts).toBe(1121);
    await expect((await capture()).run()).rejects.toThrow(/phase/);
    expect(readAcquisitionLedger(ledger).starts).toBe(1121); expect(seen).toEqual([]);
  });
  it("caller phase/programme fields cannot mint a permit or lift the old generic ledger ceiling", async () => {
    for (const field of ["phase", "campaign", "programme", "resolver", "ledgerPath"])
      await expect(createProspectiveIntegrationCaptureUnder({ ...input(), [field]: "TEST forged" })).rejects.toThrow();
    await (await capture()).run();
    const bytes = fs.readFileSync(ledger);
    expect(() => createAccountedRequestScheduler({ ledgerPath: ledger, campaign: "TEST legacy",
      attemptId: "f".repeat(32), maximumStarts: 1 })).toThrow(/does not fit/);
    expect(fs.readFileSync(ledger).equals(bytes)).toBe(true);
  });
  it("a forged policy/window START or a wrong TEST policy never becomes admission", async () => {
    await expect(capture({ record: { ...record(), transportPolicySha256: "b".repeat(64) } })).rejects.toThrow();
    await (await capture()).run();
    const row = readAcquisitionLedger(ledger).records.at(-1);
    const forged = { ...row, acquisition: { ...row.acquisition, windowId: "approved-prospective-freshness-window-FOREIGN" } };
    fs.appendFileSync(ledger, JSON.stringify(forged) + "\n");
    await expect((await capture({ initialUrl: anotherUrl })).run()).rejects.toThrow(/foreign/);
    expect(readAcquisitionLedger(ledger).starts).toBe(886);
  });
  it("a real child death leaves a window-wide pending barrier for another process and target", async () => {
    const moduleUrl = new URL("./acquisition-grant-ledger.mjs", import.meta.url).href;
    const ready = path.join(root, "TEST-child-ready");
    const childScript = `import fs from "node:fs"; import dns from "node:dns"; import https from "node:https";
import { createProspectiveIntegrationCaptureUnder } from ${JSON.stringify(moduleUrl)};
dns.promises.lookup = async () => { fs.writeFileSync(${JSON.stringify(ready)}, "admitted"); await new Promise(() => {}); };
https.request = () => { throw Error("must not dispatch"); };
const input = ${JSON.stringify(input({ clock: undefined, wait: undefined }))};
input.clock = () => ${time}; input.wait = async () => {};
const capture = await createProspectiveIntegrationCaptureUnder(input);
setInterval(() => {}, 1000); await capture.run();`;
    const child = spawn(process.execPath, ["--input-type=module", "-e", childScript], { stdio: ["ignore", "pipe", "pipe"] });
    children.push(child); let stderr = ""; child.stderr.on("data", data => { stderr += data; });
    const deadline = Date.now() + 5000;
    while (!fs.existsSync(ready) && child.exitCode === null && Date.now() < deadline) await new Promise(resolve => setTimeout(resolve, 10));
    expect(stderr).toBe(""); expect(fs.existsSync(ready)).toBe(true);
    await expect((await capture({ initialUrl: anotherUrl })).run()).rejects.toThrow(/response unresolved/);
    child.kill("SIGKILL"); await new Promise(resolve => child.once("close", resolve));
    await expect((await capture({ initialUrl: anotherUrl })).run()).rejects.toThrow(/response unresolved/);
    expect(readAcquisitionLedger(ledger).starts).toBe(885);
    expect(events().map(row => row.type)).toEqual(["CLAIM", "REQUEST"]);
    expect(seen).toEqual([]);
  });
});
