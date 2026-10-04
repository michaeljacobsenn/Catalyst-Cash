import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { acquisitionState, installAcquisitionAccounting } from "./acquisition-grant-ledger.mjs";
import { APPROVED_ACQUISITION_LEDGER, acquisitionCeilingsForLedger, validateApprovedHistoricalPrefix, validateApprovedLedgerBaseline } from "./acquisition-approved-extension.mjs";

const APPROVED_LEDGER_FIXTURE = new URL("./test-fixtures/approved-ledger-prefix-429.jsonl", import.meta.url);

function retainedLedgerBytes() {
  return fs.readFileSync(APPROVED_LEDGER_FIXTURE);
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-10-04T14:00:00.000Z")); // Historical 600-grant qualification, before successor approval.
});
let directory;
let accounting;
afterEach(() => {
  accounting?.restore();
  accounting = null;
  vi.restoreAllMocks();
  vi.useRealTimers();
  if (directory) fs.rmSync(directory, { recursive: true, force: true });
  directory = null;
});

// Read-only retained bytes. All admissions below write exclusively to disposable
// files; the realpath seam exercises approved-path resolution without changing
// the operational ledger or installing a new configurable authority.
function fixture() {
  const retained = retainedLedgerBytes();
  const prefix = retained.subarray(0, validateApprovedHistoricalPrefix(retained));
  directory = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "approved-grant-")));
  const ledger = path.join(directory, "ledger.jsonl");
  fs.writeFileSync(ledger, prefix);
  const realpath = fs.realpathSync.bind(fs);
  vi.spyOn(fs, "realpathSync").mockImplementation((file, ...args) => {
    if (file === APPROVED_ACQUISITION_LEDGER) return ledger;
    return realpath(file, ...args);
  });
  return { ledger, prefix };
}

function approvedFixture() {
  const retained = retainedLedgerBytes();
  // Use the immutable approved 374-start prefix, not mutable live consumption.
  const prefix = retained.subarray(0, validateApprovedLedgerBaseline(retained));
  directory = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "approved-grant-")));
  const ledger = path.join(directory, "ledger.jsonl");
  fs.writeFileSync(ledger, prefix);
  const realpath = fs.realpathSync.bind(fs);
  const readFile = fs.readFileSync.bind(fs);
  // Only the authority's identity lookup maps the disposable ledger to approved
  // identity. The accounting module's canonical path still uses the temp file.
  let identityCalls = 0;
  vi.spyOn(fs, "realpathSync").mockImplementation((file, ...args) => {
    if (file === ledger) {
      identityCalls += 1;
      if (identityCalls > 1) return APPROVED_ACQUISITION_LEDGER;
    }
    return realpath(file, ...args);
  });
  vi.spyOn(fs, "readFileSync").mockImplementation((file, ...args) => readFile(file === APPROVED_ACQUISITION_LEDGER ? ledger : file, ...args));
  return { ledger, prefix, resetIdentity: () => { identityCalls = 0; } };
}

const row = () => `${JSON.stringify({ type: "START", at: new Date().toISOString(), campaign: "offline-extension" })}\n`;

describe("approved cumulative extension", () => {
  it("reports the committed retained consumption without changing a byte", () => {
    const before = retainedLedgerBytes();
    const readFile = fs.readFileSync.bind(fs);
    const realpath = fs.realpathSync.bind(fs);
    vi.spyOn(fs, "readFileSync").mockImplementation((file, ...args) =>
      readFile(file === APPROVED_ACQUISITION_LEDGER ? APPROVED_LEDGER_FIXTURE : file, ...args));
    vi.spyOn(fs, "realpathSync").mockImplementation((file, ...args) =>
      file === APPROVED_ACQUISITION_LEDGER ? APPROVED_ACQUISITION_LEDGER : realpath(file, ...args));
    const state = acquisitionState(APPROVED_ACQUISITION_LEDGER);
    const rows = before.toString("utf8").trimEnd().split("\n").map(JSON.parse);
    expect(state.accountingKnown).toBe(true);
    expect(state.starts).toBe(rows.filter((entry) => entry.type === "START").length);
    expect(state.remainingStarts).toBe(600 - state.starts);
    expect(state.ceilings).toEqual({ requestStarts: 600, browserSeconds: 1800 });
    expect(fs.readFileSync(APPROVED_ACQUISITION_LEDGER).equals(before)).toBe(true);
  });

  it("does not grant a copied ledger or replacement pathname independent authority", () => {
    const { ledger } = fixture();
    expect(acquisitionCeilingsForLedger(ledger).requestStarts).toBe(300);
    expect(acquisitionCeilingsForLedger(APPROVED_ACQUISITION_LEDGER).requestStarts).toBe(300);
  });

  it("rejects truncation and changed history, accepting only an unchanged prefix", () => {
    const retained = retainedLedgerBytes();
    const bytes = retained.subarray(0, validateApprovedHistoricalPrefix(retained));
    expect(() => validateApprovedHistoricalPrefix(bytes.subarray(0, 50))).toThrow(/missing historical/);
    const changed = Buffer.from(bytes);
    changed[10] ^= 1;
    expect(() => validateApprovedHistoricalPrefix(changed)).toThrow(/historical bytes differ/);
    expect(validateApprovedHistoricalPrefix(Buffer.concat([bytes, Buffer.from(row())]))).toBe(bytes.length);
  });

  it("rejects suffix drift after the pinned historical prefix", () => {
    const retained = retainedLedgerBytes();
    const baselineEnd = validateApprovedLedgerBaseline(retained);
    const changed = Buffer.from(retained);
    changed[baselineEnd - 10] ^= 1;
    expect(() => validateApprovedLedgerBaseline(changed)).toThrow(/retained state differs/);
    expect(() => validateApprovedLedgerBaseline(retained)).not.toThrow();
  });

  it("admits durably to 600 across restart, refuses 601, and retains historical bytes", async () => {
    const { ledger, prefix, resetIdentity } = approvedFixture();
    let dispatched = 0;
    vi.stubGlobal("fetch", async () => {
      dispatched += 1;
      expect(fs.readFileSync(ledger, "utf8").trim().split("\n").length).toBe(374 + dispatched);
      return { status: 200 };
    });
    try {
      accounting = installAcquisitionAccounting({ ledgerPath: ledger, campaign: "offline-extension" });
      expect(accounting.state().remainingStarts).toBe(226);
      for (let i = 0; i < 8; i += 1) await fetch("https://example.com", { redirect: "manual" });
      accounting.restore();
      resetIdentity();
      accounting = installAcquisitionAccounting({ ledgerPath: ledger, campaign: "offline-extension-restart" });
      expect(accounting.state().remainingStarts).toBe(218);
      for (let i = 0; i < 218; i += 1) await fetch("https://example.com", { redirect: "manual" });
      await expect(fetch("https://example.com", { redirect: "manual" })).rejects.toMatchObject({ code: "ACQUISITION_CEILING_REACHED" });
      expect(dispatched).toBe(226);
      expect(accounting.state().remainingStarts).toBe(0);
      expect(fs.readFileSync(ledger).subarray(0, prefix.length).equals(prefix)).toBe(true);
      expect(() => accounting.recordReportedBrowserSeconds(1801)).toThrow(/1800s/);
      accounting.recordReportedBrowserSeconds(1800);
      expect(() => accounting.recordReportedBrowserSeconds(1)).toThrow(/1800s/);
    } finally {
      accounting?.restore();
      vi.unstubAllGlobals();
    }
  });

  it("refuses malformed suffixes and history drift before dispatch", async () => {
    const { ledger, prefix } = approvedFixture();
    const dispatch = vi.fn();
    vi.stubGlobal("fetch", dispatch);
    try {
      accounting = installAcquisitionAccounting({ ledgerPath: ledger, campaign: "offline-extension" });
      fs.appendFileSync(ledger, "{torn\n");
      expect(accounting.state()).toMatchObject({ accountingKnown: false, remainingStarts: null });
      await expect(fetch("https://example.com", { redirect: "manual" })).rejects.toMatchObject({ code: "ACQUISITION_ACCOUNTING_UNREADABLE" });
      expect(() => accounting.planLocalAllowance(1, "unknown")).toThrow(/unknown/);
      const changed = Buffer.from(prefix);
      changed[10] ^= 1;
      fs.writeFileSync(ledger, changed);
      await expect(fetch("https://example.com", { redirect: "manual" })).rejects.toMatchObject({ code: "ACQUISITION_GRANT_CONTINUITY_FAILED" });
      expect(dispatch).not.toHaveBeenCalled();
    } finally {
      accounting?.restore();
      vi.unstubAllGlobals();
    }
  });
});
