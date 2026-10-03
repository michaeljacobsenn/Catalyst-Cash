import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { withLedgerLock } from "./release-preflight.mjs";

const MODULE_URL = new URL("./release-preflight.mjs", import.meta.url).href;
// A reservation pins the configuration the publish tool reads, so facts crossing
// the process boundary have to carry those bytes the way the real path does.
const REAL_CONFIG = fs.readFileSync(new URL("../worker/wrangler.release.toml", import.meta.url), "utf8");
let directory;
let children;

beforeEach(() => {
  directory = fs.mkdtempSync(path.join(os.tmpdir(), "release-lock-regression-"));
  children = [];
});

afterEach(async () => {
  vi.restoreAllMocks();
  await Promise.all(children.map((child) => new Promise((resolve) => {
    if (child.exitCode !== null || child.signalCode !== null) return resolve();
    child.once("exit", resolve);
    child.kill("SIGKILL");
  })));
  fs.rmSync(directory, { recursive: true, force: true });
});

const lockPath = () => path.join(directory, "published.lock");

function message(child, type) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => { cleanup(); reject(new Error(`worker timeout: ${type}`)); }, 12000);
    const onMessage = (event) => {
      if (event.type === type) { cleanup(); resolve(event); }
    };
    const onExit = (code, signal) => { cleanup(); reject(new Error(`worker exited: ${code}/${signal}`)); };
    const cleanup = () => {
      clearTimeout(timer);
      child.off("message", onMessage);
      child.off("exit", onExit);
    };
    child.on("message", onMessage);
    child.on("exit", onExit);
  });
}

// No real publish facts or ledger paths: all children operate on the per-test
// temporary directory, after every participant has reached the IPC barrier.
const WORKER = `
  import fs from "node:fs";
  import path from "node:path";
  const ledger = await import(process.argv[1]);
  let collisions = 0;
  const mkdir = fs.mkdirSync;
  fs.mkdirSync = function (target, options) {
    try { return mkdir.call(fs, target, options); }
    catch (error) {
      if (error.code === "EEXIST" && String(target).endsWith("/published.lock")) collisions += 1;
      throw error;
    }
  };
  process.once("message", ({ directory, mode, args }) => {
    try {
      let result;
      const lockOptions = mode === "try" ? { attempts: 3, waitMs: 1 } : {};
      if (mode === "reserve" || mode === "confirm") {
        const options = { ...args, attestationDir: directory, currentFacts: () => args.facts };
        // Hold the first lock long enough for the peer's actual contention to
        // be observable before reserve rechecks the ledger.
        const write = fs.writeFileSync;
        fs.writeFileSync = function (target, ...rest) {
          const outcome = write.call(fs, target, ...rest);
          if (String(target).endsWith("/owner.json")) {
            Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 120);
          }
          return outcome;
        };
        result = mode === "reserve" ? ledger.reserveAttestation(options) : ledger.confirmPublish(options);
      } else {
        result = ledger.withLedgerLock(directory, () => {
          if (mode === "hold") {
            process.send({ type: "entered" });
            Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 15000);
            return "held";
          }
          if (mode === "try") return "entered";
          const marker = path.join(directory, "in-critical");
          const descriptor = fs.openSync(marker, "wx");
          fs.closeSync(descriptor);
          const counter = path.join(directory, "counter.json");
          const current = JSON.parse(fs.readFileSync(counter, "utf8"));
          Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 120);
          fs.writeFileSync(counter, JSON.stringify(current + 1));
          fs.unlinkSync(marker);
          return current + 1;
        }, lockOptions);
      }
      process.send({ type: "result", result, collisions });
    } catch (error) {
      process.send({ type: "result", error: error.message, collisions });
    }
  });
  process.send({ type: "ready" });
`;

async function worker() {
  const child = spawn(process.execPath, ["--input-type=module", "-e", WORKER, MODULE_URL], {
    stdio: ["ignore", "ignore", "pipe", "ipc"],
  });
  children.push(child);
  await message(child, "ready");
  return child;
}

async function together(operations) {
  const runners = await Promise.all(operations.map(() => worker()));
  const results = runners.map((child) => message(child, "result"));
  runners.forEach((child, index) => child.send({ directory, ...operations[index] }));
  return Promise.all(results);
}

describe("release lock ownership safety", () => {
  it("does not remove a replacement lock using an earlier owner's liveness result", () => {
    const ownerPath = path.join(lockPath(), "owner.json");
    const dead = { pid: 424242, host: os.hostname(), startedAt: "2026-09-05T00:00:00.000Z" };
    const replacement = { pid: process.pid, host: os.hostname(), startedAt: "2026-09-06T00:00:00.000Z" };
    fs.mkdirSync(lockPath());
    fs.writeFileSync(ownerPath, JSON.stringify(dead));
    const read = fs.readFileSync;
    let replaced = false;
    const replace = () => {
      if (replaced) return;
      replaced = true;
      fs.rmSync(lockPath(), { recursive: true });
      fs.mkdirSync(lockPath());
      fs.writeFileSync(ownerPath, JSON.stringify(replacement));
    };
    vi.spyOn(fs, "readFileSync").mockImplementation((target, ...args) => {
      const bytes = read(target, ...args);
      // A reads old owner; B reclaims old lock; C acquires it; A's old owner
      // observation still says ESRCH, and used to authorize deleting C.
      if (target === ownerPath && !replaced) replace();
      return bytes;
    });
    const kill = process.kill;
    vi.spyOn(process, "kill").mockImplementation((pid, signal) => {
      if (pid === dead.pid) throw Object.assign(new Error("gone"), { code: "ESRCH" });
      return kill.call(process, pid, signal);
    });
    // The corrected code does not inspect owners. Place C during its first
    // wait instead, so both versions must preserve a replacement by the end.
    vi.spyOn(Atomics, "wait").mockImplementation(() => { replace(); return "timed-out"; });
    const task = vi.fn();
    expect(() => withLedgerLock(directory, task, { attempts: 3, waitMs: 1 }))
      .toThrow(/could not acquire the publish ledger lock/);
    expect(task).not.toHaveBeenCalled();
    expect(JSON.parse(read(ownerPath, "utf8"))).toEqual(replacement);
  });

  it("preserves an abandoned lock byte-for-byte without checking PID liveness", () => {
    fs.mkdirSync(lockPath());
    const bytes = '{"pid":424242,"host":"retained-host","startedAt":"2020-01-01T00:00:00.000Z"}';
    fs.writeFileSync(path.join(lockPath(), "owner.json"), bytes);
    const probe = vi.spyOn(process, "kill");
    expect(() => withLedgerLock(directory, () => "entered", { attempts: 2, waitMs: 1 }))
      .toThrow(/could not acquire the publish ledger lock/);
    expect(probe).not.toHaveBeenCalled();
    expect(fs.readFileSync(path.join(lockPath(), "owner.json"), "utf8")).toBe(bytes);
  });

  it("releases its lock when the task throws and permits the next owner", () => {
    expect(() => withLedgerLock(directory, () => { throw new Error("task failed"); })).toThrow("task failed");
    expect(fs.existsSync(lockPath())).toBe(false);
    expect(withLedgerLock(directory, () => "next")).toBe("next");
  });

  it("reports a filesystem acquisition error without treating it as contention", () => {
    const mkdir = fs.mkdirSync;
    vi.spyOn(fs, "mkdirSync").mockImplementation((target, options) => {
      if (target === lockPath()) throw Object.assign(new Error("disk denied"), { code: "EACCES" });
      return mkdir(target, options);
    });
    const wait = vi.spyOn(Atomics, "wait");
    expect(() => withLedgerLock(directory, () => "entered", { attempts: 2, waitMs: 1 })).toThrow("disk denied");
    expect(wait).not.toHaveBeenCalled();
  });

  it("does not enter the task or leave an owned lock after owner metadata fails", () => {
    const write = fs.writeFileSync;
    vi.spyOn(fs, "writeFileSync").mockImplementation((target, ...args) => {
      if (target === path.join(lockPath(), "owner.json")) throw new Error("metadata failed");
      return write(target, ...args);
    });
    const task = vi.fn();
    expect(() => withLedgerLock(directory, task, { attempts: 2, waitMs: 1 })).toThrow("metadata failed");
    expect(task).not.toHaveBeenCalled();
    expect(fs.existsSync(lockPath())).toBe(false);
  });

  it("preserves unexpected lock contents instead of recursively discarding them", () => {
    const retained = path.join(lockPath(), "reconciliation.json");
    expect(() => withLedgerLock(directory, () => fs.writeFileSync(retained, "{}"))).toThrow(/ENOTEMPTY/);
    expect(fs.readFileSync(retained, "utf8")).toBe("{}");
    expect(fs.existsSync(lockPath())).toBe(true);
  });

  it("serializes four genuinely overlapping processes without lost writes", async () => {
    fs.writeFileSync(path.join(directory, "counter.json"), "0");
    const results = await together(Array.from({ length: 4 }, () => ({ mode: "increment" })));
    expect(results.every((entry) => !entry.error)).toBe(true);
    expect(results.map((entry) => entry.result).sort()).toEqual([1, 2, 3, 4]);
    expect(results.reduce((sum, entry) => sum + entry.collisions, 0)).toBeGreaterThan(0);
    expect(fs.readFileSync(path.join(directory, "counter.json"), "utf8")).toBe("4");
    expect(fs.existsSync(lockPath())).toBe(false);
  });

  it("preserves ledger and lock after a real owner dies, rejecting both contenders", async () => {
    const ledgerPath = path.join(directory, "published.json");
    const bytes = JSON.stringify({ published: { worker: { pending: { state: "PENDING_RECONCILIATION" } } }, consumedNonces: [] });
    fs.writeFileSync(ledgerPath, bytes);
    const child = await worker();
    const entered = message(child, "entered");
    child.send({ directory, mode: "hold" });
    await entered;
    const ownerBytes = fs.readFileSync(path.join(lockPath(), "owner.json"), "utf8");
    const exited = new Promise((resolve) => child.once("exit", resolve));
    child.kill("SIGKILL");
    await exited;
    const results = await together([{ mode: "try" }, { mode: "try" }]);
    expect(results.every((entry) => entry.error?.includes("could not acquire the publish ledger lock"))).toBe(true);
    expect(fs.readFileSync(path.join(lockPath(), "owner.json"), "utf8")).toBe(ownerBytes);
    expect(fs.readFileSync(ledgerPath, "utf8")).toBe(bytes);
  });

  // Generic attempt and nonce semantics, on the site destination: these child processes cannot
  // be mocked, and a Worker reservation now refuses on the baseline's preparation-only scope.
  it("retains attempt and nonce semantics through overlapping reserve and exact confirmation", async () => {
    const facts = {
      head: "a".repeat(40), actualContentHash: "b".repeat(64), worktreeDirtyPaths: [],
      deployableContent: {
        hash: "b".repeat(64), kind: "BUNDLE", sourceHash: "c".repeat(64), reason: null,
        sourceConfig: { path: "worker/wrangler.release.toml", bytes: REAL_CONFIG },
      },
      attestation: { verifiedAt: "2026-09-06T00:00:00.000Z", actor: "isolated-test", nonce: "isolated-nonce-one" },
    };
    const results = await together(["one", "two"].map((name) => ({
      mode: "reserve", args: { destination: "site", now: "2026-09-06T00:00:00.000Z",
        facts: { ...facts, attestation: { ...facts.attestation, nonce: `isolated-nonce-${name}` } } },
    })));
    expect(results.filter((entry) => !entry.error)).toHaveLength(1);
    expect(results.find((entry) => entry.error).error).toMatch(/unreconciled attempt/);
    expect(results.reduce((sum, entry) => sum + entry.collisions, 0)).toBeGreaterThan(0);
    const attemptId = results.find((entry) => entry.result).result.attemptId;
    const ledgerPath = path.join(directory, "published.json");
    const pending = JSON.parse(fs.readFileSync(ledgerPath, "utf8"));
    expect(pending.published.site.pending.attemptId).toBe(attemptId);
    expect(pending.consumedNonces).toHaveLength(1);
    const [confirmed] = await together([{ mode: "confirm", args: { destination: "site", attemptId, facts } }]);
    expect(confirmed.error).toBeUndefined();
    const completed = JSON.parse(fs.readFileSync(ledgerPath, "utf8"));
    expect(completed.published.site).toMatchObject({ state: "CONFIRMED", attemptId });
    expect(completed.consumedNonces).toEqual(pending.consumedNonces);
  });
});
