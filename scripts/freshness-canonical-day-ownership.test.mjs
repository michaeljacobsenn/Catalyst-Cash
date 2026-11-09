import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { civilDateOf, RENEWAL_JOURNAL_DIRECTORY } from "./freshness-pilot-anchor-renewal.mjs";
import { assertPilotTestDayConfinement, claimPilotTestDay, consumePilotTestAnchorOwnership,
  bindPilotTestAnchorSubclaim, inspectPilotTestSigningOwnership, closePilotTestDayOwnership,
  readPilotDayState, runRecordedPilotDay } from "./freshness-pilot-day-state.mjs";
import { reserveRecordJudgeSigning } from "./freshness-record-signing-reservation.mjs";
let root, config, journal, day, canonical, anchor;
const write = (file, value) => fs.writeFileSync(file, JSON.stringify(value, null, 2) + "\n", { mode: 0o600 });
const digest = bytes => crypto.createHash("sha256").update(bytes).digest("hex");
const claim = route => claimPilotTestDay({ config, qualification: {}, route });
beforeEach(() => {
  root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "canonical-day-TEST-"))); fs.chmodSync(root, 0o700);
  const ledgerPath = path.join(root, "TEST-ledger.jsonl"); fs.writeFileSync(ledgerPath, "", { mode: 0o600 });
  config = { activation: "INACTIVE", stateRoot: root, ledgerPath, configSha256: "a".repeat(64),
    appSnapshotCommit: "b".repeat(40), ownerPrincipalId: "TEST-owner", ownerEpoch: 1, signingPath: "K1_SUPERVISED" };
  day = civilDateOf(new Date()); journal = path.join(root, RENEWAL_JOURNAL_DIRECTORY);
  canonical = path.join(journal, "cycle-days", day + ".claim.json");
  anchor = path.join(journal, "anchor-days", day + ".claim.json");
});
afterEach(() => { vi.restoreAllMocks(); fs.rmSync(root, { recursive: true, force: true }); });
function subclaim(handle) {
  const association = consumePilotTestAnchorOwnership({ handle, config, qualification: {} });
  fs.mkdirSync(path.dirname(anchor), { mode: 0o700 });
  write(anchor, { schemaVersion: 2, type: "pilot-anchor-day-claim", mode: "QUALIFICATION", civilDate: day, pid: process.pid,
    configSha256: config.configSha256, signingPath: config.signingPath, dayOwnership: association });
  return bindPilotTestAnchorSubclaim(handle);
}
const inspect = handle => inspectPilotTestSigningOwnership({ handle, journalRoot: journal,
  configSha256: config.configSha256, civilDate: day });
const input = handle => ({ journalRoot: journal, configSha256: config.configSha256, dayOwnership: handle,
  row: { civilDate: day, attemptId: "TEST-full-1", surfaceId: "REWARDS_CATALOG",
    recordId: "TEST-card", signingPath: config.signingPath, supervisor: "TEST-supervisor" },
  binding: { surfaceId: "REWARDS_CATALOG", recordId: "TEST-card", claims: [] } });
describe("C102 shared TEST day ownership; no human or production authority", () => {
  it("mints a frozen opaque identity only after the canonical private claim is durable", () => {
    const handle = claim("DAILY"), saved = JSON.parse(fs.readFileSync(canonical));
    expect(Object.isFrozen(handle)).toBe(true); expect(Object.keys(handle)).toEqual([]);
    expect(saved).toMatchObject({ schemaVersion: 2, route: "DAILY", scope: "TEST_OWNERSHIP_ONLY",
      stateRoot: root, ledgerPath: config.ledgerPath, executionAuthority: false,
      humanPresenceQualified: false, claimAllowed: false, claimToken: expect.stringMatching(/^[a-f0-9-]{36}$/) });
    expect(fs.statSync(canonical).mode & 0o777).toBe(0o600);
    const descriptor = subclaim(handle);
    expect(descriptor.canonicalClaimSha256).toBe(digest(fs.readFileSync(canonical)));
    expect(descriptor.anchorClaimSha256).toBe(digest(fs.readFileSync(anchor)));
    expect(inspect(handle)).toEqual(descriptor);
  });
  it.each([["DAILY", "STANDALONE_ANCHOR"], ["STANDALONE_ANCHOR", "DAILY"]])(
    "a %s / %s race has exactly one shared winner", async (first, second) => {
      const results = await Promise.allSettled([Promise.resolve().then(() => claim(first)), Promise.resolve().then(() => claim(second))]);
      expect(results.map(row => row.status).sort()).toEqual(["fulfilled", "rejected"]);
      expect(JSON.parse(fs.readFileSync(canonical)).route).toBe(first);
      expect(readPilotDayState(config).newDayAllowed).toBe(false);
    });
  it.each(["copy", "json", "proxy", "bytes"])("a %s of a handle or receipt cannot consume ownership", kind => {
    const handle = claim("DAILY");
    const impostor = kind === "copy" ? { ...handle } : kind === "json" ? JSON.parse(JSON.stringify(handle))
      : kind === "proxy" ? new Proxy(handle, {}) : JSON.parse(fs.readFileSync(canonical));
    expect(() => consumePilotTestAnchorOwnership({ handle: impostor, config, qualification: {} })).toThrow(/LIVE_OWNERSHIP/);
    expect(fs.existsSync(anchor)).toBe(false);
    expect(subclaim(handle).scope).toBe("TEST_OWNERSHIP_ONLY");
  });
  it("foreign configuration and closed or consumed handles never reopen a day", () => {
    const handle = claim("DAILY");
    expect(() => consumePilotTestAnchorOwnership({ handle, config: { ...config, ownerEpoch: 2 }, qualification: {} })).toThrow(/FOREIGN/);
    subclaim(handle);
    expect(() => consumePilotTestAnchorOwnership({ handle, config, qualification: {} })).toThrow(/CONSUMED/);
    closePilotTestDayOwnership(handle);
    expect(() => inspect(handle)).toThrow(/LIVE_OWNERSHIP/);
    expect(() => claim("STANDALONE_ANCHOR")).toThrow();
  });
  it("standalone completion stays uncounted and cannot be replayed as a daily cycle", async () => {
    const handle = claim("STANDALONE_ANCHOR"), association = subclaim(handle);
    write(anchor.replace(".claim.json", ".outcome.json"), { code: 0, status: "RENEWED", civilDate: day,
      configSha256: config.configSha256, dayOwnership: association });
    closePilotTestDayOwnership(handle);
    expect(readPilotDayState(config)).toMatchObject({ state: "UNCOUNTED", counted: false, newDayAllowed: false });
    let calls = 0;
    const result = await runRecordedPilotDay({ config, qualification: {}, execute() { calls++; } });
    expect(result).toMatchObject({ code: 78, counted: false, stoppedAt: "PILOT_DAY_UNCOUNTED" }); expect(calls).toBe(0);
  });
  it("the daily executor receives the exact live handle, which closes when its executor settles", async () => {
    let saved;
    const result = await runRecordedPilotDay({ config, qualification: {}, execute({ dayOwnership }) {
      saved = dayOwnership; subclaim(saved); expect(inspect(saved).route).toBe("DAILY");
      return { type: "scoped-pilot-daily-cycle-receipt", code: 78, counted: false, completedSteps: [], stoppedAt: "TEST_ONLY" };
    } });
    expect(result.code).toBe(78); expect(() => inspect(saved)).toThrow(/LIVE_OWNERSHIP/);
    expect(() => claim("STANDALONE_ANCHOR")).toThrow();
  });
  it.each(["before-subclaim", "after-subclaim"])("a crash %s leaves the day occupied", phase => {
    const handle = claim("DAILY");
    if (phase === "before-subclaim") consumePilotTestAnchorOwnership({ handle, config, qualification: {} });
    else subclaim(handle);
    closePilotTestDayOwnership(handle);
    expect(() => claim("STANDALONE_ANCHOR")).toThrow();
    expect(readPilotDayState(config).newDayAllowed).toBe(false);
  });
  it.each(["legacy-cycle", "legacy-anchor", "torn"])("retained %s evidence remains a blocker", kind => {
    fs.mkdirSync(path.dirname(canonical), { recursive: true, mode: 0o700 });
    if (kind === "torn") fs.writeFileSync(canonical, "{", { mode: 0o600 });
    else if (kind === "legacy-cycle") write(canonical, { schemaVersion: 1, type: "pilot-cycle-day-claim", civilDate: day,
      configSha256: config.configSha256, appSnapshotCommit: config.appSnapshotCommit,
      ownerPrincipalId: config.ownerPrincipalId, ownerEpoch: 1, pid: 2147483647 });
    else { fs.mkdirSync(path.dirname(anchor), { mode: 0o700 }); write(anchor, { type: "pilot-anchor-day-claim", civilDate: day, pid: 2147483647 }); }
    expect(() => claim("DAILY")).toThrow(); expect(() => claim("STANDALONE_ANCHOR")).toThrow();
  });
  it.each(["active", "no-qualification", "symlink", "hardlink", "public-ledger", "accessor", "proxy", "coercible-config"])(
    "rejects %s before any canonical claim", kind => {
      let selected = config, qualification = {};
      if (kind === "active") selected = { ...config, activation: "ACTIVE" };
      if (kind === "no-qualification") qualification = null;
      if (kind === "symlink") { fs.renameSync(config.ledgerPath, config.ledgerPath + ".real"); fs.symlinkSync(config.ledgerPath + ".real", config.ledgerPath); }
      if (kind === "hardlink") fs.linkSync(config.ledgerPath, config.ledgerPath + ".alias");
      if (kind === "public-ledger") fs.chmodSync(config.ledgerPath, 0o644);
      if (kind === "accessor") { selected = { ...config }; Object.defineProperty(selected, "stateRoot", { get() { throw new Error("getter executed"); } }); }
      if (kind === "proxy") selected = new Proxy(config, {});
      if (kind === "coercible-config") selected = { ...config, configSha256: { toString: () => config.configSha256 } };
      expect(() => assertPilotTestDayConfinement(selected, qualification)).toThrow();
      expect(fs.existsSync(journal)).toBe(false);
    });
  it("short writes persist the full claim; a durability failure never clears a created claim", () => {
    const original = fs.writeSync;
    vi.spyOn(fs, "writeSync").mockImplementation((fd, bytes, offset, length) => original(fd, bytes, offset, Math.min(7, length)));
    const handle = claim("DAILY"); expect(JSON.parse(fs.readFileSync(canonical)).route).toBe("DAILY"); closePilotTestDayOwnership(handle);
    vi.restoreAllMocks();
    expect(() => claim("STANDALONE_ANCHOR")).toThrow();
  });
  it("file fsync failure retains the ambiguous canonical file and issues no reusable ownership", () => {
    const original = fs.fsyncSync;
    vi.spyOn(fs, "fsyncSync").mockImplementation(fd => {
      if (fs.fstatSync(fd).isFile()) throw Object.assign(new Error("TEST fsync failure"), { code: "EIO" });
      return original(fd);
    });
    expect(() => claim("DAILY")).toThrow(/fsync failure/); vi.restoreAllMocks();
    expect(fs.existsSync(canonical)).toBe(true); expect(() => claim("STANDALONE_ANCHOR")).toThrow();
  });
  it("canonical and subclaim mutations refuse live ownership before signing", () => {
    const handle = claim("DAILY"); subclaim(handle);
    const saved = fs.readFileSync(anchor); write(anchor, { ...JSON.parse(saved), pid: process.pid + 1 });
    expect(() => inspect(handle)).toThrow(/SUBCLAIM_CHANGED/); fs.writeFileSync(anchor, saved);
    write(canonical, { ...JSON.parse(fs.readFileSync(canonical)), claimToken: crypto.randomUUID() });
    expect(() => inspect(handle)).toThrow(/CLAIM_CHANGED/);
  });
  it("C99 reservations retain exact ownership associations and keep the original per-record burn key", () => {
    const handle = claim("DAILY"), association = subclaim(handle), args = input(handle);
    const reservation = reserveRecordJudgeSigning(args), saved = JSON.parse(fs.readFileSync(reservation.file));
    expect(saved.dayOwnership).toEqual(association); expect(reservation.dayOwnership).toEqual(association);
    expect(saved.bindingSha256).toMatch(/^[a-f0-9]{64}$/); args.row.attemptId = "TEST-another-attempt";
    expect(() => reserveRecordJudgeSigning(args)).toThrow(/already reserved/);
    expect(() => reserveRecordJudgeSigning({ ...args, dayOwnership: { ...handle } })).toThrow(/LIVE_OWNERSHIP/);
  });
  it("ownership mutation during a record reservation burns the record and refuses custody", () => {
    const handle = claim("DAILY"); subclaim(handle);
    const original = fs.writeSync; let changed = false;
    vi.spyOn(fs, "writeSync").mockImplementation((...args) => {
      const count = original(...args);
      if (!changed) { changed = true; write(canonical, { ...JSON.parse(fs.readFileSync(canonical)), claimToken: crypto.randomUUID() }); }
      return count;
    });
    expect(() => reserveRecordJudgeSigning(input(handle))).toThrow(/CLAIM_CHANGED/);
    vi.restoreAllMocks(); expect(fs.readdirSync(path.join(journal, "record-signing-reservations"))).toHaveLength(1);
  });
});
