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
import https from "node:https";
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
import os from "node:os";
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

const INSTALL_BEFORE_CREATION_CHILD = `
import fs from "node:fs";
import https from "node:https";
const [ledger, dir, id, moduleUrl] = process.argv.slice(1);
let dispatched = 0;
https.request = () => { dispatched += 1; return { offline: true }; };
const { installAcquisitionAccounting } = await import(moduleUrl);
const grant = installAcquisitionAccounting({ ledgerPath: ledger, campaign: "offline-alias-probe" });
fs.writeFileSync(dir + "/installed-" + id, grant.ledgerPath);
while (!fs.existsSync(dir + "/go")) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 2);
if (id === "0") {
  for (let index = 0; index < 299; index += 1) https.request("https://offline.invalid");
  fs.writeFileSync(dir + "/seeded", "1");
} else {
  while (!fs.existsSync(dir + "/seeded")) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 2);
}
fs.writeFileSync(dir + "/final-ready-" + id, "1");
while (!(fs.existsSync(dir + "/final-ready-0") && fs.existsSync(dir + "/final-ready-1"))) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 2);
}
let outcome;
try { https.request("https://offline.invalid"); outcome = "ADMITTED"; }
catch (error) { outcome = error.code || error.message; }
console.log(JSON.stringify({ outcome, dispatched, resolved: grant.ledgerPath }));
grant.restore();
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
  it("admits exactly one and never crosses the ceiling, round after round", async () => {
    // One round misses the parent's defect roughly one time in seven, so the
    // guard runs several.
    for (let round = 0; round < 4; round += 1) {
      fs.rmSync(path.join(directory, "ready-0"), { force: true });
      fs.rmSync(path.join(directory, "ready-1"), { force: true });
      seedStarts(GRANT_CEILINGS.requestStarts - 1);
      const rounds = await raceTwoProcesses();
      for (const result of rounds) expect(result.parsed, result.err).not.toBeNull();
      expect(rounds.filter((result) => result.parsed.outcome === "ADMITTED")).toHaveLength(1);
      expect(readAcquisitionLedger(ledgerPath).starts).toBe(GRANT_CEILINGS.requestStarts);
    }
    fs.rmSync(path.join(directory, "ready-0"), { force: true });
    fs.rmSync(path.join(directory, "ready-1"), { force: true });
    seedStarts(GRANT_CEILINGS.requestStarts - 1);
    const results = await raceTwoProcesses();
    for (const result of results) expect(result.parsed, result.err).not.toBeNull();
    const outcomes = results.map((result) => result.parsed.outcome).sort();
    // One start was available; exactly one process may have it. The loser is
    // refused either by the ceiling or by the lock it could not take — both are
    // refusals, and neither spends an allowance that is not there.
    expect(outcomes.filter((outcome) => outcome === "ADMITTED")).toHaveLength(1);
    expect(outcomes.filter((outcome) =>
      outcome === "ACQUISITION_CEILING_REACHED" || outcome === "ACQUISITION_LOCK_HELD"))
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

describe("a lock left behind denies allowance rather than being broken", () => {
  // Automatic breaking cannot be made safe: deciding a lock is stale and
  // deleting it are separate steps, so two contenders both delete and the
  // second removes the lock the first just took. An independent probe reached
  // 301 against a 300 ceiling exactly that way. Denying is the conservative
  // direction, and the only one a grant can afford.
  function leaveLock(owner) {
    const lockPath = `${ledgerPath}.lock`;
    fs.mkdirSync(lockPath, { recursive: true });
    if (owner) fs.writeFileSync(path.join(lockPath, "owner.json"), JSON.stringify(owner));
    return lockPath;
  }

  function attemptOneRequest() {
    const request = https.request("https://127.0.0.1:1/", () => {});
    request.on("error", () => {});
    request.destroy();
  }

  const ABANDONED = [
    ["aged, with a dead owner", { pid: 999_999_999, at: new Date(Date.now() - 3_600_000).toISOString() }, 3_600_000],
    ["aged, with no owner record at all", null, 3_600_000],
    ["aged, with a null owner record", null, 3_600_000],
    ["fresh, owned by a live process", { pid: process.pid, at: new Date().toISOString() }, 0],
  ];

  for (const [description, owner, age] of ABANDONED) {
    it(`refuses and names the lock when it is ${description}`, () => {
      seedStarts(10);
      const lockPath = leaveLock(owner);
      if (age > 0) {
        const then = new Date(Date.now() - age);
        fs.utimesSync(lockPath, then, then);
      }
      installed = installAcquisitionAccounting({ ledgerPath, campaign: "after-crash" });
      expect(() => attemptOneRequest()).toThrow(/holds the accounting lock/);
      // Actionable, and conservative: no allowance was spent and the lock is
      // still there for a person to inspect.
      expect(installed.state().starts).toBe(10);
      expect(fs.existsSync(lockPath)).toBe(true);
    }, 30_000);
  }

  it("admits again once a person removes the lock", () => {
    seedStarts(10);
    const lockPath = leaveLock({ pid: 999_999_999, at: new Date().toISOString() });
    installed = installAcquisitionAccounting({ ledgerPath, campaign: "after-crash" });
    expect(() => attemptOneRequest()).toThrow(/holds the accounting lock/);
    fs.rmSync(lockPath, { recursive: true, force: true });
    attemptOneRequest();
    expect(installed.state().starts).toBe(11);
  }, 30_000);

  it("never deletes a lock it did not create, however many processes contend", async () => {
    // The reproduction the review executed: a pre-existing stale lock plus two
    // contenders. Neither may take it, and neither may remove it.
    seedStarts(GRANT_CEILINGS.requestStarts - 1);
    const lockPath = leaveLock({ pid: 999_999_999, at: new Date(Date.now() - 3_600_000).toISOString() });
    const then = new Date(Date.now() - 3_600_000);
    fs.utimesSync(lockPath, then, then);
    const results = await raceTwoProcesses();
    for (const result of results) {
      expect(result.parsed, result.err).not.toBeNull();
      expect(result.parsed.outcome).toBe("ACQUISITION_LOCK_HELD");
      expect(result.parsed.dispatched).toBe(0);
    }
    expect(readAcquisitionLedger(ledgerPath).starts).toBe(GRANT_CEILINGS.requestStarts - 1);
    expect(fs.existsSync(lockPath)).toBe(true);
    fs.rmSync(lockPath, { recursive: true, force: true });
  }, 60_000);
});

describe("exclusion follows the ledger, not the way its path is spelled", () => {
  it("gives two names for one ledger a single lock and a single count", async () => {
    seedStarts(GRANT_CEILINGS.requestStarts - 1);
    const alias = path.join(directory, "alias-ledger.jsonl");
    fs.symlinkSync(ledgerPath, alias);
    const results = await Promise.all([ledgerPath, alias].map((target) =>
      new Promise((resolve, reject) => {
        const child = spawn(
          process.execPath,
          ["--input-type=module", "-e", CHILD_SOURCE, target, directory, String(target === alias ? 1 : 0), MODULE_URL],
          { stdio: ["ignore", "pipe", "pipe"] },
        );
        let out = "";
        let err = "";
        child.stdout.on("data", (chunk) => { out += chunk; });
        child.stderr.on("data", (chunk) => { err += chunk; });
        child.on("error", reject);
        child.on("close", () => {
          let parsed = null;
          try {
            parsed = JSON.parse(out.trim());
          } catch {
            parsed = null;
          }
          resolve({ parsed, err: err.trim() });
        });
      })));
    for (const result of results) expect(result.parsed, result.err).not.toBeNull();
    expect(results.filter((result) => result.parsed.outcome === "ADMITTED")).toHaveLength(1);
    // One ledger, one count, whichever name reached it.
    expect(readAcquisitionLedger(ledgerPath).starts).toBe(GRANT_CEILINGS.requestStarts);
  }, 60_000);

  it("resolves a dangling alias before either process creates the ledger", async () => {
    const alias = path.join(directory, "alias-ledger.jsonl");
    fs.symlinkSync(ledgerPath, alias);
    const children = [ledgerPath, alias].map((target, id) => new Promise((resolve, reject) => {
      const child = spawn(process.execPath,
        ["--input-type=module", "-e", INSTALL_BEFORE_CREATION_CHILD,
          target, directory, String(id), MODULE_URL],
        { stdio: ["ignore", "pipe", "pipe"] });
      let out = "";
      let err = "";
      child.stdout.on("data", (chunk) => { out += chunk; });
      child.stderr.on("data", (chunk) => { err += chunk; });
      child.on("error", reject);
      child.on("close", (code) => resolve({ code, out: out.trim(), err: err.trim() }));
    }));
    const deadline = Date.now() + 8_000;
    while (!(fs.existsSync(path.join(directory, "installed-0"))
      && fs.existsSync(path.join(directory, "installed-1")))) {
      if (Date.now() > deadline) throw new Error("installation barrier timeout");
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 2);
    }
    fs.writeFileSync(path.join(directory, "go"), "1");
    const results = await Promise.all(children);
    for (const result of results) expect(result.code, result.err).toBe(0);
    const outcomes = results.map((result) => JSON.parse(result.out));
    expect(new Set(outcomes.map((result) => result.resolved)).size).toBe(1);
    expect(outcomes.filter((result) => result.outcome === "ADMITTED")).toHaveLength(1);
    expect(outcomes.reduce((sum, result) => sum + result.dispatched, 0)).toBe(300);
    expect(readAcquisitionLedger(ledgerPath)).toMatchObject({ starts: 300, malformed: 0 });
  }, 60_000);
});

describe("a caller's annotation cannot rewrite the record it annotates", () => {
  it("refuses an annotation that would overwrite an authoritative field", () => {
    seedStarts(0);
    installed = installAcquisitionAccounting({ ledgerPath, campaign: "annotated" });
    // Charging the ceiling for one figure and writing another is the exact
    // shape of an accounting lie, so it is refused rather than sanitised.
    expect(() => installed.recordReportedBrowserSeconds(1000, { seconds: 0 }))
      .toThrow(/not a recordable field/);
    expect(() => installed.recordReportedBrowserSeconds(500, { type: "START" }))
      .toThrow(/not a recordable field/);
    expect(readAcquisitionLedger(ledgerPath).starts).toBe(0);
    expect(readAcquisitionLedger(ledgerPath).reportedBrowserSeconds).toBe(0);
  });

  it("refuses an unknown annotation instead of poisoning the rest of the grant", () => {
    seedStarts(0);
    installed = installAcquisitionAccounting({ ledgerPath, campaign: "annotated" });
    // This once wrote a line the module's own validator rejected, after which
    // every later admission and every future installation refused for good.
    expect(() => installed.recordReportedBrowserSeconds(5, { note: "x" }))
      .toThrow(/not a recordable field/);
    expect(readAcquisitionLedger(ledgerPath).malformed).toBe(0);
    installed.recordReportedBrowserSeconds(5, { surface: "pages" });
    expect(installed.state().reportedBrowserSeconds).toBe(5);
    expect(installed.state().malformedLines).toBe(0);
  });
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
    ["non-finite browser seconds", { type: "BROWSER", at: new Date().toISOString(), campaign: "x", seconds: Number.POSITIVE_INFINITY }],
    ["a record that is not an object", 42],
    ["a record that is an array", []],
    ["a numeric start host", { type: "START", at: new Date().toISOString(), campaign: "x", host: 42 }],
    ["an object start transport", { type: "START", at: new Date().toISOString(), campaign: "x", transport: {} }],
    ["an array browser surface", { type: "BROWSER", at: new Date().toISOString(), campaign: "x", seconds: 1, surface: [] }],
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

  it("rejects a total that is not a number, however finite each record is", () => {
    // Two finite maxima sum to Infinity. A total that is not a number is
    // unreadable accounting, not a very large allowance.
    write([
      { type: "BROWSER", at: new Date().toISOString(), campaign: "a", seconds: 1.7e308 },
      { type: "BROWSER", at: new Date().toISOString(), campaign: "a", seconds: 1.7e308 },
    ]);
    const ledger = readAcquisitionLedger(ledgerPath);
    expect(ledger.malformed).toBeGreaterThan(0);
    expect(Number.isFinite(ledger.reportedBrowserSeconds)).toBe(true);
    expect(() => installAcquisitionAccounting({ ledgerPath, campaign: "x" }))
      .toThrow(/unreadable|refused/i);
  });

  it("rejects a timestamp that has the right shape but is not an instant", () => {
    write([{ type: "START", at: "2026-99-99T99:99:99.999Z", campaign: "a" }]);
    expect(readAcquisitionLedger(ledgerPath).malformed).toBe(1);
    expect(readAcquisitionLedger(ledgerPath).starts).toBe(0);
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
    expect(source).toMatch(/only cross-process guarantee/i);
    // The exact sentence the superseded contract used to make.
    expect(source).not.toMatch(/is what makes the ceiling safe rather than merely observed/);
    expect(source).not.toMatch(/\breserve\(/);
  });

  it("reports and plans no allowance when accounting becomes unreadable", () => {
    seedStarts(1);
    installed = installAcquisitionAccounting({ ledgerPath, campaign: "planning" });
    fs.appendFileSync(ledgerPath, "{\"type\":\"START\"\n");
    expect(installed.state()).toMatchObject({
      accountingKnown: false,
      remainingStarts: null,
      remainingReportedBrowserSeconds: null,
      malformedLines: 1,
    });
    expect(() => installed.planLocalAllowance(1, "unknown accounting"))
      .toThrow(/local allowance is unknown/);
  });
});

describe("lock release is ownership checked", () => {
  it("leaves a replacement owner's lock in place", () => {
    seedStarts(0);
    const originalRequest = https.request;
    const originalFsync = fs.fsyncSync;
    const lockPath = `${ledgerPath}.lock`;
    https.request = () => ({ offline: true });
    installed = installAcquisitionAccounting({ ledgerPath, campaign: "ownership" });
    let replaced = false;
    fs.fsyncSync = function replaceOwner(descriptor) {
      const result = originalFsync.call(fs, descriptor);
      if (!replaced) {
        replaced = true;
        fs.rmSync(lockPath, { recursive: true, force: true });
        fs.mkdirSync(lockPath);
        fs.writeFileSync(path.join(lockPath, "owner.json"), JSON.stringify({ token: "successor" }));
      }
      return result;
    };
    try {
      https.request("https://offline.invalid");
      expect(JSON.parse(fs.readFileSync(path.join(lockPath, "owner.json"), "utf8")).token)
        .toBe("successor");
    } finally {
      fs.fsyncSync = originalFsync;
      installed.restore();
      installed = null;
      https.request = originalRequest;
      fs.rmSync(lockPath, { recursive: true, force: true });
    }
  });
});
