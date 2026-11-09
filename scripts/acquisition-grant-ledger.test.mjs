// The accounting that stands between a bounded grant and an overspend.
//
// These cases run offline. That is not a limitation here, it is the point: the
// ledger records a start *before* the socket is opened, so a request that never
// connects still consumes the grant. Counting only successes would let a failing
// host be retried without limit, which is exactly how a ceiling is lost.
//
// The ceiling itself is asserted to be unreachable from outside — no argument,
// no environment variable, no option raises it — because a ceiling a caller can
// lift is not a ceiling.

import { execFileSync } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import https from "node:https";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { EXECUTABLE_INPUTS, executableInputSourceBytes } from "./disposable-governed-tuple.mjs";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import {
  GRANT_CEILINGS,
  LEDGER_ENVIRONMENT_VARIABLE,
  acquisitionState,
  installAcquisitionAccounting,
  readAcquisitionLedger,
  validateAcquisitionRecord,
  createAccountedRequestScheduler,
} from "./acquisition-grant-ledger.mjs";

let directory;
let ledgerPath;
let installed;

// An address nothing answers on, so every attempt fails fast without leaving the
// machine. What is being asserted is the accounting, not the transport.
const DEAD = "https://127.0.0.1:1/";

beforeEach(() => {
  directory = fs.mkdtempSync(path.join(os.tmpdir(), "acquisition-ledger-"));
  ledgerPath = path.join(directory, "acquisition-ledger.jsonl");
  installed = null;
});

afterEach(() => {
  installed?.restore();
  fs.rmSync(directory, { recursive: true, force: true });
});

function install(overrides = {}) {
  installed = installAcquisitionAccounting({ ledgerPath, campaign: "test", ...overrides });
  return installed;
}

/**
 * One counted attempt. `redirect: "manual"` is not incidental — the wrapper
 * refuses any other mode, because undici follows redirects below it and those
 * hops would never be counted.
 */
async function attempt(url = DEAD) {
  try {
    await fetch(url, { redirect: "manual" });
  } catch (error) {
    if (error?.code?.startsWith("ACQUISITION_")) throw error;
    // The connection failing is expected; the start is what matters.
  }
}

describe("the granted ceilings are fixed", () => {
  it("states the grant exactly and exposes no way to raise it", () => {
    expect(GRANT_CEILINGS).toEqual({ requestStarts: 300, browserSeconds: 1800 });
    expect(Object.isFrozen(GRANT_CEILINGS)).toBe(true);
    // No option is honoured for either ceiling.
    const ledger = install({ requestStarts: 5000, browserSeconds: 5000, ceilings: { requestStarts: 9 } });
    expect(ledger.state().ceilings).toEqual({ requestStarts: 300, browserSeconds: 1800 });
  });

  it("refuses to run at all without a cumulative ledger to count into", () => {
    const previous = process.env[LEDGER_ENVIRONMENT_VARIABLE];
    delete process.env[LEDGER_ENVIRONMENT_VARIABLE];
    try {
      expect(() => installAcquisitionAccounting({ ledgerPath: undefined }))
        .toThrow(/must name the cumulative grant ledger/);
    } finally {
      if (previous !== undefined) process.env[LEDGER_ENVIRONMENT_VARIABLE] = previous;
    }
  });

  it("validates the campaign before installing wrappers or creating accounting", () => {
    const original = [https.request, https.get, http.request, http.get, globalThis.fetch];
    for (const campaign of ["", null, 42, {}]) {
      expect(() => installAcquisitionAccounting({ ledgerPath, campaign }))
        .toThrow(/campaign must be a non-empty string/);
    }
    expect([https.request, https.get, http.request, http.get, globalThis.fetch]).toEqual(original);
    expect(fs.existsSync(ledgerPath)).toBe(false);
  });
});

describe("every outbound request is counted once, before it is issued", () => {
  it("counts a fetch that never connects", async () => {
    const ledger = install();
    expect(ledger.state().starts).toBe(0);
    await attempt();
    expect(ledger.state().starts).toBe(1);
    expect(ledger.state().remainingStarts).toBe(GRANT_CEILINGS.requestStarts - 1);
  });

  it("counts https.request the same way", () => {
    const ledger = install();
    const request = https.request(DEAD, () => {});
    request.on("error", () => {});
    request.destroy();
    expect(ledger.state().starts).toBe(1);
  });

  it("counts each hop of a redirect chain a caller follows itself", async () => {
    const ledger = install();
    // Three hops is three starts, whoever is following the Location header.
    for (let hop = 0; hop < 3; hop += 1) await attempt(`${DEAD}hop-${hop}`);
    expect(ledger.state().starts).toBe(3);
    const hosts = readAcquisitionLedger(ledgerPath).records.map((record) => record.host);
    expect(hosts.filter(Boolean)).toEqual(["127.0.0.1", "127.0.0.1", "127.0.0.1"]);
  });

  it("records the start before the attempt, so a crash overcounts rather than undercounts", async () => {
    install();
    await attempt();
    const records = readAcquisitionLedger(ledgerPath).records;
    expect(records).toHaveLength(1);
    expect(records[0]).toMatchObject({ type: "START", campaign: "test", transport: "fetch" });
    expect(Number.isFinite(Date.parse(records[0].at))).toBe(true);
  });
});

describe("the ceiling stops acquisition rather than reporting it afterwards", () => {
  function fill(count) {
    const lines = Array.from({ length: count }, (_, index) =>
      JSON.stringify({ type: "START", at: new Date().toISOString(), campaign: "seed", host: `h${index}` }));
    fs.writeFileSync(ledgerPath, `${lines.join("\n")}\n`);
  }

  it("throws before opening a socket once the grant is exhausted", async () => {
    fill(GRANT_CEILINGS.requestStarts);
    const ledger = install();
    expect(ledger.state().remainingStarts).toBe(0);
    await expect(fetch(DEAD, { redirect: "manual" }))
      .rejects.toThrow(/ceiling of 300 request starts is exhausted/);
    // Nothing was appended for the refused attempt.
    expect(readAcquisitionLedger(ledgerPath).starts).toBe(GRANT_CEILINGS.requestStarts);
  });

  it("refuses a local plan whose worst case would cross the ceiling", () => {
    fill(GRANT_CEILINGS.requestStarts - 4);
    const ledger = install();
    expect(() => ledger.planLocalAllowance(5, "a redirect chain")).toThrow(/would exceed the grant ceiling/);
    // Exactly what fits is allowed.
    expect(() => ledger.planLocalAllowance(4, "a redirect chain").release()).not.toThrow();
  });

  it("holds outstanding local plans against later ones, and releases them", () => {
    fill(GRANT_CEILINGS.requestStarts - 10);
    const ledger = install();
    const held = ledger.planLocalAllowance(6, "first acquisition");
    expect(() => ledger.planLocalAllowance(6, "second acquisition")).toThrow(/would exceed the grant ceiling/);
    held.release();
    expect(() => ledger.planLocalAllowance(6, "second acquisition").release()).not.toThrow();
    // Releasing twice must not hand the grant back twice.
    held.release();
    const second = ledger.planLocalAllowance(4, "third acquisition");
    expect(() => ledger.planLocalAllowance(7, "fourth acquisition")).toThrow(/would exceed the grant ceiling/);
    second.release();
  });
});

describe("the count is cumulative across restarts and unreadable when torn", () => {
  it("resumes from what the ledger already records", async () => {
    const first = install();
    await attempt();
    await attempt();
    first.restore();
    const second = install();
    expect(second.state().starts).toBe(2);
    await attempt();
    expect(second.state().starts).toBe(3);
    expect(acquisitionState(ledgerPath).starts).toBe(3);
  });

  it("refuses to resume against accounting it cannot read", () => {
    // Two unreadable lines, not one: a record whose timestamp is not an ISO
    // instant is no more countable than a torn append, and both must refuse
    // rather than quietly become spare allowance.
    fs.writeFileSync(ledgerPath, `${JSON.stringify({ type: "START", at: "x", campaign: "seed" })}\n{"type":"START"\n`);
    expect(() => install()).toThrow(/unreadable lines; acquisition is refused/);
    expect(acquisitionState(ledgerPath).malformedLines).toBe(2);
  });
});

describe("caller-reported browser time is held to the same grant", () => {
  it("accumulates reported browser seconds in the same ledger", () => {
    const ledger = install();
    ledger.recordReportedBrowserSeconds(90, { surface: "storefront" });
    ledger.recordReportedBrowserSeconds(30, { surface: "pages" });
    expect(ledger.state().reportedBrowserSeconds).toBe(120);
    expect(ledger.state().remainingReportedBrowserSeconds).toBe(GRANT_CEILINGS.browserSeconds - 120);
  });

  it("refuses browser time that would cross the granted thirty minutes", () => {
    const ledger = install();
    ledger.recordReportedBrowserSeconds(GRANT_CEILINGS.browserSeconds - 10);
    expect(() => ledger.recordReportedBrowserSeconds(11)).toThrow(/granted 1800s of active browser time/);
    expect(ledger.state().reportedBrowserSeconds).toBe(GRANT_CEILINGS.browserSeconds - 10);
  });

  it("rejects nonsense rather than recording it", () => {
    const ledger = install();
    for (const value of [Number.NaN, -1, "soon", Number.POSITIVE_INFINITY]) {
      expect(() => ledger.recordReportedBrowserSeconds(value)).toThrow(/browser seconds must be/);
    }
    expect(ledger.state().reportedBrowserSeconds).toBe(0);
  });
});

describe("dispatch follows a complete durable append", () => {
  it("retries short writes until the complete record is persisted", async () => {
    let dispatches = 0;
    globalThis.fetch = async () => {
      dispatches += 1;
      return { status: 200 };
    };
    const originalWrite = fs.writeSync;
    let writes = 0;
    fs.writeSync = function shortWrite(descriptor, bytes, offset, length, ...rest) {
      if (!Buffer.isBuffer(bytes) || !bytes.includes(Buffer.from('"type":"START"'))) {
        return originalWrite.call(fs, descriptor, bytes, offset, length, ...rest);
      }
      writes += 1;
      return originalWrite.call(fs, descriptor, bytes, offset, Math.max(1, Math.ceil(length / 2)));
    };
    try {
      install();
      await fetch("https://offline.invalid", { redirect: "manual" });
      expect(dispatches).toBe(1);
      expect(writes).toBeGreaterThan(1);
      expect(readAcquisitionLedger(ledgerPath)).toMatchObject({ starts: 1, malformed: 0 });
    } finally {
      fs.writeSync = originalWrite;
    }
  });

  it("does not dispatch when an append makes no progress", async () => {
    let dispatches = 0;
    globalThis.fetch = async () => {
      dispatches += 1;
      return { status: 200 };
    };
    const originalWrite = fs.writeSync;
    fs.writeSync = function noProgress(descriptor, bytes, ...rest) {
      if (Buffer.isBuffer(bytes) && bytes.includes(Buffer.from('"type":"START"'))) return 0;
      return originalWrite.call(fs, descriptor, bytes, ...rest);
    };
    try {
      install();
      await expect(fetch("https://offline.invalid", { redirect: "manual" }))
        .rejects.toThrow(/append made no progress/);
      expect(dispatches).toBe(0);
      expect(readAcquisitionLedger(ledgerPath)).toMatchObject({ starts: 0, malformed: 0 });
    } finally {
      fs.writeSync = originalWrite;
    }
  });

  it("normalizes a native write failure and does not dispatch", async () => {
    let dispatches = 0;
    globalThis.fetch = async () => {
      dispatches += 1;
      return { status: 200 };
    };
    const originalWrite = fs.writeSync;
    fs.writeSync = function failWrite(descriptor, bytes, ...rest) {
      if (Buffer.isBuffer(bytes) && bytes.includes(Buffer.from('"type":"START"'))) {
        throw Object.assign(new Error("injected accounting write failure"), { code: "ENOSPC" });
      }
      return originalWrite.call(fs, descriptor, bytes, ...rest);
    };
    try {
      install();
      await expect(fetch("https://offline.invalid", { redirect: "manual" })).rejects.toMatchObject({
        code: "ACQUISITION_ACCOUNTING_IO_FAILED",
        nativeCode: "ENOSPC",
      });
      expect(dispatches).toBe(0);
    } finally {
      fs.writeSync = originalWrite;
    }
  });

  it("normalizes a native read failure and does not dispatch", async () => {
    let dispatches = 0;
    globalThis.fetch = async () => {
      dispatches += 1;
      return { status: 200 };
    };
    install();
    const originalRead = fs.readFileSync;
    fs.readFileSync = function failRead(target, ...rest) {
      if (path.basename(String(target)) === path.basename(ledgerPath)) {
        throw Object.assign(new Error("injected accounting read failure"), { code: "EIO" });
      }
      return originalRead.call(fs, target, ...rest);
    };
    try {
      await expect(fetch("https://offline.invalid", { redirect: "manual" })).rejects.toMatchObject({
        code: "ACQUISITION_ACCOUNTING_IO_FAILED",
        nativeCode: "EIO",
      });
      expect(dispatches).toBe(0);
    } finally {
      fs.readFileSync = originalRead;
    }
  });

  it("does not dispatch when required synchronization fails", async () => {
    let dispatches = 0;
    globalThis.fetch = async () => {
      dispatches += 1;
      return { status: 200 };
    };
    const originalFsync = fs.fsyncSync;
    let synchronizations = 0;
    fs.fsyncSync = function failDirectorySync(descriptor) {
      synchronizations += 1;
      if (synchronizations === 2) throw Object.assign(new Error("injected directory fsync failure"), { code: "EIO" });
      return originalFsync.call(fs, descriptor);
    };
    try {
      install();
      await expect(fetch("https://offline.invalid", { redirect: "manual" })).rejects.toMatchObject({
        code: "ACQUISITION_ACCOUNTING_IO_FAILED",
        nativeCode: "EIO",
      });
      expect(dispatches).toBe(0);
      // The full record may already exist, which is conservative overcounting.
      expect(readAcquisitionLedger(ledgerPath)).toMatchObject({ starts: 1, malformed: 0 });
    } finally {
      fs.fsyncSync = originalFsync;
    }
  });
});

describe("redirect modes the wrapper cannot account for are refused", () => {
  it("refuses a fetch that would let undici follow redirects below the wrapper", async () => {
    const ledger = install();
    // The default is "follow", so an unqualified fetch is refused too.
    await expect(fetch(DEAD)).rejects.toThrow(/redirect "manual" or "error"/);
    await expect(fetch(DEAD, { redirect: "follow" })).rejects.toThrow(/redirect "manual" or "error"/);
    // Refused before anything is recorded: an uncountable request is not a start.
    expect(ledger.state().starts).toBe(0);
  });

  it("admits the two modes whose hops the caller must issue itself", async () => {
    const ledger = install();
    await attempt();
    try {
      await fetch(DEAD, { redirect: "error" });
    } catch (error) {
      if (error?.code?.startsWith("ACQUISITION_")) throw error;
    }
    expect(ledger.state().starts).toBe(2);
  });

  it("reads the mode from a Request object as well as from init", async () => {
    const ledger = install();
    await expect(fetch(new Request(DEAD, { redirect: "follow" })))
      .rejects.toThrow(/redirect "manual" or "error"/);
    expect(ledger.state().starts).toBe(0);
  });
});

describe("every Node HTTP entry point is counted, not only https.request", () => {
  function issue(fn) {
    try {
      const request = fn();
      request.on("error", () => {});
      request.destroy();
    } catch {
      // Only the accounting is under test.
    }
  }

  it("counts https.get, which does not route through https.request", () => {
    const ledger = install();
    issue(() => https.get(DEAD, () => {}));
    expect(ledger.state().starts).toBe(1);
    expect(readAcquisitionLedger(ledgerPath).records[0].transport).toBe("https.get");
  });

  it("counts plain http.request and http.get", () => {
    const ledger = install();
    issue(() => http.request("http://127.0.0.1:1/", () => {}));
    issue(() => http.get("http://127.0.0.1:1/", () => {}));
    expect(ledger.state().starts).toBe(2);
    expect(readAcquisitionLedger(ledgerPath).records.map((record) => record.transport))
      .toEqual(["http.request", "http.get"]);
  });

  it("restores every entry point it replaced", async () => {
    const ledger = install();
    const patched = [https.request, https.get, http.request, http.get, globalThis.fetch];
    ledger.restore();
    installed = null;
    const restored = [https.request, https.get, http.request, http.get, globalThis.fetch];
    for (const [index, value] of restored.entries()) expect(value).not.toBe(patched[index]);
    // And the restored transport no longer counts, which is why restore() is
    // explicit rather than automatic.
    try {
      await fetch(DEAD, { redirect: "manual" });
    } catch {
      // Unreachable address.
    }
    expect(acquisitionState(ledgerPath).starts).toBe(0);
  });
});

describe("a ledger shared by more than one installation stays cumulative", () => {
  it("refuses a second installation in one process rather than wrapping the wrapper", () => {
    install();
    // Wrapping twice would append two starts for one request. Over-reporting is
    // the safer direction but it is still a false count.
    expect(() => installAcquisitionAccounting({ ledgerPath, campaign: "concurrent" }))
      .toThrow(/already installed/);
  });

  it("admits against the committed count, not a count remembered at install", async () => {
    const ledger = install();
    // Starts another process committed after this one installed.
    fs.appendFileSync(ledgerPath, `${[0, 1, 2].map((index) =>
      JSON.stringify({ type: "START", at: new Date().toISOString(), campaign: "other-process", host: `h${index}` }))
      .join("\n")}\n`);
    await attempt();
    expect(ledger.state().starts).toBe(4);
    // And a reservation weighs the same committed count.
    expect(ledger.planLocalAllowance(1, "probe").release()).toBeUndefined();
  });

  it("refuses once the committed count reaches the ceiling, whoever wrote it", async () => {
    const lines = Array.from({ length: GRANT_CEILINGS.requestStarts - 1 }, (_, index) =>
      JSON.stringify({ type: "START", at: new Date().toISOString(), campaign: "other-process", host: `h${index}` }));
    fs.writeFileSync(ledgerPath, `${lines.join("\n")}\n`);
    install();
    await attempt();
    await expect(fetch(DEAD, { redirect: "manual" }))
      .rejects.toThrow(/ceiling of 300 request starts is exhausted/);
  });
});

describe("the status CLI reports the ledger it was actually given", () => {
  const cli = path.resolve("scripts/acquisition-grant-ledger.mjs");

  function run(args, environment) {
    return execFileSync(process.execPath, [cli, ...args], {
      encoding: "utf8",
      env: { ...process.env, ...environment },
    });
  }

  it("refuses rather than inventing a path when none is given", () => {
    const environment = { ...process.env };
    delete environment[LEDGER_ENVIRONMENT_VARIABLE];
    expect(() => execFileSync(process.execPath, [cli], { encoding: "utf8", env: environment }))
      .toThrow();
  });

  it("reports the spent ledger rather than an untouched grant", () => {
    fs.writeFileSync(ledgerPath,
      `${JSON.stringify({ type: "START", at: new Date().toISOString(), campaign: "seed" })}\n`);
    const state = JSON.parse(run(["--ledger", ledgerPath], { [LEDGER_ENVIRONMENT_VARIABLE]: "" }));
    expect(state.starts).toBe(1);
    expect(state.remainingStarts).toBe(GRANT_CEILINGS.requestStarts - 1);
  });

  it("lets an explicit --ledger win over a stale environment variable", () => {
    fs.writeFileSync(ledgerPath,
      `${JSON.stringify({ type: "START", at: new Date().toISOString(), campaign: "explicit" })}\n`);
    const stale = path.join(directory, "stale-ledger.jsonl");
    fs.writeFileSync(stale, "");
    const state = JSON.parse(run(["--ledger", ledgerPath], { [LEDGER_ENVIRONMENT_VARIABLE]: stale }));
    // Canonical, not as typed: exclusion keys on the ledger, not its spelling.
    expect(state.ledgerPath).toBe(fs.realpathSync(ledgerPath));
    expect(state.starts).toBe(1);
  });

  it("reports no remaining allowance and exits unsuccessfully for unknown accounting", () => {
    fs.writeFileSync(ledgerPath, "{\"type\":\"START\"\n");
    let failure;
    try {
      run(["--ledger", ledgerPath], { [LEDGER_ENVIRONMENT_VARIABLE]: "" });
    } catch (error) {
      failure = error;
    }
    expect(failure?.status).toBe(1);
    expect(JSON.parse(String(failure.stdout))).toMatchObject({
      accountingKnown: false,
      remainingStarts: null,
      remainingReportedBrowserSeconds: null,
      malformedLines: 1,
    });
  });
});

describe("the preload reaches the same admission path", () => {
  it("counts every supported entry point through the actual preload", () => {
    const stub = path.join(directory, "offline-transport.mjs");
    const client = path.join(directory, "client.mjs");
    fs.writeFileSync(stub, `
      import http from "node:http";
      import https from "node:https";
      const request = () => ({ offline: true });
      http.request = request; http.get = request;
      https.request = request; https.get = request;
      globalThis.fetch = async () => ({ status: 200 });
    `);
    fs.writeFileSync(client, `
      import http from "node:http";
      import https from "node:https";
      https.request("https://offline.invalid");
      https.get("https://offline.invalid");
      http.request("http://offline.invalid");
      http.get("http://offline.invalid");
      await fetch("https://offline.invalid", { redirect: "manual" });
    `);
    const preload = path.resolve("scripts/acquisition-grant-preload.mjs");
    execFileSync(process.execPath, [
      "--import", pathToFileURL(stub).href,
      "--import", pathToFileURL(preload).href,
      client,
    ], {
      env: {
        ...process.env,
        [LEDGER_ENVIRONMENT_VARIABLE]: ledgerPath,
        CC_ACQUISITION_CAMPAIGN: "preload-offline-test",
      },
    });
    expect(readAcquisitionLedger(ledgerPath).records.map((record) => record.transport))
      .toEqual(["https.request", "https.get", "http.request", "http.get", "fetch"]);
  });
});

// This typed extension recognises consumption only; it is never a source grant or admitted request.
describe("prospective acquisition metadata recognition on the original ledger", () => {
  const attemptId = "a".repeat(32), initialUrl = "https://www.onepay.com/credit-card";
  const row = () => ({ type: "START", at: "2026-10-14T13:30:00.000Z", campaign: "TEST:window-capture",
    host: "www.onepay.com", transport: "accounted:" + attemptId + ":1",
    acquisition: { schemaVersion: 1, windowId: "approved-prospective-freshness-window-TEST-only",
      recordSha256: "b".repeat(64), policySha256: "c".repeat(64), phase: "anchor",
      initialUrl, url: initialUrl, method: "GET", attemptId, ordinal: 1 } });
  it("keeps legacy optional host/transport and browser recognition exactly as before", () => {
    for (const record of [
      { type: "START", at: row().at, campaign: "legacy" },
      { type: "START", at: row().at, campaign: "legacy", host: null, transport: null },
    ]) expect(validateAcquisitionRecord(record)).toEqual({ kind: "START" });
    expect(validateAcquisitionRecord({ type: "BROWSER", at: row().at, campaign: "legacy", seconds: 12 }))
      .toEqual({ kind: "BROWSER", seconds: 12 });
    expect(validateAcquisitionRecord({ type: "START", at: row().at, campaign: "legacy", extra: "invalid" })).toBeNull();
  });
  it("recognises one strict typed row as one START and preserves the exact stored bytes/metadata", () => {
    const record = row(), serialized = JSON.stringify(record) + "\n";
    expect(validateAcquisitionRecord(record)).toEqual({ kind: "START" });
    fs.writeFileSync(ledgerPath, serialized);
    const parsed = readAcquisitionLedger(ledgerPath);
    expect(parsed).toMatchObject({ starts: 1, malformed: 0, reportedBrowserSeconds: 0 });
    expect(parsed.records).toEqual([record]); expect(fs.readFileSync(ledgerPath, "utf8")).toBe(serialized);
    expect(acquisitionState(ledgerPath).ceilings).toEqual(GRANT_CEILINGS); // No new window ceiling is selected.
  });
  it.each(["missing", "extra", "version", "window", "record-hash", "policy-hash", "phase", "method",
    "attempt", "ordinal", "host", "initial", "transport", "time", "browser"])("refuses %s typed metadata instead of dropping a spent row", kind => {
    const record = row();
    if (kind === "missing") delete record.acquisition.url;
    if (kind === "extra") record.acquisition.ceiling = 9999;
    if (kind === "version") record.acquisition.schemaVersion = 2;
    if (kind === "window") record.acquisition.windowId = "old-successor-grant";
    if (kind === "record-hash") record.acquisition.recordSha256 = "b".repeat(63);
    if (kind === "policy-hash") record.acquisition.policySha256 = "Z".repeat(64);
    if (kind === "phase") record.acquisition.phase = "PROGRAMME";
    if (kind === "method") record.acquisition.method = "POST";
    if (kind === "attempt") record.acquisition.attemptId = "not-a-bound-attempt";
    if (kind === "ordinal") record.acquisition.ordinal = 0;
    if (kind === "host") record.host = "foreign.example";
    if (kind === "initial") record.acquisition.url = "https://www.onepay.com/other";
    if (kind === "transport") record.transport = "accounted:" + attemptId + ":2";
    if (kind === "time") record.at = "2026-99-99T00:00:00.000Z";
    if (kind === "browser") record.type = "BROWSER";
    expect(validateAcquisitionRecord(record)).toBeNull();
    fs.writeFileSync(ledgerPath, JSON.stringify(record) + "\n");
    expect(readAcquisitionLedger(ledgerPath)).toMatchObject({ starts: 0, malformed: 1 });
    expect(acquisitionState(ledgerPath)).toMatchObject({ accountingKnown: false, remainingStarts: null });
  });
  it("requires every new outer field and rejects unknown legacy/new annotations", () => {
    for (const key of ["type", "at", "campaign", "host", "transport"]) {
      const record = row(); delete record[key]; expect(validateAcquisitionRecord(record)).toBeNull();
    }
    expect(validateAcquisitionRecord({ ...row(), schemaVersion: 2 })).toBeNull();
    expect(validateAcquisitionRecord({ ...row(), programmeAuthorized: true })).toBeNull();
    const missing = row(); delete missing.acquisition;
    expect(validateAcquisitionRecord(missing)).toEqual({ kind: "START" }); // Ordinary legacy consumption, no window claim.
  });
  it("scoped metadata keeps the original watcher marker while general captures retain ordinal/attempt markers", () => {
    const scoped = row(); scoped.acquisition.phase = "scoped";
    scoped.campaign = "approved-option-b-two-record-pilot-20260929-group-0";
    scoped.transport = "watcher-pinned-https:" + "d".repeat(64);
    expect(validateAcquisitionRecord(scoped)).toEqual({ kind: "START" });
    fs.writeFileSync(ledgerPath, JSON.stringify(scoped) + "\n");
    expect(readAcquisitionLedger(ledgerPath).records[0].transport).toBe(scoped.transport);
    const invalid = structuredClone(scoped); invalid.transport = row().transport;
    expect(validateAcquisitionRecord(invalid)).toBeNull();
    const general = row(); general.transport = scoped.transport;
    expect(validateAcquisitionRecord(general)).toBeNull();
    expect(validateAcquisitionRecord(scoped)).not.toHaveProperty("programmeAuthorized");
  });
  it("typed URLs/ordinals are canonical metadata, without authenticating redirect responses or policy hashes", () => {
    const redirected = row(); redirected.acquisition.ordinal = 2;
    redirected.acquisition.url = "https://www.onepay.com/redirected";
    redirected.transport = "accounted:" + attemptId + ":2";
    expect(validateAcquisitionRecord(redirected)).toEqual({ kind: "START" });
    for (const url of ["http://www.onepay.com/credit-card", "https://www.onepay.com:8443/credit-card",
      "https://www.onepay.com/credit-card#fragment", "https://WWW.ONEPAY.COM/credit-card"]) {
      const record = row(); record.acquisition.url = url; expect(validateAcquisitionRecord(record)).toBeNull();
    }
    const credentialUrl = new URL(initialUrl); credentialUrl.username = "invalid-TEST-input";
    const credentials = row(); credentials.acquisition.url = credentialUrl.toString();
    expect(validateAcquisitionRecord(credentials)).toBeNull();
    for (const ordinal of [-1, 1.5, NaN, "1"]) {
      const record = row(); record.acquisition.ordinal = ordinal; expect(validateAcquisitionRecord(record)).toBeNull();
    }
  });
  it("hostile proxy/accessor/symbol/inherited/object values refuse without invoking hooks", () => {
    let hooks = 0;
    for (const scope of ["outer", "nested"]) {
      const record = row(), target = scope === "outer" ? record : record.acquisition;
      const proxy = new Proxy(target, { get() { hooks += 1; throw new Error("TEST hook"); },
        ownKeys() { hooks += 1; throw new Error("TEST hook"); },
        getPrototypeOf() { hooks += 1; throw new Error("TEST hook"); } });
      expect(validateAcquisitionRecord(scope === "outer" ? proxy : { ...record, acquisition: proxy })).toBeNull();
    }
    const getter = row(); Object.defineProperty(getter.acquisition, "url", { enumerable: true,
      get() { hooks += 1; return initialUrl; } }); expect(validateAcquisitionRecord(getter)).toBeNull();
    const coercion = row(); coercion.acquisition.attemptId = { toString() { hooks += 1; return attemptId; } };
    expect(validateAcquisitionRecord(coercion)).toBeNull();
    const symbol = row(); symbol.acquisition[Symbol("grant")] = true; expect(validateAcquisitionRecord(symbol)).toBeNull();
    expect(validateAcquisitionRecord({ ...row(), acquisition: Object.assign(Object.create(null), row().acquisition) })).toBeNull();
    expect(hooks).toBe(0);
  });
  it("the existing transformed runtime copy imports the new parser without any additional dependency map", async () => {
    const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), ".."), runtime = path.join(directory, "runtime-copy");
    for (const [target, source] of Object.entries(EXECUTABLE_INPUTS).filter(([name]) => name.startsWith("lib/"))) {
      const destination = path.join(runtime, target); fs.mkdirSync(path.dirname(destination), { recursive: true, mode: 0o700 });
      fs.writeFileSync(destination, executableInputSourceBytes(target, fs.readFileSync(path.join(root, source))), { mode: 0o600 });
    }
    const copied = await import(pathToFileURL(path.join(runtime, "lib/acquisition-grant-ledger.mjs")).href);
    expect(copied.validateAcquisitionRecord(row())).toEqual({ kind: "START" });
    fs.writeFileSync(ledgerPath, JSON.stringify(row()) + "\n");
    expect(copied.readAcquisitionLedger(ledgerPath)).toMatchObject({ starts: 1, malformed: 0 });
    expect(copied.acquisitionState(ledgerPath).ceilings).toEqual(GRANT_CEILINGS);
  });
  it("caller scheduler options cannot construct acquisition metadata or raise any allowance", async () => {
    const scheduler = createAccountedRequestScheduler({ ledgerPath, campaign: "TEST:original-scheduler",
      attemptId, maximumStarts: 1, acquisition: row().acquisition, requestStarts: 9999 });
    try { await scheduler("www.onepay.com", async () => ({ testOnly: true })); }
    finally { scheduler.close(); }
    const records = readAcquisitionLedger(ledgerPath).records;
    expect(records).toHaveLength(1); expect(records[0]).not.toHaveProperty("acquisition");
    expect(Object.keys(records[0]).sort()).toEqual(["at", "campaign", "host", "transport", "type"]);
    expect(acquisitionState(ledgerPath).ceilings).toEqual(GRANT_CEILINGS);
  });
});
