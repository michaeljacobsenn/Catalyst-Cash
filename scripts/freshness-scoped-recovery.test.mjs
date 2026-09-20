import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { afterEach, expect, it, vi } from "vitest";
import { initializeCalendar } from "./freshness-calendar-owner.mjs";
import { initializeScopedOccurrenceState, reconcileScopedOccurrence, runScopedOccurrence, scopedOccurrenceStatus } from "./freshness-scoped-occurrence.mjs";

const roots = [], now = "2026-09-20T13:05:00.000Z", owner = "recovery-owner";
const cohort = Array.from({ length: 10 }, (_, i) => `record-${i}`);
function fixture() {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "scoped-recovery-"))); roots.push(root);
  initializeCalendar(root, { owner, now: "2026-09-20T12:00:00.000Z" }); initializeScopedOccurrenceState(root, { owner, now });
  const allocation = { schemaVersion: 2, type: "a6-pilot-start-allocation", allocationId: "allocation", appSnapshotCommit: "a".repeat(40), manifestDigest: "b".repeat(64), runtimeRootHash: "c".repeat(64), selectionHash: "d".repeat(64), sourceGroupsHash: "e".repeat(64), releaseBindingHash: "f".repeat(64), ledgerPath: path.join(root, "ledger.jsonl"), ledgerPrefixSha256: "1".repeat(64), ledgerPrefixRecords: 431, ledgerPrefixStarts: 431, globalConsumedStarts: 431, pilotConsumedStarts: 1, groupConsumedStarts: [1, ...Array(9).fill(0)], futurePilotStarts: 50, futureGroupStarts: Array(10).fill(5), choiceARemainingStarts: 88, reserveStarts: 31, globalCeiling: 600 };
  return { root, owner, epoch: 1, now, assignment: { selectionHash: allocation.selectionHash, stageRoot: root, cohort }, authority: { ...allocation, allocation, id: "authority", epoch: 1, validFrom: "2026-09-20T12:00:00.000Z", validUntil: "2026-09-20T14:00:00.000Z", cohortHash: crypto.createHash("sha256").update(JSON.stringify([...cohort].sort())).digest("hex") } };
}
function execution(code) { return { code, outcomes: cohort.map(recordId => ({ recordId, status: "debt", reasons: ["FIXTURE_DEBT"], evidenceHash: "e".repeat(64) })) }; }
afterEach(() => { for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true }); });
it.each([0, 78])("recovers a real process exit after durable report persistence without executing again (code %i)", async code => {
  const input = fixture();
  const module = new URL("./freshness-scoped-occurrence.mjs", import.meta.url).href;
  const child = spawnSync(process.execPath, ["--input-type=module", "-e", `import { runScopedOccurrence } from ${JSON.stringify(module)}; await runScopedOccurrence({ ...${JSON.stringify(input)}, execute: async () => (${JSON.stringify(execution(code))}), report: async () => process.exit(73) });`], { encoding: "utf8", timeout: 10000 });
  expect(child.status, child.stderr).toBe(73);
  const row = scopedOccurrenceStatus(input.root).rows[0];
  expect(row.status).toBe("CLAIMED"); expect(row.result.code).toBe(code);
  const execute = vi.fn(), report = vi.fn();
  await expect(runScopedOccurrence({ ...input, execute, report })).resolves.toMatchObject({ status: "RECONCILIATION_REQUIRED", dispatched: 0 });
  await expect(reconcileScopedOccurrence({ ...input, occurrence: row.id, report, status: async () => ({ report: { status: code === 0 ? "COMPLETED" : "INCOMPLETE", payload_json: JSON.stringify(row.report.payload) } }) })).resolves.toMatchObject({ status: code === 0 ? "COMPLETED" : "FAILED", reconciled: true, dispatched: 0 });
  expect(execute).not.toHaveBeenCalled(); expect(report).not.toHaveBeenCalled();
  expect(scopedOccurrenceStatus(input.root).rows[0].result.reported).toBe(true);
});
it.each(["throws", "empty-ack", "missing-payload"])("does not replay or mark accepted when remote status is %s", async kind => {
  const input = fixture(), report = vi.fn();
  await runScopedOccurrence({ ...input, execute: async () => execution(78), report: async () => { throw new Error("lost"); } });
  const status = async () => { if (kind === "throws") throw new Error("offline"); return kind === "empty-ack" ? { accepted: true } : { report: { status: "COMPLETED" } }; };
  await expect(reconcileScopedOccurrence({ ...input, occurrence: "daily:2026-09-20", report, status })).resolves.toMatchObject({ status: "REPORT_PENDING", reconciled: false });
  expect(report).not.toHaveBeenCalled();
});
it("replays exact refused payload after authoritative absence but never promotes execution success", async () => {
  const input = fixture(), execute = vi.fn(async (_root, claim) => { expect(claim).toMatchObject({ owner, ownerEpoch: 1, occurrence: "daily:2026-09-20", claimToken: expect.any(String), selectionHash: input.assignment.selectionHash }); return execution(78); });
  await runScopedOccurrence({ ...input, execute, report: async () => { throw new Error("lost"); } });
  const row = scopedOccurrenceStatus(input.root).rows[0], report = vi.fn(async payload => expect(payload).toEqual(row.report.payload));
  await expect(reconcileScopedOccurrence({ ...input, occurrence: row.id, report, status: async () => ({ report: null }) })).resolves.toMatchObject({ status: "FAILED", reconciled: true });
  expect(execute).toHaveBeenCalledOnce(); expect(report).toHaveBeenCalledOnce();
});
