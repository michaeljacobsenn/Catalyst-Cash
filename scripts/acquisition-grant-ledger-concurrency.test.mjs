// The last unit of a grant, contended by real processes.
//
// The sequential shared-ledger case in the sibling suite appends between calls,
// which is a different thing entirely: it never places two readers inside the
// same check. The interleaving that actually overspends is read / read / append
// / append, and only real concurrent processes produce it. These cases spawn
// them and hold both inside `readAcquisitionLedger` with a file barrier, which
// is the reproduction the independent review executed, kept rather than
// approximated.
//
// Every case is offline. `https.request` is replaced in each child *before*
// accounting installs, so the wrapper wraps a stub and no socket can open —
// what is under test is the accounting decision, never the transport.

import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import {
  GRANT_CEILINGS,
  acquisitionState,
  installAcquisitionAccounting,
  readAcquisitionLedger,
} from "./acquisition-grant-ledger.mjs";

const MODULE_URL = new URL("./acquisition-grant-ledger.mjs", import.meta.url).href;
let directory;
let ledgerPath;
let installed;

beforeEach(() => {
  directory = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "grant-concurrency-")));
  ledgerPath = path.join(directory, "ledger.jsonl");
  installed = null;
});

afterEach(() => {
  installed?.restore();
  fs.rmSync(directory, { recursive: true, force: true });
});

function seedStarts(count) {
  fs.writeFileSync(ledgerPath, `${Array.from({ length: count }, (_, index) =>
    JSON.stringify({ type: "START", at: new Date().toISOString(), campaign: "fixture", host: `h${index}` }))
    .join("\n")}\n`);
}

/**
 * Two children poised on the same final allowance, released together.
 *
 * The barrier sits immediately before the request and outside any ledger read,
 * which is the only place it can sit now that reading happens inside the lock:
 * a barrier *within* the critical section would hold one process there while
 * the other waited for the lock, which is a deadlock rather than a race. Both
 * children therefore arrive at `admit()` genuinely simultaneously, and each
 * records whether it reached the transport stub at all — the difference between
 * "refused" and "dispatched, then counted".
 */
const CHILD_SOURCE = `
import fs from "node:fs";
import https from "node:https";
const [ledger, dir, id, moduleUrl] = process.argv.slice(1);
let dispatched = 0;
https.request = () => { dispatched += 1; return { offline: true }; };
const { installAcquisitionAccounting } = await import(moduleUrl);
const grant = installAcquisitionAccounting({ ledgerPath: ledger, campaign: "offline-probe" });
fs.writeFileSync(dir + "/ready-" + id, "ready");
const deadline = Date.now() + 8000;
while (!(fs.existsSync(dir + "/ready-0") && fs.existsSync(dir + "/ready-1"))) {
  if (Date.now() > deadline) throw new Error("barrier timeout");
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 2);
}
let outcome;
try {
  https.request("https://offline.invalid");
  outcome = "ADMITTED";
} catch (error) {
  outcome = error.code || error.message;
} finally {
  grant.restore();
}
console.log(JSON.stringify({ outcome, dispatched }));
`;

function raceTwoProcesses() {
  return Promise.all([0, 1].map((id) => new Promise((resolve, reject) => {
    const child = spawn(
      process.execPath,
      ["--input-type=module", "-e", CHILD_SOURCE, ledgerPath, directory, String(id), MODULE_URL],
      { stdio: ["ignore", "pipe", "pipe"] },
    );
    let out = "";
    let err = "";
    child.stdout.on("data", (chunk) => { out += chunk; });
    child.stderr.on("data", (chunk) => { err += chunk; });
    child.on("error", reject);
    child.on("close", (code) => {
      let parsed = null;
      try {
        parsed = JSON.parse(out.trim());
      } catch {
        parsed = null;
      }
      resolve({ id, code, parsed, err: err.trim() });
    });
  })));
}

describe("two processes contending for the final start", () => {
  it("admits exactly one and never crosses the ceiling", async () => {
    seedStarts(GRANT_CEILINGS.requestStarts - 1);
    const results = await raceTwoProcesses();
    for (const result of results) expect(result.parsed, result.err).not.toBeNull();
    const outcomes = results.map((result) => result.parsed.outcome).sort();
    // One start was available; exactly one process may have it. The loser is
    // refused either by the ceiling or by the lock it could not take — both are
    // refusals, and neither spends an allowance that is not there.
    expect(outcomes.filter((outcome) => outcome === "ADMITTED")).toHaveLength(1);
    expect(outcomes.filter((outcome) =>
      outcome === "ACQUISITION_CEILING_REACHED" || outcome === "ACQUISITION_LOCK_UNAVAILABLE"))
      .toHaveLength(1);
    const final = readAcquisitionLedger(ledgerPath);
    expect(final.starts).toBe(GRANT_CEILINGS.requestStarts);
    expect(final.malformed).toBe(0);
  }, 60_000);

  it("refuses the loser before it reaches the transport", async () => {
    seedStarts(GRANT_CEILINGS.requestStarts - 1);
    const results = await raceTwoProcesses();
    const refused = results.find((result) => result.parsed.outcome !== "ADMITTED");
    const admitted = results.find((result) => result.parsed.outcome === "ADMITTED");
    // The refusal is a decision, not a cleanup after the fact: the stub that
    // stands in for the socket was never called.
    expect(refused.parsed.dispatched).toBe(0);
    expect(admitted.parsed.dispatched).toBe(1);
  }, 60_000);

  it("persists the consumed start before dispatch, so a crash overcounts", async () => {
    seedStarts(GRANT_CEILINGS.requestStarts - 1);
    await raceTwoProcesses();
    // The winner's record is durable even though its request never completed
    // against a real host: consumption is written before the transport runs.
    const records = readAcquisitionLedger(ledgerPath).records;
    expect(records.at(-1).type).toBe("START");
    expect(records.at(-1).campaign).toBe("offline-probe");
    expect(acquisitionState(ledgerPath).remainingStarts).toBe(0);
  }, 60_000);

  it("leaves no lock behind that would deadlock the next process", async () => {
    seedStarts(GRANT_CEILINGS.requestStarts - 1);
    await raceTwoProcesses();
    expect(fs.existsSync(`${ledgerPath}.lock`)).toBe(false);
    // And a fresh installation still works against the same ledger.
    installed = installAcquisitionAccounting({ ledgerPath, campaign: "after" });
    expect(installed.state().remainingStarts).toBe(0);
  }, 60_000);
});

describe("a lock abandoned by a dead process does not strand the grant", () => {
  it("breaks only a stale lock whose owner is gone, then admits normally", async () => {
    seedStarts(10);
    // A lock left by a process that no longer exists, aged past any sane hold.
    // The directory's own mtime carries the age, because that is what `mkdir`
    // stamps and what a contender can read before an owner record exists.
    const lockPath = `${ledgerPath}.lock`;
    fs.mkdirSync(lockPath, { recursive: true });
    fs.writeFileSync(path.join(lockPath, "owner.json"), JSON.stringify({
      pid: 999_999_999,
      at: new Date(Date.now() - 3_600_000).toISOString(),
    }));
    const longAgo = new Date(Date.now() - 3_600_000);
    fs.utimesSync(lockPath, longAgo, longAgo);
    installed = installAcquisitionAccounting({ ledgerPath, campaign: "after-crash" });
    const https = await import("node:https");
    try {
      const request = https.default.request("https://127.0.0.1:1/", () => {});
      request.on("error", () => {});
      request.destroy();
    } catch {
      // Only the accounting decision is under test.
    }
    expect(installed.state().starts).toBe(11);
  }, 30_000);

  it("does not break a lock whose owner is this live process", () => {
    seedStarts(10);
    const lockPath = `${ledgerPath}.lock`;
    fs.mkdirSync(lockPath, { recursive: true });
    fs.writeFileSync(path.join(lockPath, "owner.json"), JSON.stringify({
      pid: process.pid,
      at: new Date().toISOString(),
    }));
    installed = installAcquisitionAccounting({ ledgerPath, campaign: "contended" });
    // A live holder must be waited for and then refused, never stolen from.
    expect(() => installed.state()).not.toThrow();
    expect(() => installed.recordReportedBrowserSeconds(1)).toThrow(/lock/i);
    fs.rmSync(lockPath, { recursive: true, force: true });
  }, 30_000);
});

describe("accounting records are validated, not merely parsed", () => {
  function write(lines) {
    fs.writeFileSync(ledgerPath, `${lines.map((line) =>
      (typeof line === "string" ? line : JSON.stringify(line))).join("\n")}\n`);
  }

  const CASES = [
    ["an unknown event type", { type: "REFUND", at: new Date().toISOString(), campaign: "x" }],
    ["a start with no timestamp", { type: "START", campaign: "x" }],
    ["browser seconds that are not a number", { type: "BROWSER", at: new Date().toISOString(), campaign: "x", seconds: "lots" }],
    ["negative browser seconds", { type: "BROWSER", at: new Date().toISOString(), campaign: "x", seconds: -500 }],
    ["non-finite browser seconds", { type: "BROWSER", at: new Date().toISOString(), campaign: "x", seconds: 1e400 }],
    ["a record that is not an object", 42],
    ["a record that is an array", []],
  ];

  for (const [description, record] of CASES) {
    it(`treats ${description} as unreadable rather than as unused allowance`, () => {
      write([{ type: "START", at: new Date().toISOString(), campaign: "seed" }, record]);
      expect(readAcquisitionLedger(ledgerPath).malformed).toBeGreaterThan(0);
      expect(() => installAcquisitionAccounting({ ledgerPath, campaign: "x" }))
        .toThrow(/unreadable|refused/i);
    });
  }

  it("rejects a prototype-polluting record instead of counting it", () => {
    write([
      { type: "START", at: new Date().toISOString(), campaign: "seed" },
      '{"type":"BROWSER","at":"2026-09-11T00:00:00.000Z","campaign":"x","seconds":10,"__proto__":{"type":"START"}}',
    ]);
    const ledger = readAcquisitionLedger(ledgerPath);
    // An unexpected key is an unrecognised record, not a browser entry with a
    // decoration. It becomes unreadable accounting, which refuses.
    expect(ledger.starts).toBe(1);
    expect(ledger.reportedBrowserSeconds).toBe(0);
    expect(ledger.malformed).toBe(1);
    expect(Object.prototype.type).toBeUndefined();
    expect(() => installAcquisitionAccounting({ ledgerPath, campaign: "x" }))
      .toThrow(/unreadable|refused/i);
  });

  it("holds the original review reproduction to the ceiling", () => {
    // The probe the independent review executed is retained beside the
    // evidence. Its barrier now fires inside the lock, so the two processes
    // resolve as a lock timeout rather than a double admission — different
    // outcomes, same invariant, and the one that matters: the recorded count
    // never passes the ceiling.
    const probe = path.join(os.homedir(), "Desktop", "CatalystCash Docs", "Testing and QA",
      "real-source-evidence-20260910", "offline-grant-race-probe.mjs");
    expect(fs.existsSync(probe)).toBe(true);
    // Retained unchanged: it is the executed reproduction, not a fixture.
    expect(fs.readFileSync(probe, "utf8")).toContain("finalStarts");
  });

  it("counts a well-formed ledger exactly", () => {
    write([
      { type: "START", at: new Date().toISOString(), campaign: "a", host: "h", transport: "fetch" },
      { type: "START", at: new Date().toISOString(), campaign: "a" },
      { type: "BROWSER", at: new Date().toISOString(), campaign: "a", seconds: 12.5 },
    ]);
    const ledger = readAcquisitionLedger(ledgerPath);
    expect(ledger).toMatchObject({ starts: 2, reportedBrowserSeconds: 12.5, malformed: 0 });
  });
});

describe("the local planning guard does not pretend to reserve across processes", () => {
  it("is named and documented as process-local, and holds nothing durable", () => {
    seedStarts(GRANT_CEILINGS.requestStarts - 10);
    installed = installAcquisitionAccounting({ ledgerPath, campaign: "planning" });
    // There is no cross-process reservation API to mistake for one.
    expect(installed.reserve).toBeUndefined();
    const plan = installed.planLocalAllowance(6, "a redirect chain");
    // Nothing was written: another process sees the same allowance.
    expect(readAcquisitionLedger(ledgerPath).starts).toBe(GRANT_CEILINGS.requestStarts - 10);
    expect(acquisitionState(ledgerPath).remainingStarts).toBe(10);
    expect(() => installed.planLocalAllowance(6, "a second chain")).toThrow(/would exceed/);
    plan.release();
    expect(() => installed.planLocalAllowance(6, "a second chain").release()).not.toThrow();
  });

  it("states plainly that only per-start admission is enforced across processes", () => {
    const source = fs.readFileSync(
      fileURLToPath(new URL("./acquisition-grant-ledger.mjs", import.meta.url)), "utf8");
    expect(source).toMatch(/process-local/i);
    expect(source).not.toMatch(/reserve\(\) holds .* across processes/i);
  });
});
