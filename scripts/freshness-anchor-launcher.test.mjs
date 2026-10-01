// The anchor launcher, qualified against real child processes making real requests.
//
// Nothing here is mocked on the counting path: the launcher is the production module, the
// accounting is the runtime's own bundled `installAcquisitionAccounting` installed by the
// production preload, and the child issues genuine `http.request` calls. Only the *destination*
// is local — a loopback server this file starts — so no source is acquired.
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import {
  anchorChildEnvironment, anchorCaptureAttempt, launchAnchorCapture, readAccountingProof,
  resolveChildAccountingModule, ACCOUNTING_PRELOAD,
} from "./freshness-anchor-launcher.mjs";
import { renewPilotAnchor, PILOT_ANCHOR_CAMPAIGN, ACCOUNTING_PROOF_VARIABLE, MAXIMUM_STARTS_VARIABLE } from "./freshness-pilot-anchor-build.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const WORKLOAD = path.join(HERE, "test-helpers/anchor-capture-workload.mjs");
// The launcher resolves `<runtimeRoot>/lib/acquisition-grant-ledger.mjs`, so a root is staged
// with exactly that layout rather than the resolution being bypassed. The staged file is a
// one-line re-export of the repo's real accounting module: the real runtime flattens its own
// imports into `lib/`, which a straight copy of the repo file cannot satisfy, and re-exporting
// keeps the **production counting code** in the path rather than a reimplementation of it.
const REAL_ACCOUNTING = path.join(HERE, "acquisition-grant-ledger.mjs");

const cleanups = [];
let server, base, hits = 0;
// Every capture names its start allowance. These tests are about counting, not the allowance, so
// they use the run gate's own ceiling unless a test is about the allowance itself.
const ALLOWANCE = 40;

beforeAll(async () => {
  server = http.createServer((request, response) => {
    hits += 1;
    const url = new URL(request.url, "http://127.0.0.1");
    const redirect = /^\/redirect\/(\d+)$/u.exec(url.pathname);
    if (redirect) {
      const remaining = Number(redirect[1]);
      if (remaining > 0) {
        response.writeHead(302, { location: `/redirect/${remaining - 1}` });
        return response.end();
      }
      response.writeHead(200, { "content-type": "text/plain" });
      return response.end("final");
    }
    if (url.pathname === "/hang") return undefined; // never answered; the parent kills the child
    response.writeHead(200, { "content-type": "text/plain" });
    return response.end("ok " + url.pathname);
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  base = `http://127.0.0.1:${server.address().port}`;
});
afterAll(() => new Promise((resolve) => server.close(resolve)));
afterEach(() => { for (const cleanup of cleanups.splice(0).reverse()) cleanup(); });

/** An isolated workspace with its own ledger and a runtime root shaped like the real one. */
function workspace({ seedRows = 0 } = {}) {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "anchor-launcher-")));
  cleanups.push(() => fs.rmSync(dir, { recursive: true, force: true }));
  const runtimeRoot = path.join(dir, "runtime");
  fs.mkdirSync(path.join(runtimeRoot, "lib"), { recursive: true });
  fs.writeFileSync(path.join(runtimeRoot, "lib/acquisition-grant-ledger.mjs"),
    `export { installAcquisitionAccounting } from ${JSON.stringify(pathToFileURL(REAL_ACCOUNTING).href)};\n`);
  const ledgerPath = path.join(dir, "acquisition-ledger.jsonl");
  fs.writeFileSync(ledgerPath, Array.from({ length: seedRows }, (_item, index) =>
    JSON.stringify({ host: "seed.test", transport: "https.request", type: "START",
      at: new Date(Date.UTC(2026, 8, 20, 0, 0, index % 60)).toISOString(), campaign: "seed" }) + "\n").join(""));
  const stateRoot = path.join(dir, "state");
  fs.mkdirSync(stateRoot);
  return { dir, runtimeRoot, ledgerPath, stateRoot, proofPath: path.join(dir, "proof.json") };
}

const rows = (ledgerPath) => fs.readFileSync(ledgerPath, "utf8").split("\n").filter(Boolean).map((line) => JSON.parse(line));
const anchorRows = (ledgerPath) => rows(ledgerPath).filter((row) => row.campaign === PILOT_ANCHOR_CAMPAIGN);

const capture = (space, args, overrides = {}) => launchAnchorCapture({
  runtimeRoot: space.runtimeRoot, stateRoot: space.stateRoot, ledgerPath: space.ledgerPath,
  proofPath: space.proofPath, entry: WORKLOAD, args, cwd: HERE, timeoutMs: 30_000, maximumStarts: ALLOWANCE, ...overrides,
});

describe("accounting is installed before the child can reach the network", () => {
  it("injects the preload with --import and names the runtime's own accounting module", () => {
    const space = workspace();
    const env = anchorChildEnvironment({ runtimeRoot: space.runtimeRoot, stateRoot: space.stateRoot,
      ledgerPath: space.ledgerPath, proofPath: space.proofPath, maximumStarts: 4, inherited: { NODE_OPTIONS: "--max-old-space-size=512" } });
    expect(env.NODE_OPTIONS).toContain("--max-old-space-size=512");
    expect(env.NODE_OPTIONS).toContain(`--import ${JSON.stringify(ACCOUNTING_PRELOAD)}`);
    expect(env.CATALYST_ANCHOR_ACCOUNTING_MODULE).toBe(resolveChildAccountingModule(space.runtimeRoot));
    expect(env.CC_ACQUISITION_LEDGER).toBe(space.ledgerPath);
    expect(env.CATALYST_ANCHOR_CAMPAIGN).toBe(PILOT_ANCHOR_CAMPAIGN);
    expect(env[ACCOUNTING_PROOF_VARIABLE]).toBe(space.proofPath);
    expect(env[MAXIMUM_STARTS_VARIABLE]).toBe("4");
  });

  it("leaves a proof written at install time, before the entry module runs", async () => {
    const space = workspace();
    const result = await capture(space, ["requests", base, "3"]);
    expect(result.status).toBe(0);
    const proof = readAccountingProof(space.proofPath);
    expect(proof).toMatchObject({ type: "anchor-child-accounting-proof", pid: result.pid,
      campaign: PILOT_ANCHOR_CAMPAIGN, ledgerPath: space.ledgerPath });
    // Ordering is not proven by comparing millisecond timestamps — it is proven by the fact that
    // every request the child made is on the ledger ("counts one start per request" below). If
    // the install had not preceded them, they would not be counted at all.
  });

  it("refuses a runtime root with no accounting module rather than launching uncounted", () => {
    const space = workspace();
    fs.rmSync(path.join(space.runtimeRoot, "lib/acquisition-grant-ledger.mjs"));
    expect(() => anchorChildEnvironment({ runtimeRoot: space.runtimeRoot, stateRoot: space.stateRoot,
      ledgerPath: space.ledgerPath, proofPath: space.proofPath, maximumStarts: 4 })).toThrow(/ANCHOR_ACCOUNTING_MODULE_UNRESOLVED/);
  });

  it("refuses to reuse a proof path that already exists", () => {
    const space = workspace();
    fs.writeFileSync(space.proofPath, "{}\n");
    expect(() => capture(space, ["requests", base, "1"])).toThrow(/ANCHOR_ACCOUNTING_PROOF_EXISTS/);
  });

  it("refuses a proof file that is absent or not a proof", () => {
    const space = workspace();
    expect(() => readAccountingProof(space.proofPath)).toThrow(/ANCHOR_ACCOUNTING_PROOF_ABSENT/);
    fs.writeFileSync(space.proofPath, "not json\n");
    expect(() => readAccountingProof(space.proofPath)).toThrow(/ANCHOR_ACCOUNTING_PROOF_INVALID/);
    fs.writeFileSync(space.proofPath, JSON.stringify({ type: "something-else" }));
    expect(() => readAccountingProof(space.proofPath)).toThrow(/ANCHOR_ACCOUNTING_PROOF_INVALID/);
  });

  it("reports a capture whose child could not install accounting as a failed capture", async () => {
    // A ledger path that cannot be opened makes the install fail, so the preload stops the child
    // before its entry module runs and leaves no proof. The launcher must report that as a failed
    // capture rather than reading the absence of ledger growth as "it fetched nothing".
    const space = workspace();
    const attempt = anchorCaptureAttempt({ runtimeRoot: space.runtimeRoot, stateRoot: space.stateRoot,
      ledgerPath: space.dir, proofPath: space.proofPath, entry: WORKLOAD,
      args: ["requests", base, "1"], cwd: HERE, timeoutMs: 30_000, maximumStarts: ALLOWANCE });
    const result = await attempt();
    expect(result.status).not.toBe(0);
    expect(result.proofError).toBe("ANCHOR_ACCOUNTING_PROOF_ABSENT");
    expect(result.stderr).toMatch(/left no proof that acquisition accounting was installed/);
    // The child's own explanation survives rather than being replaced by a guess at the cause.
    expect(result.stderr).toMatch(/EISDIR|accounting ledger/);
    expect(fs.existsSync(space.proofPath)).toBe(false);
  });
});

describe("every dispatch is counted, whatever shape it takes", () => {
  it("counts one start per request", async () => {
    const space = workspace();
    const result = await capture(space, ["requests", base, "10"]);
    expect(result.status).toBe(0);
    const appended = anchorRows(space.ledgerPath);
    expect(appended).toHaveLength(10);
    expect(appended.every((row) => row.type === "START" && row.campaign === PILOT_ANCHOR_CAMPAIGN)).toBe(true);
    expect(new Set(appended.map((row) => row.host))).toEqual(new Set(["127.0.0.1"]));
  });

  it("counts every redirect hop, not one per logical fetch", async () => {
    const space = workspace();
    // One logical fetch that traverses three hops before its 200.
    const result = await capture(space, ["redirect", base, "3"]);
    expect(result.status).toBe(0);
    expect(anchorRows(space.ledgerPath)).toHaveLength(3);
  });

  it("counts a retry the same as a first attempt", async () => {
    const space = workspace();
    const result = await capture(space, ["retry", base, "4"]);
    expect(result.status).toBe(0);
    expect(anchorRows(space.ledgerPath)).toHaveLength(4);
  });

  it("accumulates across restarts instead of starting over", async () => {
    const space = workspace();
    await capture(space, ["requests", base, "4"]);
    fs.rmSync(space.proofPath);
    const second = { ...space, proofPath: path.join(space.dir, "proof-2.json") };
    const result = await capture(second, ["requests", base, "3"]);
    expect(result.status).toBe(0);
    expect(anchorRows(space.ledgerPath)).toHaveLength(7);
  });
});

describe("a total is not coverage", () => {
  it("refuses a capture that reached its total without covering every source's host", async () => {
    // Redirect or retry inflation on a few sources looks identical to a full sweep from the
    // total alone, and would hide a source fetched through an uncounted transport. The cohort's
    // own hosts are what must appear — not a distinct count, since two of the ten real pilot
    // cards are Costco cards on one citi.com host.
    const space = workspace();
    await expect(renewPilotAnchor({
      ledgerPath: space.ledgerPath, expectedSourceCount: 10,
      expectedHosts: ["127.0.0.1", "never-fetched.example"],
      captureAttempt: anchorCaptureAttempt({ runtimeRoot: space.runtimeRoot, stateRoot: space.stateRoot,
        ledgerPath: space.ledgerPath, proofPath: space.proofPath, entry: WORKLOAD,
        args: ["requests", base, "10"], cwd: HERE, timeoutMs: 30_000, maximumStarts: ALLOWANCE }),
      assemble: async () => ({}), stateRoot: space.stateRoot, generatedAt: "2026-09-22T12:00:00.000Z",
    })).rejects.toThrow(/ANCHOR_CAPTURE_SOURCE_COVERAGE_INCOMPLETE/);
  });

  it("accepts a cohort whose sources legitimately share a host", async () => {
    const space = workspace();
    const result = await renewPilotAnchor({
      ledgerPath: space.ledgerPath, expectedSourceCount: 10, expectedHosts: Array.from({ length: 10 }, () => "127.0.0.1"),
      captureAttempt: anchorCaptureAttempt({ runtimeRoot: space.runtimeRoot, stateRoot: space.stateRoot,
        ledgerPath: space.ledgerPath, proofPath: space.proofPath, entry: WORKLOAD,
        args: ["requests", base, "10"], cwd: HERE, timeoutMs: 30_000, maximumStarts: ALLOWANCE }),
      assemble: async () => ({ directory: space.dir, verified: {}, bindings: [{ expiresAt: "2099-01-01T00:00:00.000Z" }],
        release: { manifest: { releaseId: "pilot-shared-host", appSnapshotCommit: "a".repeat(40),
          bundleCanonicalHash: "b".repeat(64), receiptBridgeBundleCanonicalHash: "c".repeat(64),
          rawEvidenceBreadth: { numerator: 10, denominator: 339, percent: 2.95, fullCurrent: false } } } }),
      stateRoot: space.stateRoot, generatedAt: "2026-09-22T12:00:00.000Z",
    });
    expect(result.metering.observedHosts).toEqual(["127.0.0.1"]);
  });
});

describe("the grant's own ceiling does the refusing", () => {
  it("refuses once the allowance is exhausted, and the child fails rather than fetching", async () => {
    // 300 is the default ceiling for any ledger that is not the one approved extension.
    const space = workspace({ seedRows: 298 });
    const result = await capture(space, ["requests", base, "5"]);
    expect(result.status).not.toBe(0);
    expect(result.stderr).toMatch(/ACQUISITION_CEILING_REACHED|ceiling/i);
    // Exactly the remaining two were admitted; the ledger never passes its ceiling.
    expect(anchorRows(space.ledgerPath)).toHaveLength(2);
    expect(rows(space.ledgerPath)).toHaveLength(300);
  });

  it("admits nothing at all when the ledger is already at its ceiling", async () => {
    const space = workspace({ seedRows: 300 });
    const result = await capture(space, ["requests", base, "2"]);
    expect(result.status).not.toBe(0);
    expect(anchorRows(space.ledgerPath)).toHaveLength(0);
    expect(rows(space.ledgerPath)).toHaveLength(300);
  });
});

describe("an interrupted capture overcounts rather than undercounts", () => {
  it("keeps the start of a request the child was killed during", async () => {
    const space = workspace();
    const launched = capture(space, ["interrupt", base, "1"], { timeoutMs: 2_500 });
    const result = await launched;
    // Killed while the second request hung: it was admitted before the transport ran.
    expect(result.status === null || result.status !== 0).toBe(true);
    const appended = anchorRows(space.ledgerPath);
    expect(appended.length).toBeGreaterThanOrEqual(2);
    // And the proof survives, so the interruption is attributable rather than a silent gap.
    expect(readAccountingProof(space.proofPath).pid).toBe(result.pid);
  });

  it("lets a restart after an interruption resume against the committed count", async () => {
    const space = workspace();
    await capture(space, ["interrupt", base, "1"], { timeoutMs: 2_500 });
    const before = anchorRows(space.ledgerPath).length;
    fs.rmSync(space.proofPath);
    const resumed = { ...space, proofPath: path.join(space.dir, "proof-2.json") };
    const result = await capture(resumed, ["requests", base, "2"]);
    expect(result.status).toBe(0);
    expect(anchorRows(space.ledgerPath)).toHaveLength(before + 2);
  });
});

describe("renewal refuses an unaccounted capture before assembling", () => {
  it("drives the real launcher through renewPilotAnchor and proves the metering", async () => {
    const space = workspace();
    let assembled = false;
    const result = await renewPilotAnchor({
      ledgerPath: space.ledgerPath, expectedSourceCount: 10, expectedHosts: ["127.0.0.1"], maximumStarts: 20,
      captureAttempt: anchorCaptureAttempt({ runtimeRoot: space.runtimeRoot, stateRoot: space.stateRoot,
        ledgerPath: space.ledgerPath, proofPath: space.proofPath, entry: WORKLOAD,
        args: ["requests", base, "10"], cwd: HERE, timeoutMs: 30_000, maximumStarts: ALLOWANCE }),
      assemble: async () => {
        assembled = true;
        return { directory: path.join(space.dir, "release"), verified: {},
          bindings: [{ expiresAt: "2099-01-01T00:00:00.000Z" }],
          release: { manifest: { releaseId: "pilot-anchor-launcher", appSnapshotCommit: "a".repeat(40),
            bundleCanonicalHash: "b".repeat(64), receiptBridgeBundleCanonicalHash: "c".repeat(64),
            rawEvidenceBreadth: { numerator: 10, denominator: 339, percent: 2.95, fullCurrent: false } } } };
      },
      stateRoot: space.stateRoot, generatedAt: "2026-09-22T12:00:00.000Z",
    });
    expect(assembled).toBe(true);
    expect(result.metering).toMatchObject({ campaign: PILOT_ANCHOR_CAMPAIGN, appendedStarts: 10 });
    expect(result.receipt.acquisition.appendedStarts).toBe(10);
  });

  it("never assembles when the capture was refused at the ceiling", async () => {
    const space = workspace({ seedRows: 300 });
    let assembled = false;
    await expect(renewPilotAnchor({
      ledgerPath: space.ledgerPath, expectedSourceCount: 10, expectedHosts: ["127.0.0.1"],
      captureAttempt: anchorCaptureAttempt({ runtimeRoot: space.runtimeRoot, stateRoot: space.stateRoot,
        ledgerPath: space.ledgerPath, proofPath: space.proofPath, entry: WORKLOAD,
        args: ["requests", base, "10"], cwd: HERE, timeoutMs: 30_000, maximumStarts: ALLOWANCE }),
      assemble: async () => { assembled = true; return {}; },
      stateRoot: space.stateRoot, generatedAt: "2026-09-22T12:00:00.000Z",
    })).rejects.toThrow(/ANCHOR_CAPTURE_FAILED/);
    expect(assembled).toBe(false);
  });
});

describe("the capture's own allowance refuses start N+1 before it is admitted or sent (G3)", () => {
  const refusedAt = (space) => readAccountingProof(space.proofPath).capRefusals;

  it("requires a named allowance within the run gate's ceiling", () => {
    const space = workspace();
    const env = (maximumStarts) => () => anchorChildEnvironment({ runtimeRoot: space.runtimeRoot, stateRoot: space.stateRoot,
      ledgerPath: space.ledgerPath, proofPath: space.proofPath, maximumStarts });
    for (const bad of [undefined, null, 0, -1, 1.5, "4", 41]) expect(env(bad)).toThrow(/ANCHOR_MAXIMUM_STARTS_INVALID/);
    expect(env(40)()[MAXIMUM_STARTS_VARIABLE]).toBe("40");
  });

  it("the launcher's allowance wins over a watcher environment that names another", async () => {
    const space = workspace();
    const result = await capture(space, ["requests", base, "3"], { maximumStarts: 2,
      watcherEnvironment: { [MAXIMUM_STARTS_VARIABLE]: "40" } });
    expect(result.status).not.toBe(0);
    expect(anchorRows(space.ledgerPath)).toHaveLength(2);
  });

  it("the preload refuses a child with no allowance before its entry runs", () => {
    const space = workspace();
    const env = anchorChildEnvironment({ runtimeRoot: space.runtimeRoot, stateRoot: space.stateRoot,
      ledgerPath: space.ledgerPath, proofPath: space.proofPath, maximumStarts: 4, preloadByArgument: true, inherited: {} });
    delete env[MAXIMUM_STARTS_VARIABLE];
    const before = hits;
    const child = spawnSync(process.execPath, ["--import", ACCOUNTING_PRELOAD, WORKLOAD, "requests", base, "1"],
      { cwd: HERE, env, encoding: "utf8" });
    expect(child.status).not.toBe(0);
    expect(child.stderr).toMatch(/ANCHOR_MAXIMUM_STARTS_REQUIRED/);
    expect(hits).toBe(before);
    expect(anchorRows(space.ledgerPath)).toHaveLength(0);
  });

  for (const [mode, count, allowance] of [["requests", 5, 3], ["redirect", 4, 2], ["retry", 4, 3]]) {
    it(`refuses ${mode} start ${allowance + 1} with ${allowance} admitted, counted and sent`, async () => {
      const space = workspace();
      const before = hits;
      const result = await capture(space, [mode, base, String(count)], { maximumStarts: allowance });
      expect(result.status).not.toBe(0);
      expect(result.stderr).toMatch(/ANCHOR_START_CAP_REACHED/);
      expect(anchorRows(space.ledgerPath)).toHaveLength(allowance);
      // Refused before the transport: the server saw exactly the admitted starts.
      expect(hits - before).toBe(allowance);
      expect(refusedAt(space)).toEqual([expect.objectContaining({ type: "ANCHOR_START_CAP_REFUSED", code: "ANCHOR_START_CAP_REACHED", spent: allowance,
        maximumStarts: allowance, transport: "http.request" })]);
      expect(readAccountingProof(space.proofPath)).toMatchObject({ maximumStarts: allowance, openingStarts: 0 });
    });
  }

  it("counts the allowance from the ledger's opening count, not from zero", async () => {
    const space = workspace({ seedRows: 7 });
    const result = await capture(space, ["requests", base, "3"], { maximumStarts: 2 });
    expect(result.status).not.toBe(0);
    expect(anchorRows(space.ledgerPath)).toHaveLength(2);
    expect(readAccountingProof(space.proofPath)).toMatchObject({ openingStarts: 7, maximumStarts: 2 });
  });

  it("shares one allowance with a node grandchild", async () => {
    const space = workspace();
    const before = hits;
    const result = await capture(space, ["grandchild", base, "2"], { maximumStarts: 3 });
    expect(result.status).not.toBe(0);
    expect(anchorRows(space.ledgerPath)).toHaveLength(3);
    expect(hits - before).toBe(3);
    expect(refusedAt(space)).toHaveLength(1);
    expect(refusedAt(space)[0].pid).not.toBe(result.pid);
  });

  it("holds exactly under two concurrent grandchildren racing for the last starts", async () => {
    for (let round = 0; round < 3; round += 1) {
      const space = workspace();
      const before = hits;
      await capture(space, ["concurrent", base, "4"], { maximumStarts: 5 });
      expect(anchorRows(space.ledgerPath)).toHaveLength(5);
      expect(hits - before).toBe(5);
      // Each grandchild stops at its first refusal; every refusal saw the whole allowance spent.
      expect(refusedAt(space).length).toBeGreaterThanOrEqual(1);
      expect(refusedAt(space).every((refusal) => refusal.code === "ANCHOR_START_CAP_REACHED" && refusal.spent === 5)).toBe(true);
    }
  });

  it("refuses at once, without breaking it, a start lock left by a process that died", async () => {
    const space = workspace();
    const before = hits, started = Date.now();
    const result = await capture(space, ["orphan", base, "1"], { maximumStarts: 4 });
    expect(result.status).not.toBe(0);
    expect(Date.now() - started).toBeLessThan(15_000);
    expect(hits - before).toBe(0);
    expect(anchorRows(space.ledgerPath)).toHaveLength(0);
    expect(refusedAt(space)).toEqual([expect.objectContaining({ code: "ANCHOR_START_CAP_LOCK_ORPHANED" })]);
    expect(fs.existsSync(space.proofPath + ".lock")).toBe(true);
  });

  it("caps fetch the same way, before the start is admitted or sent", async () => {
    const space = workspace();
    const before = hits;
    const result = await capture(space, ["fetch", base, "3"], { maximumStarts: 2 });
    expect(result.status).not.toBe(0);
    expect(anchorRows(space.ledgerPath)).toHaveLength(2);
    expect(hits - before).toBe(2);
    expect(refusedAt(space)).toEqual([expect.objectContaining({ code: "ANCHOR_START_CAP_REACHED", transport: "fetch", spent: 2 })]);
  });

  it("with the preload passed by argument (no NODE_OPTIONS), still counts and caps the entry process", async () => {
    const space = workspace();
    const env = anchorChildEnvironment({ runtimeRoot: space.runtimeRoot, stateRoot: space.stateRoot, ledgerPath: space.ledgerPath,
      proofPath: space.proofPath, maximumStarts: 2, preloadByArgument: true, inherited: {} });
    expect(env.NODE_OPTIONS).toBeUndefined();
    const result = await capture(space, ["requests", base, "3"], { maximumStarts: 2, preloadByArgument: true, inherited: {} });
    expect(result.status).not.toBe(0);
    expect(anchorRows(space.ledgerPath)).toHaveLength(2);
    expect(refusedAt(space)).toHaveLength(1);
  });

  it("refuses a stale refusal record at the proof path rather than inheriting it", () => {
    const space = workspace();
    fs.writeFileSync(space.proofPath + ".refusals.jsonl", "{}\n");
    expect(() => capture(space, ["requests", base, "1"])).toThrow(/ANCHOR_ACCOUNTING_PROOF_EXISTS/);
  });
});
