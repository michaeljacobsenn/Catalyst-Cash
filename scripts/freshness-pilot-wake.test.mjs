// Parameterized TEST daily boundary plus actual unmodified command HOLD; zero live authority/cycle credit.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { afterEach, expect, it, vi } from "vitest";
import { readAnchorRenewalConfiguration, RENEWAL_JOURNAL_DIRECTORY } from "./freshness-pilot-anchor-renewal.mjs";
import { runRecordedPilotDay, readPilotDayState } from "./freshness-pilot-day-state.mjs";
import { CYCLE_STEPS } from "./freshness-daily-cycle.mjs";
import { runPilotWakeCommand, pilotWakeCLI } from "./freshness-pilot-wake.mjs";
const substitute = vi.hoisted(() => ({ run: null }));
vi.mock("./freshness-pilot-daily-cycle.mjs", async original => {
  const actual = await original();
  return { ...actual, runPilotDailyCycleCommand: input => substitute.run ? substitute.run(input) : actual.runPilotDailyCycleCommand(input) };
});
const roots = [];
afterEach(() => { substitute.run = null; vi.restoreAllMocks(); vi.useRealTimers(); for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true }); });
function fixture() {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "pilot-wake-TEST-")));
  fs.chmodSync(root, 0o700); roots.push(root);
  const ledgerPath = path.join(root, "TEST-only-ledger.jsonl"); fs.writeFileSync(ledgerPath, "{}\n", { mode: 0o600 });
  const config = { schemaVersion: 2, type: "pilot-anchor-renewal", activation: "INACTIVE", signingPath: "K1_SUPERVISED",
    stateRoot: root, ledgerPath, appSnapshotCommit: "a".repeat(40), implementationCommit: "b".repeat(40), implementationInputDigest: "c".repeat(64),
    ownerPrincipalId: "TEST-wake-owner", ownerEpoch: 1, expectedHosts: ["paypal.com", "onepay.com"], expectedSourceCount: 2,
    maximumStarts: 4, environmentModule: null, environmentModuleSha256: null, delegation: null, revocation: null };
  const file = path.join(root, "pilot-anchor-renewal.json"); fs.writeFileSync(file, JSON.stringify(config), { mode: 0o600 });
  return { root, file, config, journal: path.join(root, RENEWAL_JOURNAL_DIRECTORY) };
}
function clock(iso) { vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(new Date(iso)); }
async function testDay(root, before = async () => {}) {
  const config = readAnchorRenewalConfiguration(root);
  return runRecordedPilotDay({ config, qualification: {}, execute: async context => {
    await before();
    const receipt = { schemaVersion: 1, type: "scoped-pilot-daily-cycle-receipt", completedSteps: [...CYCLE_STEPS], stoppedAt: null,
      counted: true, code: 0, ledgerPrefixSha256: "d".repeat(64), anchorReceipt: { TEST: "substituted-native-boundary" },
      runReceipt: { TEST: "substituted-scoped-boundary" }, verdict: { counted: true, civilDate: context.civilDate } };
    const evidence = [{ ledgerPrefixSha256: receipt.ledgerPrefixSha256 }, { anchorReceipt: receipt.anchorReceipt },
      { status: 0, anchorReceipt: receipt.anchorReceipt }, { runReceipt: receipt.runReceipt }, { verdict: receipt.verdict }];
    for (const [i, step] of CYCLE_STEPS.entries()) await context.recordProgress({ step, evidence: evidence[i] });
    return receipt; // This synthetic verdict is TEST-only, never programme credit.
  } });
}
it.each(["2026-10-26T12:59:59.999Z", "2026-11-09T13:59:59.999Z"])("stands down before09:00 in EDT/EST without dispatch or yesterday claim: %s", iso => {
  const f = fixture(); clock(iso); const calls = vi.fn(); substitute.run = calls;
  return runPilotWakeCommand(f.root).then(result => { expect(result.stoppedAt).toBe("PILOT_BEFORE_0900"); expect(calls).not.toHaveBeenCalled(); expect(fs.existsSync(f.journal)).toBe(false); });
});
it("uses actual unmodified daily preclaim and preserves unavailable authority/no import/no claim", async () => {
  const f = fixture(); clock("2026-10-26T15:00:00.000Z");
  fs.writeFileSync(f.file, JSON.stringify({ ...f.config, activation: "ACTIVE", environmentModule: path.join(f.root, "NEVER-IMPORT.mjs"), environmentModuleSha256: "f".repeat(64) }));
  const fetch = vi.spyOn(globalThis, "fetch").mockImplementation(() => { throw Error("No TEST network"); });
  const result = await runPilotWakeCommand(f.root);
  expect(result.code).toBe(78); expect(result.counted).toBe(false); expect(result.cycleReceipt.preclaim.launchAllowed).toBe(false);
  expect(result.stoppedAt).toBe("PILOT_ACQUISITION_GRANT_UNAVAILABLE"); expect(fetch).not.toHaveBeenCalled(); expect(fs.existsSync(f.journal)).toBe(false);
});
it("late wake executes only today's original TEST day and repeated wake cannot repeat it", async () => {
  const f = fixture(); clock("2026-10-26T22:00:00.000Z"); let calls = 0;
  substitute.run = ({ root }) => { calls++; return testDay(root); };
  const first = await runPilotWakeCommand(f.root), again = await runPilotWakeCommand(f.root);
  expect(first.eligibility).toMatchObject({ civilDate: "2026-10-26", action: "TODAY_ONLY" });
  expect(first.cycleReceipt.verdict.civilDate).toBe("2026-10-26"); expect(calls).toBe(1);
  expect(again.stoppedAt).toBe("PILOT_DAY_COMPLETED");
  expect(fs.readdirSync(path.join(f.journal, "cycle-days")).every(name => name.startsWith("2026-10-26"))).toBe(true);
});
it("concurrent wakes share original durable ownership and execute one TEST boundary", async () => {
  const f = fixture(); clock("2026-10-26T15:00:00.000Z"); let release, calls = 0;
  const gate = new Promise(resolve => { release = resolve; });
  substitute.run = ({ root }) => { calls++; return testDay(root, () => gate); };
  const pending = runPilotWakeCommand(f.root); await Promise.resolve();
  const duplicate = await runPilotWakeCommand(f.root); expect(duplicate.stoppedAt).toBe("PILOT_DAY_IN_PROGRESS");
  release(); await pending; expect(calls).toBe(1);
});
it("failed original TEST day survives a fresh module import and refuses automatic retry", async () => {
  const f = fixture(); clock("2026-10-26T15:00:00.000Z"); let calls = 0;
  substitute.run = ({ root }) => { calls++; return runRecordedPilotDay({ config: readAnchorRenewalConfiguration(root), qualification: {}, execute: () => { throw Error("TEST interrupted boundary"); } }); };
  await runPilotWakeCommand(f.root); vi.resetModules();
  const restarted = await import("./freshness-pilot-wake.mjs"); const again = await restarted.runPilotWakeCommand(f.root);
  expect(again.stoppedAt).toBe("PILOT_DAY_REVIEW_REQUIRED"); expect(calls).toBe(1);
  expect(readPilotDayState(readAnchorRenewalConfiguration(f.root)).state).toBe("REVIEW_REQUIRED");
});
it("retains an original receipt for reconciliation across a synthetic midnight instead of counting the new day", async () => {
  const f = fixture(); clock("2026-10-27T03:59:59.000Z");
  substitute.run = async () => { vi.setSystemTime(new Date("2026-10-27T04:00:01.000Z")); return { code: 0, counted: true, stoppedAt: null, TEST: "substituted-boundary" }; };
  const result = await runPilotWakeCommand(f.root); expect(result.stoppedAt).toBe("PILOT_WAKE_CLOCK_OR_DAY_CHANGED_REVIEW_REQUIRED");
  expect(result.counted).toBe(false); expect(result.cycleReceipt.TEST).toBe("substituted-boundary"); expect(fs.existsSync(f.journal)).toBe(false);
});
it("real root-only CLI uses actual clock, refuses overrides, and produces no journal under held inputs", async () => {
  const f = fixture();
  for (const args of [[], ["--root", f.root, "--now", "ignored"], ["--root", f.root, "--online", "true"]]) await expect(pilotWakeCLI(args)).rejects.toThrow("PILOT_WAKE_USAGE_ROOT_ONLY");
  const result = spawnSync(process.execPath, ["scripts/freshness-pilot-wake.mjs", "--root", f.root], { encoding: "utf8", env: { ...process.env, NODE_NO_WARNINGS: "1" } });
  expect(result.status).toBe(78); const body = JSON.parse(result.stdout); expect(body.counted).toBe(false);
  expect(["PILOT_BEFORE_0900", "RENEWAL_CONFIGURATION_INACTIVE"]).toContain(body.stoppedAt); expect(fs.existsSync(f.journal)).toBe(false);
});
it("refuses synthetic same-day clock rollback after the daily boundary and preserves its receipt", async () => {
  const f = fixture(); clock("2026-10-26T15:00:00.000Z");
  substitute.run = async () => { vi.setSystemTime(new Date("2026-10-26T12:00:00.000Z")); return { code: 0, counted: true, TEST: "rollback-boundary" }; };
  const result = await runPilotWakeCommand(f.root); expect(result.counted).toBe(false);
  expect(result.stoppedAt).toBe("PILOT_WAKE_CLOCK_OR_DAY_CHANGED_REVIEW_REQUIRED"); expect(result.cycleReceipt.TEST).toBe("rollback-boundary");
});
it.each(["2026-10-26T14:00:00.000Z", "2026-10-26T16:00:00.000Z"])("refuses eligible same-day wall/monotonic mismatch after daily await: %s", async iso => {
  const f = fixture(); clock("2026-10-26T15:00:00.000Z");
  substitute.run = async () => { vi.setSystemTime(new Date(iso)); return { code: 0, counted: true, TEST: "eligible-clock-drift" }; };
  const result = await runPilotWakeCommand(f.root); expect(result.counted).toBe(false);
  expect(result.stoppedAt).toBe("PILOT_WAKE_CLOCK_OR_DAY_CHANGED_REVIEW_REQUIRED"); expect(result.cycleReceipt.TEST).toBe("eligible-clock-drift");
});
