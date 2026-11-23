import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { it, expect, vi } from "vitest";
import { assertK1RetainedDayCompleted, runRecordedPilotDay } from "./freshness-pilot-day-state.mjs";
import {reconstructK1RetainedHistory,readRecoveredK1RetainedHistory} from "./freshness-k1-retained-recovery.mjs";
it("retained history refuses caller-shaped state, callbacks and behavior before reading files",async()=>{
  let hooks=0;const proxy=new Proxy({},{get(){hooks++;throw Error("HOOK");},getPrototypeOf(){hooks++;return Object.prototype;}});
  for(const value of[null,{},proxy,{root:"/unopened",comparison:{expectedSql:{tables:[]}}},()=>{}]){
    await expect(reconstructK1RetainedHistory(value)).rejects.toThrow("K1_RETAINED_HISTORY_REFUSED");
    expect(()=>readRecoveredK1RetainedHistory(value)).toThrow("K1_RETAINED_HISTORY_REFUSED");
  }
  expect(hooks).toBe(0);
});
it("reconstructed diagnostics cannot manufacture private model lineage",()=>{
  for(const value of[{},Object.freeze({type:"K1_RETAINED_HISTORY_RECONSTRUCTED_DATA_ONLY",days:2,comparedTables:23}),
    {comparison:{},ledger:Buffer.from("FORGED")},null])expect(()=>readRecoveredK1RetainedHistory(value)).toThrow();
});


it("requires the newest durable completed day before a warm model can continue", async () => {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "c297-retained-day-test-")));
  const config = { stateRoot: root, configSha256: "1".repeat(64), appSnapshotCommit: "2".repeat(40),
    ownerPrincipalId: "test-owner", ownerEpoch: 1 };
  const steps = ["LEDGER_PREFIX", "RENEW_ANCHOR", "REGISTER_ANCHOR", "SCOPED_RUN", "ACCEPTANCE"];
  const testDate = day => vi.setSystemTime(new Date(day + "T14:00:00.000Z"));
  const executeDay = completedSteps => async ({ recordProgress }) => {
    for (const step of completedSteps) await recordProgress({ step, evidence: {} });
    return { schemaVersion: 1, type: "scoped-pilot-daily-cycle-receipt", completedSteps,
      stoppedAt: completedSteps.length === steps.length ? null : "ACCEPTANCE", counted: false, verdict: null, code: 78 };
  };
  vi.useFakeTimers({ toFake: ["Date"] });
  try {
    testDate("2026-11-17");
    const first = await runRecordedPilotDay({ config, execute: executeDay(steps) });
    expect(first.stoppedAt).toBeNull();
    expect(() => assertK1RetainedDayCompleted(config, "2026-11-17", "2026-11-18")).not.toThrow();
    // Retain the generated outcome privately while modelling a crash before write.
    fs.renameSync(first.evidence.outcome, first.evidence.outcome + ".uncommitted");
    expect(() => assertK1RetainedDayCompleted(config, "2026-11-17", "2026-11-18")).toThrow("DAY_K1_RETAINED_BASELINE_UNAVAILABLE");
    fs.renameSync(first.evidence.outcome + ".uncommitted", first.evidence.outcome);
    testDate("2026-11-18");
    const incomplete = await runRecordedPilotDay({ config, execute: executeDay(steps.slice(0, 4)) });
    expect(incomplete.stoppedAt).toBe("ACCEPTANCE");
    // Neither the incomplete latest day nor an older warm model may advance.
    for (const prior of ["2026-11-17", "2026-11-18"]) {
      expect(() => assertK1RetainedDayCompleted(config, prior, "2026-11-19")).toThrow("DAY_K1_RETAINED_BASELINE_UNAVAILABLE");
    }
  } finally {
    vi.useRealTimers();
    fs.rmSync(root, { recursive: true, force: true });
  }
});
