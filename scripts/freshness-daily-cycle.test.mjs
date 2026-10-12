// One day, end to end, with the real accounting on the capture side and the real acceptance
// oracle on the judging side.
//
// The anchor half is not simulated: `renewPilotAnchor` drives the production launcher, which
// spawns a real child with the production preload, which installs the runtime's own
// `installAcquisitionAccounting` and appends to a real ledger file. The verdict is the real
// `evaluateCountedCycle` reading that same file from disk. What is supplied by the test is the
// scoped run's receipt — the bridge's own composition (admission, claim, the real compiler,
// report, notice) is qualified where it belongs, in `freshness-production-scoped-run.test.mjs`
// and the exact lane, and re-driving it here would qualify nothing new.
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { runDailyPilotCycle, snapshotLedgerPrefix, CYCLE_STEPS } from "./freshness-daily-cycle.mjs";
import { renewPilotAnchor, PILOT_ANCHOR_CAMPAIGN } from "./freshness-pilot-anchor-build.mjs";
import { anchorCaptureAttempt } from "./freshness-anchor-launcher.mjs";
import { SCOPED_CAMPAIGN_PREFIX, PILOT_SCOPE } from "./freshness-cycle-acceptance.mjs";
import { A6_PILOT_SCOPES } from "../shared/a6PilotScopes.js";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const WORKLOAD = path.join(HERE, "test-helpers/anchor-capture-workload.mjs");
const REAL_ACCOUNTING = path.join(HERE, "acquisition-grant-ledger.mjs");
const sha = (value) => crypto.createHash("sha256").update(value).digest("hex");
const COHORT = [...A6_PILOT_SCOPES.EXACT_TEN_RECORD_CAPTURE.recordIds];
const ANCHOR_RELEASE_ID = "pilot-anchor-day-1";
const ANCHOR_BRIDGE = sha("anchor-bridge");

const cleanups = [];
let server, base;
beforeAll(async () => {
  server = http.createServer((request, response) => {
    response.writeHead(200, { "content-type": "text/plain" });
    response.end("ok");
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  base = `http://127.0.0.1:${server.address().port}`;
});
afterAll(() => new Promise((resolve) => server.close(resolve)));
afterEach(() => { for (const cleanup of cleanups.splice(0).reverse()) cleanup(); });

function workspace() {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "daily-cycle-")));
  cleanups.push(() => fs.rmSync(dir, { recursive: true, force: true }));
  const runtimeRoot = path.join(dir, "runtime");
  fs.mkdirSync(path.join(runtimeRoot, "lib"), { recursive: true });
  fs.writeFileSync(path.join(runtimeRoot, "lib/acquisition-grant-ledger.mjs"),
    `export { installAcquisitionAccounting } from ${JSON.stringify(pathToFileURL(REAL_ACCOUNTING).href)};\n`);
  const ledgerPath = path.join(dir, "acquisition-ledger.jsonl");
  fs.writeFileSync(ledgerPath, JSON.stringify({ host: "prior.test", transport: "https.request",
    type: "START", at: "2026-09-20T00:00:00.000Z", campaign: "prior" }) + "\n");
  const stateRoot = path.join(dir, "state");
  fs.mkdirSync(stateRoot);
  return { dir, runtimeRoot, ledgerPath, stateRoot };
}

/** The real renewal: real launcher, real child, real accounting, real metering assertion. */
function renewal(space, { requests = 10, assembleFails = false } = {}) {
  let index = 0;
  return async () => renewPilotAnchor({
    ledgerPath: space.ledgerPath, expectedSourceCount: 10, expectedHosts: ["127.0.0.1"], maximumStarts: 20,
    captureAttempt: anchorCaptureAttempt({
      runtimeRoot: space.runtimeRoot, stateRoot: space.stateRoot, ledgerPath: space.ledgerPath,
      proofPath: path.join(space.dir, `proof-${index += 1}.json`), entry: WORKLOAD,
      args: ["requests", base, String(requests)], cwd: HERE, timeoutMs: 30_000, maximumStarts: 20 }),
    assemble: async () => {
      if (assembleFails) throw Object.assign(new TypeError("assembly refused"), { code: "PILOT_RELEASE_ID_IMPERSONATES_FULL_LANE" });
      return { directory: path.join(space.dir, "release"), verified: {},
        bindings: [{ expiresAt: "2026-09-23T12:00:00.000Z" }],
        release: { manifest: { releaseId: ANCHOR_RELEASE_ID, appSnapshotCommit: "a".repeat(40),
          bundleCanonicalHash: sha("bundle"), receiptBridgeBundleCanonicalHash: ANCHOR_BRIDGE,
          rawEvidenceBreadth: { numerator: 10, denominator: 339, percent: 2.95, fullCurrent: false } } } };
    },
    stateRoot: space.stateRoot, generatedAt: "2026-09-22T12:00:00.000Z",
  });
}

/** The scoped run's own acquisition, appended by the run as the campaign the ledger records. */
function scopedRun(space, { eligible = 10, status = "COMPLETED", scopedStarts = 10, compilation } = {}) {
  return async () => {
    fs.appendFileSync(space.ledgerPath, Array.from({ length: scopedStarts }, (_item, index) =>
      JSON.stringify({ host: `issuer-${index}.test`, transport: "watcher-pinned-https:x", type: "START",
        at: `2026-09-22T13:${String(index).padStart(2, "0")}:00.000Z`,
        campaign: SCOPED_CAMPAIGN_PREFIX + (index % 10) }) + "\n").join(""));
    return {
      mode: "PRODUCTION_SCOPED_RUN", code: status === "COMPLETED" ? 0 : 78,
      occurrence: { status, dispatched: 1, occurrence: "daily:2026-09-22" },
      compilation: compilation ?? { ok: true, eligibleRecordCount: eligible,
        nativeReleaseId: ANCHOR_RELEASE_ID, nativeBridgeHash: ANCHOR_BRIDGE,
        nativeReleaseDirectory: path.join(space.dir, "release"),
        accounting: { recordDenominator: PILOT_SCOPE.recordDenominator, selectedRecordCount: 10,
          eligibleRecordCount: eligible, selectedDebtRecordCount: 10 - eligible, unavailableRecordCount: 329 },
        outcomes: COHORT.map((recordId, n) => ({ recordId, runtimeBindingPrepared: n < eligible,
          reasonCodes: n < eligible ? [] : ["SCOPED_FULL_EVIDENCE_CHANGED"] })) },
      ledger: { before: {}, after: {}, appended: scopedStarts },
      notification: status === "COMPLETED" ? { status: "QUIET", messages: [] }
        : { status: "PUBLISHED", messages: [{ status: "PUBLISHED", occurrence: "daily:2026-09-22" }] },
      transport: [], operationalCredit: "NONE",
    };
  };
}

const allocation = { scope: "EXACT_TEN_RECORD_CAPTURE", scopedDayGrant: 20, anchorDayGrant: 20, eligibleRecordCoverageFloor: 10 };
const worker = { reportStatus: "COMPLETED", acceptedReports: 1, incident: false };
const tick = { observed: true };
const ASOF = new Date("2026-09-22T14:00:00.000Z");

const run = (space, overrides = {}) => runDailyPilotCycle({
  ledgerPath: space.ledgerPath, allocation,
  renewAnchor: overrides.renewAnchor ?? renewal(space),
  runScoped: overrides.runScoped ?? scopedRun(space),
  registerAnchor: "registerAnchor" in overrides ? overrides.registerAnchor : async () => ({ status: 0 }),
  workerStatus: "workerStatus" in overrides ? overrides.workerStatus : worker,
  tick: "tick" in overrides ? overrides.tick : tick,
  asOf: ASOF, civilDate: overrides.civilDate, recordProgress: overrides.recordProgress ?? null,
});

describe("a day that counts", () => {
  it("renews, registers, runs and is judged — with the anchor's own spend really on the ledger", async () => {
    const space = workspace();
    const result = await run(space);
    expect(result.completedSteps).toEqual([...CYCLE_STEPS]);
    expect(result).toMatchObject({ stoppedAt: null, counted: true, code: 0 });
    expect(result.verdict.failures).toEqual([]);
    expect(result.anchorReceipt.acquisition).toMatchObject({ campaign: PILOT_ANCHOR_CAMPAIGN, appendedStarts: 10 });
    // Both halves are on one ledger and each is counted against its own grant.
    expect(result.verdict).toMatchObject({ anchorStarts: 10, scopedStarts: 10, appendedStarts: 20 });
    const rows = fs.readFileSync(space.ledgerPath, "utf8").split("\n").filter(Boolean).map((line) => JSON.parse(line));
    expect(rows.filter((row) => row.campaign === PILOT_ANCHOR_CAMPAIGN)).toHaveLength(10);
    expect(rows).toHaveLength(21);
  });

  it("snapshots the prefix before either half acquires", async () => {
    const space = workspace();
    const before = snapshotLedgerPrefix(space.ledgerPath);
    const result = await run(space);
    expect(result.ledgerPrefixSha256).toBe(before);
    // Had it been taken after the renewal, the anchor's ten starts would be invisible.
    expect(result.verdict.anchorStarts).toBe(10);
  });
});

describe("a day that does not count is reported as such, never as a pass", () => {
  it("fails acceptance on an all-debt compile and exits non-zero", async () => {
    const space = workspace();
    const result = await run(space, { runScoped: scopedRun(space, { eligible: 0 }) });
    expect(result).toMatchObject({ counted: false, code: 78, stoppedAt: null });
    expect(result.verdict.failures).toEqual(["e3-coverage"]);
  });

  it("fails on a day the Worker did not accept, and on a day the tick never saw", async () => {
    const space = workspace();
    expect((await run(space, { workerStatus: null })).verdict.failures).toContain("e4");
    const other = workspace();
    expect((await run(other, { tick: null })).verdict.failures).toContain("e7");
  });

  it("refuses a run whose compile failed, without calling it an acquisition problem", async () => {
    const space = workspace();
    const result = await run(space, { runScoped: scopedRun(space, { status: "FAILED",
      compilation: { ok: false, code: "RECORD_RELEASE_STALE" } }) });
    expect(result.counted).toBe(false);
    expect(result.verdict.failures).toEqual(expect.arrayContaining(["e1", "e3-compiled"]));
    expect(result.verdict.failures).not.toContain("e2-growth");
  });
});

describe("the day stops at the step that failed", () => {
  it("stops at the renewal when the capture was unaccounted, and never runs the occurrence", async () => {
    const space = workspace();
    let ran = false;
    const result = await run(space, {
      // Zero requests: the child installs accounting and fetches nothing, so the metering check
      // refuses before assembly, exactly as it must.
      renewAnchor: renewal(space, { requests: 0 }),
      runScoped: async () => { ran = true; return {}; },
    });
    expect(result).toMatchObject({ stoppedAt: "ANCHOR_CAPTURE_NOT_METERED", counted: false });
    expect(result.completedSteps).toEqual(["LEDGER_PREFIX", "RENEW_ANCHOR"]);
    expect(ran).toBe(false);
  });

  it("stops at the renewal when assembly itself refused", async () => {
    const space = workspace();
    const result = await run(space, { renewAnchor: renewal(space, { assembleFails: true }) });
    expect(result.stoppedAt).toBe("PILOT_RELEASE_ID_IMPERSONATES_FULL_LANE");
    expect(result.completedSteps).toEqual(["LEDGER_PREFIX", "RENEW_ANCHOR"]);
  });

  it("stops at registration, before the occurrence reads an unregistered anchor", async () => {
    const space = workspace();
    let ran = false;
    const result = await run(space, {
      registerAnchor: async () => ({ status: 1, stderr: "RECORD_RELEASE_STALE" }),
      runScoped: async () => { ran = true; return {}; },
    });
    expect(result).toMatchObject({ stoppedAt: "ANCHOR_REGISTRATION_FAILED", counted: false });
    expect(result.detail).toContain("RECORD_RELEASE_STALE");
    expect(result.completedSteps).toEqual(["LEDGER_PREFIX", "RENEW_ANCHOR", "REGISTER_ANCHOR"]);
    expect(ran).toBe(false);
  });

  it("stops at the run when the bridge itself threw", async () => {
    const space = workspace();
    const result = await run(space, {
      runScoped: async () => { throw Object.assign(new TypeError("no selection"), { code: "UNAUTHORIZED_SELECTION" }); } });
    expect(result).toMatchObject({ stoppedAt: "UNAUTHORIZED_SELECTION", counted: false });
    expect(result.completedSteps).toEqual(["LEDGER_PREFIX", "RENEW_ANCHOR", "REGISTER_ANCHOR", "SCOPED_RUN"]);
  });

  it("refuses a day whose occurrence is not the civil day the caller meant", async () => {
    const space = workspace();
    const result = await run(space, { civilDate: "2026-09-25" });
    expect(result.stoppedAt).toBe("CYCLE_CIVIL_DATE_MISMATCH");
    expect(result.counted).toBe(false);
  });

  it("gives a scheduler a non-zero code on EVERY stop path", async () => {
    // `code` was absent on stopped receipts, and `process.exit(undefined)` exits 0 — every
    // failure would have been recorded as a clean day.
    const stops = [
      await run(workspace(), { renewAnchor: renewal(workspace(), { requests: 0 }), runScoped: async () => ({}) }),
      await run(workspace(), { renewAnchor: renewal(workspace(), { assembleFails: true }) }),
      await run(workspace(), { registerAnchor: async () => ({ status: 1, stderr: "x" }), runScoped: async () => ({}) }),
      await run(workspace(), { runScoped: async () => { throw new TypeError("boom"); } }),
      await run(workspace(), { civilDate: "2026-09-25" }),
    ];
    for (const stop of stops) {
      expect(stop.stoppedAt).toBeTruthy();
      expect(stop.code).toBe(78);
      expect(stop.counted).toBe(false);
    }
  });

  it("requires registration rather than skipping it when absent", async () => {
    // The optional branch used to fabricate a completed step and let an unregistered anchor
    // reach the run.
    const space = workspace();
    await expect(runDailyPilotCycle({ ledgerPath: space.ledgerPath, allocation,
      renewAnchor: renewal(space), runScoped: scopedRun(space) }))
      .rejects.toThrow(/CYCLE_STEP_REQUIRED/);
  });

  it("refuses a registration that reported no status at all", async () => {
    const space = workspace();
    const result = await run(space, { registerAnchor: async () => undefined, runScoped: async () => ({}) });
    expect(result).toMatchObject({ stoppedAt: "ANCHOR_REGISTRATION_FAILED", code: 78 });
    expect(result.detail).toContain("no registration status");
  });

  it("requires its own steps rather than defaulting them", async () => {
    const space = workspace();
    await expect(runDailyPilotCycle({ ledgerPath: space.ledgerPath, allocation, runScoped: async () => ({}) }))
      .rejects.toThrow(/CYCLE_STEP_REQUIRED/);
  });
  it("does not capture if preserving the initial ledger prefix failed", async () => {
    const space = workspace();
    let acquired = 0;
    const result = await run(space, {
      renewAnchor: async () => { acquired += 1; },
      recordProgress: async () => { throw new Error("disk failure"); },
    });
    expect(result).toMatchObject({ stoppedAt: "CYCLE_EVIDENCE_WRITE_FAILED", code: 78, counted: false });
    expect(acquired).toBe(0);
  });

  it("preserves successful registration before scoped dispatch and never repeats it after evidence failure", async () => {
    const space = workspace();
    let registered = 0, scoped = 0;
    const result = await run(space, {
      renewAnchor: async () => ({ receipt: { testAnchor: true } }),
      registerAnchor: async () => { registered += 1; return { status: 0 }; },
      runScoped: async () => { scoped += 1; },
      recordProgress: async ({ step }) => { if (step === "REGISTER_ANCHOR") throw new Error("disk failure"); },
    });
    expect(result).toMatchObject({ stoppedAt: "CYCLE_EVIDENCE_WRITE_FAILED", code: 78, counted: false });
    expect(result.detail).toContain("registration succeeded");
    expect(registered).toBe(1);
    expect(scoped).toBe(0);
  });

  it("preserves the actual prefix, anchor, registration, scoped receipt and acceptance in order", async () => {
    const space = workspace();
    const preserved = [];
    const result = await run(space, { recordProgress: async row => { preserved.push(row); } });
    expect(preserved.map(row => row.step)).toEqual(CYCLE_STEPS);
    expect(preserved[0].evidence.ledgerPrefixSha256).toBe(result.ledgerPrefixSha256);
    expect(preserved[1].evidence.anchorReceipt).toEqual(result.anchorReceipt);
    expect(preserved[2].evidence).toEqual({ status: 0, anchorReceipt: result.anchorReceipt });
    expect(preserved[3].evidence.runReceipt).toEqual(result.runReceipt);
    expect(preserved[4].evidence.verdict).toEqual(result.verdict);
  });

});
