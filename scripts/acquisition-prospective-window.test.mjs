import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { A6_FRESHNESS_CAPACITY, A6_PROSPECTIVE_WINDOW_DESIGN, A6_PROSPECTIVE_WINDOW_RECORD_TYPE,
  A6_PROSPECTIVE_WINDOW_DECISION } from "../shared/a6FreshnessCapacity.js";
import { RECORDED_PROSPECTIVE_ACQUISITION_WINDOWS, resolveRecordedProspectiveWindow,
  prospectiveWindowResolverUnder, validateProspectiveWindowLedger, inspectRecordedProspectiveWindow } from "./acquisition-prospective-window.mjs";
import { RECORDED_PROSPECTIVE_ACQUISITION_WINDOWS as exposedRegistry,
  inspectRecordedProspectiveWindows } from "./acquisition-successor-grant-record.mjs";
import { RECORDED_SUCCESSOR_GRANTS, resolveApprovedLedgerGrant } from "./acquisition-approved-extension.mjs";

import { PROSPECTIVE_TRANSPORT_POLICY_SHA256 } from "./acquisition-prospective-transport-policy.mjs";

const bytes = fs.readFileSync(new URL("./test-fixtures/approved-ledger-prefix-884.jsonl", import.meta.url));
const ledgerPath = A6_FRESHNESS_CAPACITY.ledgerPath;
const record = () => ({ schemaVersion: 1, type: A6_PROSPECTIVE_WINDOW_RECORD_TYPE,
  windowId: "approved-prospective-freshness-window-TEST-only", approvalDecision: A6_PROSPECTIVE_WINDOW_DECISION,
  approvalReference: "TEST ONLY hypothetical explicit source and operating decision; not user approval.",
  approvalReceiptSha256: "a".repeat(64), transportPolicySha256: "b".repeat(64),
  approvedAt: "2026-10-14T13:00:00.000Z", effectiveFrom: "2026-10-14T13:00:00.000Z", expiresAt: "2026-10-15T13:00:00.000Z",
  ledgerPath, baselineLines: 884, baselineStarts: 884, baselineSha256: A6_PROSPECTIVE_WINDOW_DESIGN.baselineSha256,
  baselineProgrammeStarts: 0, sourceIntakeSha256: A6_PROSPECTIVE_WINDOW_DESIGN.sourceIntakeSha256,
  cancellationUrlSetSha256: A6_PROSPECTIVE_WINDOW_DESIGN.cancellationUrlSetSha256,
  operatingCeilingBefore: 913, operatingCeiling: 1133, globalCeiling: 1250, reservationStarts: 103,
  programmeStarts: 72, reserveStarts: 31, scope: A6_FRESHNESS_CAPACITY.scope,
  phaseMaxima: { ...A6_PROSPECTIVE_WINDOW_DESIGN.phaseMaxima, scopedGroups: [2, 2] } });
const inWindow = new Date("2026-10-14T14:00:00.000Z"), expired = new Date("2026-10-15T13:00:00.000Z");
const append = row => Buffer.concat([bytes, Buffer.from(JSON.stringify(row) + "\n")]);
const start = at => ({ type: "START", at, campaign: "TEST:GENERAL", host: "www.paypal.com", transport: "TEST" });
let directory, witness;
beforeEach(() => {
  directory = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "prospective-window-TEST-")));
  witness = path.join(directory, "TEST-window-lapses.jsonl");
});
afterEach(() => { vi.restoreAllMocks(); fs.rmSync(directory, { recursive: true, force: true }); });
const resolver = (input = record()) => prospectiveWindowResolverUnder([input], { witnessDirectory: directory });
const read = (resolve = resolver(), now = inWindow, input = bytes) => resolve(input, { ledgerPath, now });

describe("distinct prospective window ledger resolver without active records or START admission", () => {
  it("keeps one frozen empty production registry and refuses caller records without touching any file", () => {
    const open = vi.spyOn(fs, "openSync");
    expect(exposedRegistry).toBe(RECORDED_PROSPECTIVE_ACQUISITION_WINDOWS);
    expect(RECORDED_PROSPECTIVE_ACQUISITION_WINDOWS).toEqual([]);
    expect(Object.isFrozen(RECORDED_PROSPECTIVE_ACQUISITION_WINDOWS)).toBe(true);
    expect(resolveRecordedProspectiveWindow(bytes, { ledgerPath, now: inWindow, records: [record()],
      lapseWitnessFileFor: () => witness })).toEqual({ status: "HELD_NOT_RECORDED", window: null, executionAuthority: false });
    expect(inspectRecordedProspectiveWindows()).toMatchObject({ recordedWindows: 0, actualOperatingCeiling: 913 });
    expect(open).not.toHaveBeenCalled();
  });
  it("binds exact884 and original870 reservation while leaving old successor and bytes unchanged", () => {
    const copy = Buffer.from(bytes), old = JSON.stringify(RECORDED_SUCCESSOR_GRANTS);
    const result = read();
    expect(result).toMatchObject({ status: "RECORDED_WINDOW_BOUND_METADATA", executionAuthority: false,
      lapseWitnessed: false, reservation: { totalStarts: 884, programmeStarts: 0, nonProgrammeStarts: 884,
        generalCeiling: 1147, programmeCeiling: 72, globalCeiling: 1250 } });
    expect(result.recordSha256).toMatch(/^[a-f0-9]{64}$/);
    expect(Object.isFrozen(result.window)).toBe(true); expect(fs.existsSync(witness)).toBe(false);
    expect(bytes.equals(copy)).toBe(true); expect(JSON.stringify(RECORDED_SUCCESSOR_GRANTS)).toBe(old);
    expect(resolveApprovedLedgerGrant(bytes, { now: inWindow })).toMatchObject({ ceilings: { requestStarts: 600 } });
  });
  it("allows legitimate later complete usage without treating the old baseline as unused", () => {
    const result = read(resolver(), inWindow, append(start("2026-10-14T13:30:00.000Z")));
    expect(result.reservation).toMatchObject({ totalStarts: 885, programmeStarts: 0, nonProgrammeStarts: 885 });
    expect(result.window.baselineStarts).toBe(884);
  });
  it.each(["870", "884"])("refuses rewrite of %s prefix rather than granting a new baseline", target => {
    const changed = Buffer.from(bytes);
    const offset = target === "870" ? 20 : bytes.lastIndexOf(Buffer.from('"campaign"'));
    changed[offset] ^= 1;
    expect(() => read(resolver(), inWindow, changed)).toThrow();
    expect(fs.existsSync(witness)).toBe(false);
  });
  it.each(["torn", "missing", "unknown", "invalid-time", "extra", "browser-NaN", "blank"])("refuses %s ledger consumption", kind => {
    let changed = bytes;
    if (kind === "torn") changed = bytes.subarray(0, -1);
    if (kind === "missing") changed = bytes.subarray(0, bytes.lastIndexOf(10, bytes.length - 2) + 1);
    if (kind === "unknown") changed = append({ type: "IGNORED", at: inWindow.toISOString(), campaign: "TEST" });
    if (kind === "invalid-time") changed = append(start("2026-14-01T00:00:00.000Z"));
    if (kind === "extra") changed = append({ ...start(inWindow.toISOString()), windowId: record().windowId });
    if (kind === "browser-NaN") changed = append({ type: "BROWSER", at: inWindow.toISOString(), campaign: "TEST", seconds: null });
    if (kind === "blank") changed = Buffer.concat([bytes, Buffer.from("\n")]);
    expect(() => read(resolver(), inWindow, changed)).toThrow();
  });
  it("foreign ledger, unreadable clock and malformed/overlapping recorded lists remain closed", () => {
    expect(() => resolver() (bytes, { ledgerPath: "/tmp/foreign", now: inWindow })).toThrow();
    expect(() => read(resolver(), new Date(NaN))).toThrow();
    expect(() => prospectiveWindowResolverUnder([record(), record()])).toThrow();
    expect(() => prospectiveWindowResolverUnder([{ ...record(), approvalDecision: "PREPARE_INACTIVE_ONLY" }])).toThrow();
    expect(() => validateProspectiveWindowLedger({ ...record(), baselineStarts: 0 }, bytes, ledgerPath)).toThrow();
  });
  it("a disposable record is snapshotted so caller mutation cannot extend its window", () => {
    const input = record(), resolve = resolver(input);
    input.expiresAt = "2099-01-01T00:00:00.000Z"; input.phaseMaxima.integration = 1000;
    expect(read(resolve).window.expiresAt).toBe(record().expiresAt);
    expect(read(resolve).window.phaseMaxima.integration).toBe(237);
    expect(Object.isFrozen(read(resolve).reservation)).toBe(true);
  });
  it("future metadata writes no lapse, expiry boundary is durable, and restart/clock rollback cannot reopen", () => {
    expect(read(resolver(), new Date("2026-10-14T12:59:59.999Z")).status).toBe("FUTURE");
    expect(fs.existsSync(witness)).toBe(false);
    expect(read(resolver(), expired)).toMatchObject({ status: "EXPIRED", lapseWitnessed: true, executionAuthority: false });
    const before = fs.readFileSync(witness);
    expect(fs.statSync(witness).mode & 0o777).toBe(0o600);
    expect(read(resolver()).status).toBe("EXPIRED");
    expect(read(resolver(), new Date("2026-10-14T12:00:00.000Z")).status).toBe("EXPIRED");
    expect(fs.readFileSync(witness).equals(before)).toBe(true);
  });
  it("a later ledger timestamp also witnesses expiry despite a rolled-back clock", () => {
    expect(read(resolver(), inWindow, append(start(expired.toISOString())))).toMatchObject({ status: "EXPIRED", lapseWitnessed: true });
    const row = JSON.parse(fs.readFileSync(witness, "utf8"));
    expect(row.observedAt).toBe(expired.toISOString());
    expect(read(resolver()).status).toBe("EXPIRED");
  });
  it.each(["torn", "malformed", "symlink", "hardlink", "public", "conflicting"])("refuses %s witness before returning capacity", kind => {
    if (kind === "torn") fs.writeFileSync(witness, "{", { mode: 0o600 });
    if (kind === "malformed") fs.writeFileSync(witness, "{}\n", { mode: 0o600 });
    if (kind === "symlink") fs.symlinkSync(path.join(directory, "missing"), witness);
    if (kind === "hardlink") { const source = path.join(directory, "source"); fs.writeFileSync(source, "", { mode: 0o600 }); fs.linkSync(source, witness); }
    if (kind === "public") {
      fs.writeFileSync(witness, "", { mode: 0o600 });
      fs.chmodSync(witness, 0o644); // Creation mode is filtered by the host umask.
      expect(fs.statSync(witness).mode & 0o777).toBe(0o644);
    }
    if (kind === "conflicting") {
      read(resolver(), expired);
      const row = JSON.parse(fs.readFileSync(witness, "utf8")); row.recordSha256 = "c".repeat(64);
      fs.writeFileSync(witness, JSON.stringify(row) + "\n");
    }
    expect(() => read(resolver())).toThrow(expect.objectContaining({ code: "ACQUISITION_WINDOW_WITNESS_UNREADABLE" }));
  });
  it("partial append or failed fsync refuses expiry instead of answering a reversible lapse", () => {
    const realWrite = fs.writeSync.bind(fs); let writes = 0;
    const spy = vi.spyOn(fs, "writeSync").mockImplementation((fd, buffer, offset, length) => {
      if (writes++ === 0) return realWrite(fd, buffer, offset, Math.min(10, length));
      throw Object.assign(new Error("TEST no space"), { code: "ENOSPC" });
    });
    expect(() => read(resolver(), expired)).toThrow(expect.objectContaining({ code: "ACQUISITION_WINDOW_WITNESS_UNWRITABLE" }));
    spy.mockRestore();
    expect(() => read(resolver())).toThrow(expect.objectContaining({ code: "ACQUISITION_WINDOW_WITNESS_UNREADABLE" }));
    fs.unlinkSync(witness); // Only this disposable TEST witness; operational evidence is never cleared.
    vi.spyOn(fs, "fsyncSync").mockImplementation(() => { throw new Error("TEST fsync failed"); });
    expect(() => read(resolver(), expired)).toThrow(expect.objectContaining({ code: "ACQUISITION_WINDOW_WITNESS_UNWRITABLE" }));
  });
  it("qualification factory refuses omitted, operational and caller callback paths before opening a file", () => {
    const open = vi.spyOn(fs, "openSync");
    for (const options of [undefined, {}, { witnessDirectory: path.dirname(ledgerPath) },
      { lapseWitnessFileFor: () => ledgerPath + ".prospective-window-lapses.jsonl" },
      { witnessDirectory: directory, lapseWitnessFileFor: () => witness }])
      expect(() => prospectiveWindowResolverUnder([record()], options))
        .toThrow(expect.objectContaining({ code: "ACQUISITION_WINDOW_QUALIFICATION_REQUIRED" }));
    expect(open).not.toHaveBeenCalled();
    expect(fs.existsSync(witness)).toBe(false);
  });
  it.each(["public", "symlink", "replaced"])("qualification factory refuses a %s directory", kind => {
    if (kind === "public") {
      fs.chmodSync(directory, 0o755);
      expect(() => resolver()).toThrow(expect.objectContaining({ code: "ACQUISITION_WINDOW_QUALIFICATION_REQUIRED" }));
    }
    if (kind === "symlink") {
      const alias = directory + "-alias"; fs.symlinkSync(directory, alias);
      try { expect(() => prospectiveWindowResolverUnder([record()], { witnessDirectory: alias })).toThrow(); }
      finally { fs.unlinkSync(alias); }
    }
    if (kind === "replaced") {
      const resolve = resolver(), old = directory + "-old";
      fs.renameSync(directory, old); fs.mkdirSync(directory, { mode: 0o700 });
      try { expect(() => read(resolve, expired)).toThrow(expect.objectContaining({ code: "ACQUISITION_WINDOW_QUALIFICATION_REQUIRED" })); }
      finally { fs.rmSync(old, { recursive: true, force: true }); }
    }
    expect(fs.existsSync(witness)).toBe(false);
  });
  it("original byte parser counts typed consumption once with immutable884/870 and reservation arithmetic", () => {
    const attemptId = "a".repeat(32), input = record();
    const metadata = { schemaVersion: 1, windowId: input.windowId,
      recordSha256: validateProspectiveWindowLedger(input, bytes, ledgerPath).recordSha256,
      policySha256: input.transportPolicySha256, phase: "anchor", initialUrl: "https://www.onepay.com/credit-card",
      url: "https://www.onepay.com/credit-card", method: "GET", attemptId, ordinal: 1 };
    const typed = { type: "START", at: "2026-10-14T13:30:00.000Z", campaign: "TEST:GENERAL",
      host: "www.onepay.com", transport: "accounted:" + attemptId + ":1", acquisition: metadata };
    expect(read(resolver(input), inWindow, append(typed)).reservation).toMatchObject({
      totalStarts: 885, programmeStarts: 0, nonProgrammeStarts: 885, generalCeiling: 1147,
      programmeCeiling: 72, globalCeiling: 1250 });
    const scoped = structuredClone(typed); scoped.campaign = "approved-option-b-two-record-pilot-20260929-group-0";
    scoped.acquisition.phase = "scoped"; scoped.transport = "watcher-pinned-https:" + "d".repeat(64);
    expect(read(resolver(input), inWindow, append(scoped)).reservation).toMatchObject({
      totalStarts: 885, programmeStarts: 1, nonProgrammeStarts: 884 });
    const changed = structuredClone(typed); changed.acquisition.schemaVersion = 2;
    expect(() => read(resolver(input), inWindow, append(changed))).toThrow(expect.objectContaining({
      code: "ACQUISITION_ACCOUNTING_UNREADABLE" }));
    // Recognition proves no grant or complete watcher-request hash: production registry stays empty.
    expect(resolveRecordedProspectiveWindow(append(typed), { ledgerPath, now: inWindow })).toMatchObject({
      status: "HELD_NOT_RECORDED", executionAuthority: false });
  });
  it("typed post-expiry consumption still closes the window permanently without rewriting counts", () => {
    const attemptId = "a".repeat(32), typed = { type: "START", at: expired.toISOString(), campaign: "TEST:GENERAL",
      host: "www.onepay.com", transport: "accounted:" + attemptId + ":1",
      acquisition: { schemaVersion: 1, windowId: record().windowId, recordSha256: "b".repeat(64),
        policySha256: record().transportPolicySha256, phase: "anchor", initialUrl: "https://www.onepay.com/credit-card",
        url: "https://www.onepay.com/credit-card", method: "GET", attemptId, ordinal: 1 } };
    const result = read(resolver(), inWindow, append(typed));
    expect(result).toMatchObject({ status: "EXPIRED", lapseWitnessed: true, reservation: { totalStarts: 885 } });
    expect(read(resolver()).status).toBe("EXPIRED");
  });
  it("old grant lapse bytes and ledger stay untouched; metadata cannot authorize acquisition or activation", () => {
    const oldWitness = path.join(directory, "old.grant-lapses.jsonl");
    fs.writeFileSync(oldWitness, "TEST historical receipt\n", { mode: 0o600 });
    const oldBytes = fs.readFileSync(oldWitness), before = Buffer.from(bytes);
    const result = read(resolver(), expired);
    expect(result.executionAuthority).toBe(false);
    expect(result).not.toHaveProperty("ceilings"); expect(result).not.toHaveProperty("admit");
    expect(result).not.toHaveProperty("activation"); expect(result).not.toHaveProperty("transportPolicy");
    expect(fs.readFileSync(oldWitness).equals(oldBytes)).toBe(true); expect(bytes.equals(before)).toBe(true);
  });
});

describe("C207 read-only current-window inspection", () => {
  const inspector = () => prospectiveWindowResolverUnder([{ ...record(),
    transportPolicySha256: PROSPECTIVE_TRANSPORT_POLICY_SHA256 }], { witnessDirectory: directory });
  it("keeps production empty with no file access or caller record/clock adoption", () => {
    const open = vi.spyOn(fs, "openSync");
    expect(inspectRecordedProspectiveWindow(bytes, { ledgerPath, now: inWindow, records: [record()] }))
      .toEqual({ status: "HELD_NOT_RECORDED", window: null, executionAuthority: false });
    expect(open).not.toHaveBeenCalled();
  });
  it("observes a current exact884 window and history without creating or changing evidence", () => {
    const before = Buffer.from(bytes), inspect = inspector().inspect, write = vi.spyOn(fs, "writeSync");
    expect(inspect(bytes, { ledgerPath, now: inWindow })).toMatchObject({
      status: "RECORDED_WINDOW_BOUND_METADATA", readOnly: true, executionAuthority: false,
      approvalAuthenticated: false, lapseWitnessed: false, lapseRecordingRequired: false,
      reservation: { totalStarts: 884, programmeStarts: 0, nonProgrammeStarts: 884 },
      history: { status: "HISTORICAL_WINDOW_START_BINDINGS_ONLY", starts: 0 } });
    expect(write).not.toHaveBeenCalled(); expect(fs.existsSync(witness)).toBe(false);
    expect(bytes.equals(before)).toBe(true);
  });
  it("observes future and expired boundaries without a write, leaving lapse persistence to the locked resolver", () => {
    const resolve = inspector(), write = vi.spyOn(fs, "writeSync");
    expect(resolve.inspect(bytes, { ledgerPath, now: new Date("2026-10-14T12:59:59.999Z") }).status).toBe("FUTURE");
    expect(resolve.inspect(bytes, { ledgerPath, now: expired })).toMatchObject({
      status: "EXPIRED", lapseWitnessed: false, lapseRecordingRequired: true });
    expect(write).not.toHaveBeenCalled(); expect(fs.existsSync(witness)).toBe(false);
    write.mockRestore();
    expect(read(resolve, expired)).toMatchObject({ status: "EXPIRED", lapseWitnessed: true });
    const retained = fs.readFileSync(witness);
    expect(inspector().inspect(bytes, { ledgerPath, now: inWindow })).toMatchObject({
      status: "EXPIRED", lapseWitnessed: true, lapseRecordingRequired: false });
    expect(fs.readFileSync(witness)).toEqual(retained);
  });
  it("refuses malformed history instead of treating structurally counted usage as verified transport", () => {
    expect(() => inspector().inspect(append(start(inWindow.toISOString())), { ledgerPath, now: inWindow }))
      .toThrow(expect.objectContaining({ code: "ACQUISITION_WINDOW_INVALID" }));
    expect(fs.existsSync(witness)).toBe(false);
  });
  it.each(["torn", "public", "linked", "foreign"])("refuses %s lapse evidence without repair or mutation", kind => {
    const resolve = inspector(); read(resolve, expired);
    const original = fs.readFileSync(witness);
    if (kind === "torn") fs.appendFileSync(witness, "{");
    if (kind === "public") fs.chmodSync(witness, 0o644);
    if (kind === "linked") fs.linkSync(witness, path.join(directory, "second-link"));
    if (kind === "foreign") {
      const row = JSON.parse(original); row.recordSha256 = "c".repeat(64);
      fs.writeFileSync(witness, JSON.stringify(row) + "\n");
    }
    const before = fs.readFileSync(witness);
    expect(() => resolve.inspect(bytes, { ledgerPath, now: inWindow }))
      .toThrow(expect.objectContaining({ code: "ACQUISITION_WINDOW_WITNESS_UNREADABLE" }));
    expect(fs.readFileSync(witness)).toEqual(before);
  });
  it("refuses witness inode replacement during the exact read", () => {
    const resolve = inspector(); read(resolve, expired);
    const originalRead = fs.readFileSync.bind(fs), saved = fs.readFileSync(witness);
    vi.spyOn(fs, "readFileSync").mockImplementation((...args) => {
      const result = originalRead(...args);
      if (typeof args[0] === "number") {
        const replacement = path.join(directory, "new-witness");
        fs.writeFileSync(replacement, saved, { mode: 0o600 }); fs.renameSync(replacement, witness);
      }
      return result;
    });
    expect(() => resolve.inspect(bytes, { ledgerPath, now: inWindow }))
      .toThrow(expect.objectContaining({ code: "ACQUISITION_WINDOW_WITNESS_UNREADABLE" }));
  });
  it("refuses replaced disposable directory for the read-only seam too", () => {
    const resolve = inspector(), old = directory + "-old";
    fs.renameSync(directory, old); fs.mkdirSync(directory, { mode: 0o700 });
    try { expect(() => resolve.inspect(bytes, { ledgerPath, now: inWindow }))
      .toThrow(expect.objectContaining({ code: "ACQUISITION_WINDOW_QUALIFICATION_REQUIRED" })); }
    finally { fs.rmSync(old, { recursive: true, force: true }); }
  });
});
