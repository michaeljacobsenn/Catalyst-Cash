import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { inspectPilotReadonlySnapshot } from "./freshness-pilot-readonly-snapshot.mjs";
let root, file, writer;
const hash = bytes => crypto.createHash("sha256").update(bytes).digest("hex");
const tree = () => fs.readdirSync(root).sort().map(name => {
  const stat = fs.lstatSync(path.join(root, name));
  return [name, stat.mode, stat.ino, hash(fs.readFileSync(path.join(root, name)))];
});
beforeEach(() => {
  root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "pilot-readonly-TEST-")));
  fs.chmodSync(root, 0o700); file = path.join(root, "catalog-control.sqlite");
  writer = new DatabaseSync(file); fs.chmodSync(file, 0o600);
  writer.exec("CREATE TABLE marker(value TEXT); INSERT INTO marker VALUES('registered')");
});
afterEach(() => { vi.restoreAllMocks(); writer?.close(); writer = null; fs.rmSync(root, { recursive: true, force: true }); });
describe("C106 isolated pilot database inspection without migration or original SQLite open", () => {
  it("reads a closed rollback-mode DB while every original file remains exact and SQL writes refuse", async () => {
    writer.close(); writer = null;
    const before = tree(); let copyPath;
    const result = await inspectPilotReadonlySnapshot(root, ({ db, stateRoot }) => {
      expect(stateRoot).toBe(root); copyPath = db.location();
      expect(copyPath).not.toBe(file);
      expect(() => db.exec("INSERT INTO marker VALUES('forbidden')")).toThrow();
      expect(() => db.exec("CREATE TEMP TABLE forbidden(value)")).toThrow();
      return db.prepare("SELECT value FROM marker").get().value;
    });
    expect(result.value).toBe("registered");
    expect(result.observation).toMatchObject({ walSha256: null, executionAuthority: false,
      claimAllowed: false, liveCurrentnessQualified: false });
    expect(tree()).toEqual(before); expect(fs.existsSync(path.dirname(copyPath))).toBe(false);
  });
  it("includes committed WAL rows while the original writer stays open and original sidecars stay exact", async () => {
    writer.exec("PRAGMA journal_mode=WAL; INSERT INTO marker VALUES('WAL-only')");
    for (const name of fs.readdirSync(root)) fs.chmodSync(path.join(root, name), 0o600);
    const before = tree();
    const result = await inspectPilotReadonlySnapshot(root, ({ db }) => db.prepare("SELECT value FROM marker ORDER BY rowid").all());
    expect(result.value.map(row => row.value)).toEqual(["registered", "WAL-only"]);
    expect(result.observation.walSha256).toMatch(/^[a-f0-9]{64}$/);
    expect(tree()).toEqual(before);
  });
  it("refuses concurrent WAL commit after inspection rather than returning stale currentness", async () => {
    writer.exec("PRAGMA journal_mode=WAL; INSERT INTO marker VALUES('first')");
    for (const name of fs.readdirSync(root)) fs.chmodSync(path.join(root, name), 0o600);
    await expect(inspectPilotReadonlySnapshot(root, async ({ db }) => {
      expect(db.prepare("SELECT COUNT(*) AS n FROM marker").get().n).toBe(2);
      await Promise.resolve(); writer.exec("INSERT INTO marker VALUES('later')");
      return "must not escape";
    })).rejects.toThrow("SOURCE_CHANGED");
  });
  it("refuses changed source bytes during copying before the inspector runs", async () => {
    writer.close(); writer = null;
    const original = fs.writeFileSync.bind(fs); let mutated = false, calls = 0;
    vi.spyOn(fs, "writeFileSync").mockImplementation((target, ...args) => {
      const result = original(target, ...args);
      if (!mutated && typeof target === "string" && target !== file && target.endsWith("catalog-control.sqlite")) {
        mutated = true; const db = new DatabaseSync(file);
        try { db.exec("INSERT INTO marker VALUES('raced')"); } finally { db.close(); }
      }
      return result;
    });
    await expect(inspectPilotReadonlySnapshot(root, () => { calls++; })).rejects.toThrow("SOURCE_CHANGED");
    expect(mutated).toBe(true); expect(calls).toBe(0);
  });
  it.each(["missing", "symlink", "hardlink", "public", "journal"])("refuses %s input without inspector or state repair", async kind => {
    writer.close(); writer = null;
    if (kind === "missing") fs.renameSync(file, file + ".retained");
    if (kind === "symlink") { fs.renameSync(file, file + ".retained"); fs.symlinkSync(file + ".retained", file); }
    if (kind === "hardlink") fs.linkSync(file, file + ".retained");
    if (kind === "public") fs.chmodSync(file, 0o644);
    if (kind === "journal") fs.writeFileSync(file + "-journal", "unreconciled", { mode: 0o600 });
    const before = tree(); let calls = 0;
    await expect(inspectPilotReadonlySnapshot(root, () => { calls++; })).rejects.toThrow();
    expect(calls).toBe(0); expect(tree()).toEqual(before);
  });
  it("cleans only its newly created private TEMP copy on inspector refusal", async () => {
    writer.close(); writer = null; const before = tree(); let copyPath;
    await expect(inspectPilotReadonlySnapshot(root, ({ db }) => {
      copyPath = db.location(); throw new Error("TEST verifier refusal");
    })).rejects.toThrow("TEST verifier refusal");
    expect(tree()).toEqual(before); expect(fs.existsSync(path.dirname(copyPath))).toBe(false);
  });
});
